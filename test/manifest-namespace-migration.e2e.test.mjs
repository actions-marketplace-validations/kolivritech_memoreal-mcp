import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import cp from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

import {
  deriveNamespaceCrossOs,
  resolveProjectNamespaceInfo,
} from '../bin/memoreal-ns.mjs';
import { createMemorealMcpService } from '../src/server.mjs';
import { bootstrapProjectContext } from '../src/bootstrap.mjs';
import {
  fetchSessionStartContext,
  resolveOpenCodeNamespaceInfo,
} from '../opencode/memoreal-hooks.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const SERVER_MJS_PATH = path.join(REPO_ROOT, 'src', 'server.mjs');
const HOOK_MJS_PATH = path.join(REPO_ROOT, 'bin', 'memoreal-hook.mjs');
const pkgVersion = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

function isSemverGated(versionStr) {
  if (!versionStr || typeof versionStr !== 'string') return false;
  const match = versionStr.match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return false;
  const major = parseInt(match[1], 10);
  const minor = parseInt(match[2], 10);
  const patch = match[3] !== undefined ? parseInt(match[3], 10) : 0;
  if (major > 1) return true;
  if (major === 1 && minor > 1) return true;
  if (major === 1 && minor === 1 && patch >= 0) return true;
  return false;
}

function createMockCloudServer() {
  const cloudMemories = [];
  const requestLog = [];

  const server = http.createServer(async (req, res) => {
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

    const auth = req.headers['authorization'] || '';
    let orgId = 'org_main';
    if (auth.includes('token-org-other')) {
      orgId = 'org_other';
    } else if (auth.includes('token-org-main')) {
      orgId = 'org_main';
    }

    const clientVersion = req.headers['x-memoreal-client-version'] || '';
    const codeProject = req.headers['x-memoreal-code-project'] === '1';
    const legacyNs = req.headers['x-memoreal-legacy-namespace'] || body.legacy_namespace;

    requestLog.push({
      method: req.method,
      url: req.url,
      headers: req.headers,
      body,
      orgId,
    });

    let targetNs = null;
    if (req.url === '/v1/mcp') {
      targetNs = req.headers['x-memoreal-namespace'] || body.params?.arguments?.namespace;
    } else if (req.url === '/v1/memories/context') {
      targetNs = body.namespace;
    } else if (req.url === '/v1/memories/import' || req.url === '/v1/memories/batch') {
      targetNs = body.namespace;
    }

    const passesGate = isSemverGated(clientVersion) && codeProject && Boolean(legacyNs);

    if (passesGate && targetNs && legacyNs !== targetNs) {
      for (const m of cloudMemories) {
        if (m.orgId === orgId && m.namespace === legacyNs) {
          m.namespace = targetNs;
        }
      }
    }

    if (req.url === '/v1/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', version: '1.1.0' }));
      return;
    }

    if (req.url === '/v1/mcp') {
      const rpcMethod = body.method;
      const rpcId = body.id;
      const rpcParams = body.params || {};

      if (rpcMethod === 'initialize') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              protocolVersion: '2024-11-05',
              capabilities: { tools: {} },
              serverInfo: { name: 'mock-cloud', version: '1.1.0' },
            },
          })
        );
        return;
      }

      if (rpcMethod === 'tools/call') {
        const toolName = rpcParams.name;
        const toolArgs = rpcParams.arguments || {};
        const queryNs = toolArgs.namespace || targetNs;

        const matchingMemories = cloudMemories.filter(
          (m) => m.orgId === orgId && (!queryNs || m.namespace === queryNs)
        );

        if (toolName === 'build_context') {
          const contextText = matchingMemories.map((m) => m.content).join('\n');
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
                      context: contextText,
                      memories: matchingMemories,
                      memories_count: matchingMemories.length,
                      count: matchingMemories.length,
                    }),
                  },
                ],
              },
            })
          );
          return;
        }

        if (toolName === 'recall_memories') {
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
                      memories: matchingMemories,
                      count: matchingMemories.length,
                    }),
                  },
                ],
              },
            })
          );
          return;
        }

        if (toolName === 'encode_memory') {
          const newMem = {
            id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            orgId,
            namespace: queryNs,
            content: toolArgs.content || '',
            type: toolArgs.type || 'semantic',
          };
          cloudMemories.push(newMem);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpcId,
              result: {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({ id: newMem.id, status: 'created' }),
                  },
                ],
              },
            })
          );
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [{ type: 'text', text: JSON.stringify({ result: 'ok' }) }],
            },
          })
        );
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: rpcId, result: {} }));
      return;
    }

    if (req.url === '/v1/memories/context') {
      const queryNs = body.namespace;
      const matchingMemories = cloudMemories.filter(
        (m) => m.orgId === orgId && (!queryNs || m.namespace === queryNs)
      );
      const contextText = matchingMemories.map((m) => m.content).join('\n');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          context: contextText,
          memories: matchingMemories,
          count: matchingMemories.length,
        })
      );
      return;
    }

    if (req.url === '/v1/memories/import') {
      const newMem = {
        id: `mem-import-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        orgId,
        namespace: body.namespace,
        content: body.content || '',
        type: body.type || 'semantic',
      };
      cloudMemories.push(newMem);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, count: 1 }));
      return;
    }

    if (req.url === '/v1/memories/batch') {
      const items = Array.isArray(body.memories) ? body.memories : [];
      for (const item of items) {
        cloudMemories.push({
          id: `mem-batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          orgId,
          namespace: body.namespace,
          content: item.content || '',
          type: item.type || 'semantic',
        });
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, count: items.length }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  return {
    server,
    cloudMemories,
    requestLog,
    listen: () =>
      new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          resolve(`http://127.0.0.1:${addr.port}`);
        });
      }),
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
      }),
  };
}

function spawnRpcClient(serverScriptPath, cwd, env) {
  const child = cp.spawn(process.execPath, [serverScriptPath], {
    cwd,
    env: {
      ...process.env,
      ...env,
      NO_PROXY: '*',
      no_proxy: '*',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map();

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const msg = JSON.parse(trimmed);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) {
          reject(new Error(msg.error.message || 'RPC Error'));
        } else {
          resolve(msg.result);
        }
      }
    } catch {}
  });

  let idCounter = 1;
  return {
    child,
    call(method, params) {
      const id = idCounter++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      });
    },
    close() {
      rl.close();
      child.kill();
    },
  };
}

function execFileAsync(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    cp.execFile(cmd, args, opts, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
      } else {
        resolve({ stdout, stderr });
      }
    });
  });
}

describe('End-to-End Old-Memory Namespace Rename Migration & 32-Ecosystem Suite', () => {
  let mockCloud;
  let apiUrl;
  const tempDirs = [];

  before(async () => {
    mockCloud = createMockCloudServer();
    apiUrl = await mockCloud.listen();
  });

  after(async () => {
    if (mockCloud) {
      await mockCloud.close();
    }
    for (const d of tempDirs) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {}
    }
  });

  function makeTempDir(prefix) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `mem-e2e-${prefix}-`));
    const real = fs.realpathSync(dir);
    tempDirs.push(real);
    return real;
  }

  it('Stdio MCP: Rust Cargo.toml repo auto-migrates old path memories on Turn 1 with zero lost memories and preserves multi-tenant isolation', async () => {
    const rustRepoDir = makeTempDir('rust-billing');
    fs.mkdirSync(path.join(rustRepoDir, '.git'), { recursive: true });
    fs.writeFileSync(
      path.join(rustRepoDir, 'Cargo.toml'),
      '[package]\nname = "kolivri-billing"\nversion = "0.1.0"\nedition = "2021"\n'
    );
    fs.mkdirSync(path.join(rustRepoDir, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(rustRepoDir, 'src', 'main.rs'),
      'fn main() { println!("billing"); }\n'
    );

    const legacyNs = deriveNamespaceCrossOs(rustRepoDir);
    const nsInfo = resolveProjectNamespaceInfo(rustRepoDir);
    assert.equal(nsInfo.namespace, 'kolivri-billing');
    assert.equal(nsInfo.legacyNamespace, legacyNs);
    assert.equal(nsInfo.isCodeProject, true);

    mockCloud.cloudMemories.push(
      {
        id: 'mem-rust-1',
        orgId: 'org_main',
        namespace: legacyNs,
        content: 'Billing engine transaction retry invariant',
        type: 'semantic',
      },
      {
        id: 'mem-rust-2',
        orgId: 'org_main',
        namespace: legacyNs,
        content: 'Invoice generation batch timeout is 30s',
        type: 'episodic',
      },
      {
        id: 'mem-rust-other-org',
        orgId: 'org_other',
        namespace: legacyNs,
        content: 'Secret tenant other org billing memory',
        type: 'semantic',
      }
    );

    const rpcClient = spawnRpcClient(SERVER_MJS_PATH, rustRepoDir, {
      MEMOREAL_API_KEY: 'token-org-main',
      MEMOREAL_API_URL: apiUrl,
    });

    try {
      const initRes = await rpcClient.call('initialize', {
        protocolVersion: '2024-11-05',
        clientInfo: { name: 'test-stdio-client' },
      });
      assert.equal(initRes.serverInfo.name, '@kolivri/memoreal-mcp');

      const buildContextRes = await rpcClient.call('tools/call', {
        name: 'build_context',
        arguments: { query: 'billing' },
      });

      const parsedCtx = JSON.parse(buildContextRes.content[0].text);
      assert.ok(
        parsedCtx.context.includes('Billing engine transaction retry invariant'),
        'Must return first pre-seeded memory on Turn 1'
      );
      assert.ok(
        parsedCtx.context.includes('Invoice generation batch timeout is 30s'),
        'Must return second pre-seeded memory on Turn 1'
      );

      const mem1 = mockCloud.cloudMemories.find((m) => m.id === 'mem-rust-1');
      const mem2 = mockCloud.cloudMemories.find((m) => m.id === 'mem-rust-2');
      const memOther = mockCloud.cloudMemories.find((m) => m.id === 'mem-rust-other-org');

      assert.equal(mem1.namespace, 'kolivri-billing');
      assert.equal(mem2.namespace, 'kolivri-billing');
      assert.equal(
        memOther.namespace,
        legacyNs,
        'Different org memories under the exact same path namespace must remain untouched'
      );

      const recallRes = await rpcClient.call('tools/call', {
        name: 'recall_memories',
        arguments: { query: 'invoice', namespace: legacyNs },
      });

      const parsedRecall = JSON.parse(recallRes.content[0].text);
      assert.equal(parsedRecall.count, 2);
      assert.ok(
        parsedRecall.memories.some((m) => m.content.includes('Invoice generation batch timeout is 30s'))
      );
    } finally {
      rpcClient.close();
    }
  });

  it('External git worktree: inherits canonical manifest namespace via .git commondir and migrates old repo-root path memories', async () => {
    const mainRepoDir = makeTempDir('external-wt-main');
    const wtDir = makeTempDir('external-wt-checkout');

    const wtGitDirInMain = path.join(mainRepoDir, '.git', 'worktrees', 'wt-checkout');
    fs.mkdirSync(wtGitDirInMain, { recursive: true });
    fs.writeFileSync(path.join(wtGitDirInMain, 'gitdir'), path.join(wtDir, '.git'));
    fs.writeFileSync(path.join(wtGitDirInMain, 'commondir'), '../..\n');
    fs.writeFileSync(
      path.join(mainRepoDir, 'package.json'),
      JSON.stringify({ name: 'agent-gateway', version: '2.0.0' })
    );

    fs.mkdirSync(wtDir, { recursive: true });
    fs.writeFileSync(path.join(wtDir, '.git'), `gitdir: ${wtGitDirInMain}\n`);
    fs.mkdirSync(path.join(wtDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(wtDir, 'src', 'index.ts'), 'export const gateway = true;\n');

    const mainLegacyNs = deriveNamespaceCrossOs(mainRepoDir);
    const wtInfo = resolveProjectNamespaceInfo(wtDir);
    assert.equal(wtInfo.namespace, 'agent-gateway');
    assert.equal(wtInfo.canonicalRoot, mainRepoDir);
    assert.equal(wtInfo.legacyNamespace, mainLegacyNs);
    assert.equal(wtInfo.isCodeProject, true);

    mockCloud.cloudMemories.push({
      id: 'mem-wt-1',
      orgId: 'org_main',
      namespace: mainLegacyNs,
      content: 'Agent gateway rate limiter sliding window rules',
      type: 'semantic',
    });

    const service = createMemorealMcpService({
      projectDir: wtDir,
      apiUrl,
      apiKey: 'token-org-main',
      env: { NO_PROXY: '*', no_proxy: '*' },
    });

    try {
      const result = await service.callTool('build_context', { query: 'sliding window' });
      const rawText = typeof result === 'string' ? result : JSON.stringify(result);
      assert.ok(
        rawText.includes('Agent gateway rate limiter sliding window rules'),
        'Must return migrated memories from main repo legacy namespace'
      );

      const memWt = mockCloud.cloudMemories.find((m) => m.id === 'mem-wt-1');
      assert.equal(memWt.namespace, 'agent-gateway');
    } finally {
      service.close();
    }
  });

  it('bootstrapProjectContext: Python pyproject.toml repo migrates pre-existing old path memories before indexing', async () => {
    const pyRepoDir = makeTempDir('python-voice');
    fs.mkdirSync(path.join(pyRepoDir, '.git'), { recursive: true });
    fs.writeFileSync(
      path.join(pyRepoDir, 'pyproject.toml'),
      '[project]\nname = "voice-agent"\nversion = "0.2.0"\n'
    );
    fs.mkdirSync(path.join(pyRepoDir, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(pyRepoDir, 'src', 'agent.py'),
      'def connect_call(target: str):\n    return True\n'
    );
    fs.writeFileSync(
      path.join(pyRepoDir, 'README.md'),
      '# Voice Agent\nReal-time telephony agent with sub-second voice synthesis.\n'
    );

    const legacyNs = deriveNamespaceCrossOs(pyRepoDir);
    mockCloud.cloudMemories.push({
      id: 'mem-py-1',
      orgId: 'org_main',
      namespace: legacyNs,
      content: 'SIP trunk auth secret and media gateway port 5060',
      type: 'semantic',
    });

    const bootstrapRes = await bootstrapProjectContext({
      projectDir: pyRepoDir,
      apiUrl,
      apiKey: 'token-org-main',
      fetchImpl: globalThis.fetch,
    });

    assert.ok(bootstrapRes.docsImported.length >= 1, 'Should import README.md');
    assert.ok(bootstrapRes.symbolsIndexed >= 1, 'Should index connect_call symbol');

    const oldMem = mockCloud.cloudMemories.find((m) => m.id === 'mem-py-1');
    assert.equal(
      oldMem.namespace,
      'voice-agent',
      'Pre-existing memory must be migrated to voice-agent'
    );

    const matching = mockCloud.cloudMemories.filter(
      (m) => m.orgId === 'org_main' && m.namespace === 'voice-agent'
    );
    assert.ok(matching.length >= 3, 'Must contain old memory + imported docs + indexed symbols');
    assert.ok(matching.some((m) => m.content.includes('SIP trunk auth secret')));
  });

  it('bin/memoreal-hook.mjs SessionStart: Go go.mod repo auto-migrates old memories on Turn 1', async () => {
    const goRepoDir = makeTempDir('go-gateway');
    fs.mkdirSync(path.join(goRepoDir, '.git'), { recursive: true });
    fs.writeFileSync(
      path.join(goRepoDir, 'go.mod'),
      'module github.com/kolivri/stream-gateway/v2\n\ngo 1.22\n'
    );
    fs.writeFileSync(
      path.join(goRepoDir, 'main.go'),
      'package main\n\nfunc main() {}\n'
    );

    const legacyNs = deriveNamespaceCrossOs(goRepoDir);
    const goNsInfo = resolveProjectNamespaceInfo(goRepoDir);
    const goNs = goNsInfo.namespace;

    mockCloud.cloudMemories.push({
      id: 'mem-go-1',
      orgId: 'org_main',
      namespace: legacyNs,
      content: 'Stream gateway backpressure buffer size is 1024',
      type: 'semantic',
    });

    const { stdout } = await execFileAsync(
      process.execPath,
      [HOOK_MJS_PATH, 'SessionStart'],
      {
        cwd: goRepoDir,
        env: {
          ...process.env,
          MEMOREAL_HOME: goRepoDir,
          MEMOREAL_API_URL: apiUrl,
          MEMOREAL_API_KEY: 'token-org-main',
          NO_PROXY: '*',
          no_proxy: '*',
        },
        encoding: 'utf8',
      }
    );

    assert.ok(
      stdout.includes('Stream gateway backpressure buffer size is 1024'),
      'Hook stdout must return pre-existing memory on Turn 1'
    );

    const memGo = mockCloud.cloudMemories.find((m) => m.id === 'mem-go-1');
    assert.equal(memGo.namespace, goNs);
  });

  it('opencode/memoreal-hooks.js#fetchSessionStartContext: Java Maven pom.xml repo migrates old memories on Turn 1', async () => {
    const javaRepoDir = makeTempDir('java-ledger');
    fs.mkdirSync(path.join(javaRepoDir, '.git'), { recursive: true });
    fs.writeFileSync(
      path.join(javaRepoDir, 'pom.xml'),
      `<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <parent>
    <groupId>com.kolivri</groupId>
    <artifactId>kolivri-parent</artifactId>
    <version>1.0.0</version>
  </parent>
  <groupId>com.kolivri</groupId>
  <artifactId>payment-ledger</artifactId>
  <version>2.1.0</version>
</project>`
    );
    fs.mkdirSync(path.join(javaRepoDir, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(javaRepoDir, 'src', 'Main.java'),
      'public class Main {}\n'
    );

    const legacyNs = deriveNamespaceCrossOs(javaRepoDir);
    const nsInfo = resolveOpenCodeNamespaceInfo(javaRepoDir);
    assert.equal(nsInfo.namespace, 'payment-ledger');
    assert.equal(nsInfo.legacyNamespace, legacyNs);
    assert.equal(nsInfo.isCodeProject, true);

    mockCloud.cloudMemories.push({
      id: 'mem-java-1',
      orgId: 'org_main',
      namespace: legacyNs,
      content: 'Payment ledger double-entry reconciliation invariant',
      type: 'semantic',
    });

    const prevUrl = process.env.MEMOREAL_API_URL;
    const prevKey = process.env.MEMOREAL_API_KEY;
    try {
      process.env.MEMOREAL_API_URL = apiUrl;
      process.env.MEMOREAL_API_KEY = 'token-org-main';

      const hookOutput = await fetchSessionStartContext(javaRepoDir);
      assert.ok(
        hookOutput.includes('Payment ledger double-entry reconciliation invariant'),
        'OpenCode hook output must return pre-existing memories on Turn 1'
      );
      assert.ok(hookOutput.includes('namespace=payment-ledger'));

      const memJava = mockCloud.cloudMemories.find((m) => m.id === 'mem-java-1');
      assert.equal(memJava.namespace, 'payment-ledger');
    } finally {
      if (prevUrl !== undefined) process.env.MEMOREAL_API_URL = prevUrl;
      else delete process.env.MEMOREAL_API_URL;
      if (prevKey !== undefined) process.env.MEMOREAL_API_KEY = prevKey;
      else delete process.env.MEMOREAL_API_KEY;
    }
  });

  it('Non-code scratch directory: retains path namespace and never transmits X-Memoreal-Code-Project: 1', async () => {
    const scratchDir = makeTempDir('scratch-folder');
    fs.writeFileSync(
      path.join(scratchDir, 'notes.txt'),
      'Meeting notes: discuss roadmap and milestones\n'
    );

    const pathNs = deriveNamespaceCrossOs(scratchDir);
    const nsInfo = resolveProjectNamespaceInfo(scratchDir);
    assert.equal(nsInfo.namespace, pathNs);
    assert.equal(nsInfo.legacyNamespace, null);
    assert.equal(nsInfo.isCodeProject, false);

    mockCloud.cloudMemories.push({
      id: 'mem-scratch-1',
      orgId: 'org_main',
      namespace: pathNs,
      content: 'Meeting notes from non-code scratchpad',
      type: 'semantic',
    });

    const initialReqCount = mockCloud.requestLog.length;

    const service = createMemorealMcpService({
      projectDir: scratchDir,
      namespace: pathNs,
      apiUrl,
      apiKey: 'token-org-main',
      env: { NO_PROXY: '*', no_proxy: '*' },
    });

    try {
      const res = await service.callTool('build_context', {
        query: 'meeting notes',
        namespace: pathNs,
      });
      const rawText = typeof res === 'string' ? res : JSON.stringify(res);
      assert.ok(rawText.includes('Meeting notes from non-code scratchpad'));

      const prevUrl = process.env.MEMOREAL_API_URL;
      const prevKey = process.env.MEMOREAL_API_KEY;
      try {
        process.env.MEMOREAL_API_URL = apiUrl;
        process.env.MEMOREAL_API_KEY = 'token-org-main';
        const hookText = await fetchSessionStartContext(scratchDir);
        assert.ok(hookText.includes('Meeting notes from non-code scratchpad'));
      } finally {
        if (prevUrl !== undefined) process.env.MEMOREAL_API_URL = prevUrl;
        else delete process.env.MEMOREAL_API_URL;
        if (prevKey !== undefined) process.env.MEMOREAL_API_KEY = prevKey;
        else delete process.env.MEMOREAL_API_KEY;
      }

      const newRequests = mockCloud.requestLog.slice(initialReqCount);
      assert.ok(newRequests.length >= 1, 'Should have received request');
      for (const req of newRequests) {
        assert.notEqual(
          req.headers['x-memoreal-code-project'],
          '1',
          'Non-code scratch requests must not set X-Memoreal-Code-Project: 1'
        );
        assert.equal(
          req.headers['x-memoreal-legacy-namespace'],
          undefined,
          'Non-code scratch requests must not set X-Memoreal-Legacy-Namespace'
        );
      }

      const memScratch = mockCloud.cloudMemories.find((m) => m.id === 'mem-scratch-1');
      assert.equal(memScratch.namespace, pathNs, 'Memory namespace must remain untouched');
    } finally {
      service.close();
    }
  });

  it('Migration gate invariants: older clients (< 1.1.0) or requests without code-project flag are rejected by server gate', async () => {
    const oldClientNs = 'old-client-repo';
    const legacyPath = '-tmp-legacy-unmigrated';
    mockCloud.cloudMemories.push({
      id: 'mem-gate-test-1',
      orgId: 'org_main',
      namespace: legacyPath,
      content: 'Old client unmigrated memory',
      type: 'semantic',
    });

    const v10Res = await fetch(`${apiUrl}/v1/memories/context`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-org-main',
        'X-Memoreal-Client-Version': '1.0.4',
        'X-Memoreal-Code-Project': '1',
        'X-Memoreal-Legacy-Namespace': legacyPath,
      },
      body: JSON.stringify({ namespace: oldClientNs, query: 'test' }),
    });
    assert.equal(v10Res.status, 200);

    const memOld = mockCloud.cloudMemories.find((m) => m.id === 'mem-gate-test-1');
    assert.equal(
      memOld.namespace,
      legacyPath,
      'Older client version (1.0.4) must not trigger server-side namespace rename'
    );

    const noFlagRes = await fetch(`${apiUrl}/v1/memories/context`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-org-main',
        'X-Memoreal-Client-Version': '1.1.0',
        'X-Memoreal-Legacy-Namespace': legacyPath,
      },
      body: JSON.stringify({ namespace: oldClientNs, query: 'test' }),
    });
    assert.equal(noFlagRes.status, 200);
    assert.equal(
      memOld.namespace,
      legacyPath,
      'Missing X-Memoreal-Code-Project must not trigger server-side namespace rename'
    );
  });

  it('Stdio MCP nested subdirectory: manifest-less C/Makefile project walks up to repo root, migrates old root-path memories and returns them on Turn 1', async () => {
    const tmpBase = makeTempDir('c-dsp-base');
    const dspProjectDir = path.join(tmpBase, 'kolivri-dsp-engine');
    fs.mkdirSync(dspProjectDir, { recursive: true });
    fs.mkdirSync(path.join(dspProjectDir, '.git'), { recursive: true });
    fs.writeFileSync(
      path.join(dspProjectDir, 'Makefile'),
      'all:\n\tgcc -O3 -o filter src/core/filter.c\n'
    );

    const nestedCoreDir = path.join(dspProjectDir, 'src', 'core');
    fs.mkdirSync(nestedCoreDir, { recursive: true });
    fs.writeFileSync(
      path.join(nestedCoreDir, 'filter.c'),
      '#include <stdio.h>\nvoid dsp_filter_process() {}\n'
    );

    const rootLegacyNs = deriveNamespaceCrossOs(dspProjectDir);
    const nsInfo = resolveProjectNamespaceInfo(nestedCoreDir);
    assert.equal(nsInfo.namespace, 'kolivri-dsp-engine');
    assert.equal(nsInfo.canonicalRoot, dspProjectDir);
    assert.equal(nsInfo.legacyNamespace, rootLegacyNs);
    assert.equal(nsInfo.isCodeProject, true);

    mockCloud.cloudMemories.push({
      id: 'mem-dsp-1',
      orgId: 'org_main',
      namespace: rootLegacyNs,
      content: 'Biquad IIR lowpass filter coefficients Q=0.707 and cut-off 1000Hz',
      type: 'semantic',
    });

    const initialReqCount = mockCloud.requestLog.length;

    const rpcClient = spawnRpcClient(SERVER_MJS_PATH, nestedCoreDir, {
      MEMOREAL_API_KEY: 'token-org-main',
      MEMOREAL_API_URL: apiUrl,
    });

    try {
      const initRes = await rpcClient.call('initialize', {
        protocolVersion: '2024-11-05',
        clientInfo: { name: 'test-nested-client' },
      });
      assert.equal(initRes.serverInfo.name, '@kolivri/memoreal-mcp');

      const buildRes = await rpcClient.call('tools/call', {
        name: 'build_context',
        arguments: { query: 'biquad filter' },
      });

      const parsedCtx = JSON.parse(buildRes.content[0].text);
      assert.ok(
        parsedCtx.context.includes('Biquad IIR lowpass filter coefficients Q=0.707'),
        'Turn-1 build_context from nested subdirectory must return migrated old memory'
      );

      const memDsp = mockCloud.cloudMemories.find((m) => m.id === 'mem-dsp-1');
      assert.equal(
        memDsp.namespace,
        'kolivri-dsp-engine',
        'Memory must be renamed from root legacy namespace to kolivri-dsp-engine'
      );

      const mcpRequests = mockCloud.requestLog.slice(initialReqCount);
      const callReq = mcpRequests.find((r) => r.body?.params?.name === 'build_context');
      assert.ok(callReq, 'Must have recorded build_context request');
      assert.equal(callReq.headers['x-memoreal-client-version'], pkgVersion);
      assert.equal(callReq.headers['x-memoreal-code-project'], '1');
      assert.equal(callReq.headers['x-memoreal-legacy-namespace'], rootLegacyNs);
      assert.equal(callReq.headers['x-memoreal-namespace'], 'kolivri-dsp-engine');
    } finally {
      rpcClient.close();
    }
  });
});
