import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import cp from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

import { CODE_INTEL_TOOLS } from '../src/bootstrap.mjs';
import { MCP_TOOLS } from '../src/schemas.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PKG_ROOT = path.resolve(__dirname, '..');
const SERVER_PATH = path.join(PKG_ROOT, 'src', 'server.mjs');
const pkgVersion = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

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
      // Ignore unparseable output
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

function runCliProcess(args, { env = {}, input = '', cwd = PKG_ROOT } = {}) {
  return new Promise((resolve, reject) => {
    const child = cp.spawn(process.execPath, [SERVER_PATH, ...args], {
      cwd,
      env: { ...process.env, ...env },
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

function setupSampleRepo(targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  try {
    cp.execFileSync('git', ['init', targetDir], { stdio: 'ignore' });
  } catch {}

  fs.writeFileSync(
    path.join(targetDir, 'package.json'),
    JSON.stringify({ name: 'sample-e2e-repo', version: '1.0.0' }, null, 2)
  );

  fs.writeFileSync(
    path.join(targetDir, 'CLAUDE.md'),
    `# Sample E2E Architecture
<!-- memoreal:start -->
## Memoreal Memory System
Project rules and architectural invariants.
<!-- memoreal:end -->
`
  );

  fs.writeFileSync(
    path.join(targetDir, 'README.md'),
    '# Sample E2E Repository\nDocumentation for end-to-end testing.\n'
  );

  const srcDir = path.join(targetDir, 'src');
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(
    path.join(srcDir, 'index.mjs'),
    `export class MyService {
  execute() {
    return helper();
  }
}

export function helper() {
  return 42;
}

export function doWork() {
  const service = new MyService();
  return service.execute();
}
`
  );

  // Pre-create .cursor directory with pre-existing rule to verify .bak creation
  const cursorRulesDir = path.join(targetDir, '.cursor', 'rules');
  fs.mkdirSync(cursorRulesDir, { recursive: true });
  fs.writeFileSync(
    path.join(cursorRulesDir, 'memoreal.mdc'),
    '# Pre-existing project rule that should be backed up\n'
  );
}

function setupPolyglotRepo(targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  try {
    cp.execFileSync('git', ['init', targetDir], { stdio: 'ignore' });
  } catch {}

  fs.writeFileSync(
    path.join(targetDir, 'package.json'),
    JSON.stringify({ name: 'polyglot-e2e-repo', version: '1.0.0' }, null, 2)
  );

  fs.writeFileSync(
    path.join(targetDir, 'README.md'),
    '# Polyglot Multi-Language E2E Repository\n'
  );

  const srcDir = path.join(targetDir, 'src');
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(
    path.join(srcDir, 'AuthService.ts'),
    `export interface IAuthenticator {
  login(token: string): Promise<boolean>;
}

export class AuthService implements IAuthenticator {
  async login(token: string): Promise<boolean> {
    verifyToken(token);
    this.#hashSecret();
    return true;
  }

  #hashSecret(): string {
    return 'secret';
  }
}
`
  );

  const libDir = path.join(targetDir, 'lib');
  fs.mkdirSync(libDir, { recursive: true });
  fs.writeFileSync(
    path.join(libDir, 'legacy.cjs'),
    `exports.verifyToken = function(tok) {
  return Boolean(tok);
};
`
  );

  const javaDir = path.join(srcDir, 'main', 'java');
  fs.mkdirSync(javaDir, { recursive: true });
  fs.writeFileSync(
    path.join(javaDir, 'OrderService.java'),
    `public interface OrderProcessor {
    void processOrder(String orderId);
}

public class OrderService implements OrderProcessor {
    public void processOrder(String orderId) {
        chargeCard();
    }

    private void chargeCard() {
    }
}
`
  );

  const controllersDir = path.join(targetDir, 'Controllers');
  fs.mkdirSync(controllersDir, { recursive: true });
  fs.writeFileSync(
    path.join(controllersDir, 'BillingController.cs'),
    `public interface IBillingHandler {
    Task<Result> ChargeCard(string token);
}

public class BaseController {
}

public class BillingController : BaseController, IBillingHandler {
    public async Task<Result> ChargeCard(string token) {
        return await Task.FromResult(new Result());
    }
}
`
  );

  const cmdApiDir = path.join(targetDir, 'cmd', 'api');
  fs.mkdirSync(cmdApiDir, { recursive: true });
  fs.writeFileSync(
    path.join(cmdApiDir, 'handler.go'),
    `package api

func HandleCheckout() {
}
`
  );
  fs.writeFileSync(
    path.join(cmdApiDir, 'handler_test.go'),
    `package api

import "testing"

func TestHandleCheckout(t *testing.T) {
    HandleCheckout()
}
`
  );

  const appDir = path.join(targetDir, 'app');
  fs.mkdirSync(appDir, { recursive: true });
  fs.writeFileSync(
    path.join(appDir, 'worker.py'),
    `class JobWorker:
    def __init__(self):
        pass

async def run_job():
    pass
`
  );

  fs.writeFileSync(
    path.join(srcDir, 'engine.rs'),
    `pub trait Runner {
    fn execute();
}

pub struct Engine;

impl Runner for Engine {
    pub fn execute() {
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn test_engine() {}
}
`
  );

  const modelsDir = path.join(appDir, 'models');
  fs.mkdirSync(modelsDir, { recursive: true });
  fs.writeFileSync(
    path.join(modelsDir, 'invoice.rb'),
    `class Invoice < ApplicationRecord
  def overdue?
    true
  end
end
`
  );
}

describe('End-to-End npx Onboarding, Auto-Hooks, Cold-Start Bootstrap, 32-Tool Stdio & CI Suite', () => {
  let mockServer;
  let mockUrl;
  let mockState;

  before(async () => {
    mockState = {
      startRequests: [],
      pollRequests: [],
      healthRequests: [],
      mcpRequests: [],
      importRequests: [],
      batchRequests: [],
      pollCount: 0,
      customPollQueue: [],
    };

    mockServer = http.createServer((req, res) => {
      let rawBody = '';
      req.on('data', (chunk) => {
        rawBody += chunk;
      });
      req.on('end', () => {
        let body = {};
        try {
          if (rawBody) body = JSON.parse(rawBody);
        } catch {}

        const urlPath = req.url || '';

        if (urlPath === '/v1/auth/device/start') {
          mockState.startRequests.push({ headers: req.headers, body });
          const userCode = `E2E-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              device_code: `dev_${Date.now()}`,
              user_code: userCode,
              verification_uri: `${mockUrl}/connect`,
              verification_uri_complete: `${mockUrl}/connect?code=${userCode}`,
              expires_in: 300,
              interval: 0.05,
            })
          );
          return;
        }

        if (urlPath === '/v1/auth/device/poll') {
          mockState.pollRequests.push({ headers: req.headers, body });
          if (mockState.customPollQueue.length > 0) {
            const resp = mockState.customPollQueue.shift();
            res.writeHead(resp.status || 200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(resp.body));
            return;
          }

          mockState.pollCount++;
          if (mockState.pollCount <= 1) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ status: 'pending' }));
          } else {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                status: 'approved',
                api_key: 'mem_dev_e2e_suite_key_999',
                workspace: {
                  id: 'org_e2e',
                  name: 'Kolivri E2E',
                },
              })
            );
          }
          return;
        }

        if (urlPath === '/v1/health') {
          mockState.healthRequests.push({ headers: req.headers, body });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              status: 'ok',
              memory_count: 50,
              used_calls_30d: 10,
              api_call_limit: 1000,
            })
          );
          return;
        }

        if (urlPath === '/v1/memories/import') {
          mockState.importRequests.push({ headers: req.headers, body });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, id: `imported_${Date.now()}` }));
          return;
        }

        if (urlPath === '/v1/memories/batch') {
          mockState.batchRequests.push({ headers: req.headers, body });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              ids: (body.memories || []).map((_, i) => `batch_${i}`),
              encoded: (body.memories || []).length,
            })
          );
          return;
        }

        if (urlPath === '/v1/mcp') {
          mockState.mcpRequests.push({ headers: req.headers, body });
          const toolName = body?.params?.name;
          const toolArgs = body?.params?.arguments || {};

          // Simulate Cloud having 0 candidates for code intel tools on unindexed local repo
          if (CODE_INTEL_TOOLS.includes(toolName)) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                jsonrpc: '2.0',
                id: body.id || null,
                result: {
                  content: [
                    {
                      type: 'text',
                      text: JSON.stringify({
                        ok: true,
                        total_candidates: 0,
                        results: [],
                        count: 0,
                        gap_count: 0,
                        total_nodes: 0,
                      }),
                    },
                  ],
                },
              })
            );
            return;
          }

          // Default mock response for other tools/resources
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: body.id || null,
              result: {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      ok: true,
                      tool: toolName,
                      arguments: toolArgs,
                    }),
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

    await new Promise((resolve) => {
      mockServer.listen(0, '127.0.0.1', () => {
        const port = mockServer.address().port;
        mockUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (mockServer) {
      await new Promise((resolve) => mockServer.close(resolve));
    }
  });

  beforeEach(() => {
    mockState.startRequests = [];
    mockState.pollRequests = [];
    mockState.healthRequests = [];
    mockState.mcpRequests = [];
    mockState.importRequests = [];
    mockState.batchRequests = [];
    mockState.pollCount = 0;
    mockState.customPollQueue = [];
  });

  it('exercises CLI node ./src/server.mjs init --key, setup --browser, --no-bootstrap, and --help inside sample git repo with .bak verification', async () => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-e2e-cli-home-'));
    const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-e2e-sample-repo-'));

    try {
      setupSampleRepo(tempRepo);

      // Pre-create an existing IDE configuration in tempHome to verify .bak creation
      const userCursorDir = path.join(tempHome, '.cursor');
      fs.mkdirSync(userCursorDir, { recursive: true });
      fs.writeFileSync(
        path.join(userCursorDir, 'mcp.json'),
        JSON.stringify({ mcpServers: { myCustomServer: { command: 'node' } } }, null, 2)
      );

      // 1. Run CLI init --key <key> --tool cursor inside sample git repo
      const initRes = await runCliProcess(
        ['init', '--key', 'mem_dev_cli_key_111', '--tool', 'cursor'],
        {
          cwd: tempRepo,
          env: {
            MEMOREAL_HOME: tempHome,
            MEMOREAL_API_URL: mockUrl,
            MEMOREAL_NO_BROWSER: '1',
          },
        }
      );

      assert.equal(initRes.code, 0, `CLI init failed: ${initRes.stderr}`);
      assert.match(initRes.stdout, /Memoreal Connected Successfully!/);
      assert.match(initRes.stdout, /Bootstrapping repository context into Memoreal Cloud/);
      assert.match(initRes.stdout, /Indexed \d+ documentation files and \d+ code symbols/);

      // Verify .bak file for user .cursor/mcp.json
      assert.ok(fs.existsSync(path.join(userCursorDir, 'mcp.json.bak')), 'mcp.json.bak must exist');
      const userMcp = JSON.parse(fs.readFileSync(path.join(userCursorDir, 'mcp.json'), 'utf8'));
      assert.ok(userMcp.mcpServers.memoreal, 'memoreal must be merged into mcp.json');
      assert.ok(userMcp.mcpServers.myCustomServer, 'myCustomServer must be preserved');

      // Verify .bak file for project-level .cursor/rules/memoreal.mdc
      const projectCursorRule = path.join(tempRepo, '.cursor', 'rules', 'memoreal.mdc');
      const projectCursorRuleBak = path.join(tempRepo, '.cursor', 'rules', 'memoreal.mdc.bak');
      assert.ok(fs.existsSync(projectCursorRuleBak), 'memoreal.mdc.bak must be created in project repo');
      assert.equal(
        fs.readFileSync(projectCursorRuleBak, 'utf8'),
        '# Pre-existing project rule that should be backed up\n'
      );
      const updatedProjectRule = fs.readFileSync(projectCursorRule, 'utf8');
      assert.match(updatedProjectRule, /memoreal-workflow/);

      // Verify .memoreal/bin/memoreal-ns (0o755)
      const binPath = path.join(tempHome, '.memoreal', 'bin', 'memoreal-ns');
      assert.ok(fs.existsSync(binPath), 'memoreal-ns must exist');
      if (process.platform !== 'win32') {
        assert.equal(fs.statSync(binPath).mode & 0o777, 0o755);
      }

      // Verify cold-start /v1/memories/import and /v1/memories/batch calls
      assert.ok(mockState.importRequests.length >= 2, 'Must import CLAUDE.md and README.md');
      for (const importReq of mockState.importRequests) {
        assert.ok(importReq.body.namespace, 'Import request must define namespace');
        assert.equal(importReq.body.namespace.startsWith('org:'), false, 'Namespace must NOT start with org:');
        assert.equal(importReq.body.type, 'semantic');
        assert.equal(importReq.headers.authorization, 'Bearer mem_dev_cli_key_111');
      }

      assert.ok(mockState.batchRequests.length >= 1, 'Must batch index code symbols');
      const batchBody = mockState.batchRequests[0].body;
      assert.ok(Array.isArray(batchBody.memories));
      assert.ok(batchBody.memories.length >= 1, 'Must index extracted symbols');
      assert.equal(batchBody.namespace.startsWith('org:'), false, 'Batch namespace must NOT start with org:');
      assert.ok(
        batchBody.memories.some((m) => m.content.includes('MyService')),
        'Must index MyService class definition'
      );
      assert.ok(
        batchBody.memories.some((m) => m.content.includes('helper')),
        'Must index helper function definition'
      );

      // 2. Run CLI setup --browser in second clean temp home with approval
      const tempHome2 = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-e2e-browser-home-'));
      mockState.importRequests = [];
      mockState.batchRequests = [];

      try {
        const browserRes = await runCliProcess(['setup', '--browser'], {
          cwd: tempRepo,
          env: {
            MEMOREAL_HOME: tempHome2,
            MEMOREAL_API_URL: mockUrl,
            MEMOREAL_NO_BROWSER: '1',
          },
        });

        assert.equal(browserRes.code, 0, `CLI setup --browser failed: ${browserRes.stderr}`);
        assert.match(browserRes.stdout, /Authorization confirmed!/);
        assert.match(browserRes.stdout, /Memoreal Connected Successfully!/);
        assert.ok(mockState.startRequests.length >= 1, 'Must initiate device auth');
        assert.ok(mockState.pollRequests.length >= 1, 'Must poll for device auth');
        assert.ok(mockState.importRequests.length >= 2, 'Browser setup must bootstrap docs');
        assert.ok(mockState.batchRequests.length >= 1, 'Browser setup must bootstrap symbols');

        const cfgPath = path.join(tempHome2, '.memoreal', 'config.env');
        assert.ok(fs.existsSync(cfgPath));
        if (process.platform !== 'win32') {
          assert.equal(fs.statSync(cfgPath).mode & 0o777, 0o600);
        }
      } finally {
        fs.rmSync(tempHome2, { recursive: true, force: true });
      }

      // 3. Run CLI init --key ... --no-bootstrap and assert cold-start is skipped
      const tempHome3 = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-e2e-noboot-home-'));
      mockState.importRequests = [];
      mockState.batchRequests = [];

      try {
        const noBootRes = await runCliProcess(
          ['init', '--key', 'mem_dev_noboot_key_333', '--no-bootstrap'],
          {
            cwd: tempRepo,
            env: {
              MEMOREAL_HOME: tempHome3,
              MEMOREAL_API_URL: mockUrl,
              MEMOREAL_NO_BROWSER: '1',
            },
          }
        );

        assert.equal(noBootRes.code, 0, `CLI init --no-bootstrap failed: ${noBootRes.stderr}`);
        assert.match(noBootRes.stdout, /Memoreal Connected Successfully!/);
        assert.equal(
          noBootRes.stdout.includes('Bootstrapping repository context'),
          false,
          'Must skip repository bootstrap message'
        );
        assert.equal(mockState.importRequests.length, 0, 'Must NOT import docs when --no-bootstrap is set');
        assert.equal(mockState.batchRequests.length, 0, 'Must NOT batch index symbols when --no-bootstrap is set');
      } finally {
        fs.rmSync(tempHome3, { recursive: true, force: true });
      }

      // 4. Test node ./src/server.mjs --help
      const helpRes = await runCliProcess(['--help']);
      assert.equal(helpRes.code, 0);
      assert.match(helpRes.stdout, /Memoreal Cloud MCP Server & Setup CLI/);
      assert.match(helpRes.stdout, /setup, init, login/);
      assert.match(helpRes.stdout, /--browser/);
      assert.match(helpRes.stdout, /--no-browser/);
      assert.match(helpRes.stdout, /--no-bootstrap/);
      assert.match(helpRes.stdout, /--key/);
      assert.match(helpRes.stdout, /--tool/);
      assert.match(helpRes.stdout, /--api-url/);
      assert.match(helpRes.stdout, /--version/);
      assert.match(helpRes.stdout, /--help/);
    } finally {
      fs.rmSync(tempHome, { recursive: true, force: true });
      fs.rmSync(tempRepo, { recursive: true, force: true });
    }
  });

  it(`verifies stdio JSON-RPC initialize (${pkgVersion}), tools/list (32 tools), bootstrap_project, Cloud forwarding + unindexed local fallback across all 16 code-intelligence tools, and CI validation`, async () => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-e2e-stdio-home-'));
    const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-e2e-stdio-repo-'));

    try {
      setupSampleRepo(tempRepo);

      const client = createStdioMcpClient(
        {
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_URL: mockUrl,
          MEMOREAL_API_KEY: 'mem_dev_stdio_e2e_key_777',
        },
        tempRepo
      );

      try {
        // 1. initialize protocol check
        const initRes = await client.request('initialize', {
          protocolVersion: '2024-11-05',
          clientInfo: { name: 'E2E-Suite', version: '1.1.0' },
          capabilities: {},
        });

        assert.equal(initRes.jsonrpc, '2.0');
        assert.equal(initRes.result.serverInfo.name, '@kolivri/memoreal-mcp');
        assert.equal(initRes.result.serverInfo.version, pkgVersion);
        assert.equal(initRes.result.protocolVersion, '2024-11-05');
        assert.ok(initRes.result.instructions.includes('Memoreal Cloud'));
        assert.ok(initRes.result.instructions.includes('3-Click Interactive In-Chat Wizard'));

        // 2. tools/list check for exactly 32 tools
        const toolsRes = await client.request('tools/list', {});
        assert.equal(toolsRes.jsonrpc, '2.0');
        const tools = toolsRes.result.tools;
        assert.equal(tools.length, 32, 'Must publish exactly 32 MCP tools');
        assert.equal(MCP_TOOLS.length, 32);

        const toolNames = new Set(tools.map((t) => t.name));
        assert.equal(toolNames.size, 32, 'All 32 tools must have unique names');

        // Verify base 15 tools + bootstrap_project + 16 code intel tools
        const expectedTools = [
          'encode_memory',
          'batch_encode',
          'recall_memories',
          'build_context',
          'forget_memory',
          'delete_by_context',
          'feedback',
          'consolidate',
          'health',
          'stats',
          'search_code',
          'explain_code',
          'list_agent_wings',
          'handoff_to_agent',
          'connect_account',
          'bootstrap_project',
          ...CODE_INTEL_TOOLS,
        ];
        for (const expName of expectedTools) {
          assert.ok(toolNames.has(expName), `Tool ${expName} must be present in tools/list`);
        }

        // Verify Glama TDQS quality annotations & outputSchema
        for (const tool of tools) {
          assert.ok(tool.annotations, `Tool ${tool.name} must have annotations`);
          assert.equal(
            typeof tool.annotations.readOnlyHint,
            'boolean',
            `Tool ${tool.name} readOnlyHint must be boolean`
          );
          assert.ok(tool.outputSchema, `Tool ${tool.name} must have outputSchema`);
          assert.equal(
            tool.outputSchema.type,
            'object',
            `Tool ${tool.name} outputSchema.type must be object`
          );
          assert.match(
            tool.description,
            /Use (when|at|to|after|before)/i,
            `Tool ${tool.name} description must match Glama TDQS usage regex`
          );
        }

        // 3. bootstrap_project MCP tool call
        const bootstrapRes = await client.request('tools/call', {
          name: 'bootstrap_project',
          arguments: {
            project_dir: tempRepo,
            write_ide_rules: true,
          },
        });

        assert.equal(bootstrapRes.result.isError, false);
        const bootstrapData = bootstrapRes.result.structuredContent;
        assert.equal(bootstrapData.bootstrapped, true);
        assert.ok(typeof bootstrapData.namespace === 'string');
        assert.equal(bootstrapData.namespace.startsWith('org:'), false);
        assert.ok(Array.isArray(bootstrapData.imported_files));
        assert.ok(bootstrapData.symbols_indexed >= 1);
        assert.ok(mockState.importRequests.length >= 1);
        assert.ok(mockState.batchRequests.length >= 1);

        // 4. Cloud forwarding + unindexed local fallback across all 16 code-intelligence tools
        const codeIntelInputs = {
          find_file: { query: 'index', project_dir: tempRepo },
          find_references: { symbol: 'helper', project_dir: tempRepo },
          impact: { symbol: 'helper', project_dir: tempRepo },
          call_tree: { symbol: 'doWork', direction: 'out', project_dir: tempRepo },
          navigate: { cursor: 'MyService', destination: 'definition', project_dir: tempRepo },
          get_hierarchy: { node: 'MyService', project_dir: tempRepo },
          implementors: { symbol: 'MyService', project_dir: tempRepo },
          dead_code: { project_dir: tempRepo },
          test_gaps: { project_dir: tempRepo },
          diff_risk: {
            changed: ['helper'],
            diff: 'diff --git a/src/index.mjs b/src/index.mjs\n+export function added() {}',
            project_dir: tempRepo,
          },
          downstream_effects: { id: 'helper', project_dir: tempRepo },
          root_cause: {
            id: 'TypeError: cannot read property of undefined at src/index.mjs:5:1',
            project_dir: tempRepo,
          },
          trace_provenance: { id: 'helper', project_dir: tempRepo },
          explain_diff: {
            diff: 'diff --git a/src/index.mjs b/src/index.mjs\n+export function added() {}',
            project_dir: tempRepo,
          },
          explain_error: {
            error: 'ReferenceError: helper is not defined at src/index.mjs:3:12',
            project_dir: tempRepo,
          },
          rename: {
            symbol: 'helper',
            new_name: 'helperUpdated',
            dry_run: true,
            project_dir: tempRepo,
          },
        };

        const mcpCountBefore = mockState.mcpRequests.length;

        for (const toolName of CODE_INTEL_TOOLS) {
          const args = codeIntelInputs[toolName] || { project_dir: tempRepo };
          const toolCallRes = await client.request('tools/call', {
            name: toolName,
            arguments: args,
          });

          assert.equal(
            toolCallRes.result.isError,
            false,
            `Tool ${toolName} failed with error: ${toolCallRes.result.content?.[0]?.text}`
          );

          const data = toolCallRes.result.structuredContent;
          assert.ok(data && typeof data === 'object', `Tool ${toolName} must return structured content object`);

          // Verify Cloud forwarding occurred with Bearer token
          const lastMcpReq = mockState.mcpRequests[mockState.mcpRequests.length - 1];
          assert.equal(lastMcpReq.headers.authorization, 'Bearer mem_dev_stdio_e2e_key_777');
          assert.equal(lastMcpReq.body?.params?.name, toolName);

          // Assert every required field in tool outputSchema.required is present
          const toolDef = MCP_TOOLS.find((t) => t.name === toolName);
          assert.ok(toolDef, `Tool ${toolName} definition must exist in MCP_TOOLS`);
          assert.ok(
            Array.isArray(toolDef.outputSchema?.required),
            `Tool ${toolName} must define outputSchema.required`
          );
          for (const requiredField of toolDef.outputSchema.required) {
            assert.ok(
              requiredField in data && data[requiredField] !== undefined,
              `Tool ${toolName} output must contain required field "${requiredField}"`
            );
          }

          // Verify local fallback enrichment took place
          switch (toolName) {
            case 'find_file':
              assert.ok(Array.isArray(data.files) && data.files.some((f) => f.includes('index.mjs')));
              break;
            case 'find_references':
              assert.ok(Array.isArray(data.references) && data.references.length >= 1);
              break;
            case 'impact':
              assert.ok(Array.isArray(data.affected));
              break;
            case 'call_tree':
              assert.ok(data.tree && typeof data.tree === 'object');
              break;
            case 'navigate':
              assert.ok(data.node && typeof data.node === 'object');
              break;
            case 'get_hierarchy':
              assert.ok(Array.isArray(data.ancestors) && Array.isArray(data.descendants));
              break;
            case 'implementors':
              assert.ok(Array.isArray(data.implementors));
              break;
            case 'dead_code':
              assert.ok(Array.isArray(data.candidates));
              break;
            case 'test_gaps':
              assert.ok(Array.isArray(data.gaps));
              break;
            case 'diff_risk':
              assert.ok(Array.isArray(data.risks));
              break;
            case 'downstream_effects':
              assert.ok(Array.isArray(data.effects));
              break;
            case 'root_cause':
              assert.ok(Array.isArray(data.causes));
              break;
            case 'trace_provenance':
              assert.ok(Array.isArray(data.chain));
              break;
            case 'explain_diff':
              assert.ok(typeof data.explanation === 'string' && data.explanation.length > 0);
              break;
            case 'explain_error':
              assert.ok(typeof data.explanation === 'string' && (data.suggested_fix || data.recommended_fix));
              break;
            case 'rename':
              assert.ok(Array.isArray(data.worklist));
              break;
          }
        }

        assert.equal(
          mockState.mcpRequests.length - mcpCountBefore,
          16,
          'All 16 code-intelligence tools must forward to Cloud POST /v1/mcp'
        );

        // Also test implicit project_dir fallback when tool call omits project_dir in unindexed repo
        const implicitFileRes = await client.request('tools/call', {
          name: 'find_file',
          arguments: { query: 'index' },
        });
        assert.equal(implicitFileRes.result.isError, false);
        const implicitData = implicitFileRes.result.structuredContent;
        assert.ok(
          Array.isArray(implicitData.files) && implicitData.files.some((f) => f.includes('index.mjs')),
          'Implicit cwd fallback must resolve source file when Cloud returns 0 candidates'
        );
      } finally {
        await client.close();
      }

      // 5. CI Workflow validation (.github/workflows/ci.yml)
      const ciYamlPath = path.join(PKG_ROOT, '.github', 'workflows', 'ci.yml');
      assert.ok(fs.existsSync(ciYamlPath), '.github/workflows/ci.yml must exist');
      const ciYaml = fs.readFileSync(ciYamlPath, 'utf8');

      assert.match(ciYaml, /name:\s*CI/);
      assert.match(ciYaml, /runs-on:\s*ubuntu-latest/);
      assert.match(ciYaml, /node-version:\s*20/);
      assert.match(ciYaml, /run:\s*npm test/);
      assert.match(ciYaml, /run:\s*node \.\/src\/server\.mjs --help/);
      assert.match(ciYaml, /Stdio JSON-RPC E2E Check/);
      assert.match(ciYaml, /tools\/list/);
      assert.match(ciYaml, /32 tools/);
      assert.match(ciYaml, /assert\.equal\(msg\.result\.tools\.length,\s*32/);
    } finally {
      fs.rmSync(tempHome, { recursive: true, force: true });
      fs.rmSync(tempRepo, { recursive: true, force: true });
    }
  });

  it('verifies polyglot multi-language end-to-end MCP flow across TypeScript, Java, C#, Go, Python, Rust, and Ruby', async () => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-e2e-polyglot-home-'));
    const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-e2e-polyglot-repo-'));

    try {
      setupPolyglotRepo(tempRepo);

      const client = createStdioMcpClient(
        {
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_URL: mockUrl,
          MEMOREAL_API_KEY: 'mem_dev_polyglot_e2e_key_888',
        },
        tempRepo
      );

      try {
        await client.request('initialize', {
          protocolVersion: '2024-11-05',
          clientInfo: { name: 'Polyglot-E2E-Suite', version: '1.1.0' },
          capabilities: {},
        });

        // 1. bootstrap_project
        const bootstrapRes = await client.request('tools/call', {
          name: 'bootstrap_project',
          arguments: {
            project_dir: tempRepo,
            write_ide_rules: true,
          },
        });

        assert.equal(bootstrapRes.result.isError, false);
        const bootstrapData = bootstrapRes.result.structuredContent;
        assert.equal(bootstrapData.bootstrapped, true);
        assert.ok(
          bootstrapData.symbolsIndexed >= 8,
          `Expected >= 8 symbols indexed, got ${bootstrapData.symbolsIndexed}`
        );

        assert.ok(mockState.batchRequests.length >= 1, 'Cloud /v1/memories/batch must be called');
        const lastBatchReq = mockState.batchRequests[mockState.batchRequests.length - 1];
        const allContextTuples = (lastBatchReq.body.memories || []).flatMap((m) => m.context || []);

        assert.ok(
          allContextTuples.some((t) => t[0] === 'line' && typeof t[1] === 'string'),
          'Context tuples must include ["line", ...]'
        );
        assert.ok(
          allContextTuples.some((t) => t[0] === 'calls' && typeof t[1] === 'string'),
          'Context tuples must include ["calls", ...]'
        );
        assert.ok(
          allContextTuples.some((t) => t[0] === 'implements' && typeof t[1] === 'string'),
          'Context tuples must include ["implements", ...]'
        );

        // 2. find_file
        const findJavaRes = await client.request('tools/call', {
          name: 'find_file',
          arguments: { query: '*.java', project_dir: tempRepo },
        });
        assert.equal(findJavaRes.result.isError, false);
        const javaFiles = findJavaRes.result.structuredContent.files || [];
        assert.ok(
          javaFiles.some((f) => f.includes('OrderService.java')),
          `Expected find_file (*.java) to find OrderService.java, got: ${JSON.stringify(javaFiles)}`
        );

        const findGoRes = await client.request('tools/call', {
          name: 'find_file',
          arguments: { query: 'cmd/**/*.go', project_dir: tempRepo },
        });
        assert.equal(findGoRes.result.isError, false);
        const goFiles = findGoRes.result.structuredContent.files || [];
        assert.ok(
          goFiles.some((f) => f.includes('handler.go')),
          `Expected find_file (cmd/**/*.go) to find handler.go, got: ${JSON.stringify(goFiles)}`
        );

        const findGoExactRes = await client.request('tools/call', {
          name: 'find_file',
          arguments: { query: 'handler.go', project_dir: tempRepo },
        });
        assert.equal(findGoExactRes.result.isError, false);
        assert.ok(
          (findGoExactRes.result.structuredContent.files || []).some((f) => f.includes('handler.go'))
        );

        // 3. implementors
        const implAuthRes = await client.request('tools/call', {
          name: 'implementors',
          arguments: { symbol: 'IAuthenticator', project_dir: tempRepo },
        });
        assert.equal(implAuthRes.result.isError, false);
        assert.ok(
          (implAuthRes.result.structuredContent.implementors || []).some((i) => i.name === 'AuthService'),
          'implementors(IAuthenticator) must include AuthService'
        );

        const implOrderRes = await client.request('tools/call', {
          name: 'implementors',
          arguments: { symbol: 'OrderProcessor', project_dir: tempRepo },
        });
        assert.equal(implOrderRes.result.isError, false);
        assert.ok(
          (implOrderRes.result.structuredContent.implementors || []).some((i) => i.name === 'OrderService'),
          'implementors(OrderProcessor) must include OrderService'
        );

        const implBillingRes = await client.request('tools/call', {
          name: 'implementors',
          arguments: { symbol: 'IBillingHandler', project_dir: tempRepo },
        });
        assert.equal(implBillingRes.result.isError, false);
        assert.ok(
          (implBillingRes.result.structuredContent.implementors || []).some((i) => i.name === 'BillingController'),
          'implementors(IBillingHandler) must include BillingController'
        );

        const implRunnerRes = await client.request('tools/call', {
          name: 'implementors',
          arguments: { symbol: 'Runner', project_dir: tempRepo },
        });
        assert.equal(implRunnerRes.result.isError, false);
        assert.ok(
          (implRunnerRes.result.structuredContent.implementors || []).some((i) => i.name === 'Engine'),
          'implementors(Runner) must include Engine'
        );

        // 4. call_tree
        const callTreeLoginRes = await client.request('tools/call', {
          name: 'call_tree',
          arguments: { symbol: 'login', direction: 'out', project_dir: tempRepo },
        });
        assert.equal(callTreeLoginRes.result.isError, false);
        const loginTree = callTreeLoginRes.result.structuredContent.tree;
        assert.equal(loginTree?.name, 'login');
        assert.ok(
          (loginTree?.children || []).some((c) => c.name === 'verifyToken'),
          'call_tree(login, out) must have verifyToken in children'
        );

        const callTreeOrderRes = await client.request('tools/call', {
          name: 'call_tree',
          arguments: { symbol: 'processOrder', direction: 'out', project_dir: tempRepo },
        });
        assert.equal(callTreeOrderRes.result.isError, false);
        const orderTree = callTreeOrderRes.result.structuredContent.tree;
        assert.equal(orderTree?.name, 'processOrder');
        assert.ok(
          (orderTree?.children || []).some((c) => c.name === 'chargeCard'),
          'call_tree(processOrder, out) must have chargeCard in children'
        );

        // 5. test_gaps
        const testGapsRes = await client.request('tools/call', {
          name: 'test_gaps',
          arguments: { project_dir: tempRepo },
        });
        assert.equal(testGapsRes.result.isError, false);
        const gapsData = testGapsRes.result.structuredContent;
        const uncovered = gapsData.uncovered_files || [];
        const missing = gapsData.missing_tests || [];

        assert.equal(
          uncovered.some((f) => f.includes('handler.go')),
          false,
          'cmd/api/handler.go (covered by handler_test.go) must NOT be flagged as uncovered'
        );
        assert.equal(
          uncovered.some((f) => f.includes('engine.rs')),
          false,
          'src/engine.rs (covered by #[cfg(test)]) must NOT be flagged as uncovered'
        );

        assert.ok(
          uncovered.some((f) => f.includes('OrderService.java')),
          'OrderService.java must be flagged as uncovered'
        );
        assert.ok(
          uncovered.some((f) => f.includes('worker.py')),
          'app/worker.py must be flagged as uncovered'
        );
        assert.ok(
          uncovered.some((f) => f.includes('invoice.rb')),
          'app/models/invoice.rb must be flagged as uncovered'
        );

        assert.ok(
          missing.some((t) => t.includes('OrderServiceTest.java')),
          'Missing tests must suggest OrderServiceTest.java'
        );
        assert.ok(
          missing.some((t) => t.includes('test_worker.py')),
          'Missing tests must suggest test_worker.py'
        );
        assert.ok(
          missing.some((t) => t.includes('invoice_spec.rb')),
          'Missing tests must suggest invoice_spec.rb'
        );

        // 6. root_cause & explain_error
        const combinedTrace = `File "app/worker.py", line 4, in run_job
at OrderService.processOrder(OrderService.java:3)
panicked at src/engine.rs:5:9`;

        const rootCauseRes = await client.request('tools/call', {
          name: 'root_cause',
          arguments: { id: combinedTrace, project_dir: tempRepo },
        });
        assert.equal(rootCauseRes.result.isError, false);
        const rcData = rootCauseRes.result.structuredContent;
        assert.ok(rcData.causes.length >= 3, 'Must identify all 3 stack frames');
        assert.ok(rcData.matched_files.some((f) => f.includes('app/worker.py')));
        assert.ok(rcData.matched_files.some((f) => f.includes('OrderService.java')));
        assert.ok(rcData.matched_files.some((f) => f.includes('src/engine.rs')));

        const explainErrorRes = await client.request('tools/call', {
          name: 'explain_error',
          arguments: { error: combinedTrace, project_dir: tempRepo },
        });
        assert.equal(explainErrorRes.result.isError, false);
        const eeData = explainErrorRes.result.structuredContent;
        assert.ok(eeData.explanation && eeData.explanation.length > 0);
        assert.ok(eeData.suggested_fix || eeData.recommended_fix);
        assert.ok(
          eeData.explanation.includes('worker.py') ||
          eeData.explanation.includes('OrderService.java') ||
          eeData.explanation.includes('engine.rs')
        );

        // 7. rename
        const renameRubyRes = await client.request('tools/call', {
          name: 'rename',
          arguments: {
            symbol: 'overdue?',
            new_name: 'past_due?',
            project_dir: tempRepo,
            dry_run: true,
          },
        });
        assert.equal(renameRubyRes.result.isError, false);
        const rubyWorklist = renameRubyRes.result.structuredContent.worklist || [];
        assert.ok(rubyWorklist.length >= 1, 'Rename overdue? must return worklist entries');
        assert.ok(
          rubyWorklist.some((w) => w.file.includes('invoice.rb') && w.replacement.includes('past_due?')),
          'Ruby rename must replace overdue? with past_due? in invoice.rb'
        );

        const renameTokenRes = await client.request('tools/call', {
          name: 'rename',
          arguments: {
            symbol: 'verifyToken',
            new_name: 'validateJwt',
            project_dir: tempRepo,
            dry_run: true,
          },
        });
        assert.equal(renameTokenRes.result.isError, false);
        const tokenWorklist = renameTokenRes.result.structuredContent.worklist || [];
        assert.ok(tokenWorklist.length >= 2, 'Rename verifyToken must find occurrences in TS and CJS');
        assert.ok(
          tokenWorklist.some((w) => w.file.includes('AuthService.ts') && w.replacement.includes('validateJwt')),
          'Rename must update verifyToken in AuthService.ts'
        );
        assert.ok(
          tokenWorklist.some((w) => w.file.includes('legacy.cjs') && w.replacement.includes('validateJwt')),
          'Rename must update verifyToken in legacy.cjs'
        );
      } finally {
        await client.close();
      }
    } finally {
      fs.rmSync(tempHome, { recursive: true, force: true });
      fs.rmSync(tempRepo, { recursive: true, force: true });
    }
  });

  it('verifies npm pack --dry-run --json excludes test/, prd/, .github/, .actor/, and Dockerfile while retaining runtime and IDE assets', () => {
    const stdout = cp.execFileSync('npm', ['pack', '--dry-run', '--json'], {
      cwd: PKG_ROOT,
      encoding: 'utf8',
    });

    const packInfo = JSON.parse(stdout);
    assert.ok(Array.isArray(packInfo) && packInfo.length > 0);
    const packedFiles = packInfo[0].files.map((f) => f.path);

    const expectedIncluded = [
      'src/server.mjs',
      'src/bootstrap.mjs',
      'bin/memoreal-ns',
      'hooks/hooks.json',
      'opencode/memoreal-hooks.js',
      'rules/memoreal.mdc',
      'CLAUDE.md',
      'package.json',
      'README.md',
      'LICENSE',
    ];

    for (const reqFile of expectedIncluded) {
      assert.ok(
        packedFiles.includes(reqFile),
        `Packed tarball must include ${reqFile}`
      );
    }

    for (const packedFile of packedFiles) {
      assert.equal(
        packedFile.startsWith('test/'),
        false,
        `Tarball must NOT contain test file: ${packedFile}`
      );
      assert.equal(
        packedFile.startsWith('prd/'),
        false,
        `Tarball must NOT contain prd file: ${packedFile}`
      );
      assert.equal(
        packedFile.startsWith('.github/'),
        false,
        `Tarball must NOT contain .github file: ${packedFile}`
      );
      assert.equal(
        packedFile.startsWith('.actor/'),
        false,
        `Tarball must NOT contain .actor file: ${packedFile}`
      );
      assert.notEqual(
        packedFile,
        'Dockerfile',
        'Tarball must NOT contain Dockerfile'
      );
    }
  });
});
