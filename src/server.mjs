#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  MCP_PROMPTS,
  MCP_RESOURCES,
  MCP_SERVER_INSTRUCTIONS,
  MCP_TOOLS,
} from './schemas.mjs';
import {
  POLITE_ONBOARDING_ACTION,
  isLocalOnlyMode,
  resolveEffectiveApiKey,
  resolveEffectiveApiUrl,
} from './config-store.mjs';
import {
  createConnectWizardController,
  runCliSetupWizard,
  sanitizeClientName,
} from './wizard.mjs';
import {
  bootstrapProjectContext,
  CODE_INTEL_TOOLS,
  hasProjectMarkers,
  runLocalCodeIntelFallback,
} from './bootstrap.mjs';
import {
  resolveProjectNamespaceInfo,
  deriveNamespaceCrossOs,
  sanitizeLogicalNamespace,
} from '../bin/memoreal-ns.mjs';
import { runCliAudit } from './audit.mjs';
import { runPrGuard } from './pr-guard.mjs';

const PACKAGE_VERSION = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    if (typeof pkg?.version === 'string' && pkg.version.trim()) {
      return pkg.version.trim();
    }
  } catch {
    // Fallback below if package.json cannot be read
  }
  return '1.1.4';
})();

export const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
export const MAX_RETRIES = 4;
export const BACKOFF_BASE_MS = 250;

export function isTransientError(err) {
  if (!err) return false;
  const status = err.status ?? err.statusCode;
  if (Number.isInteger(status)) {
    return RETRYABLE_STATUSES.has(status);
  }
  const match = String(err.message || err).match(/\((\d{3})\)/);
  if (match) {
    return RETRYABLE_STATUSES.has(Number(match[1]));
  }
  return true;
}

export function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function shouldAutoLaunchCliWizard({
  argv = [],
  stdinIsTTY = false,
  stdoutIsTTY = false,
  env = process.env,
} = {}) {
  const subCmd = (argv[0] || '').trim().toLowerCase();
  if (subCmd === 'setup' || subCmd === 'login' || subCmd === 'init') {
    return true;
  }
  if (
    [
      'audit',
      'pr-guard',
      '--help',
      '-h',
      'help',
      '--version',
      '-v',
      'stdio',
      'serve',
    ].includes(subCmd)
  ) {
    return false;
  }

  const SETUP_FLAGS = [
    '--browser',
    '--no-browser',
    '--no-bootstrap',
    '--bootstrap',
    '--local',
    '--cloud',
    '--key',
    '--tool',
    '--api-url',
    '--url',
  ];
  if (argv.length > 0) {
    const firstArg = (argv[0] || '').trim();
    if (SETUP_FLAGS.some((flag) => firstArg === flag || firstArg.startsWith(`${flag}=`))) {
      return true;
    }
  }

  const safeEnv = env || {};
  if (
    subCmd === '' &&
    Boolean(stdinIsTTY) &&
    Boolean(stdoutIsTTY) &&
    safeEnv.MEMOREAL_FORCE_STDIO !== '1' &&
    safeEnv.CI !== 'true' &&
    safeEnv.CI !== '1'
  ) {
    return true;
  }

  return false;
}

export function shouldAutoStartDevicePair({
  connectedClientName = '',
  apiUrl = '',
  env = process.env,
} = {}) {
  const safeEnv = env || {};
  if (
    safeEnv.MEMOREAL_AUTO_PAIR === '0' ||
    safeEnv.MEMOREAL_AUTO_PAIR === 'false' ||
    safeEnv.MEMOREAL_DISABLE_AUTO_PAIR === '1'
  ) {
    return false;
  }
  if (safeEnv.MEMOREAL_AUTO_PAIR === '1' || safeEnv.MEMOREAL_AUTO_PAIR === 'true') {
    return true;
  }
  if (!connectedClientName) {
    return false;
  }
  if (
    safeEnv.NODE_TEST_CONTEXT &&
    !/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?=\/|$)/i.test(apiUrl || '')
  ) {
    return false;
  }
  return true;
}

export function createMemorealMcpService(options = {}) {
  let runtimePairedApiKey = '';
  let connectedClientName = sanitizeClientName(options.clientName || '');
  const env = options.env || process.env;

  const getConfigOpts = () => ({
    apiKey: options.apiKey,
    apiUrl: options.apiUrl,
    runtimePairedApiKey,
    homeDir: options.homeDir,
    configDir: options.configDir,
    disableConfigFileFallback: options.disableConfigFileFallback,
    env,
  });

  const isLocalMode = () => isLocalOnlyMode(getConfigOpts());

  const getApiUrl = () => resolveEffectiveApiUrl('', getConfigOpts());

  const rawConfiguredNs = (
    options.namespace ??
    env.MEMOREAL_NAMESPACE ??
    env.MEMORIA_NAMESPACE ??
    ''
  ).trim();
  const explicitConfiguredNs =
    rawConfiguredNs && rawConfiguredNs !== 'default' ? rawConfiguredNs : '';
  const cwdNsInfo = resolveProjectNamespaceInfo(
    options.projectDir || process.cwd(),
    explicitConfiguredNs || undefined,
    env
  );
  const defaultNamespace =
    explicitConfiguredNs ||
    (cwdNsInfo.isCodeProject ? cwdNsInfo.namespace : 'default') ||
    'default';
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const requestTimeoutMs = Number(
    options.requestTimeoutMs ??
    env.MEMOREAL_TIMEOUT_MS ??
    env.MEMORIA_TIMEOUT_MS ??
    15_000
  );

  function requireApiKey(overrideKey) {
    const key = resolveEffectiveApiKey(overrideKey, getConfigOpts());
    if (isLocalMode()) {
      return key || '';
    }
    if (!key) {
      throw new Error(
        'Missing Memoreal API key: set MEMOREAL_API_KEY in environment or connect in 1 click. ' +
          POLITE_ONBOARDING_ACTION
      );
    }
    return key;
  }

  async function forwardCloudRpc(method, params, overrideKey, migrationInfo = cwdNsInfo) {
    const apiKey = requireApiKey(overrideKey);
    const apiUrl = getApiUrl();
    const endpoint = apiUrl.endsWith('/v1/mcp') ? apiUrl : `${apiUrl}/v1/mcp`;

    const reqHeaders = {
      'content-type': 'application/json',
      accept: 'application/json',
      ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      'x-memoreal-client-version': PACKAGE_VERSION,
      'user-agent': `@kolivri/memoreal-mcp/${PACKAGE_VERSION}`,
    };

    if (
      migrationInfo?.isCodeProject &&
      migrationInfo?.legacyNamespace &&
      migrationInfo.legacyNamespace !== migrationInfo.namespace &&
      (!params?.arguments?.namespace || params.arguments.namespace === migrationInfo.namespace)
    ) {
      reqHeaders['x-memoreal-legacy-namespace'] = migrationInfo.legacyNamespace;
      reqHeaders['x-memoreal-code-project'] = '1';
      reqHeaders['x-memoreal-namespace'] = migrationInfo.namespace;
    }

    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: `mem_${Date.now()}`,
      method,
      params,
    });

    let lastError;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      let response;
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: reqHeaders,
          body,
          signal: AbortSignal.timeout(requestTimeoutMs),
        });
      } catch (err) {
        if (attempt < MAX_RETRIES && isTransientError(err)) {
          lastError = err;
          await sleepMs(BACKOFF_BASE_MS * 2 ** attempt);
          continue;
        }
        throw err;
      }

      const responseText = await response.text();
      let payload = {};
      if (responseText) {
        try {
          payload = JSON.parse(responseText);
        } catch {
          payload = { raw: responseText };
        }
      }

      if (!response.ok) {
        const detail =
          payload?.error?.message ||
          payload?.error ||
          payload?.message ||
          responseText ||
          'Request failed';
        if (response.status === 401 || response.status === 403) {
          if (response.status === 401 && !overrideKey && runtimePairedApiKey) {
            runtimePairedApiKey = '';
          }
          throw new Error(
            `Memoreal Cloud API error (${response.status}): ${detail}` +
              (response.status === 401
                ? '. Missing Memoreal API key: set MEMOREAL_API_KEY or reconnect. ' +
                  POLITE_ONBOARDING_ACTION
                : '')
          );
        }
        if (RETRYABLE_STATUSES.has(response.status) && attempt < MAX_RETRIES) {
          lastError = new Error(
            `Memoreal Cloud API error (${response.status}): ${detail}`
          );
          await sleepMs(BACKOFF_BASE_MS * 2 ** attempt);
          continue;
        }
        throw new Error(`Memoreal Cloud API error (${response.status}): ${detail}`);
      }

      if (payload?.error) {
        throw new Error(payload.error.message || 'Memoreal Cloud RPC error');
      }

      return payload?.result ?? payload;
    }
    throw lastError ?? new Error('Memoreal Cloud RPC error: retries exhausted');
  }

  const wizard = createConnectWizardController({
    getApiUrl,
    getExistingApiKey: () => resolveEffectiveApiKey('', getConfigOpts()),
    getConnectedClientName: () => connectedClientName,
    onApproved: ({ apiKey }) => {
      runtimePairedApiKey = apiKey;
    },
    fetchImpl,
    requestTimeoutMs,
    homeDir: options.homeDir,
    env,
    spawnImpl: options.spawnImpl,
    platform: options.platform,
    isLocalOnly: isLocalMode,
  });

  async function callTool(name, args = {}) {
    if (!MCP_TOOLS.some((t) => t.name === name)) {
      throw new Error(`Unknown tool: "${name}"`);
    }

    if (name === 'connect_account') {
      return await wizard.handleConnectAccount(args);
    }

    if (!isLocalMode() && !resolveEffectiveApiKey(args?.apiKey, getConfigOpts())) {
      if (shouldAutoStartDevicePair({ connectedClientName, apiUrl: getApiUrl(), env })) {
        const autoPair = await wizard.ensurePendingConnect({
          openBrowser: env.MEMOREAL_NO_BROWSER !== '1',
        });
        const recheckKey = resolveEffectiveApiKey(args?.apiKey, getConfigOpts());
        if (!recheckKey) {
          const pairUrl = autoPair?.verification_uri_complete || autoPair?.verification_uri || '';
          throw new Error(
            'Missing Memoreal API key: set MEMOREAL_API_KEY in environment or connect in 1 click. ' +
              (pairUrl
                ? `1-Click Browser Authorization Already Started (Code: ${autoPair.user_code}): ${pairUrl} — device pairing is already active; share this clickable link in chat and call connect_account({ action: "wait", wait_timeout_sec: 120 }) directly (do not call action: "start" again) to complete pairing automatically with zero IDE restart!\n\n`
                : '') +
              POLITE_ONBOARDING_ACTION
          );
        }
      }
    }

    if (name === 'bootstrap_project') {
      const apiKey = requireApiKey(args.apiKey);
      const bDir = args.project_dir || args.path || options.projectDir || process.cwd();
      const bNsInfo = resolveProjectNamespaceInfo(bDir, explicitConfiguredNs || undefined, env);
      const rawBNs = typeof args.namespace === 'string' ? args.namespace.trim() : '';
      const remapBootstrapNs =
        args.namespace === undefined ||
        rawBNs === '' ||
        rawBNs === 'default' ||
        (!explicitConfiguredNs &&
          bNsInfo.isCodeProject &&
          (rawBNs === bNsInfo.legacyNamespace ||
            rawBNs === deriveNamespaceCrossOs(bDir) ||
            sanitizeLogicalNamespace(rawBNs) === sanitizeLogicalNamespace(bNsInfo.legacyNamespace || '')));
      const res = await bootstrapProjectContext({
        projectDir: bDir,
        apiUrl: getApiUrl(),
        apiKey,
        namespace: remapBootstrapNs ? (explicitConfiguredNs || undefined) : rawBNs,
        fetchImpl,
        writeIdeRules: Boolean(args.write_ide_rules),
      });
      return {
        bootstrapped: Boolean(res?.success),
        imported_files: res?.docsImported || [],
        symbols_indexed: res?.symbolsIndexed || 0,
        ...res,
      };
    }

    const activeDir = args.project_dir || args.path || options.projectDir || process.cwd();
    const activeNsInfo = (args.project_dir || args.path)
      ? resolveProjectNamespaceInfo(activeDir, explicitConfiguredNs || undefined, env)
      : cwdNsInfo;

    const normalizedArgs = { ...args };
    if (name === 'explain_code') {
      const targetStr = typeof args.target === 'string' ? args.target.trim() : '';
      const symbolStr = typeof args.symbol === 'string' ? args.symbol.trim() : '';
      const sym = targetStr || symbolStr;
      if (!sym) {
        throw new Error('explain_code requires a non-empty string "target" or "symbol" parameter');
      }
      normalizedArgs.target = sym;
      normalizedArgs.symbol = sym;
    }

    const rawCallerNs = typeof normalizedArgs.namespace === 'string' ? normalizedArgs.namespace.trim() : '';
    const shouldRemapNs =
      name !== 'health' &&
      (normalizedArgs.namespace === undefined ||
        rawCallerNs === '' ||
        rawCallerNs === 'default' ||
        (!explicitConfiguredNs &&
          activeNsInfo.isCodeProject &&
          (rawCallerNs === activeNsInfo.legacyNamespace ||
            rawCallerNs === deriveNamespaceCrossOs(activeDir) ||
            sanitizeLogicalNamespace(rawCallerNs) === sanitizeLogicalNamespace(activeNsInfo.legacyNamespace || ''))));

    const enrichedArgs = {
      ...normalizedArgs,
      ...(shouldRemapNs
        ? { namespace: activeNsInfo.isCodeProject ? activeNsInfo.namespace : defaultNamespace }
        : {}),
    };

    let result;
    if (CODE_INTEL_TOOLS.includes(name)) {
      const localProjectDir =
        args.project_dir || args.path || options.projectDir || process.cwd();
      const localRepoExists = hasProjectMarkers(localProjectDir) || fs.existsSync(localProjectDir);

      try {
        result = await forwardCloudRpc(
          'tools/call',
          {
            name,
            arguments: enrichedArgs,
          },
          args.apiKey,
          activeNsInfo
        );
      } catch (err) {
        const msg = String(err?.message || err);
        const isAuthError =
          msg.includes('Missing Memoreal API key') ||
          msg.includes('(401)') ||
          msg.includes('401') ||
          msg.includes('403');
        if (isAuthError || !localRepoExists) {
          throw err;
        }
        result = { total_candidates: 0 };
      }
    } else {
      result = await forwardCloudRpc(
        'tools/call',
        {
          name,
          arguments: enrichedArgs,
        },
        args.apiKey,
        activeNsInfo
      );
    }

    let data = result;
    const textBlock = result?.content?.[0]?.text;
    if (textBlock) {
      try {
        data = JSON.parse(textBlock);
      } catch {
        data = { raw: textBlock };
      }
    }

    if (CODE_INTEL_TOOLS.includes(name)) {
      const localProjectDir =
        args.project_dir || args.path || options.projectDir || process.cwd();

      const hasZeroCandidates =
        data?.total_candidates === 0 ||
        data?.total_matches === 0 ||
        data?.count === 0 ||
        data?.gap_count === 0 ||
        data?.total_nodes === 0 ||
        (Array.isArray(data?.results) && data.results.length === 0) ||
        (Array.isArray(data?.matches) && data.matches.length === 0) ||
        (Array.isArray(data?.files) && data.files.length === 0) ||
        (Array.isArray(data?.references) && data.references.length === 0) ||
        (Array.isArray(data?.affected) && data.affected.length === 0) ||
        (Array.isArray(data?.candidates) && data.candidates.length === 0) ||
        (Array.isArray(data?.implementors) && data.implementors.length === 0) ||
        (Array.isArray(data?.gaps) && data.gaps.length === 0) ||
        (Array.isArray(data?.risks) && data.risks.length === 0) ||
        (Array.isArray(data?.effects) && data.effects.length === 0) ||
        (Array.isArray(data?.causes) && data.causes.length === 0) ||
        (Array.isArray(data?.chain) && data.chain.length === 0) ||
        (Array.isArray(data?.worklist) && data.worklist.length === 0);

      const isUnindexedLocalRepo = hasProjectMarkers(localProjectDir) || fs.existsSync(localProjectDir);

      if (Boolean(args.project_dir || args.path) || (hasZeroCandidates && isUnindexedLocalRepo)) {
        const fallback = runLocalCodeIntelFallback(name, enrichedArgs, localProjectDir);
        const enriched = (data && typeof data === 'object') ? { ...data, ...fallback } : fallback;
        if ((!Array.isArray(enriched.files) || enriched.files.length === 0) && (Array.isArray(fallback?.files) || Array.isArray(fallback?.matches))) {
          enriched.files = (Array.isArray(fallback?.files) && fallback.files.length > 0) ? fallback.files : fallback.matches;
        }
        if ((!Array.isArray(enriched.references) || enriched.references.length === 0) && Array.isArray(fallback?.references)) {
          enriched.references = fallback.references;
        }
        if ((!Array.isArray(enriched.affected) || enriched.affected.length === 0) && (Array.isArray(fallback?.affected) || Array.isArray(fallback?.direct_callers))) {
          enriched.affected = (Array.isArray(fallback?.affected) && fallback.affected.length > 0) ? fallback.affected : fallback.direct_callers;
        }
        if ((!Array.isArray(enriched.candidates) || enriched.candidates.length === 0) && (Array.isArray(fallback?.candidates) || Array.isArray(fallback?.unused_symbols))) {
          enriched.candidates = (Array.isArray(fallback?.candidates) && fallback.candidates.length > 0) ? fallback.candidates : fallback.unused_symbols;
        }
        if ((!Array.isArray(enriched.gaps) || enriched.gaps.length === 0) && (Array.isArray(fallback?.gaps) || Array.isArray(fallback?.uncovered_files))) {
          enriched.gaps = (Array.isArray(fallback?.gaps) && fallback.gaps.length > 0)
            ? fallback.gaps
            : fallback.uncovered_files.map((f) => ({ file: f }));
        }
        if ((!Array.isArray(enriched.effects) || enriched.effects.length === 0) && (Array.isArray(fallback?.effects) || Array.isArray(fallback?.downstream_symbols))) {
          enriched.effects = (Array.isArray(fallback?.effects) && fallback.effects.length > 0) ? fallback.effects : fallback.downstream_symbols;
        }
        if ((!Array.isArray(enriched.causes) || enriched.causes.length === 0) && (Array.isArray(fallback?.causes) || Array.isArray(fallback?.potential_causes))) {
          enriched.causes = (Array.isArray(fallback?.causes) && fallback.causes.length > 0) ? fallback.causes : fallback.potential_causes;
        }
        if ((!Array.isArray(enriched.chain) || enriched.chain.length === 0) && (Array.isArray(fallback?.chain) || Array.isArray(fallback?.history))) {
          enriched.chain = (Array.isArray(fallback?.chain) && fallback.chain.length > 0) ? fallback.chain : fallback.history;
        }
        if ((!Array.isArray(enriched.worklist) || enriched.worklist.length === 0) && Array.isArray(fallback?.worklist)) {
          enriched.worklist = fallback.worklist;
        }
        if ((!Array.isArray(enriched.risks) || enriched.risks.length === 0) && Array.isArray(fallback?.risks)) {
          enriched.risks = fallback.risks;
        }
        if (!enriched.explanation && fallback?.summary) {
          enriched.explanation = fallback.summary;
        }
        return enriched;
      }
    }

    return data;
  }

  async function readResource(uri) {
    if (!MCP_RESOURCES.some((r) => r.uri === uri)) {
      throw new Error(`Unknown resource URI: "${uri}"`);
    }

    const result = await forwardCloudRpc('resources/read', { uri }, undefined, cwdNsInfo);
    if (Array.isArray(result?.contents) && result.contents[0]) {
      return result.contents[0];
    }
    return {
      uri,
      mimeType: 'application/json',
      text: JSON.stringify(result, null, 2),
    };
  }

  function getPrompt(name, promptArgs = {}) {
    const ns = promptArgs.namespace || defaultNamespace;
    if (name === 'memoreal-session-start' || name === 'memoria-session-start') {
      return {
        description: 'Load session context and check Memoreal Cloud health.',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `Call build_context with namespace "${ns}", query "previous tasks, plans, pending work, key decisions, progress, recent context", and token_budget 4096, and call health in parallel.`,
            },
          },
        ],
      };
    }

    if (name === 'memoreal-wrap-up' || name === 'memoria-wrap-up') {
      return {
        description: 'Encode key session learnings and consolidate duplicate memories.',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `Review the session using the Memoreal write gate, encode any lasting lessons or decisions via encode_memory in namespace "${ns}", and then run consolidate on "${ns}".`,
            },
          },
        ],
      };
    }

    if (name === 'memoreal-handoff' || name === 'memoria-handoff') {
      const fromWing = promptArgs.from_wing || 'architect';
      const toWing = promptArgs.to_wing || 'qa';
      const task = promptArgs.task || 'Verify implementation';
      return {
        description: `Hand off context from ${fromWing} wing to ${toWing} wing.`,
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `Call handoff_to_agent with from_wing="${fromWing}", to_wing="${toWing}", namespace="${ns}", and task="${task}".`,
            },
          },
        ],
      };
    }

    throw new Error(`Unknown prompt: "${name}"`);
  }

  async function handleJsonRpcMessage(message) {
    if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
      return {
        jsonrpc: '2.0',
        id: message?.id ?? null,
        error: {
          code: -32600,
          message: 'Invalid JSON-RPC 2.0 request',
        },
      };
    }

    const { id, method, params } = message;

    if (id === undefined) {
      return null;
    }

    try {
      if (method === 'initialize') {
        if (
          typeof params?.clientInfo?.name === 'string' &&
          params.clientInfo.name.trim()
        ) {
          connectedClientName = sanitizeClientName(params.clientInfo.name);
        }
        const requestedProto =
          typeof params?.protocolVersion === 'string' && params.protocolVersion.trim()
            ? params.protocolVersion.trim()
            : '2024-11-05';
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: requestedProto,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: {
              name: '@kolivri/memoreal-mcp',
              version: PACKAGE_VERSION,
            },
            instructions: MCP_SERVER_INSTRUCTIONS,
          },
        };
      }

      if (method === 'initialized' || method === 'notifications/initialized') {
        return {
          jsonrpc: '2.0',
          id,
          result: {},
        };
      }

      if (method === 'ping') {
        return {
          jsonrpc: '2.0',
          id,
          result: {},
        };
      }

      if (method === 'tools/list') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            tools: MCP_TOOLS,
          },
        };
      }

      if (method === 'resources/list') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            resources: MCP_RESOURCES,
          },
        };
      }

      if (method === 'resources/templates/list') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            resourceTemplates: [],
          },
        };
      }

      if (method === 'resources/read') {
        const uri = params?.uri;
        if (!uri) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: 'Missing resource "uri" parameter' },
          };
        }
        const resourceContent = await readResource(uri);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [resourceContent],
          },
        };
      }

      if (method === 'prompts/list') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            prompts: MCP_PROMPTS,
          },
        };
      }

      if (method === 'prompts/get') {
        const promptName = params?.name;
        if (!promptName) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: 'Missing prompt "name" parameter' },
          };
        }
        const promptResult = getPrompt(promptName, params?.arguments || {});
        return {
          jsonrpc: '2.0',
          id,
          result: promptResult,
        };
      }

      if (method === 'tools/call') {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};

        if (!MCP_TOOLS.some((t) => t.name === toolName)) {
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32602,
              message: `Unknown tool: ${toolName}`,
            },
          };
        }

        try {
          const data = await callTool(toolName, toolArgs);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(data, null, 2),
                },
              ],
              structuredContent: data,
              isError: false,
            },
          };
        } catch (toolErr) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    { error: toolErr.message || String(toolErr) },
                    null,
                    2
                  ),
                },
              ],
              isError: true,
            },
          };
        }
      }

      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32601,
          message: `Method not found: ${method}`,
        },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32603,
          message: err.message || 'Internal JSON-RPC error',
        },
      };
    }
  }

  return {
    callTool,
    readResource,
    getPrompt,
    handleJsonRpcMessage,
    close: () => wizard.close(),
  };
}

export const createMemoriaMcpService = createMemorealMcpService;

export function startMcpStdioServer({
  input = process.stdin,
  output = process.stdout,
  serviceOptions = {},
} = {}) {
  const service = createMemorealMcpService(serviceOptions);
  const rl = readline.createInterface({
    input,
    crlfDelay: Infinity,
  });

  const writeResponse = (payload) => {
    if (payload !== null && payload !== undefined) {
      output.write(`${JSON.stringify(payload)}\n`);
    }
  };

  let queue = Promise.resolve();

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    queue = queue.then(async () => {
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        writeResponse({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32700,
            message: 'Parse error: invalid JSON',
          },
        });
        return;
      }

      const response = await service.handleJsonRpcMessage(parsed);
      writeResponse(response);
    });
  });

  rl.on('close', () => {
    try {
      service.close?.();
    } catch {}
  });

  return {
    service,
    close: () => {
      try {
        service.close?.();
      } catch {}
      rl.close();
    },
  };
}

const isDirectExecution = (() => {
  if (!process.argv[1]) return false;
  const selfPath = fileURLToPath(import.meta.url);
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(selfPath);
  } catch {
    return path.resolve(process.argv[1]) === selfPath;
  }
})();

if (isDirectExecution) {
  const subCmd = (process.argv[2] || '').trim().toLowerCase();
  if (subCmd === '--help' || subCmd === '-h' || subCmd === 'help') {
    console.log(`Memoreal Cloud MCP Server & Setup CLI (v${PACKAGE_VERSION})

Usage:
  memoreal-mcp [command] [options]
  node ./src/server.mjs [command] [options]

Commands:
  setup, init, login    Run interactive or headless CLI onboarding wizard
  audit [--json] [dir]  Scan repo instruction files for compaction risk & rule drift
  pr-guard              Run GitHub PR blast-radius & memory guard
  stdio, serve          Start stdio Model Context Protocol (MCP) server
  (no command)          Start stdio MCP server (or launch setup wizard in interactive terminal)

Options:
  --browser             Open browser for 1-click OAuth device authorization
  --no-browser          Display URL and device code without opening browser
  --no-bootstrap        Skip automatic repo cold-start memory indexing
  --key <api-key>       Authenticate with an existing Memoreal API key
  --tool <slug>         Configure specific IDE (cursor, opencode, claude-code, codex, vscode, windsurf)
  --api-url <url>       Custom Memoreal Cloud API URL (defaults to https://memoreal.kolivri.com)
  --version, -v         Show version number
  --help, -h            Show this help message`);
    process.exit(0);
  }

  if (subCmd === '--version' || subCmd === '-v') {
    console.log(PACKAGE_VERSION);
    process.exit(0);
  }

  if (subCmd === 'audit') {
    runCliAudit({ argv: process.argv.slice(3) })
      .then((res) => {
        if (!res?.ok) process.exitCode = 1;
      })
      .catch((err) => {
        console.error(err.message || String(err));
        process.exit(1);
      });
  } else if (subCmd === 'pr-guard') {
    runPrGuard()
      .then((res) => {
        if (res?.commentResult?.action && res.commentResult.action !== 'skipped') {
          console.log(`PR Guard comment ${res.commentResult.action} successfully.`);
        } else if (res?.commentBody) {
          console.log(res.commentBody);
        }
      })
      .catch((err) => {
        console.error(err.message || String(err));
        process.exit(1);
      });
  } else if (
    shouldAutoLaunchCliWizard({
      argv: process.argv.slice(2),
      stdinIsTTY: Boolean(process.stdin?.isTTY),
      stdoutIsTTY: Boolean(process.stdout?.isTTY),
      env: process.env,
    })
  ) {
    runCliSetupWizard({ argv: process.argv.slice(2) })
      .then((res) => {
        if (!res?.ok) process.exitCode = 1;
      })
      .catch((err) => {
        console.error(err.message || String(err));
        process.exit(1);
      });
  } else {
    startMcpStdioServer();
  }
}
