import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import cp from 'node:child_process';
import readline from 'node:readline';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';

import {
  shouldAutoLaunchCliWizard,
  shouldAutoStartDevicePair,
} from '../src/server.mjs';
import { runCliSetupWizard } from '../src/wizard.mjs';

const pkgVersion = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const SERVER_PATH = path.join(REPO_ROOT, 'src', 'server.mjs');

function cleanToolEnv(overrides = {}) {
  const env = { ...process.env };
  delete env.OPENCODE_SESSION_ID;
  delete env.OPENCODE;
  delete env.OPENCODE_CONFIG_DIR;
  delete env.CURSOR_TRACE_ID;
  delete env.CODEX_SANDBOX;
  delete env.CODEX_HOME;
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  delete env.WINDSURF_PID;
  delete env.CODEIUM_EDITOR_APP_ROOT;
  delete env.TERM_PROGRAM;
  return Object.assign(env, overrides);
}

function runCliProcess(args, { env = {}, input = '', cwd = REPO_ROOT } = {}) {
  return new Promise((resolve, reject) => {
    const childEnv = cleanToolEnv(env);
    const child = cp.spawn(process.execPath, [SERVER_PATH, ...args], {
      cwd,
      env: childEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });

    if (input) {
      child.stdin.write(input);
    }
    child.stdin.end();

    child.on('error', reject);
    child.on('close', (code, signal) => {
      resolve({ code, signal, stdout, stderr });
    });
  });
}

function createStdioMcpClient(envOverrides = {}, cwdOverride = REPO_ROOT) {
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
      }, 7000);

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

describe('WS-4: End-to-end npx TTY wizard & unauthenticated stdio auto-pairing suite', () => {
  let mockServer;
  let mockUrl;
  const mockState = {
    startRequests: [],
    pollRequests: [],
    mcpRequests: [],
    nextPollResponse: null,
    lastVerificationUriComplete: '',
  };

  before(async () => {
    mockServer = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let body = {};
      if (rawBody) {
        try {
          body = JSON.parse(rawBody);
        } catch {
          body = { raw: rawBody };
        }
      }

      if (req.method === 'GET' && req.url === '/v1/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', version: pkgVersion }));
        return;
      }

      if (req.method === 'POST' && req.url === '/v1/auth/device/start') {
        mockState.startRequests.push({ headers: req.headers, body });
        const deviceCode = `dev_code_${Date.now()}_${Math.random()}`;
        const userCode = `MEMO-${Math.floor(1000 + Math.random() * 9000)}`;
        const verificationUri = `${mockUrl}/verify`;
        const verificationUriComplete = `${mockUrl}/verify?code=${userCode}`;
        mockState.lastVerificationUriComplete = verificationUriComplete;

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            device_code: deviceCode,
            user_code: userCode,
            verification_uri: verificationUri,
            verification_uri_complete: verificationUriComplete,
            interval: 0.05,
            expires_in: 300,
          })
        );
        return;
      }

      if (req.method === 'POST' && req.url === '/v1/auth/device/poll') {
        mockState.pollRequests.push({ headers: req.headers, body });
        if (mockState.nextPollResponse) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(mockState.nextPollResponse));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'approved',
            apiKey: 'mem_dev_cursor_paired_key_999',
            workspace: { id: 'ws_auto_connect', name: 'Auto Connect Workspace' },
          })
        );
        return;
      }

      if (req.method === 'POST' && (req.url === '/v1/mcp' || req.url === '/v1/mcp/')) {
        mockState.mcpRequests.push({ headers: req.headers, body });
        const rpcMethod = body.method;
        const rpcId = body.id;
        const rpcParams = body.params || {};

        if (rpcMethod === 'ping') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ jsonrpc: '2.0', id: rpcId, result: {} }));
          return;
        }

        if (rpcMethod === 'tools/call') {
          const toolName = rpcParams.name;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpcId,
              result: {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      tool: toolName,
                      success: true,
                      id: 'mem_result_1',
                    }),
                  },
                ],
              },
            })
          );
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: rpcId, result: {} }));
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    mockUrl = `http://127.0.0.1:${mockServer.address().port}`;
  });

  after(async () => {
    if (mockServer) {
      if (typeof mockServer.closeAllConnections === 'function') {
        mockServer.closeAllConnections();
      }
      await new Promise((resolve) => mockServer.close(resolve));
    }
  });

  beforeEach(() => {
    mockState.startRequests = [];
    mockState.pollRequests = [];
    mockState.mcpRequests = [];
    mockState.nextPollResponse = null;
    mockState.lastVerificationUriComplete = '';
  });

  it('(a) node src/server.mjs --browser --no-bootstrap with CURSOR_TRACE_ID=trace_1 auto-detects tool: cursor, pairs, writes 0600 config.env + .cursor/mcp.json, and leaks zero secrets', async () => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-a-home-'));
    const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-a-repo-'));

    try {
      fs.writeFileSync(
        path.join(tempRepo, 'package.json'),
        JSON.stringify({ name: 'cursor-auto-pair-repo', version: '1.0.0' }, null, 2)
      );
      fs.mkdirSync(path.join(tempRepo, '.cursor'), { recursive: true });
      fs.mkdirSync(path.join(tempHome, '.cursor'), { recursive: true });

      const res = await runCliProcess(['--browser', '--no-bootstrap'], {
        cwd: tempRepo,
        env: {
          CURSOR_TRACE_ID: 'trace_1',
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_URL: mockUrl,
          MEMOREAL_NO_BROWSER: '1',
        },
      });

      assert.equal(res.code, 0, `CLI --browser failed with stderr: ${res.stderr}`);
      assert.match(res.stdout, /Authorization confirmed!/);
      assert.match(res.stdout, /Memoreal Connected Successfully!/);

      // Verify tool: cursor was auto-detected from CURSOR_TRACE_ID
      assert.ok(mockState.startRequests.length >= 1, 'Must initiate device authorization');
      const startReq = mockState.startRequests[0];
      assert.equal(startReq.body.tool, 'cursor', 'Must auto-detect tool: cursor from CURSOR_TRACE_ID');
      assert.equal(startReq.body.client_name, 'Cursor');

      // Verify 0600 config.env
      const configEnvPath = path.join(tempHome, '.memoreal', 'config.env');
      assert.ok(fs.existsSync(configEnvPath), 'config.env must exist');
      if (process.platform !== 'win32') {
        const mode = fs.statSync(configEnvPath).mode & 0o777;
        assert.equal(mode, 0o600, 'config.env must be chmod 0600');
      }

      // Verify .cursor/mcp.json was created or updated
      const repoCursorMcp = path.join(tempRepo, '.cursor', 'mcp.json');
      const homeCursorMcp = path.join(tempHome, '.cursor', 'mcp.json');
      assert.ok(
        fs.existsSync(repoCursorMcp) || fs.existsSync(homeCursorMcp),
        '.cursor/mcp.json must exist in project or home directory'
      );

      // Verify zero secrets leaked in terminal stdout and stderr
      const secretKey = 'mem_dev_cursor_paired_key_999';
      assert.equal(
        res.stdout.includes(secretKey),
        false,
        'stdout must not leak the raw API key secret'
      );
      assert.equal(
        res.stderr.includes(secretKey),
        false,
        'stderr must not leak the raw API key secret'
      );
    } finally {
      fs.rmSync(tempHome, { recursive: true, force: true });
      fs.rmSync(tempRepo, { recursive: true, force: true });
    }
  });

  it('(b) simulated interactive TTY with zero CLI args and TERM_PROGRAM=vscode launches Terminal Setup Wizard and sends tool: vscode', async () => {
    // 1. Functional check: shouldAutoLaunchCliWizard logic
    const ttyLaunch = shouldAutoLaunchCliWizard({
      argv: [],
      stdinIsTTY: true,
      stdoutIsTTY: true,
      env: { TERM_PROGRAM: 'vscode' },
    });
    assert.equal(ttyLaunch, true, 'Zero CLI args in interactive TTY must launch wizard');

    const nonTtyLaunch = shouldAutoLaunchCliWizard({
      argv: [],
      stdinIsTTY: false,
      stdoutIsTTY: false,
      env: { TERM_PROGRAM: 'vscode' },
    });
    assert.equal(nonTtyLaunch, false, 'Non-TTY stdio session must NOT launch CLI wizard');

    // 2. Interactive execution: runCliSetupWizard with simulated stdin/stdout
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-b-home-'));
    const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-b-repo-'));

    try {
      fs.writeFileSync(
        path.join(tempRepo, 'package.json'),
        JSON.stringify({ name: 'vscode-tty-repo', version: '1.0.0' }, null, 2)
      );

      const mockStdin = new PassThrough();
      mockStdin.isTTY = true;
      const mockStdout = new PassThrough();
      let capturedOutput = '';
      mockStdout.on('data', (chunk) => {
        capturedOutput += chunk.toString();
      });

      // User presses Enter / 1 to choose Browser sign-in
      mockStdin.write('1\n');

      const wizardPromise = runCliSetupWizard({
        argv: [],
        input: mockStdin,
        output: mockStdout,
        homeDir: tempHome,
        projectDir: tempRepo,
        env: cleanToolEnv({
          TERM_PROGRAM: 'vscode',
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_URL: mockUrl,
          MEMOREAL_NO_BROWSER: '1',
          MEMOREAL_NO_BOOTSTRAP: '1',
        }),
      });

      const result = await wizardPromise;
      assert.equal(result.ok, true);
      assert.equal(mockStdin.isPaused(), true, 'non-EOF TTY input stream must be paused upon wizard completion');
      assert.match(capturedOutput, /Memoreal Cloud Terminal Setup Wizard/);
      assert.match(capturedOutput, /Choose sign-in method:/);

      assert.ok(mockState.startRequests.length >= 1, 'Must initiate device authorization');
      const startReq = mockState.startRequests[0];
      assert.equal(startReq.body.tool, 'vscode', 'Must detect tool: vscode from TERM_PROGRAM');
      assert.equal(startReq.body.client_name, 'VS Code');
    } finally {
      fs.rmSync(tempHome, { recursive: true, force: true });
      fs.rmSync(tempRepo, { recursive: true, force: true });
    }
  });

  it('(c) unauthenticated stdio MCP session firing concurrent build_context + health triggers exactly 1 POST /v1/auth/device/start (tool: cursor), reuses active device code when LLM calls connect_account({ action: "start" }), completes wait, and executes encode_memory without restart', async () => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-c-home-'));
    const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-c-repo-'));

    try {
      fs.writeFileSync(
        path.join(tempRepo, 'package.json'),
        JSON.stringify({ name: 'stdio-auto-pair-repo', version: '1.0.0' }, null, 2)
      );

      // Start stdio MCP server without any API key in environment or config
      const client = createStdioMcpClient(
        {
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_URL: mockUrl,
          MEMOREAL_NO_BROWSER: '1',
        },
        tempRepo
      );

      try {
        // 1. Initialize MCP session with clientInfo.name = 'cursor-vscode'
        const initRes = await client.request('initialize', {
          protocolVersion: '2024-11-05',
          clientInfo: { name: 'cursor-vscode', version: '1.0.0' },
          capabilities: {},
        });
        assert.equal(initRes.result.serverInfo.name, '@kolivri/memoreal-mcp');
        assert.equal(initRes.result.serverInfo.version, pkgVersion);

        // Verify shouldAutoStartDevicePair gate holds
        assert.equal(
          shouldAutoStartDevicePair({
            connectedClientName: 'cursor-vscode',
            apiUrl: mockUrl,
            env: process.env,
          }),
          true
        );

        // 2. Fire concurrent build_context and health calls
        const startCountBefore = mockState.startRequests.length;
        const [buildRes, healthRes] = await Promise.all([
          client.request('tools/call', {
            name: 'build_context',
            arguments: { query: 'test query' },
          }),
          client.request('tools/call', {
            name: 'health',
            arguments: {},
          }),
        ]);

        // Exactly 1 POST /v1/auth/device/start must be triggered via single-flight deduplication
        assert.equal(
          mockState.startRequests.length - startCountBefore,
          1,
          'Must trigger exactly 1 POST /v1/auth/device/start for concurrent unauthenticated calls'
        );

        const startReq = mockState.startRequests[mockState.startRequests.length - 1];
        assert.equal(startReq.body.tool, 'cursor', 'Must detect tool: cursor from cursor-vscode clientInfo');

        // Both calls must return errors with clickable verification_uri_complete
        assert.equal(buildRes.result.isError, true);
        assert.equal(healthRes.result.isError, true);
        assert.match(
          buildRes.result.content[0].text,
          /1-Click Browser Authorization (?:Already Started|Ready)/
        );
        assert.ok(
          buildRes.result.content[0].text.includes(mockState.lastVerificationUriComplete),
          'build_context error must include verification_uri_complete'
        );
        assert.match(
          healthRes.result.content[0].text,
          /1-Click Browser Authorization (?:Already Started|Ready)/
        );
        assert.ok(
          healthRes.result.content[0].text.includes(mockState.lastVerificationUriComplete),
          'health error must include verification_uri_complete'
        );

        // 2b. LLM subsequently calls connect_account({ action: 'start' }) - must reuse active device pairing with zero duplicate POST /v1/auth/device/start
        const startCallRes = await client.request('tools/call', {
          name: 'connect_account',
          arguments: { action: 'start' },
        });

        assert.equal(startCallRes.result.isError, false);
        const startCallData = startCallRes.result.structuredContent;
        assert.equal(startCallData.status, 'waiting_for_browser');
        assert.equal(
          mockState.startRequests.length - startCountBefore,
          1,
          'Must NOT trigger a 2nd POST /v1/auth/device/start when LLM calls action: start after Turn-1 auto-pair'
        );
        assert.ok(
          mockState.lastVerificationUriComplete.includes(startCallData.user_code),
          'action: start must reuse the same user_code / verification URL'
        );

        // 3. User approves in browser -> mock Cloud poll returns approved
        mockState.nextPollResponse = {
          status: 'approved',
          apiKey: 'mem_dev_stdio_paired_key_555',
          workspace: { id: 'ws_stdio', name: 'Stdio Workspace' },
        };

        const connectRes = await client.request('tools/call', {
          name: 'connect_account',
          arguments: { action: 'wait', wait_timeout_sec: 5 },
        });

        assert.equal(connectRes.result.isError, false);
        const connectData = connectRes.result.structuredContent;
        assert.equal(connectData.status, 'connected');
        assert.match(connectData.message, /zero IDE restart/);

        // 4. In the SAME stdio process without restarting, execute encode_memory
        const encodeRes = await client.request('tools/call', {
          name: 'encode_memory',
          arguments: {
            content: 'Paired dynamically with zero restart',
            namespace: 'stdio-auto-pair-repo',
          },
        });

        assert.equal(encodeRes.result.isError, false);
        const encodeData = encodeRes.result.structuredContent;
        assert.equal(encodeData.success, true);

        // Assert Cloud forwarding occurred with Bearer token and package.json version header
        const encodeMcpReq = mockState.mcpRequests.find(
          (r) => r.body?.params?.name === 'encode_memory'
        );
        assert.ok(encodeMcpReq, 'Cloud must receive forwarded encode_memory request');
        assert.equal(
          encodeMcpReq.headers['authorization'],
          'Bearer mem_dev_stdio_paired_key_555',
          'Must forward paired API key as Bearer token'
        );
        assert.equal(
          encodeMcpReq.headers['x-memoreal-client-version'],
          pkgVersion,
          `Must send x-memoreal-client-version: ${pkgVersion}`
        );
      } finally {
        await client.close();
      }
    } finally {
      fs.rmSync(tempHome, { recursive: true, force: true });
      fs.rmSync(tempRepo, { recursive: true, force: true });
    }
  });

  it('(d) pre-approved auto-pair: when user approves in browser BEFORE LLM calls connect_account({ action: "start" }), action: "start" immediately returns status: connected without resetting state', async () => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-d-home-'));
    const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-d-repo-'));

    try {
      fs.writeFileSync(
        path.join(tempRepo, 'package.json'),
        JSON.stringify({ name: 'stdio-preapproved-repo', version: '1.0.0' }, null, 2)
      );

      const client = createStdioMcpClient(
        {
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_URL: mockUrl,
          MEMOREAL_NO_BROWSER: '1',
        },
        tempRepo
      );

      try {
        await client.request('initialize', {
          protocolVersion: '2024-11-05',
          clientInfo: { name: 'cursor-vscode', version: '1.0.0' },
          capabilities: {},
        });

        // 1. Trigger Turn-1 auto-pair
        const startCountBefore = mockState.startRequests.length;
        mockState.nextPollResponse = {
          status: 'approved',
          apiKey: 'mem_dev_preapproved_key_777',
          workspace: { id: 'ws_preapproved', name: 'Pre-Approved Workspace' },
        };

        const buildRes = await client.request('tools/call', {
          name: 'build_context',
          arguments: { query: 'preapproved test' },
        });
        assert.equal(buildRes.result.isError, true);
        assert.equal(
          mockState.startRequests.length - startCountBefore,
          1,
          'Must initiate exactly 1 device pairing'
        );

        // 2. Wait for background poller (50ms interval) to receive 'approved' and transition state
        let approved = false;
        for (let i = 0; i < 25; i++) {
          await new Promise((r) => setTimeout(r, 60));
          const statusRes = await client.request('tools/call', {
            name: 'connect_account',
            arguments: { action: 'status' },
          });
          if (statusRes.result?.structuredContent?.status === 'connected') {
            approved = true;
            break;
          }
        }
        assert.equal(approved, true, 'Background poller must transition to connected status');

        // 3. LLM calls connect_account({ action: 'start' }) AFTER user already approved
        const startRes = await client.request('tools/call', {
          name: 'connect_account',
          arguments: { action: 'start' },
        });

        assert.equal(startRes.result.isError, false);
        const startData = startRes.result.structuredContent;
        assert.equal(startData.status, 'connected', 'Must return connected status');
        assert.match(startData.message, /zero IDE restart/);

        // Verify startRequests count is STILL 1 (no duplicate start request was made)
        assert.equal(
          mockState.startRequests.length - startCountBefore,
          1,
          'Must NOT initiate a second device authorization when already connected'
        );

        // 4. In the SAME stdio session, verify encode_memory works immediately
        const encodeRes = await client.request('tools/call', {
          name: 'encode_memory',
          arguments: {
            content: 'Pre-approved memory encoded',
            namespace: 'stdio-preapproved-repo',
          },
        });
        assert.equal(encodeRes.result.isError, false);
        assert.equal(encodeRes.result.structuredContent.success, true);
      } finally {
        await client.close();
      }
    } finally {
      fs.rmSync(tempHome, { recursive: true, force: true });
      fs.rmSync(tempRepo, { recursive: true, force: true });
    }
  });
});
