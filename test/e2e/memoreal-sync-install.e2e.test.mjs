import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

describe('memoreal-sync install end-to-end flow', () => {
  it('installs memoreal-sync.mjs and encodes repository files against a mock API', async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-e2e-install-'));
    const tmpXdg = path.join(tmpHome, 'xdg');
    let server;
    try {
      const installShPath = path.join(REPO_ROOT, 'install.sh');
      const installResult = spawnSync('bash', [installShPath], {
        env: {
          ...process.env,
          HOME: tmpHome,
          XDG_CONFIG_HOME: tmpXdg,
          MEMOREAL_KEY: 'mem_dev_e2e_install_key_001',
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        encoding: 'utf-8',
      });
      assert.equal(installResult.status, 0, `install.sh failed:\n${installResult.stderr}`);

      const binDir = path.join(tmpHome, '.memoreal', 'bin');
      const syncBin = path.join(binDir, 'memoreal-sync.mjs');
      assert.ok(fs.existsSync(syncBin), 'install.sh must copy memoreal-sync.mjs to $BIN_DIR');
      assert.ok(
        fs.existsSync(path.join(binDir, 'memoreal-sync-contract.mjs')),
        'install.sh must copy memoreal-sync-contract.mjs to $BIN_DIR',
      );
      if (process.platform !== 'win32') {
        const syncStat = fs.statSync(syncBin);
        assert.ok((syncStat.mode & 0o100) !== 0, '$BIN_DIR/memoreal-sync.mjs must be executable');
      }

      const received = [];
      const port = await new Promise((resolve) => {
        server = http.createServer((req, res) => {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            received.push({ url: req.url, method: req.method, body });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true } }));
          });
        });
        server.listen(0, '127.0.0.1', () => {
          resolve(server.address().port);
        });
      });
      const apiUrl = `http://127.0.0.1:${port}`;

      const syncResult = await new Promise((resolve) => {
        const proc = spawn('node', [syncBin, 'code', '--path', REPO_ROOT, '--api-url', apiUrl, '--api-key', 'mem_dev_e2e_install_key_001'], {
          encoding: 'utf-8',
        });
        let stdout = '';
        let stderr = '';
        proc.stdout.on('data', (chunk) => { stdout += chunk; });
        proc.stderr.on('data', (chunk) => { stderr += chunk; });
        proc.on('close', (code) => {
          resolve({ code, stdout, stderr });
        });
      });
      assert.equal(syncResult.code, 0, `memoreal-sync.mjs failed:\n${syncResult.stderr}`);
      assert.match(syncResult.stdout, /Found \d+ source files/, 'stdout must report source file count');
      assert.match(syncResult.stdout, /Indexing complete/, 'stdout must report indexing completion');

      const encodeCalls = received.filter((r) => {
        try {
          const parsed = JSON.parse(r.body);
          return parsed.method === 'tools/call' && parsed.params?.name === 'encode_memory';
        } catch {
          return false;
        }
      });
      assert.ok(encodeCalls.length > 0, 'Mock API must receive at least one encode_memory RPC call');
    } finally {
      if (server) server.close();
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });
});
