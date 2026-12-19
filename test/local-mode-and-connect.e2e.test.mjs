import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import cp from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

import {
  normalizeApiUrl,
  isLocalLoopbackUrl,
  isLocalOnlyMode,
  resolveEffectiveApiUrl,
  configureDetectedIdes,
  POLITE_ONBOARDING_ACTION,
} from '../src/config-store.mjs';

import {
  fetchSessionStartContext,
  ONBOARDING_WIZARD_PROMPT,
} from '../opencode/memoreal-hooks.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PKG_ROOT = path.resolve(__dirname, '..');
const SERVER_PATH = path.join(PKG_ROOT, 'src', 'server.mjs');

// The flagged SessionStart executions below run with cwd: PKG_ROOT, and the credential
// gate passes unconditionally (config.env MEMOREAL_LOCAL_ONLY="1"), so without a marker
// at the repo root the spawn guard fires a detached full-repo encode on every machine.
const REPO_MEMOREAL_DIR = path.join(PKG_ROOT, '.memoreal');
const REPO_SYNC_MARKER = path.join(REPO_MEMOREAL_DIR, 'sync-state.json');

function seedRepoSyncMarker() {
  const dirCreated = !fs.existsSync(REPO_MEMOREAL_DIR);
  const markerExisted = fs.existsSync(REPO_SYNC_MARKER);
  if (!markerExisted) {
    fs.mkdirSync(REPO_MEMOREAL_DIR, { recursive: true });
    fs.writeFileSync(REPO_SYNC_MARKER, JSON.stringify({ files: {} }), 'utf8');
  }
  return { dirCreated, markerExisted };
}

function restoreRepoSyncMarker(state) {
  if (!state || state.markerExisted) return;
  try {
    fs.rmSync(REPO_SYNC_MARKER, { force: true });
  } catch {}
  if (state.dirCreated) {
    try {
      fs.rmdirSync(REPO_MEMOREAL_DIR);
    } catch {}
  }
}

function createStdioMcpClient(envOverrides = {}, cwdOverride = PKG_ROOT) {
  const child = cp.spawn(process.execPath, [SERVER_PATH], {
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
  let stderrOutput = '';

  child.stderr.on('data', (d) => {
    stderrOutput += d.toString();
  });

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const msg = JSON.parse(trimmed);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve } = pending.get(msg.id);
        pending.delete(msg.id);
        resolve(msg);
      }
    } catch {
      // Ignore unparseable lines
    }
  });

  let nextId = 1;

  function request(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(
          new Error(
            `Timeout waiting for JSON-RPC response to ${method} (id=${id}). Stderr: ${stderrOutput}`
          )
        );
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
        try {
          child.kill('SIGTERM');
        } catch {}
        resolve();
      }, 500);
    });
  }

  return { request, close, child, getStderr: () => stderrOutput };
}

describe('End-to-End Local-Only Engine Mode, Non-Clobbering Setup & Connect Suite', () => {
  it('E2E 1 — Local-Only Rust Engine Mode (MEMOREAL_LOCAL_ONLY=1, Zero API Key, Zero Sign-In Prompt)', async () => {
    const localRequests = [];

    const localServer = http.createServer((req, res) => {
      let rawBody = '';
      req.on('data', (chunk) => {
        rawBody += chunk;
      });
      req.on('end', () => {
        let body = {};
        try {
          if (rawBody) body = JSON.parse(rawBody);
        } catch {}

        localRequests.push({
          url: req.url,
          method: req.method,
          headers: req.headers,
          body,
        });

        const urlPath = req.url || '';

        if (urlPath === '/v1/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok', local: true, memory_count: 5 }));
          return;
        }

        if (urlPath === '/v1/memories/context') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, context: 'Local memory context loaded.' }));
          return;
        }

        if (urlPath === '/v1/mcp') {
          const toolName = body?.params?.arguments?.name || body?.params?.name;
          let toolData = { ok: true, local: true };
          if (toolName === 'encode_memory') {
            toolData = { id: 'local_mem_1', ok: true };
          } else if (toolName === 'recall_memories') {
            toolData = { memories: [{ id: 'local_mem_1', content: 'test local memory' }] };
          } else if (toolName === 'build_context') {
            toolData = { context: 'Local context summary', token_count: 50 };
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: body.id || null,
              result: {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify(toolData),
                  },
                ],
              },
            })
          );
          return;
        }

        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Not found: ${urlPath}` }));
      });
    });

    await new Promise((resolve) => localServer.listen(0, '127.0.0.1', resolve));
    const localPort = localServer.address().port;
    const localUrl = `http://127.0.0.1:${localPort}`;

    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-local-e2e-'));
    const repoMarkerState = seedRepoSyncMarker();
    try {
      // Pre-create .cursor and .claude directories so .cursor/mcp.json and .claude/settings.json are provisioned
      fs.mkdirSync(path.join(tempHome, '.cursor'), { recursive: true });
      fs.writeFileSync(path.join(tempHome, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: {} }, null, 2));
      fs.mkdirSync(path.join(tempHome, '.claude'), { recursive: true });
      fs.writeFileSync(path.join(tempHome, '.claude', 'settings.json'), JSON.stringify({ hooks: {} }, null, 2));

      // 1. Run bash install.sh --local
      const install1 = cp.spawnSync('bash', [path.join(PKG_ROOT, 'install.sh'), '--local'], {
        cwd: PKG_ROOT,
        env: {
          ...process.env,
          HOME: tempHome,
          USERPROFILE: tempHome,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_URL: localUrl,
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
      });
      assert.equal(install1.status, 0, `install.sh --local failed: ${install1.stderr}\n${install1.stdout}`);

      // 2. Verify .memoreal/config.env and .memoria/config.env contain MEMOREAL_LOCAL_ONLY="1"
      const memorealEnvPath = path.join(tempHome, '.memoreal', 'config.env');
      const memoriaEnvPath = path.join(tempHome, '.memoria', 'config.env');
      assert.ok(fs.existsSync(memorealEnvPath), 'memoreal config.env must exist');
      assert.ok(fs.existsSync(memoriaEnvPath), 'memoria config.env must exist');

      const memorealConfig = fs.readFileSync(memorealEnvPath, 'utf8');
      const memoriaConfig = fs.readFileSync(memoriaEnvPath, 'utf8');
      assert.ok(memorealConfig.includes('MEMOREAL_LOCAL_ONLY="1"'), 'memoreal config must contain MEMOREAL_LOCAL_ONLY="1"');
      assert.ok(memoriaConfig.includes('MEMOREAL_LOCAL_ONLY="1"'), 'memoria config must contain MEMOREAL_LOCAL_ONLY="1"');

      // 3. Verify .config/opencode/opencode.json and .cursor/mcp.json point to localUrl/v1/mcp with zero Authorization header
      const opencodeJsonPath = path.join(tempHome, '.config', 'opencode', 'opencode.json');
      assert.ok(fs.existsSync(opencodeJsonPath), '.config/opencode/opencode.json must exist');
      const opencodeJson = JSON.parse(fs.readFileSync(opencodeJsonPath, 'utf8'));
      assert.equal(opencodeJson.mcp.memoreal.url, `${localUrl}/v1/mcp`);
      assert.equal(opencodeJson.mcp.memoreal.headers?.Authorization, undefined);

      const cursorJsonPath = path.join(tempHome, '.cursor', 'mcp.json');
      assert.ok(fs.existsSync(cursorJsonPath), '.cursor/mcp.json must exist');
      const cursorJson = JSON.parse(fs.readFileSync(cursorJsonPath, 'utf8'));
      assert.equal(cursorJson.mcpServers.memoreal.url, `${localUrl}/v1/mcp`);
      assert.equal(cursorJson.mcpServers.memoreal.headers?.Authorization, undefined);

      // 4. Re-run bash install.sh (without --local and without --cloud) on the same HOME
      const install2 = cp.spawnSync('bash', [path.join(PKG_ROOT, 'install.sh')], {
        cwd: PKG_ROOT,
        env: {
          ...process.env,
          HOME: tempHome,
          USERPROFILE: tempHome,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
      });
      assert.equal(install2.status, 0, `install.sh re-run failed: ${install2.stderr}\n${install2.stdout}`);

      // Verify MEMOREAL_LOCAL_ONLY="1" and http://127.0.0.1:<port>/v1/mcp are PRESERVED and NOT overwritten!
      const memorealConfig2 = fs.readFileSync(memorealEnvPath, 'utf8');
      assert.ok(memorealConfig2.includes('MEMOREAL_LOCAL_ONLY="1"'), 'MEMOREAL_LOCAL_ONLY must be preserved after re-run');
      const opencodeJson2 = JSON.parse(fs.readFileSync(opencodeJsonPath, 'utf8'));
      assert.equal(opencodeJson2.mcp.memoreal.url, `${localUrl}/v1/mcp`, 'local url must be preserved in opencode.json');
      const cursorJson2 = JSON.parse(fs.readFileSync(cursorJsonPath, 'utf8'));
      assert.equal(cursorJson2.mcpServers.memoreal.url, `${localUrl}/v1/mcp`, 'local url must be preserved in cursor mcp.json');

      // 5. Spawn node src/server.mjs over stdio with MEMOREAL_HOME=<tempHome> (and empty MEMOREAL_API_KEY)
      const client = createStdioMcpClient({
        MEMOREAL_HOME: tempHome,
        MEMOREAL_API_KEY: '',
        MEMORIA_API_KEY: '',
        MEMOREAL_KEY: '',
        MEMORIA_KEY: '',
        MEMOREAL_NO_BROWSER: '1',
      });

      try {
        const initRes = await client.request('initialize', {
          protocolVersion: '2024-11-05',
          clientInfo: { name: 'OpenCode', version: '2.0.0' },
        });
        assert.equal(initRes.result.serverInfo.name, '@kolivri/memoreal-mcp');

        const toolsRes = await client.request('tools/list', {});
        assert.equal(toolsRes.result.tools.length, 32);

        const statusRes = await client.request('tools/call', {
          name: 'connect_account',
          arguments: { action: 'status' },
        });
        assert.equal(statusRes.result.isError, false);
        const statusData = JSON.parse(statusRes.result.content[0].text);
        assert.equal(statusData.status, 'already_connected');
        assert.equal(statusData.local_only, true);

        const encodeRes = await client.request('tools/call', {
          name: 'encode_memory',
          arguments: { content: 'Local engine memory' },
        });
        assert.equal(encodeRes.result.isError, false);

        const recallRes = await client.request('tools/call', {
          name: 'recall_memories',
          arguments: { query: 'engine' },
        });
        assert.equal(recallRes.result.isError, false);

        const buildCtxRes = await client.request('tools/call', {
          name: 'build_context',
          arguments: { query: 'engine', token_budget: 1024 },
        });
        assert.equal(buildCtxRes.result.isError, false);
      } finally {
        await client.close();
      }

      // Assert that all requests to localServer had ZERO Authorization header
      assert.ok(localRequests.length >= 3, 'Must have received requests at local server');
      for (const req of localRequests) {
        assert.equal(
          req.headers.authorization,
          undefined,
          `Request to ${req.url} must NOT carry Authorization header in local-only mode`
        );
      }

      // 6. Execute fetchSessionStartContext and node bin/memoreal-hook.mjs SessionStart
      const hookContext = await fetchSessionStartContext(PKG_ROOT, tempHome);
      assert.ok(hookContext.includes('[memoreal-session-start]'));
      assert.ok(!hookContext.includes('Memoreal Cloud is not yet connected'));
      assert.ok(!hookContext.includes(ONBOARDING_WIZARD_PROMPT));

      const hookProc = cp.spawnSync(
        process.execPath,
        [path.join(PKG_ROOT, 'bin', 'memoreal-hook.mjs'), 'SessionStart'],
        {
          cwd: PKG_ROOT,
          env: {
            ...process.env,
            MEMOREAL_HOME: tempHome,
            USERPROFILE: tempHome,
            HOME: tempHome,
            MEMOREAL_API_KEY: '',
            MEMORIA_API_KEY: '',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
          encoding: 'utf8',
        }
      );
      assert.equal(hookProc.status, 0);
      assert.ok(!hookProc.stdout.includes('Memoreal Cloud is not yet connected'));
      assert.ok(!hookProc.stdout.includes('Polite Onboarding Action'));

      // 7. Verify installed ~/.claude/settings.json hooks work keylessly against local 127.0.0.1:<port>
      const claudeSettingsPath = path.join(tempHome, '.claude', 'settings.json');
      const claudeSettings = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8'));

      const sessionStartHookCmd = claudeSettings?.hooks?.SessionStart?.[0]?.hooks?.[0]?.command;
      assert.ok(sessionStartHookCmd, 'SessionStart hook command must be present in settings.json');

      const claudeStartProc = await new Promise((resolve, reject) => {
        const child = cp.spawn('bash', ['-c', sessionStartHookCmd], {
          cwd: PKG_ROOT,
          env: {
            ...process.env,
            HOME: tempHome,
            USERPROFILE: tempHome,
            MEMOREAL_HOME: tempHome,
            MEMOREAL_API_URL: localUrl,
            MEMOREAL_API_KEY: '',
            MEMORIA_API_KEY: '',
          },
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (d) => { stdout += d.toString(); });
        child.stderr.on('data', (d) => { stderr += d.toString(); });
        child.stdin.end();
        child.on('error', reject);
        child.on('close', (status, signal) => {
          resolve({ status, signal, stdout, stderr });
        });
      });
      assert.equal(claudeStartProc.status, 0, `claudeStartProc failed: ${claudeStartProc.stderr}`);
      assert.ok(!claudeStartProc.stdout.includes('[memoreal-setup-wizard]'));
      assert.ok(!claudeStartProc.stdout.includes('Memoreal Cloud is not yet connected'));

      const postToolWriteGroup = claudeSettings?.hooks?.PostToolUse?.find((g) => g.matcher === 'Write');
      const postToolWriteCmd = postToolWriteGroup?.hooks?.[0]?.command;
      assert.ok(postToolWriteCmd, 'PostToolUse Write hook command must be present in settings.json');

      const claudeWriteProc = await new Promise((resolve, reject) => {
        const child = cp.spawn('bash', ['-c', postToolWriteCmd], {
          cwd: PKG_ROOT,
          env: {
            ...process.env,
            HOME: tempHome,
            USERPROFILE: tempHome,
            MEMOREAL_HOME: tempHome,
            MEMOREAL_API_URL: localUrl,
            MEMOREAL_API_KEY: '',
            MEMORIA_API_KEY: '',
          },
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (d) => { stdout += d.toString(); });
        child.stderr.on('data', (d) => { stderr += d.toString(); });
        child.stdin.write(JSON.stringify({ tool_input: { file_path: 'src/demo.js' } }));
        child.stdin.end();
        child.on('error', reject);
        child.on('close', (status, signal) => {
          resolve({ status, signal, stdout, stderr });
        });
      });
      assert.equal(claudeWriteProc.status, 0, `claudeWriteProc failed: ${claudeWriteProc.stderr}`);
      assert.ok(claudeWriteProc.stdout.includes('[memoreal-encode-code]'));
      assert.ok(!claudeWriteProc.stdout.includes('[memoreal-setup-wizard]'));
      assert.ok(!claudeWriteProc.stdout.includes('Memoreal Cloud is not yet connected'));
    } finally {
      restoreRepoSyncMarker(repoMarkerState);
      await new Promise((resolve) => localServer.close(resolve));
      fs.rmSync(tempHome, { recursive: true, force: true });
    }
  });

  it('E2E 1b — MEMOREAL_API_URL with trailing /v1/mcp writes clean single /v1/mcp in install.sh --local', async () => {
    const dummyServer = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
    });
    await new Promise((resolve) => dummyServer.listen(0, '127.0.0.1', resolve));
    const dummyPort = dummyServer.address().port;
    const dummyUrl = `http://127.0.0.1:${dummyPort}`;

    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-local-trailing-'));
    try {
      fs.mkdirSync(path.join(tempHome, '.cursor'), { recursive: true });
      fs.writeFileSync(path.join(tempHome, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: {} }, null, 2));

      const res = cp.spawnSync('bash', [path.join(PKG_ROOT, 'install.sh'), '--local'], {
        cwd: PKG_ROOT,
        env: {
          ...process.env,
          HOME: tempHome,
          USERPROFILE: tempHome,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_URL: `${dummyUrl}/v1/mcp`,
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
      });
      assert.equal(res.status, 0);

      const memorealEnv = fs.readFileSync(path.join(tempHome, '.memoreal', 'config.env'), 'utf8');
      assert.ok(memorealEnv.includes(`MEMOREAL_URL="${dummyUrl}/v1/mcp"`));
      assert.ok(memorealEnv.includes(`MEMOREAL_API_URL="${dummyUrl}"`));
      assert.equal(memorealEnv.includes('/v1/mcp/v1/mcp'), false);

      const cursorMcp = JSON.parse(fs.readFileSync(path.join(tempHome, '.cursor', 'mcp.json'), 'utf8'));
      assert.equal(cursorMcp.mcpServers.memoreal.url, `${dummyUrl}/v1/mcp`);
      assert.equal(cursorMcp.mcpServers.memoreal.url.includes('/v1/mcp/v1/mcp'), false);

      const opencodeMcp = JSON.parse(
        fs.readFileSync(path.join(tempHome, '.config', 'opencode', 'opencode.json'), 'utf8')
      );
      assert.equal(opencodeMcp.mcp.memoreal.url, `${dummyUrl}/v1/mcp`);
      assert.equal(opencodeMcp.mcp.memoreal.url.includes('/v1/mcp/v1/mcp'), false);
    } finally {
      await new Promise((resolve) => dummyServer.close(resolve));
      fs.rmSync(tempHome, { recursive: true, force: true });
    }
  });

  it('E2E 2 — Cloud Unauthenticated -> 3-Click /connect Device Pairing -> Zero-Restart Hot Reload', async () => {
    let cloudPollCount = 0;
    const cloudRequests = [];
    const pairedKey = 'mem_dev_paired_cloud_e2e_key_999';

    const cloudServer = http.createServer((req, res) => {
      let rawBody = '';
      req.on('data', (chunk) => {
        rawBody += chunk;
      });
      req.on('end', () => {
        let body = {};
        try {
          if (rawBody) body = JSON.parse(rawBody);
        } catch {}

        cloudRequests.push({
          url: req.url,
          method: req.method,
          headers: req.headers,
          body,
        });

        const urlPath = req.url || '';

        if (urlPath === '/v1/auth/device/start') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              device_code: 'dev_cloud_code_123',
              user_code: 'USER-7890',
              verification_uri: `${cloudUrl}/connect`,
              verification_uri_complete: `${cloudUrl}/connect?code=USER-7890`,
              expires_in: 300,
              interval: 0.05,
            })
          );
          return;
        }

        if (urlPath === '/v1/auth/device/poll') {
          cloudPollCount++;
          if (cloudPollCount <= 1) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ status: 'pending' }));
          } else {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                status: 'approved',
                api_key: pairedKey,
                workspace: { name: 'Acme Cloud E2E' },
              })
            );
          }
          return;
        }

        if (urlPath === '/v1/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok' }));
          return;
        }

        if (urlPath === '/v1/mcp') {
          if (body?.method === 'ping') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: {} }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: body.id || null,
              result: {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({ ok: true, id: 'cloud_mem_1' }),
                  },
                ],
              },
            })
          );
          return;
        }

        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Not found: ${urlPath}` }));
      });
    });

    await new Promise((resolve) => cloudServer.listen(0, '127.0.0.1', resolve));
    const cloudPort = cloudServer.address().port;
    const cloudUrl = `http://127.0.0.1:${cloudPort}`;

    const tempHomeCloud = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-cloud-e2e-'));
    try {
      const client = createStdioMcpClient({
        MEMOREAL_HOME: tempHomeCloud,
        MEMOREAL_API_URL: cloudUrl,
        MEMOREAL_NO_BROWSER: '1',
        MEMOREAL_LOCAL_ONLY: '',
        MEMORIA_LOCAL_ONLY: '',
        MEMOREAL_API_KEY: '',
        MEMORIA_API_KEY: '',
      });

      try {
        await client.request('initialize', {
          protocolVersion: '2024-11-05',
          clientInfo: { name: 'OpenCode', version: '2.0.0' },
        });

        // 1. Unauthenticated encode_memory fails with isError: true and Polite Onboarding Action
        const unauthRes = await client.request('tools/call', {
          name: 'encode_memory',
          arguments: { content: 'Unauth memory attempt' },
        });
        assert.equal(unauthRes.result.isError, true);
        const errText = unauthRes.result.content[0].text;
        assert.ok(errText.includes('Polite Onboarding Action'));
        assert.ok(errText.includes('Missing Memoreal API key'));

        // 2. connect_account({ action: 'start' }) initiates device pairing
        const startRes = await client.request('tools/call', {
          name: 'connect_account',
          arguments: { action: 'start' },
        });
        assert.equal(startRes.result.isError, false);
        const startData = JSON.parse(startRes.result.content[0].text);
        assert.equal(startData.status, 'waiting_for_browser');
        assert.equal(startData.user_code, 'USER-7890');

        // 3. Background poll transitions connect_account({ action: 'status' }) to status: 'connected'
        let connectedData = null;
        for (let i = 0; i < 30; i++) {
          await new Promise((r) => setTimeout(r, 60));
          const statusRes = await client.request('tools/call', {
            name: 'connect_account',
            arguments: { action: 'status' },
          });
          const parsed = JSON.parse(statusRes.result.content[0].text);
          if (parsed.status === 'connected') {
            connectedData = parsed;
            break;
          }
        }
        assert.ok(connectedData, 'Must transition to connected');
        assert.equal(connectedData.status, 'connected');

        // 4. Verifies 0600 config.env saved
        const cfgPath = path.join(tempHomeCloud, '.memoreal', 'config.env');
        assert.ok(fs.existsSync(cfgPath));
        if (process.platform !== 'win32') {
          assert.equal(fs.statSync(cfgPath).mode & 0o777, 0o600);
        }

        // 5. In the SAME stdio process (zero restart!), call encode_memory with Authorization: Bearer <pairedKey>
        const authEncodeRes = await client.request('tools/call', {
          name: 'encode_memory',
          arguments: { content: 'Now authenticated memory' },
        });
        assert.equal(authEncodeRes.result.isError, false);

        // Verify the cloud server received Authorization header
        const mcpCalls = cloudRequests.filter((r) => r.url === '/v1/mcp' && r.body?.method === 'tools/call');
        assert.ok(mcpCalls.length >= 1);
        const lastCall = mcpCalls[mcpCalls.length - 1];
        assert.equal(lastCall.headers.authorization, `Bearer ${pairedKey}`);
      } finally {
        await client.close();
      }
    } finally {
      await new Promise((resolve) => cloudServer.close(resolve));
      fs.rmSync(tempHomeCloud, { recursive: true, force: true });
    }
  });

  it('E2E 3 — Non-Clobbering Local memoria Preservation During Cloud memoreal Setup', async () => {
    const cloudMock = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
    });
    await new Promise((resolve) => cloudMock.listen(0, '127.0.0.1', resolve));
    const cloudPort = cloudMock.address().port;
    const cloudUrl = `http://127.0.0.1:${cloudPort}`;

    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-preserve-e2e-'));
    try {
      const opencodeDir = path.join(tempHome, '.config', 'opencode');
      fs.mkdirSync(opencodeDir, { recursive: true });
      const opencodeJsonPath = path.join(opencodeDir, 'opencode.json');
      fs.writeFileSync(
        opencodeJsonPath,
        JSON.stringify(
          {
            $schema: 'https://opencode.ai/config.json',
            mcp: {
              memoria: {
                type: 'remote',
                url: 'http://localhost:3000/v1/mcp',
                enabled: true,
              },
            },
          },
          null,
          2
        )
      );

      const cursorDir = path.join(tempHome, '.cursor');
      fs.mkdirSync(cursorDir, { recursive: true });
      const cursorJsonPath = path.join(cursorDir, 'mcp.json');
      fs.writeFileSync(
        cursorJsonPath,
        JSON.stringify(
          {
            mcpServers: {
              memoria: {
                type: 'http',
                url: 'http://localhost:3000/v1/mcp',
              },
            },
          },
          null,
          2
        )
      );

      // Verify configureDetectedIdes preserves local memoria entry
      configureDetectedIdes({
        apiKey: 'mem_dev_cloud_123',
        apiUrl: 'https://mcp.memoreal.kolivri.com',
        homeDir: tempHome,
      });

      const updatedOpencode = JSON.parse(fs.readFileSync(opencodeJsonPath, 'utf8'));
      assert.equal(updatedOpencode.mcp.memoreal.url, 'https://mcp.memoreal.kolivri.com/v1/mcp');
      assert.deepEqual(updatedOpencode.mcp.memoreal.headers, {
        Authorization: 'Bearer mem_dev_cloud_123',
      });
      assert.equal(
        updatedOpencode.mcp.memoria.url,
        'http://localhost:3000/v1/mcp',
        'Existing local memoria entry in opencode.json must be preserved untouched'
      );

      const updatedCursor = JSON.parse(fs.readFileSync(cursorJsonPath, 'utf8'));
      assert.equal(updatedCursor.mcpServers.memoreal.url, 'https://mcp.memoreal.kolivri.com/v1/mcp');
      assert.deepEqual(updatedCursor.mcpServers.memoreal.headers, {
        Authorization: 'Bearer mem_dev_cloud_123',
      });
      assert.equal(
        updatedCursor.mcpServers.memoria.url,
        'http://localhost:3000/v1/mcp',
        'Existing local memoria entry in cursor mcp.json must be preserved untouched'
      );

      // Also verify MEMOREAL_API_KEY=mem_dev_cloud_123 bash install.sh preserves local memoria
      const installRes = cp.spawnSync('bash', [path.join(PKG_ROOT, 'install.sh')], {
        cwd: PKG_ROOT,
        env: {
          ...process.env,
          HOME: tempHome,
          USERPROFILE: tempHome,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_URL: cloudUrl,
          MEMOREAL_URL: `${cloudUrl}/v1/mcp`,
          MEMOREAL_API_KEY: 'mem_dev_cloud_123',
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
      });
      assert.equal(installRes.status, 0);

      const opencodeAfterInstall = JSON.parse(fs.readFileSync(opencodeJsonPath, 'utf8'));
      assert.ok(
        opencodeAfterInstall.mcp.memoreal.url.includes(`${cloudPort}/v1/mcp`) ||
          opencodeAfterInstall.mcp.memoreal.url.includes('memoreal.kolivri.com')
      );
      assert.equal(
        opencodeAfterInstall.mcp.memoria.url,
        'http://localhost:3000/v1/mcp',
        'memoria in opencode.json must survive install.sh'
      );

      const cursorAfterInstall = JSON.parse(fs.readFileSync(cursorJsonPath, 'utf8'));
      assert.ok(
        cursorAfterInstall.mcpServers.memoreal.url.includes(`${cloudPort}/v1/mcp`) ||
          cursorAfterInstall.mcpServers.memoreal.url.includes('memoreal.kolivri.com')
      );
      assert.equal(
        cursorAfterInstall.mcpServers.memoria.url,
        'http://localhost:3000/v1/mcp',
        'memoria in cursor mcp.json must survive install.sh'
      );
    } finally {
      await new Promise((resolve) => cloudMock.close(resolve));
      fs.rmSync(tempHome, { recursive: true, force: true });
    }
  });

  it('E2E 4 — mcp.memoreal.kolivri.com URL Normalization Across /v1/mcp, /mcp, and Root', () => {
    const rawVariants = [
      'https://mcp.memoreal.kolivri.com',
      'https://mcp.memoreal.kolivri.com/',
      'https://mcp.memoreal.kolivri.com/mcp',
      'https://mcp.memoreal.kolivri.com/mcp/',
      'https://mcp.memoreal.kolivri.com/v1/mcp',
      'https://mcp.memoreal.kolivri.com/v1/mcp/',
      'https://memoreal.kolivri.com/v1/mcp',
      'https://memoreal.kolivri.com/mcp',
    ];

    for (const raw of rawVariants) {
      const normalized = normalizeApiUrl(raw);
      assert.ok(!normalized.endsWith('/mcp'), `Normalized URL should not end with /mcp: ${normalized}`);
      assert.ok(!normalized.endsWith('/v1/mcp'), `Normalized URL should not end with /v1/mcp: ${normalized}`);
      assert.ok(!normalized.endsWith('/'), `Normalized URL should not end with slash: ${normalized}`);
    }

    assert.equal(normalizeApiUrl('https://mcp.memoreal.kolivri.com'), 'https://mcp.memoreal.kolivri.com');
    assert.equal(normalizeApiUrl('https://mcp.memoreal.kolivri.com/mcp'), 'https://mcp.memoreal.kolivri.com');
    assert.equal(normalizeApiUrl('https://mcp.memoreal.kolivri.com/v1/mcp'), 'https://mcp.memoreal.kolivri.com');

    // Test configureDetectedIdes with all variants: none should result in double /v1/mcp
    const testVariants = [
      'https://mcp.memoreal.kolivri.com',
      'https://mcp.memoreal.kolivri.com/mcp',
      'https://mcp.memoreal.kolivri.com/v1/mcp',
    ];

    for (const testUrl of testVariants) {
      const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-norm-e2e-'));
      try {
        const cursorDir = path.join(tempHome, '.cursor');
        fs.mkdirSync(cursorDir, { recursive: true });
        fs.writeFileSync(path.join(cursorDir, 'mcp.json'), JSON.stringify({ mcpServers: {} }));

        configureDetectedIdes({
          apiKey: 'mem_dev_norm_test_key',
          apiUrl: testUrl,
          homeDir: tempHome,
          preferredTool: 'cursor',
        });

        const cursorConfig = JSON.parse(fs.readFileSync(path.join(cursorDir, 'mcp.json'), 'utf8'));
        assert.equal(
          cursorConfig.mcpServers.memoreal.url,
          'https://mcp.memoreal.kolivri.com/v1/mcp',
          `URL for input ${testUrl} must normalize to clean /v1/mcp endpoint`
        );
        assert.equal(
          cursorConfig.mcpServers.memoreal.url.includes('/v1/mcp/v1/mcp'),
          false,
          'Must never contain double /v1/mcp/v1/mcp'
        );
        assert.equal(
          cursorConfig.mcpServers.memoreal.url.includes('/mcp/v1/mcp'),
          false,
          'Must never contain /mcp/v1/mcp'
        );
      } finally {
        fs.rmSync(tempHome, { recursive: true, force: true });
      }
    }
  });

  it('E2E 5 — MEMOREAL_LOCAL_ONLY=0 in env overrides MEMOREAL_LOCAL_ONLY="1" in config.env', async () => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-override-e2e-'));
    try {
      const memorealDir = path.join(tempHome, '.memoreal');
      fs.mkdirSync(memorealDir, { recursive: true });
      fs.writeFileSync(
        path.join(memorealDir, 'config.env'),
        'MEMOREAL_LOCAL_ONLY="1"\n'
      );

      // 1. Without env override, localOnly is true
      assert.equal(isLocalOnlyMode({ homeDir: tempHome }), true);
      assert.equal(resolveEffectiveApiUrl('', { homeDir: tempHome }), 'http://127.0.0.1:3000');

      // 2. With MEMOREAL_LOCAL_ONLY=0 or MEMORIA_LOCAL_ONLY=0 in env, overrides to false
      assert.equal(isLocalOnlyMode({ homeDir: tempHome, env: { MEMOREAL_LOCAL_ONLY: '0' } }), false);
      assert.equal(isLocalOnlyMode({ homeDir: tempHome, env: { MEMORIA_LOCAL_ONLY: '0' } }), false);
      assert.equal(isLocalOnlyMode({ homeDir: tempHome, env: { MEMOREAL_LOCAL_ONLY: 'false' } }), false);
      assert.equal(isLocalOnlyMode({ homeDir: tempHome, env: { MEMORIA_LOCAL_ONLY: 'false' } }), false);

      assert.equal(
        resolveEffectiveApiUrl('', { homeDir: tempHome, env: { MEMOREAL_LOCAL_ONLY: '0' } }),
        'https://memoreal.kolivri.com'
      );

      // 3. Stdio server with MEMOREAL_LOCAL_ONLY=0 does NOT consider itself local_only
      const client = createStdioMcpClient({
        MEMOREAL_HOME: tempHome,
        MEMOREAL_LOCAL_ONLY: '0',
        MEMORIA_LOCAL_ONLY: '0',
        MEMOREAL_API_KEY: '',
        MEMORIA_API_KEY: '',
        MEMOREAL_NO_BROWSER: '1',
      });

      try {
        await client.request('initialize', {
          protocolVersion: '2024-11-05',
          clientInfo: { name: 'OpenCode', version: '2.0.0' },
        });

        const statusRes = await client.request('tools/call', {
          name: 'connect_account',
          arguments: { action: 'status' },
        });
        const statusData = JSON.parse(statusRes.result.content[0].text);
        assert.equal(statusData.status, 'not_started');
        assert.equal(statusData.local_only, undefined);

        const encodeRes = await client.request('tools/call', {
          name: 'encode_memory',
          arguments: { content: 'Should fail with unauthenticated error' },
        });
        assert.equal(encodeRes.result.isError, true);
        const errText = encodeRes.result.content[0].text;
        assert.ok(errText.includes('Missing Memoreal API key'));
      } finally {
        await client.close();
      }
    } finally {
      fs.rmSync(tempHome, { recursive: true, force: true });
    }
  });
});
