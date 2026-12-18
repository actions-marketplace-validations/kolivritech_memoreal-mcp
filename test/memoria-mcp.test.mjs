import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MCP_TOOLS, MCP_RESOURCES, MCP_PROMPTS } from '../src/schemas.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = path.resolve(__dirname, '../src/server.mjs');
const PKG_ROOT = path.resolve(__dirname, '..');
const pkgVersion = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

function createStdioMcpClient(envOverrides = {}, executablePath = SERVER_PATH, useExecDirect = false, cwdOverride = PKG_ROOT) {
  const cmd = useExecDirect ? executablePath : process.execPath;
  const args = useExecDirect ? [] : [executablePath];
  const child = spawn(cmd, args, {
    cwd: cwdOverride,
    env: {
      ...process.env,
      ...envOverrides,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const rl = readline.createInterface({
    input: child.stdout,
    crlfDelay: Infinity,
  });

  const pending = new Map();

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const msg = JSON.parse(trimmed);
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve } = pending.get(msg.id);
      pending.delete(msg.id);
      resolve(msg);
    }
  });

  let nextId = 1;

  function request(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout waiting for JSON-RPC response to ${method} (id=${id})`));
      }, 5000);

      pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
      });

      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  async function close() {
    rl.close();
    child.stdin.end();
    await new Promise((resolve) => {
      child.once('close', resolve);
      setTimeout(() => {
        child.kill();
        resolve();
      }, 500);
    });
  }

  return { request, close };
}

describe('@kolivri/memoreal-mcp stdio Cloud Connector suite', () => {
  let mockCloudServer;
  let mockCloudUrl;
  let receivedHeaders = [];
  let receivedBodies = [];

  before(async () => {
    mockCloudServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        receivedHeaders.push(req.headers);
        let parsed = {};
        try {
          parsed = JSON.parse(body);
        } catch {}
        receivedBodies.push(parsed);

        if (parsed.params?.arguments?.mock_401_error) {
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              error: {
                message: 'Unauthorized API token (401)',
              },
            })
          );
          return;
        }

        res.writeHead(200, { 'content-type': 'application/json' });
        if (req.url && req.url.includes('/v1/auth/device/start')) {
          const isFallback = parsed.client_name === 'FallbackClient';
          res.end(
            JSON.stringify({
              device_code: 'mock_device_code_123',
              user_code: isFallback ? 'AUTO-FALLBACK-CODE' : 'AUTO-PAIR-CODE',
              verification_uri: 'https://memoreal.kolivri.com/device',
              verification_uri_complete: isFallback
                ? ''
                : 'https://memoreal.kolivri.com/device?user_code=AUTO-PAIR-CODE',
              expires_in: 300,
              interval: 5,
            })
          );
          return;
        }
        if (req.url && req.url.includes('/v1/auth/device/code')) {
          res.end(JSON.stringify({ status: 'authorization_pending' }));
          return;
        }
        if (req.url && req.url.includes('/v1/memories/import')) {
          res.end(JSON.stringify({ success: true, id: 'mem_doc_1' }));
          return;
        }
        if (req.url && req.url.includes('/v1/memories/batch')) {
          res.end(JSON.stringify({ success: true, count: parsed.memories?.length || 0 }));
          return;
        }

        if (parsed.params?.arguments?.mock_unknown_tool_rpc_error) {
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: parsed.id,
              error: {
                code: -32601,
                message: 'Method not found: Unknown tool ' + parsed.params?.name,
              },
            })
          );
          return;
        }

        if (parsed.params?.arguments?.mock_empty_files) {
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: parsed.id,
              result: {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      ok: true,
                      tool: parsed.params?.name,
                      files: [],
                      total_candidates: 0,
                    }),
                  },
                ],
              },
            })
          );
          return;
        }

        if (parsed.params?.arguments?.mock_zero_candidates) {
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: parsed.id,
              result: {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      ok: true,
                      tool: parsed.params?.name,
                      total_candidates: 0,
                      results: [],
                    }),
                  },
                ],
              },
            })
          );
          return;
        }

        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: parsed.id,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: true,
                    tool: parsed.params?.name,
                    arguments: parsed.params?.arguments,
                  }),
                },
              ],
            },
          })
        );
      });
    });

    await new Promise((resolve) => mockCloudServer.listen(0, '127.0.0.1', resolve));
    const addr = mockCloudServer.address();
    mockCloudUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (mockCloudServer) {
      await new Promise((resolve) => mockCloudServer.close(resolve));
    }
  });

  it('initializes over JSON-RPC 2.0 and lists all 32 tools, 3 resources, and 3 prompts', async () => {
    const client = createStdioMcpClient({ MEMOREAL_API_KEY: '', MEMORIA_API_KEY: '' });
    try {
      const initRes = await client.request('initialize', {
        protocolVersion: '2024-11-05',
        clientInfo: { name: 'glama-inspector-test', version: '1.0.0' },
        capabilities: {},
      });
      assert.equal(initRes.jsonrpc, '2.0');
      assert.equal(initRes.result.serverInfo.name, '@kolivri/memoreal-mcp');
      assert.ok(initRes.result.instructions?.includes('Memoreal Cloud'), 'initialize returns server instructions');

      const toolsRes = await client.request('tools/list', {});
      assert.equal(MCP_TOOLS.length, 32, 'MCP_TOOLS defines exactly 32 tools');
      assert.equal(toolsRes.result.tools.length, 32);
      assert.equal(toolsRes.result.tools.length, MCP_TOOLS.length);
      assert.ok(
        toolsRes.result.tools.every((t) => t.annotations && typeof t.annotations.readOnlyHint === 'boolean'),
        'all tools publish MCP quality annotations'
      );
      assert.ok(
        toolsRes.result.tools.every((t) => t.outputSchema && t.outputSchema.type === 'object' && /Use (when|at|to|after|before)/i.test(t.description)),
        'all 32 tools publish outputSchema and explicit usage/disambiguation guidance for Glama TDQS 4.5+'
      );
      const feedbackTool = toolsRes.result.tools.find((t) => t.name === 'feedback');
      assert.equal(feedbackTool.annotations.idempotentHint, false, 'feedback is marked non-idempotent');
      const explainTool = toolsRes.result.tools.find((t) => t.name === 'explain_code');
      assert.deepEqual(explainTool.inputSchema.required, [], 'explain_code allows either symbol or target');
      const connectTool = toolsRes.result.tools.find((t) => t.name === 'connect_account');
      assert.ok(connectTool, 'connect_account tool is present');
      assert.equal(connectTool.title, 'Connect Memoreal Account');
      assert.deepEqual(connectTool.annotations, {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      });
      assert.deepEqual(connectTool.inputSchema.required, [], 'connect_account inputSchema.required is empty');
      assert.equal(connectTool.outputSchema.type, 'object', 'connect_account outputSchema is object');
      assert.ok(
        /Use (when|at|to|after|before)/i.test(connectTool.description),
        'connect_account description matches Glama TDQS disambiguation regex'
      );
      assert.ok(
        Array.isArray(connectTool.outputSchema.properties?.workspace?.anyOf),
        'connect_account outputSchema.properties.workspace defines anyOf'
      );
      const workspaceTypes = connectTool.outputSchema.properties.workspace.anyOf.map((s) => s.type);
      assert.ok(workspaceTypes.includes('string'), 'workspace schema supports string');
      assert.ok(workspaceTypes.includes('object'), 'workspace schema supports object');

      const bootstrapTool = toolsRes.result.tools.find((t) => t.name === 'bootstrap_project');
      assert.ok(bootstrapTool, 'bootstrap_project tool is present');
      assert.equal(bootstrapTool.title, 'Bootstrap Project Memory');

      const initBadProto = await client.request('initialize', {
        protocolVersion: { malformed: true },
        capabilities: {},
      });
      assert.equal(initBadProto.result.protocolVersion, '2024-11-05', 'non-string protocolVersion falls back to 2024-11-05');

      const initAck = await client.request('initialized', {});
      assert.deepEqual(initAck.result, {}, 'initialized with request id responds without hanging');

      const licenseText = fs.readFileSync(path.join(PKG_ROOT, 'LICENSE'), 'utf8');
      assert.match(licenseText, /IN NO EVENT SHALL THE\s+AUTHORS OR COPYRIGHT HOLDERS BE LIABLE/, 'full MIT LICENSE text present');
      assert.match(licenseText, /Copyright \(c\) 2026 Kolivri$/m);
      assert.doesNotMatch(licenseText, /Kolivri Ltd/i);

      const glamaJson = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'glama.json'), 'utf8'));
      assert.equal(glamaJson.$schema, 'https://glama.ai/mcp/schemas/server.json');
      assert.ok(Array.isArray(glamaJson.maintainers) && glamaJson.maintainers.includes('stuk88'));

      const resList = await client.request('resources/list', {});
      assert.equal(resList.result.resources.length, MCP_RESOURCES.length);

      const promptsList = await client.request('prompts/list', {});
      assert.equal(promptsList.result.prompts.length, MCP_PROMPTS.length);

      const pingRes = await client.request('ping', {});
      assert.deepEqual(pingRes.result, {});
    } finally {
      await client.close();
    }
  });

  it('requires MEMOREAL_API_KEY when calling any Memoreal Cloud tool or reading a resource', async () => {
    const client = createStdioMcpClient({ MEMOREAL_API_KEY: '', MEMORIA_API_KEY: '' });
    try {
      const callRes = await client.request('tools/call', {
        name: 'encode_memory',
        arguments: { content: 'Should fail without API key' },
      });
      assert.equal(callRes.result.isError, true);
      assert.match(callRes.result.content[0].text, /Missing Memoreal API key: set MEMOREAL_API_KEY/);

      const resRead = await client.request('resources/read', {
        uri: 'memory://stats',
      });
      assert.ok(resRead.error, 'resources/read without API key returns JSON-RPC error');
      assert.match(resRead.error.message, /Missing Memoreal API key: set MEMOREAL_API_KEY/);
    } finally {
      await client.close();
    }
  });

  it('forwards authenticated tool and resource calls over HTTP Bearer to MEMOREAL_API_URL/v1/mcp', async () => {
    const client = createStdioMcpClient({
      MEMOREAL_API_KEY: 'mem_dev_test_key_123',
      MEMOREAL_API_URL: mockCloudUrl,
      MEMOREAL_NAMESPACE: 'proj-ns',
    });
    try {
      const callRes = await client.request('tools/call', {
        name: 'encode_memory',
        arguments: { content: 'Cloud-stored memory fact', type: 'semantic' },
      });
      assert.equal(callRes.result.isError, false);
      assert.equal(callRes.result.structuredContent.ok, true);
      assert.equal(callRes.result.structuredContent.tool, 'encode_memory');
      assert.equal(callRes.result.structuredContent.arguments.namespace, 'proj-ns');
      assert.equal(receivedHeaders[0].authorization, 'Bearer mem_dev_test_key_123');

      const resRead = await client.request('resources/read', {
        uri: 'memory://stats',
      });
      assert.ok(Array.isArray(resRead.result.contents));
      assert.equal(resRead.result.contents[0].uri, 'memory://stats');

      const explainBySymbol = await client.request('tools/call', {
        name: 'explain_code',
        arguments: { target: '', symbol: 'createMemorealMcpService' },
      });
      assert.equal(explainBySymbol.result.isError, false);
      assert.equal(explainBySymbol.result.structuredContent.arguments.symbol, 'createMemorealMcpService');
      assert.equal(explainBySymbol.result.structuredContent.arguments.target, 'createMemorealMcpService');
    } finally {
      await client.close();
    }
  });

  it('executes bootstrap_project requiring API key and returns indexed documentation and symbols', async () => {
    const noKeyClient = createStdioMcpClient({ MEMOREAL_API_KEY: '', MEMORIA_API_KEY: '' });
    try {
      const callRes = await noKeyClient.request('tools/call', {
        name: 'bootstrap_project',
        arguments: { project_dir: PKG_ROOT },
      });
      assert.equal(callRes.result.isError, true);
      assert.match(callRes.result.content[0].text, /Missing Memoreal API key: set MEMOREAL_API_KEY/);
    } finally {
      await noKeyClient.close();
    }

    const client = createStdioMcpClient({
      MEMOREAL_API_KEY: 'mem_dev_test_bootstrap_key',
      MEMOREAL_API_URL: mockCloudUrl,
      MEMOREAL_NAMESPACE: 'test-bootstrap-ns',
    });
    try {
      const callRes = await client.request('tools/call', {
        name: 'bootstrap_project',
        arguments: { project_dir: PKG_ROOT },
      });
      assert.equal(callRes.result.isError, false);
      const data = callRes.result.structuredContent;
      assert.equal(data.bootstrapped, true);
      assert.equal(typeof data.namespace, 'string');
      assert.ok(Array.isArray(data.imported_files));
      assert.ok(typeof data.symbols_indexed === 'number');
    } finally {
      await client.close();
    }
  });

  it('forwards 16 code-intelligence tools to Cloud and runs deterministic local fallback', async () => {
    const noKeyClient = createStdioMcpClient({ MEMOREAL_API_KEY: '', MEMORIA_API_KEY: '' });
    try {
      const callRes = await noKeyClient.request('tools/call', {
        name: 'find_file',
        arguments: { query: 'server' },
      });
      assert.equal(callRes.result.isError, true);
      assert.match(callRes.result.content[0].text, /Missing Memoreal API key: set MEMOREAL_API_KEY/);
    } finally {
      await noKeyClient.close();
    }

    const client = createStdioMcpClient({
      MEMOREAL_API_KEY: 'mem_dev_test_key_intel',
      MEMOREAL_API_URL: mockCloudUrl,
      MEMOREAL_NAMESPACE: 'test-intel-ns',
    });
    try {
      const fileRes = await client.request('tools/call', {
        name: 'find_file',
        arguments: { query: 'server', project_dir: PKG_ROOT },
      });
      assert.equal(fileRes.result.isError, false);
      const fileData = fileRes.result.structuredContent;
      assert.equal(fileData.ok, true);
      assert.ok(Array.isArray(fileData.files));
      assert.ok(fileData.files.some((f) => f.includes('server.mjs')));

      const impactRes = await client.request('tools/call', {
        name: 'impact',
        arguments: { symbol: 'createMemorealMcpService', project_dir: PKG_ROOT },
      });
      assert.equal(impactRes.result.isError, false);
      const impactData = impactRes.result.structuredContent;
      assert.equal(impactData.ok, true);
      assert.ok(typeof impactData.impact_score === 'number');

      const zeroRes = await client.request('tools/call', {
        name: 'find_file',
        arguments: { query: 'bootstrap', mock_zero_candidates: true },
      });
      assert.equal(zeroRes.result.isError, false);
      const zeroData = zeroRes.result.structuredContent;
      assert.equal(zeroData.ok, true);
      assert.ok(Array.isArray(zeroData.files));
      assert.ok(zeroData.files.some((f) => f.includes('bootstrap.mjs')));

      const emptyFilesRes = await client.request('tools/call', {
        name: 'find_file',
        arguments: { query: 'server', mock_empty_files: true },
      });
      assert.equal(emptyFilesRes.result.isError, false);
      const emptyFilesData = emptyFilesRes.result.structuredContent;
      assert.equal(emptyFilesData.ok, true);
      assert.ok(Array.isArray(emptyFilesData.files));
      assert.ok(emptyFilesData.files.length > 0, 'empty files array from Cloud is overwritten with local files');
      assert.ok(emptyFilesData.files.some((f) => f.includes('server.mjs')));

      const unknownToolRes = await client.request('tools/call', {
        name: 'find_file',
        arguments: { query: 'server', mock_unknown_tool_rpc_error: true },
      });
      assert.equal(unknownToolRes.result.isError, false);
      const unknownToolData = unknownToolRes.result.structuredContent;
      assert.ok(Array.isArray(unknownToolData.files));
      assert.ok(unknownToolData.files.length > 0);
      assert.ok(unknownToolData.files.some((f) => f.includes('server.mjs')));

      const authFailRes = await client.request('tools/call', {
        name: 'find_file',
        arguments: { query: 'server', mock_401_error: true },
      });
      assert.equal(authFailRes.result.isError, true);
      assert.match(authFailRes.result.content[0].text, /401/);

      const { createMemorealMcpService } = await import('../src/server.mjs');
      const directSvc = createMemorealMcpService({
        apiKey: 'mem_dev_test_direct_call',
        apiUrl: mockCloudUrl,
        projectDir: PKG_ROOT,
      });
      const directEmptyData = await directSvc.callTool('find_file', {
        query: 'server',
        mock_empty_files: true,
      });
      assert.ok(Array.isArray(directEmptyData.files));
      assert.ok(directEmptyData.files.length > 0);
      assert.ok(directEmptyData.files.some((f) => f.includes('server.mjs')));

      const directUnknownToolData = await directSvc.callTool('find_file', {
        query: 'server',
        mock_unknown_tool_rpc_error: true,
      });
      assert.ok(Array.isArray(directUnknownToolData.files));
      assert.ok(directUnknownToolData.files.length > 0);
      assert.ok(directUnknownToolData.files.some((f) => f.includes('server.mjs')));

      await assert.rejects(
        () => directSvc.callTool('find_file', { query: 'server', mock_401_error: true }),
        /401/
      );
    } finally {
      await client.close();
    }
  });

  it('handles CLI --help, -h, and --version options and exits 0', () => {
    const helpRes = execFileSync(process.execPath, [SERVER_PATH, '--help'], { encoding: 'utf8' });
    assert.match(helpRes, /Usage:/);
    assert.match(helpRes, /setup/);
    assert.match(helpRes, /init/);
    assert.match(helpRes, /login/);
    assert.match(helpRes, /--browser/);
    assert.match(helpRes, /--no-bootstrap/);
    assert.match(helpRes, /--key/);
    assert.match(helpRes, /--tool/);
    assert.match(helpRes, /--api-url/);
    assert.match(helpRes, /https:\/\/memoreal\.kolivri\.com/);
    assert.doesNotMatch(helpRes, /https:\/\/memoria\.kolivri\.com/);

    const hRes = execFileSync(process.execPath, [SERVER_PATH, '-h'], { encoding: 'utf8' });
    assert.equal(hRes, helpRes);

    const versionRes = execFileSync(process.execPath, [SERVER_PATH, '--version'], { encoding: 'utf8' }).trim();
    assert.equal(versionRes, pkgVersion);
  });

  it('resolves both memoreal-* and legacy memoria-* prompts', async () => {
    const client = createStdioMcpClient({
      MEMOREAL_API_KEY: 'test-key',
      MEMOREAL_API_URL: mockCloudUrl,
    });
    try {
      const p1 = await client.request('prompts/get', { name: 'memoreal-session-start', arguments: { namespace: 'ns-test' } });
      assert.ok(p1.result.description.includes('Memoreal Cloud'));
      assert.ok(p1.result.messages[0].content.text.includes('build_context'));

      const p1Legacy = await client.request('prompts/get', { name: 'memoria-session-start', arguments: { namespace: 'ns-test' } });
      assert.ok(p1Legacy.result.description.includes('Memoreal Cloud'));
      assert.ok(p1Legacy.result.messages[0].content.text.includes('build_context'));

      const p2 = await client.request('prompts/get', { name: 'memoreal-wrap-up', arguments: { namespace: 'ns-test' } });
      assert.ok(p2.result.description.includes('consolidate'));

      const p2Legacy = await client.request('prompts/get', { name: 'memoria-wrap-up', arguments: { namespace: 'ns-test' } });
      assert.ok(p2Legacy.result.description.includes('consolidate'));

      const p3 = await client.request('prompts/get', { name: 'memoreal-handoff', arguments: { from_wing: 'architect', to_wing: 'qa' } });
      assert.ok(p3.result.description.includes('Hand off context'));

      const p3Legacy = await client.request('prompts/get', { name: 'memoria-handoff', arguments: { from_wing: 'architect', to_wing: 'qa' } });
      assert.ok(p3Legacy.result.description.includes('Hand off context'));
    } finally {
      await client.close();
    }
  });

  it('supports legacy MEMORIA_API_KEY environment variable fallback', async () => {
    const client = createStdioMcpClient({
      MEMOREAL_API_KEY: '',
      MEMORIA_API_KEY: 'legacy_memoria_key_456',
      MEMORIA_API_URL: mockCloudUrl,
      MEMORIA_NAMESPACE: 'legacy-ns',
    });
    try {
      const callRes = await client.request('tools/call', {
        name: 'encode_memory',
        arguments: { content: 'Legacy env key test', type: 'semantic' },
      });
      assert.equal(callRes.result.isError, false);
      assert.equal(callRes.result.structuredContent.ok, true);
      assert.equal(callRes.result.structuredContent.arguments.namespace, 'legacy-ns');
      const authHeader = receivedHeaders[receivedHeaders.length - 1].authorization;
      assert.equal(authHeader, 'Bearer legacy_memoria_key_456');
    } finally {
      await client.close();
    }
  });

  it('starts stdio server when executed through an npm/npx bin symlink', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-mcp-bin-'));
    const binPath = path.join(tmpDir, 'memoreal-mcp');
    fs.symlinkSync(SERVER_PATH, binPath);
    const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));
    const client = createStdioMcpClient({ MEMOREAL_API_KEY: '', MEMORIA_API_KEY: '' }, binPath, true, tmpDir);
    try {
      const initRes = await client.request('initialize', {
        protocolVersion: '2024-11-05',
        clientInfo: { name: 'npx-symlink-test', version: '1.0.0' },
        capabilities: {},
      });
      assert.equal(initRes.result.serverInfo.name, '@kolivri/memoreal-mcp');
      assert.equal(initRes.result.serverInfo.version, pkg.version);

      const toolsRes = await client.request('tools/list', {});
      assert.equal(toolsRes.result.tools.length, MCP_TOOLS.length);
    } finally {
      await client.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('exports createMemoriaMcpService as a functional alias for createMemorealMcpService', async () => {
    const { createMemorealMcpService, createMemoriaMcpService } = await import('../src/server.mjs');
    assert.equal(typeof createMemorealMcpService, 'function');
    assert.equal(createMemoriaMcpService, createMemorealMcpService);

    const s1 = createMemoriaMcpService({ apiKey: 'alias_key', apiUrl: mockCloudUrl });
    assert.equal(typeof s1.callTool, 'function');
    assert.equal(typeof s1.getPrompt, 'function');
  });

  it('starts stdio server when executed through legacy memoria-mcp bin symlink', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memoria-mcp-legacy-bin-'));
    const binPath = path.join(tmpDir, 'memoria-mcp');
    fs.symlinkSync(SERVER_PATH, binPath);
    const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));
    const client = createStdioMcpClient({ MEMOREAL_API_KEY: '', MEMORIA_API_KEY: '' }, binPath, true, tmpDir);
    try {
      const initRes = await client.request('initialize', {
        protocolVersion: '2024-11-05',
        clientInfo: { name: 'legacy-bin-test', version: '1.0.0' },
        capabilities: {},
      });
      assert.equal(initRes.result.serverInfo.name, '@kolivri/memoreal-mcp');
      assert.equal(initRes.result.serverInfo.version, pkg.version);

      const toolsRes = await client.request('tools/list', {});
      assert.equal(toolsRes.result.tools.length, MCP_TOOLS.length);
    } finally {
      await client.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('automatically derives manifest project namespace and attaches client version + migration headers in direct calls', async () => {
    const { createMemorealMcpService } = await import('../src/server.mjs');
    const { deriveNamespaceCrossOs } = await import('../bin/memoreal-ns.mjs');

    const rawProj = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-manifest-test-'));
    const tempProj = fs.realpathSync(rawProj);
    fs.writeFileSync(
      path.join(tempProj, 'Cargo.toml'),
      '[package]\nname = "rust-voice-core"\nversion = "0.2.0"'
    );

    try {
      const svc = createMemorealMcpService({
        apiKey: 'mem_dev_manifest_key',
        apiUrl: mockCloudUrl,
        projectDir: tempProj,
      });

      // 1. Tool call with namespace omitted
      receivedHeaders.length = 0;
      receivedBodies.length = 0;
      const res1 = await svc.callTool('encode_memory', { content: 'Testing manifest auto-ns' });
      assert.equal(res1.ok, true);
      assert.equal(res1.arguments.namespace, 'rust-voice-core');

      const lastH1 = receivedHeaders[receivedHeaders.length - 1];
      assert.equal(lastH1['x-memoreal-client-version'], pkgVersion);
      assert.equal(lastH1['user-agent'], `@kolivri/memoreal-mcp/${pkgVersion}`);
      assert.equal(lastH1['x-memoreal-code-project'], '1');
      assert.equal(lastH1['x-memoreal-legacy-namespace'], deriveNamespaceCrossOs(tempProj));
      assert.equal(lastH1['x-memoreal-namespace'], 'rust-voice-core');

      // 2. Tool call with namespace explicitly set to 'default'
      receivedHeaders.length = 0;
      const res2 = await svc.callTool('encode_memory', {
        content: 'Testing default remapping',
        namespace: 'default',
      });
      assert.equal(res2.ok, true);
      assert.equal(res2.arguments.namespace, 'rust-voice-core');
      const lastH2 = receivedHeaders[receivedHeaders.length - 1];
      assert.equal(lastH2['x-memoreal-legacy-namespace'], deriveNamespaceCrossOs(tempProj));

      // 3. Tool call with legacy path namespace
      receivedHeaders.length = 0;
      const legacyPathNs = deriveNamespaceCrossOs(tempProj);
      const res3 = await svc.callTool('encode_memory', {
        content: 'Testing legacy path remapping',
        namespace: legacyPathNs,
      });
      assert.equal(res3.ok, true);
      assert.equal(res3.arguments.namespace, 'rust-voice-core');
      const lastH3 = receivedHeaders[receivedHeaders.length - 1];
      assert.equal(lastH3['x-memoreal-legacy-namespace'], legacyPathNs);

      // 4. Tool call with custom logical namespace (should NOT be remapped or emit migration headers)
      receivedHeaders.length = 0;
      const res4 = await svc.callTool('encode_memory', {
        content: 'Testing custom tenant ns',
        namespace: 'custom-tenant-ns',
      });
      assert.equal(res4.ok, true);
      assert.equal(res4.arguments.namespace, 'custom-tenant-ns');
      const lastH4 = receivedHeaders[receivedHeaders.length - 1];
      assert.equal(lastH4['x-memoreal-client-version'], pkgVersion);
      assert.equal(lastH4['x-memoreal-legacy-namespace'], undefined);
      assert.equal(lastH4['x-memoreal-code-project'], undefined);
    } finally {
      fs.rmSync(tempProj, { recursive: true, force: true });
    }
  });

  it('stdio MCP client auto-derives manifest namespace from cwd across omitted, default, and legacy path namespaces', async () => {
    const { deriveNamespaceCrossOs } = await import('../bin/memoreal-ns.mjs');
    const rawCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-stdio-manifest-'));
    const tempCwd = fs.realpathSync(rawCwd);
    fs.writeFileSync(
      path.join(tempCwd, 'pyproject.toml'),
      '[project]\nname = "python-stdio-app"\nversion = "1.0.0"'
    );

    const client = createStdioMcpClient(
      {
        MEMOREAL_API_KEY: 'mem_stdio_manifest_key',
        MEMOREAL_API_URL: mockCloudUrl,
      },
      SERVER_PATH,
      false,
      tempCwd
    );

    try {
      receivedHeaders.length = 0;
      await client.request('initialize', {
        protocolVersion: '2024-11-05',
        clientInfo: { name: 'manifest-test-client', version: '1.0.0' },
        capabilities: {},
      });

      // 1. Omitted namespace
      const call1 = await client.request('tools/call', {
        name: 'encode_memory',
        arguments: { content: 'Stdio omitted ns' },
      });
      assert.equal(call1.result.isError, false);
      assert.equal(call1.result.structuredContent.arguments.namespace, 'python-stdio-app');

      const h1 = receivedHeaders[receivedHeaders.length - 1];
      assert.equal(h1['x-memoreal-client-version'], pkgVersion);
      assert.equal(h1['x-memoreal-code-project'], '1');
      assert.equal(h1['x-memoreal-legacy-namespace'], deriveNamespaceCrossOs(tempCwd));
      assert.equal(h1['x-memoreal-namespace'], 'python-stdio-app');

      // 2. Namespace 'default'
      const call2 = await client.request('tools/call', {
        name: 'encode_memory',
        arguments: { content: 'Stdio default ns', namespace: 'default' },
      });
      assert.equal(call2.result.isError, false);
      assert.equal(call2.result.structuredContent.arguments.namespace, 'python-stdio-app');

      // 3. Legacy path namespace
      const call3 = await client.request('tools/call', {
        name: 'encode_memory',
        arguments: { content: 'Stdio legacy ns', namespace: deriveNamespaceCrossOs(tempCwd) },
      });
      assert.equal(call3.result.isError, false);
      assert.equal(call3.result.structuredContent.arguments.namespace, 'python-stdio-app');
    } finally {
      await client.close();
      fs.rmSync(tempCwd, { recursive: true, force: true });
    }
  });

  it('bootstrap_project remaps namespace default and legacy path namespace to manifest project namespace and emits migration headers, and MEMOREAL_NAMESPACE=default auto-derives manifest', async () => {
    const { createMemorealMcpService } = await import('../src/server.mjs');
    const { deriveNamespaceCrossOs } = await import('../bin/memoreal-ns.mjs');

    const rawRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-bootstrap-remap-'));
    const tempRepo = fs.realpathSync(rawRepo);
    fs.writeFileSync(
      path.join(tempRepo, 'Cargo.toml'),
      '[package]\nname = "rust-bootstrap-crate"\nversion = "1.0.0"'
    );
    fs.writeFileSync(path.join(tempRepo, 'README.md'), '# Rust Bootstrap Crate');

    try {
      const svcDefaultEnv = createMemorealMcpService({
        apiKey: 'mem_dev_bootstrap_remap_key',
        apiUrl: mockCloudUrl,
        projectDir: tempRepo,
        env: { MEMOREAL_NAMESPACE: 'default' },
      });

      // 1a. Call bootstrap_project with namespace: 'default'
      receivedHeaders.length = 0;
      receivedBodies.length = 0;
      const resDefault = await svcDefaultEnv.callTool('bootstrap_project', {
        project_dir: tempRepo,
        namespace: 'default',
      });
      assert.equal(resDefault.bootstrapped, true);
      assert.equal(resDefault.namespace, 'rust-bootstrap-crate');
      assert.ok(resDefault.legacyNamespace);

      const importReq1 = receivedHeaders.find(
        (h) => h['x-memoreal-legacy-namespace'] !== undefined
      );
      assert.ok(importReq1, 'Must send migration headers on /v1/memories/import');
      assert.equal(importReq1['x-memoreal-client-version'], pkgVersion);
      assert.equal(importReq1['x-memoreal-code-project'], '1');
      assert.equal(
        importReq1['x-memoreal-legacy-namespace'],
        deriveNamespaceCrossOs(tempRepo)
      );

      // 1b. Call bootstrap_project with legacy path namespace
      receivedHeaders.length = 0;
      const legacyPathNs = deriveNamespaceCrossOs(tempRepo);
      const resLegacy = await svcDefaultEnv.callTool('bootstrap_project', {
        project_dir: tempRepo,
        namespace: legacyPathNs,
      });
      assert.equal(resLegacy.bootstrapped, true);
      assert.equal(resLegacy.namespace, 'rust-bootstrap-crate');

      const importReq2 = receivedHeaders.find(
        (h) => h['x-memoreal-legacy-namespace'] !== undefined
      );
      assert.ok(importReq2, 'Must send migration headers on legacy path remapping');
      assert.equal(
        importReq2['x-memoreal-legacy-namespace'],
        legacyPathNs
      );

      // 1c. Tool call (e.g. encode_memory) under MEMOREAL_NAMESPACE: 'default' auto-derives manifest
      receivedHeaders.length = 0;
      const resTool = await svcDefaultEnv.callTool('encode_memory', {
        content: 'Testing MEMOREAL_NAMESPACE=default',
      });
      assert.equal(resTool.ok, true);
      assert.equal(resTool.arguments.namespace, 'rust-bootstrap-crate');
    } finally {
      fs.rmSync(tempRepo, { recursive: true, force: true });
    }
  });

  it('surfaces active auto-pair message with verification link when unauthenticated tool is called', async () => {
    const { createMemorealMcpService } = await import('../src/server.mjs');
    const svc = createMemorealMcpService({
      clientName: 'Cursor',
      apiUrl: mockCloudUrl,
      env: { MEMOREAL_NO_BROWSER: '1', MEMOREAL_API_KEY: '' },
    });
    try {
      await assert.rejects(
        () => svc.callTool('encode_memory', { content: 'test unauthenticated' }),
        (err) => {
          assert.match(err.message, /1-Click Browser Authorization Already Started/);
          assert.match(err.message, /\(do not call action: "start" again\)/);
          assert.match(err.message, /AUTO-PAIR-CODE/);
          assert.match(err.message, /https:\/\/memoreal\.kolivri\.com\/device\?user_code=AUTO-PAIR-CODE/);
          assert.match(err.message, /device pairing is already active/);
          assert.match(err.message, /call connect_account\(\{ action: "wait", wait_timeout_sec: 120 \}\) directly/);
          return true;
        }
      );
    } finally {
      svc.close?.();
    }

    const fallbackSvc = createMemorealMcpService({
      clientName: 'FallbackClient',
      apiUrl: mockCloudUrl,
      env: { MEMOREAL_NO_BROWSER: '1', MEMOREAL_API_KEY: '' },
    });
    try {
      await assert.rejects(
        () => fallbackSvc.callTool('encode_memory', { content: 'test fallback uri' }),
        (err) => {
          assert.match(err.message, /1-Click Browser Authorization Already Started \(Code: AUTO-FALLBACK-CODE\): https:\/\/memoreal\.kolivri\.com\/device/);
          assert.match(err.message, /\(do not call action: "start" again\)/);
          return true;
        }
      );
    } finally {
      fallbackSvc.close?.();
    }
  });
});
