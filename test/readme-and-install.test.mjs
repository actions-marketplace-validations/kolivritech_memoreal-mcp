import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import os from 'node:os';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

describe('README.md Documentation', () => {
  const readmeContent = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf-8');

  it('updates default MEMOREAL_API_URL to https://memoreal.kolivri.com', () => {
    assert.match(
      readmeContent,
      /\|\s*`MEMOREAL_API_URL`\s*\|\s*Optional\s*\|\s*`https:\/\/memoreal\.kolivri\.com`\s*\|/
    );
  });

  it('documents all 5 Market Tracks and their context modes', () => {
    assert.ok(readmeContent.includes('## The 5 Market Tracks & Automated Feature Showcases'));
    assert.match(readmeContent, /Software Developers & Engineering Teams.*mode:\s*"organizational"/);
    assert.match(readmeContent, /Automated Call & Customer Support Centers.*mode:\s*"support"/);
    assert.match(readmeContent, /Autonomous & Multi-Agent Builders.*mode:\s*"operational"/);
    assert.match(readmeContent, /Sales, CRM & Revenue Operations AI.*mode:\s*"sales"/);
    assert.match(readmeContent, /Security- & Compliance-First Organizations.*mode:\s*"research"/);
  });

  it('documents Cross-OS support for Windows, Linux/WSL, and macOS', () => {
    assert.ok(readmeContent.includes('## Cross-OS Support (Windows · Linux / WSL · macOS)'));
    assert.ok(readmeContent.includes('PowerShell'));
    assert.ok(readmeContent.includes('%APPDATA%'));
    assert.ok(readmeContent.includes('$XDG_CONFIG_HOME'));
    assert.ok(readmeContent.includes('WSL'));
    assert.ok(readmeContent.includes('macOS'));
  });

  it('documents OpenAI Codex config.toml [mcp_servers.memoreal] and http_headers', () => {
    assert.ok(readmeContent.includes('~/.codex/config.toml'));
    assert.ok(readmeContent.includes('[mcp_servers.memoreal]'));
    assert.ok(readmeContent.includes('http_headers = { "Authorization" = "Bearer your-memoreal-api-key" }'));
  });

  it('documents exact config filenames for Cline and Roo/Kilo Code', () => {
    assert.ok(readmeContent.includes('cline_mcp_settings.json'));
    assert.ok(readmeContent.includes('`mcp_settings.json` in globalStorage'));
  });

  it('documents all 17 supported local AI agent harnesses', () => {
    const harnesses = [
      'Claude Code',
      'Claude Desktop',
      'Cursor',
      'OpenCode',
      'OpenAI Codex',
      'Windsurf',
      'VS Code / GitHub Copilot',
      'Zed',
      'Gemini CLI',
      'Cline',
      'Roo Code',
      'Kilo Code',
      'Continue',
      'Block Goose',
      'Sourcegraph Amp',
      'AWS Kiro & Amazon Q',
      'Trae',
    ];
    for (const harness of harnesses) {
      assert.ok(
        readmeContent.includes(harness),
        `README.md missing harness: ${harness}`
      );
    }
  });

  it('documents 15+ supported programming languages for code intelligence', () => {
    assert.ok(readmeContent.includes('15+ Supported Programming Languages'));
    assert.ok(readmeContent.includes('TypeScript'));
    assert.ok(readmeContent.includes('Python'));
    assert.ok(readmeContent.includes('Go'));
    assert.ok(readmeContent.includes('Rust'));
    assert.ok(readmeContent.includes('Java'));
    assert.ok(readmeContent.includes('C#'));
  });

  it('does not expose personal email or WhatsApp phone number in README.md', () => {
    assert.ok(!readmeContent.includes('054-787-5670'), 'README.md must not include WhatsApp phone number');
    assert.ok(!readmeContent.includes('stas@kolivri.com'), 'README.md must not include personal email');
  });
});

describe('install.sh Script Verification', () => {
  const installShPath = path.join(REPO_ROOT, 'install.sh');
  const installShContent = fs.readFileSync(installShPath, 'utf-8');

  it('passes bash syntax check (bash -n)', () => {
    const result = execFileSync('bash', ['-n', installShPath], { encoding: 'utf-8' });
    assert.equal(result, '');
  });

  it('defaults MEMOREAL_URL to https://memoreal.kolivri.com/v1/mcp', () => {
    assert.match(
      installShContent,
      /MEMOREAL_URL="\$\{MEMOREAL_URL:-\$\{MEMORIA_URL:-https:\/\/memoreal\.kolivri\.com\/v1\/mcp\}\}"/
    );
  });

  it('honors XDG_CONFIG_HOME for OPENCODE_DIR', () => {
    assert.match(
      installShContent,
      /OPENCODE_DIR="\$\{XDG_CONFIG_HOME:-\$HOME\/\.config\}\/opencode"/
    );
  });

  it('copies memoreal-ns.mjs, memoreal-ns.cmd, memoreal-hook.mjs, and memoreal-connect-helper.mjs when present', () => {
    assert.ok(installShContent.includes('cp "$SCRIPT_DIR/bin/memoreal-ns.mjs" "$BIN_DIR/memoreal-ns.mjs"'));
    assert.ok(installShContent.includes('cp "$SCRIPT_DIR/bin/memoreal-ns.cmd" "$BIN_DIR/memoreal-ns.cmd"'));
    assert.ok(installShContent.includes('cp "$SCRIPT_DIR/bin/memoreal-hook.mjs" "$BIN_DIR/memoreal-hook.mjs"'));
    assert.ok(installShContent.includes('cp "$SCRIPT_DIR/bin/memoreal-connect-helper.mjs" "$BIN_DIR/memoreal-connect-helper.mjs"'));
  });

  it('copies memoreal-sync.mjs and memoreal-sync-contract.mjs to $BIN_DIR and $OPENCODE_DIR/bin', () => {
    assert.ok(installShContent.includes('cp "$SCRIPT_DIR/bin/memoreal-sync.mjs" "$BIN_DIR/memoreal-sync.mjs"'));
    assert.ok(installShContent.includes('cp "$SCRIPT_DIR/bin/memoreal-sync-contract.mjs" "$BIN_DIR/memoreal-sync-contract.mjs"'));
    assert.ok(installShContent.includes('cp "$SCRIPT_DIR/bin/memoreal-sync.mjs" "$OPENCODE_DIR/bin/memoreal-sync.mjs"'));
    assert.ok(installShContent.includes('cp "$SCRIPT_DIR/bin/memoreal-sync-contract.mjs" "$OPENCODE_DIR/bin/memoreal-sync-contract.mjs"'));
  });
});

describe('bin/memoreal-ns and bin/memoria-ns Namespace Resolvers', () => {
  const memorealNs = path.join(REPO_ROOT, 'bin', 'memoreal-ns');
  const memoriaNs = path.join(REPO_ROOT, 'bin', 'memoria-ns');

  it('strips /.codex/worktrees/ suffix on POSIX paths', () => {
    const output = execFileSync(memorealNs, ['/Users/alice/app/.codex/worktrees/feat-1'], {
      encoding: 'utf-8',
    }).trim();
    assert.equal(output, '-Users-alice-app');
  });

  it('strips /.worktrees/ suffix and converts Windows backslashes and drive colon', () => {
    const output = execFileSync(memorealNs, ['C:\\Users\\alice\\app\\.worktrees\\feat-1'], {
      encoding: 'utf-8',
    }).trim();
    assert.equal(output, 'C-Users-alice-app');
  });

  it('strips /.claude/worktrees/ suffix', () => {
    const output = execFileSync(memorealNs, ['/home/bob/project/.claude/worktrees/task-2'], {
      encoding: 'utf-8',
    }).trim();
    assert.equal(output, '-home-bob-project');
  });

  it('strips /.opencode/worktrees/ suffix', () => {
    const output = execFileSync(memorealNs, ['/home/bob/project/.opencode/worktrees/task-3'], {
      encoding: 'utf-8',
    }).trim();
    assert.equal(output, '-home-bob-project');
  });

  it('strips trailing slashes on POSIX and Windows paths', () => {
    const outPosix = execFileSync(memorealNs, ['/Users/alice/app/'], {
      encoding: 'utf-8',
    }).trim();
    assert.equal(outPosix, '-Users-alice-app');

    const outWin = execFileSync(memorealNs, ['C:\\Users\\alice\\app\\'], {
      encoding: 'utf-8',
    }).trim();
    assert.equal(outWin, 'C-Users-alice-app');

    const outAliasPosix = execFileSync(memoriaNs, ['/Users/alice/app/'], {
      encoding: 'utf-8',
    }).trim();
    assert.equal(outAliasPosix, '-Users-alice-app');

    const outAliasWin = execFileSync(memoriaNs, ['C:\\Users\\alice\\app\\'], {
      encoding: 'utf-8',
    }).trim();
    assert.equal(outAliasWin, 'C-Users-alice-app');
  });

  it('memoria-ns alias behaves identically to memoreal-ns', () => {
    const outCodex = execFileSync(memoriaNs, ['/Users/alice/app/.codex/worktrees/feat-1'], {
      encoding: 'utf-8',
    }).trim();
    assert.equal(outCodex, '-Users-alice-app');

    const outWin = execFileSync(memoriaNs, ['C:\\Users\\alice\\app\\.worktrees\\feat-1'], {
      encoding: 'utf-8',
    }).trim();
    assert.equal(outWin, 'C-Users-alice-app');
  });
});

describe('Claude Code Plugin Manifest (.claude-plugin/plugin.json)', () => {
  const pluginJsonPath = path.join(REPO_ROOT, '.claude-plugin', 'plugin.json');
  const pkgJsonPath = path.join(REPO_ROOT, 'package.json');
  const serverJsonPath = path.join(REPO_ROOT, 'server.json');
  const manifestJsonPath = path.join(REPO_ROOT, 'manifest.json');

  it('exists and conforms to plugin manifest specification', () => {
    assert.ok(fs.existsSync(pluginJsonPath), '.claude-plugin/plugin.json must exist');
    const content = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf-8'));
    assert.equal(content.name, 'memoreal');

    const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
    const server = JSON.parse(fs.readFileSync(serverJsonPath, 'utf-8'));
    const manifest = JSON.parse(fs.readFileSync(manifestJsonPath, 'utf-8'));

    assert.equal(content.version, pkg.version);
    assert.ok(typeof content.description === 'string' && content.description.length > 20);
    assert.equal(content.author?.name, 'Kolivri');
    assert.equal(content.author?.url, 'https://memoreal.kolivri.com');

    assert.match(pkg.version, /^\d+\.\d+\.\d+$/, 'package.json version must be semver');
    assert.equal(server.version, pkg.version, 'server.json root version must match package.json version');
    assert.equal(server.packages?.[0]?.version, pkg.version, 'server.json packages[0].version must match package.json version');
    assert.equal(manifest.version, pkg.version, 'manifest.json version must match package.json version');

    const apiKeyVar = server.packages?.[0]?.environmentVariables?.find((v) => v.name === 'MEMOREAL_API_KEY');
    assert.ok(apiKeyVar, 'server.json must declare MEMOREAL_API_KEY');
    assert.equal(apiKeyVar.isRequired, false, 'server.json MEMOREAL_API_KEY.isRequired must be false');
  });

  it('package.json files array includes .claude-plugin/', () => {
    const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
    assert.ok(Array.isArray(pkg.files));
    assert.ok(
      pkg.files.includes('.claude-plugin/'),
      'package.json#files must include .claude-plugin/'
    );
  });

  it('ensures .cursor-plugin/plugin.json and all packaged manifests omit personal email addresses', () => {
    const cursorPluginPath = path.join(REPO_ROOT, '.cursor-plugin', 'plugin.json');
    assert.ok(fs.existsSync(cursorPluginPath), '.cursor-plugin/plugin.json must exist');
    const cursorPlugin = JSON.parse(fs.readFileSync(cursorPluginPath, 'utf-8'));
    assert.equal(cursorPlugin.author?.email, undefined);
    assert.equal(cursorPlugin.author?.name, 'Kolivri');
    assert.equal(cursorPlugin.author?.url, 'https://memoreal.kolivri.com');

    const manifestFiles = [
      '.cursor-plugin/plugin.json',
      '.claude-plugin/plugin.json',
      'manifest.json',
      'server.json',
      'package.json',
      'README.md',
    ];
    for (const relPath of manifestFiles) {
      const fullPath = path.join(REPO_ROOT, relPath);
      if (fs.existsSync(fullPath)) {
        const raw = fs.readFileSync(fullPath, 'utf-8');
        assert.ok(!raw.includes('@kolivri.com'), `${relPath} must not contain '@kolivri.com'`);
      }
    }
  });

  it('ensures prd/011..015 worktreePaths are relative and omit local user home paths', () => {
    const prdFiles = [
      'prd/011-local-loopback-and-connect-e2e.md',
      'prd/012-opencode-connect-auto-poll.md',
      'prd/013-remove-legacy-memoria-commands.md',
      'prd/014-npx-auto-connect-and-v111-release.md',
      'prd/015-npx-auto-connect-critic-and-pty-remediation.md',
    ];
    const forbiddenUserPathRegex = /\/Users\/(?!alice\b|developer\b|owner\b|\.\.\.)[A-Za-z0-9._-]+/;
    for (const relPath of prdFiles) {
      const fullPath = path.join(REPO_ROOT, relPath);
      assert.ok(fs.existsSync(fullPath), `${relPath} must exist`);
      const raw = fs.readFileSync(fullPath, 'utf-8');
      assert.ok(
        !forbiddenUserPathRegex.test(raw),
        `${relPath} must not contain absolute local user home paths`
      );
    }
  });
});

describe('install.sh Execution & Security Isolation', () => {
  const installShPath = path.join(REPO_ROOT, 'install.sh');

  it('rejects non-HTTPS remote URLs with non-zero exit code', () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-install-url-test-'));
    try {
      const result = spawnSync('bash', [installShPath], {
        env: {
          ...process.env,
          HOME: tmpHome,
          MEMOREAL_URL: 'http://insecure-remote.example.com/v1/mcp',
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        encoding: 'utf-8',
      });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /must use https:\/\//);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it('rejects API keys containing shell metacharacters', () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-install-key-test-'));
    try {
      const maliciousKeys = [
        'mem_dev_key; rm -rf /',
        'key$(whoami)',
        'key`id`',
        'key with spaces',
      ];
      for (const badKey of maliciousKeys) {
        const result = spawnSync('bash', [installShPath], {
          env: {
            ...process.env,
            HOME: tmpHome,
            MEMOREAL_KEY: badKey,
            MEMOREAL_NONINTERACTIVE: '1',
            MEMOREAL_SKIP_CLAUDE_CLI: '1',
          },
          encoding: 'utf-8',
        });
        assert.notEqual(result.status, 0, `Expected failure for key: ${badKey}`);
        assert.match(result.stderr, /Error: Invalid MEMOREAL_KEY format/);
      }
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it('normalizes placeholder API keys to empty string without error', () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-install-ph-test-'));
    try {
      const placeholders = [
        'mem_dev_your_key_here',
        'mem_dev_...',
        '<your_api_key_here>',
        'your_api_key_here',
      ];
      for (const ph of placeholders) {
        const phHome = path.join(tmpHome, ph.replace(/[^A-Za-z0-9_-]/g, '_'));
        fs.mkdirSync(phHome, { recursive: true });
        const result = spawnSync('bash', [installShPath], {
          env: {
            ...process.env,
            HOME: phHome,
            MEMOREAL_KEY: ph,
            MEMOREAL_NONINTERACTIVE: '1',
            MEMOREAL_SKIP_CLAUDE_CLI: '1',
          },
          encoding: 'utf-8',
        });
        assert.equal(result.status, 0, `Failed on placeholder: ${ph}\nSTDERR: ${result.stderr}`);
        const cfgPath = path.join(phHome, '.memoreal', 'config.env');
        assert.ok(fs.existsSync(cfgPath));
        const cfgContent = fs.readFileSync(cfgPath, 'utf-8');
        assert.match(cfgContent, /MEMOREAL_API_KEY=""/);
      }
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it('executes in isolated HOME with XDG_CONFIG_HOME, provisions dual memoreal/memoria configs', () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-install-isolated-'));
    const tmpXdg = path.join(tmpHome, 'custom_xdg');
    try {
      const testKey = 'mem_dev_live_test_key_abc123';
      const testUrl = 'https://memoreal.kolivri.com/v1/mcp';
      const result = spawnSync('bash', [installShPath], {
        env: {
          ...process.env,
          HOME: tmpHome,
          XDG_CONFIG_HOME: tmpXdg,
          MEMOREAL_KEY: testKey,
          MEMOREAL_URL: testUrl,
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        encoding: 'utf-8',
      });
      assert.equal(result.status, 0, `install.sh failed:\n${result.stderr}`);

      const memorealEnv = path.join(tmpHome, '.memoreal', 'config.env');
      assert.ok(fs.existsSync(memorealEnv));
      const stat = fs.statSync(memorealEnv);
      assert.equal(stat.mode & 0o777, 0o600, 'config.env must be mode 0600');
      const envText = fs.readFileSync(memorealEnv, 'utf-8');
      assert.match(envText, new RegExp(`MEMOREAL_API_KEY="${testKey}"`));
      assert.match(envText, new RegExp(`MEMORIA_API_KEY="${testKey}"`));

      const memoriaEnv = path.join(tmpHome, '.memoria', 'config.env');
      assert.ok(fs.existsSync(memoriaEnv));

      const binDir = path.join(tmpHome, '.memoreal', 'bin');
      assert.ok(fs.existsSync(path.join(binDir, 'memoreal-ns')));
      assert.ok(fs.existsSync(path.join(binDir, 'memoria-ns')));
      assert.ok(fs.existsSync(path.join(binDir, 'memoreal-ns.mjs')));
      assert.ok(fs.existsSync(path.join(binDir, 'memoreal-ns.cmd')));
      assert.ok(fs.existsSync(path.join(binDir, 'memoreal-hook.mjs')));
      assert.ok(fs.existsSync(path.join(binDir, 'memoreal-connect-helper.mjs')));
      assert.ok(fs.existsSync(path.join(binDir, 'memoreal-sync.mjs')));
      assert.ok(fs.existsSync(path.join(binDir, 'memoreal-sync-contract.mjs')));

      const opencodeBin = path.join(tmpXdg, 'opencode', 'bin', 'memoreal-ns.mjs');
      assert.ok(fs.existsSync(opencodeBin), 'Must co-install opencode/bin/memoreal-ns.mjs');
      const opencodeConnectHelper = path.join(tmpXdg, 'opencode', 'bin', 'memoreal-connect-helper.mjs');
      assert.ok(fs.existsSync(opencodeConnectHelper), 'Must co-install opencode/bin/memoreal-connect-helper.mjs');
      const opencodeSyncBin = path.join(tmpXdg, 'opencode', 'bin', 'memoreal-sync.mjs');
      assert.ok(fs.existsSync(opencodeSyncBin), 'Must co-install opencode/bin/memoreal-sync.mjs');
      const opencodeSyncContractBin = path.join(tmpXdg, 'opencode', 'bin', 'memoreal-sync-contract.mjs');
      assert.ok(fs.existsSync(opencodeSyncContractBin), 'Must co-install opencode/bin/memoreal-sync-contract.mjs');

      if (process.platform !== 'win32') {
        const binHelperStat = fs.statSync(path.join(binDir, 'memoreal-connect-helper.mjs'));
        assert.ok((binHelperStat.mode & 0o100) !== 0, 'memoreal-connect-helper.mjs must be executable');
        const opencodeHelperStat = fs.statSync(opencodeConnectHelper);
        assert.ok((opencodeHelperStat.mode & 0o100) !== 0, 'opencode memoreal-connect-helper.mjs must be executable');
        const binSyncStat = fs.statSync(path.join(binDir, 'memoreal-sync.mjs'));
        assert.ok((binSyncStat.mode & 0o100) !== 0, 'memoreal-sync.mjs must be executable');
        const binContractStat = fs.statSync(path.join(binDir, 'memoreal-sync-contract.mjs'));
        assert.ok((binContractStat.mode & 0o100) !== 0, 'memoreal-sync-contract.mjs must be executable');
        const opencodeSyncStat = fs.statSync(opencodeSyncBin);
        assert.ok((opencodeSyncStat.mode & 0o100) !== 0, 'opencode memoreal-sync.mjs must be executable');
        const opencodeSyncContractStat = fs.statSync(opencodeSyncContractBin);
        assert.ok((opencodeSyncContractStat.mode & 0o100) !== 0, 'opencode memoreal-sync-contract.mjs must be executable');
      }

      const pluginsDir = path.join(tmpXdg, 'opencode', 'plugins');
      assert.ok(fs.existsSync(path.join(pluginsDir, 'memoreal-hooks.js')));
      assert.ok(fs.existsSync(path.join(pluginsDir, 'memoria-hooks.js')));

      const opencodeJsonPath = path.join(tmpXdg, 'opencode', 'opencode.json');
      assert.ok(fs.existsSync(opencodeJsonPath));
      const opencodeJson = JSON.parse(fs.readFileSync(opencodeJsonPath, 'utf-8'));
      assert.ok(opencodeJson.mcp.memoreal);
      assert.ok(opencodeJson.mcp.memoria);
      assert.equal(opencodeJson.mcp.memoreal.url, testUrl);
      assert.equal(opencodeJson.mcp.memoria.url, testUrl);
      assert.equal(opencodeJson.mcp.memoreal.headers.Authorization, `Bearer ${testKey}`);
      assert.equal(opencodeJson.mcp.memoria.headers.Authorization, `Bearer ${testKey}`);

      const cursorJsonPath = path.join(tmpHome, '.cursor', 'mcp.json');
      assert.ok(fs.existsSync(cursorJsonPath));
      const cursorJson = JSON.parse(fs.readFileSync(cursorJsonPath, 'utf-8'));
      assert.ok(cursorJson.mcpServers.memoreal);
      assert.ok(cursorJson.mcpServers.memoria);
      assert.equal(cursorJson.mcpServers.memoreal.url, testUrl);
      assert.equal(cursorJson.mcpServers.memoria.url, testUrl);
      assert.equal(cursorJson.mcpServers.memoreal.headers.Authorization, `Bearer ${testKey}`);
      assert.equal(cursorJson.mcpServers.memoria.headers.Authorization, `Bearer ${testKey}`);

      const continueMemoreal = path.join(tmpHome, '.continue', 'mcpServers', 'memoreal.json');
      const continueMemoria = path.join(tmpHome, '.continue', 'mcpServers', 'memoria.json');
      assert.ok(fs.existsSync(continueMemoreal));
      assert.ok(fs.existsSync(continueMemoria));

      const zedJsonPath = path.join(tmpHome, '.config', 'zed', 'settings.json');
      assert.ok(fs.existsSync(zedJsonPath));
      const zedJson = JSON.parse(fs.readFileSync(zedJsonPath, 'utf-8'));
      assert.ok(zedJson.context_servers.memoreal);
      assert.ok(zedJson.context_servers.memoria);

      const updatedUrl = 'https://custom.memoreal.kolivri.com/v1/mcp';
      const updatedKey = 'mem_dev_updated_key_xyz987';
      const rerunResult = spawnSync('bash', [installShPath], {
        env: {
          ...process.env,
          HOME: tmpHome,
          XDG_CONFIG_HOME: tmpXdg,
          MEMOREAL_KEY: updatedKey,
          MEMOREAL_URL: updatedUrl,
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        encoding: 'utf-8',
      });
      assert.equal(rerunResult.status, 0);
      const updatedEnv = fs.readFileSync(memorealEnv, 'utf-8');
      assert.match(updatedEnv, new RegExp(`MEMOREAL_API_KEY="${updatedKey}"`));
      assert.match(updatedEnv, new RegExp(`MEMOREAL_URL="${updatedUrl}"`));

      const updatedOpencodeJson = JSON.parse(fs.readFileSync(opencodeJsonPath, 'utf-8'));
      assert.equal(updatedOpencodeJson.mcp.memoreal.url, updatedUrl);
      assert.equal(updatedOpencodeJson.mcp.memoreal.headers.Authorization, `Bearer ${updatedKey}`);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it('succeeds without jq installed using node fallback', () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-install-nojq-'));
    try {
      const testKey = 'mem_dev_nojq_test_key_123';
      const result = spawnSync('bash', [installShPath], {
        env: {
          ...process.env,
          HOME: tmpHome,
          MEMOREAL_KEY: testKey,
          MEMOREAL_NO_JQ: '1',
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        encoding: 'utf-8',
      });
      assert.equal(result.status, 0, `Failed without jq:\n${result.stderr}`);
      const opencodeJsonPath = path.join(tmpHome, '.config', 'opencode', 'opencode.json');
      assert.ok(fs.existsSync(opencodeJsonPath));
      const opencodeJson = JSON.parse(fs.readFileSync(opencodeJsonPath, 'utf-8'));
      assert.ok(opencodeJson.mcp.memoreal);
      assert.ok(opencodeJson.mcp.memoria);
      assert.equal(opencodeJson.mcp.memoreal.headers.Authorization, `Bearer ${testKey}`);
      assert.equal(opencodeJson.mcp.memoria.headers.Authorization, `Bearer ${testKey}`);

      const cursorJsonPath = path.join(tmpHome, '.cursor', 'mcp.json');
      assert.ok(fs.existsSync(cursorJsonPath));
      const cursorJson = JSON.parse(fs.readFileSync(cursorJsonPath, 'utf-8'));
      assert.ok(cursorJson.mcpServers.memoreal);
      assert.ok(cursorJson.mcpServers.memoria);
      assert.equal(cursorJson.mcpServers.memoreal.headers.Authorization, `Bearer ${testKey}`);
      assert.equal(cursorJson.mcpServers.memoria.headers.Authorization, `Bearer ${testKey}`);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  function runInstallPty(steps, customEnv) {
    const cleanEnv = { ...process.env, ...customEnv };
    if (!customEnv.MEMOREAL_KEY) delete cleanEnv.MEMOREAL_KEY;
    if (!customEnv.MEMORIA_KEY) delete cleanEnv.MEMORIA_KEY;
    if (!customEnv.MEMOREAL_API_KEY) delete cleanEnv.MEMOREAL_API_KEY;
    if (!customEnv.MEMORIA_API_KEY) delete cleanEnv.MEMORIA_API_KEY;

    const pythonScript = `
import os, pty, subprocess, select, sys, time, json

env = json.loads(sys.argv[1])
steps = json.loads(sys.argv[2])
cmd = ['bash', sys.argv[3]]

master, slave = pty.openpty()
proc = subprocess.Popen(cmd, stdin=slave, stdout=slave, stderr=slave, close_fds=True, env=env)
os.close(slave)

output = bytearray()
step_idx = 0
start_time = time.time()

while True:
    r, _, _ = select.select([master], [], [], 0.05)
    if master in r:
        try:
            chunk = os.read(master, 1024)
            if not chunk:
                break
            output.extend(chunk)
        except OSError:
            break

    current_text = output.decode('utf-8', errors='ignore')
    if step_idx < len(steps):
        expected = steps[step_idx].get("expect", "")
        if not expected or expected in current_text:
            delay = steps[step_idx].get("delay", 0)
            if delay > 0:
                time.sleep(delay)
            to_send = steps[step_idx].get("send", "").encode('utf-8')
            os.write(master, to_send)
            step_idx += 1

    if proc.poll() is not None:
        while True:
            r, _, _ = select.select([master], [], [], 0.05)
            if master in r:
                try:
                    chunk = os.read(master, 1024)
                    if not chunk:
                        break
                    output.extend(chunk)
                except OSError:
                    break
            else:
                break
        break

    if time.time() - start_time > 15:
        proc.kill()
        break

proc.wait()
os.close(master)
sys.stdout.write(json.dumps({
    "code": proc.returncode,
    "output": output.decode('utf-8', errors='ignore'),
    "duration_ms": int((time.time() - start_time) * 1000)
}))
`;

    return new Promise((resolve, reject) => {
      const proc = spawn('python3', ['-c', pythonScript, JSON.stringify(cleanEnv), JSON.stringify(steps), installShPath], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';
      proc.stdout.on('data', chunk => { stdout += chunk; });
      proc.stderr.on('data', chunk => { stderr += chunk; });
      proc.on('error', reject);
      proc.on('close', (exitCode) => {
        if (!stdout) {
          reject(new Error(`Python PTY runner exited with ${exitCode} and empty stdout. stderr: ${stderr}`));
          return;
        }
        try {
          resolve(JSON.parse(stdout));
        } catch (e) {
          reject(new Error(`Failed to parse python output: ${stdout}\nstderr: ${stderr}`));
        }
      });
    });
  }

  it('(a) TTY Option 1: authorizes via mock device flow, saves mode 0600 config.env, and does NOT leak api_key to stdout', async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-pty-opt1-'));
    let mockServer;
    try {
      const port = await new Promise((resolve) => {
        mockServer = http.createServer((req, res) => {
          let body = '';
          req.on('data', chunk => { body += chunk; });
          req.on('end', () => {
            if (req.url === '/v1/auth/device/start' && req.method === 'POST') {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                device_code: 'dev_code_test_123',
                user_code: 'USER-789',
                verification_uri: `http://127.0.0.1:${mockServer.address().port}/verify`,
                interval: 1,
                expires_in: 30,
              }));
            } else if (req.url === '/v1/auth/device/poll' && req.method === 'POST') {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                status: 'approved',
                api_key: 'mem_dev_pty_secret_999999',
              }));
            } else {
              res.writeHead(404);
              res.end();
            }
          });
        });
        mockServer.listen(0, '127.0.0.1', () => {
          resolve(mockServer.address().port);
        });
      });

      const res = await runInstallPty(
        [{ expect: 'Select [1-3]', send: '1\n' }],
        {
          HOME: tmpHome,
          MEMOREAL_API_URL: `http://127.0.0.1:${port}`,
          MEMOREAL_URL: `http://127.0.0.1:${port}/v1/mcp`,
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
          MEMOREAL_SKIP_BROWSER_OPEN: '1',
          MEMOREAL_NONINTERACTIVE: '0',
          MEMORIA_NONINTERACTIVE: '0',
        }
      );

      assert.equal(res.code, 0, `install.sh failed with code ${res.code}. Output:\n${res.output}`);
      const cfgPath = path.join(tmpHome, '.memoreal', 'config.env');
      assert.ok(fs.existsSync(cfgPath), 'config.env must exist');
      const stat = fs.statSync(cfgPath);
      assert.equal(stat.mode & 0o777, 0o600, 'config.env must have mode 0600');
      const cfgText = fs.readFileSync(cfgPath, 'utf-8');
      assert.match(cfgText, /MEMOREAL_API_KEY="mem_dev_pty_secret_999999"/);
      assert.match(cfgText, /MEMORIA_API_KEY="mem_dev_pty_secret_999999"/);

      // Verify ZERO secret substring leak to stdout
      assert.ok(!res.output.includes('mem_dev_pty'), 'stdout/stderr must NOT contain secret api_key or prefix');
      assert.match(res.output, /API Key:\s+\(configured — saved to config\.env, mode 0600\)/);
    } finally {
      if (mockServer) mockServer.close();
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it('(b) TTY Option 1: breaks immediately and exits in < 5s when poll returns denied', async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-pty-denied-'));
    let mockServer;
    try {
      const port = await new Promise((resolve) => {
        mockServer = http.createServer((req, res) => {
          let body = '';
          req.on('data', chunk => { body += chunk; });
          req.on('end', () => {
            if (req.url === '/v1/auth/device/start' && req.method === 'POST') {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                device_code: 'dev_code_test_deny',
                user_code: 'USER-DENY',
                verification_uri: `http://127.0.0.1:${mockServer.address().port}/verify`,
                interval: 1,
                expires_in: 300,
              }));
            } else if (req.url === '/v1/auth/device/poll' && req.method === 'POST') {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                status: 'denied',
              }));
            } else {
              res.writeHead(404);
              res.end();
            }
          });
        });
        mockServer.listen(0, '127.0.0.1', () => {
          resolve(mockServer.address().port);
        });
      });

      const startTime = Date.now();
      const res = await runInstallPty(
        [{ expect: 'Select [1-3]', send: '1\n' }],
        {
          HOME: tmpHome,
          MEMOREAL_API_URL: `http://127.0.0.1:${port}`,
          MEMOREAL_URL: `http://127.0.0.1:${port}/v1/mcp`,
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
          MEMOREAL_SKIP_BROWSER_OPEN: '1',
          MEMOREAL_NONINTERACTIVE: '0',
          MEMORIA_NONINTERACTIVE: '0',
        }
      );
      const elapsedMs = Date.now() - startTime;

      assert.equal(res.code, 0, `install.sh failed with code ${res.code}. Output:\n${res.output}`);
      assert.ok(elapsedMs < 5000, `Expected clean exit in < 5000ms, took ${elapsedMs}ms`);
      assert.match(res.output, /Device authorization (denied|access_denied)\. Skipping\./);
    } finally {
      if (mockServer) mockServer.close();
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it('(c) TTY Option 2: pastes hidden API key, saves mode 0600 config.env, and does NOT leak key to stdout', async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-pty-opt2-'));
    try {
      const res = await runInstallPty(
        [
          { expect: 'Select [1-3]', send: '2\n' },
          { expect: 'input hidden', delay: 0.1, send: 'mem_dev_hidden_paste_888888\n' },
        ],
        {
          HOME: tmpHome,
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
          MEMOREAL_SKIP_BROWSER_OPEN: '1',
          MEMOREAL_NONINTERACTIVE: '0',
          MEMORIA_NONINTERACTIVE: '0',
        }
      );

      assert.equal(res.code, 0, `install.sh failed with code ${res.code}. Output:\n${res.output}`);
      const cfgPath = path.join(tmpHome, '.memoreal', 'config.env');
      assert.ok(fs.existsSync(cfgPath));
      const stat = fs.statSync(cfgPath);
      assert.equal(stat.mode & 0o777, 0o600);
      const cfgText = fs.readFileSync(cfgPath, 'utf-8');
      assert.match(cfgText, /MEMOREAL_API_KEY="mem_dev_hidden_paste_888888"/);
      assert.match(cfgText, /MEMORIA_API_KEY="mem_dev_hidden_paste_888888"/);

      // Verify ZERO substring "mem_dev_hidden" in output
      assert.ok(!res.output.includes('mem_dev_hidden'), 'Output must NOT contain secret pasted key');
      assert.match(res.output, /API Key:\s+\(configured — saved to config\.env, mode 0600\)/);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it('(d) TTY Option 3: skips authentication cleanly, sets empty key, and prints unregistered wizard hint', async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-pty-opt3-'));
    try {
      const res = await runInstallPty(
        [{ expect: 'Select [1-3]', send: '3\n' }],
        {
          HOME: tmpHome,
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
          MEMOREAL_SKIP_BROWSER_OPEN: '1',
          MEMOREAL_NONINTERACTIVE: '0',
          MEMORIA_NONINTERACTIVE: '0',
        }
      );

      assert.equal(res.code, 0, `install.sh failed with code ${res.code}. Output:\n${res.output}`);
      const cfgPath = path.join(tmpHome, '.memoreal', 'config.env');
      assert.ok(fs.existsSync(cfgPath));
      const cfgText = fs.readFileSync(cfgPath, 'utf-8');
      assert.match(cfgText, /MEMOREAL_API_KEY=""/);
      assert.match(cfgText, /MEMORIA_API_KEY=""/);

      assert.match(res.output, /API Key:\s+\(not set — In-Chat Setup Wizard will run in Claude Code \/ OpenCode\)/);
      assert.match(res.output, /Wizard:\s+Unregistered — run \/memoreal-connect or click the In-Chat Setup Wizard to activate 1,000 free calls/);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it('(e) normalizes uppercase placeholder MEMOREAL_KEY, and re-running with empty key removes .headers from clients', () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-headers-cleanup-'));
    try {
      const initialKey = 'mem_dev_initial_keyed_install_123';
      const initialRes = spawnSync('bash', [installShPath], {
        env: {
          ...process.env,
          HOME: tmpHome,
          MEMOREAL_KEY: initialKey,
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        encoding: 'utf-8',
      });
      assert.equal(initialRes.status, 0);

      // Verify headers exist initially
      const opencodeJsonPath = path.join(tmpHome, '.config', 'opencode', 'opencode.json');
      const cursorJsonPath = path.join(tmpHome, '.cursor', 'mcp.json');
      const zedJsonPath = path.join(tmpHome, '.config', 'zed', 'settings.json');

      assert.ok(JSON.parse(fs.readFileSync(opencodeJsonPath, 'utf-8')).mcp.memoreal.headers);
      assert.ok(JSON.parse(fs.readFileSync(cursorJsonPath, 'utf-8')).mcpServers.memoreal.headers);
      assert.ok(JSON.parse(fs.readFileSync(zedJsonPath, 'utf-8')).context_servers.memoreal.headers);

      // Re-run with uppercase placeholder key
      const rerunRes = spawnSync('bash', [installShPath], {
        env: {
          ...process.env,
          HOME: tmpHome,
          MEMOREAL_KEY: 'MEM_DEV_YOUR_KEY_HERE',
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        encoding: 'utf-8',
      });
      assert.equal(rerunRes.status, 0);

      const cfgText = fs.readFileSync(path.join(tmpHome, '.memoreal', 'config.env'), 'utf-8');
      assert.match(cfgText, /MEMOREAL_API_KEY=""/);
      assert.match(cfgText, /MEMORIA_API_KEY=""/);

      // Verify .headers are removed across opencode.json, cursor mcp.json, and zed settings.json
      const opencodeDoc = JSON.parse(fs.readFileSync(opencodeJsonPath, 'utf-8'));
      assert.equal(opencodeDoc.mcp.memoreal.headers, undefined, 'opencode.json memoreal.headers must be removed');
      assert.equal(opencodeDoc.mcp.memoria.headers, undefined, 'opencode.json memoria.headers must be removed');

      const cursorDoc = JSON.parse(fs.readFileSync(cursorJsonPath, 'utf-8'));
      assert.equal(cursorDoc.mcpServers.memoreal.headers, undefined, 'cursor mcp.json memoreal.headers must be removed');
      assert.equal(cursorDoc.mcpServers.memoria.headers, undefined, 'cursor mcp.json memoria.headers must be removed');

      const zedDoc = JSON.parse(fs.readFileSync(zedJsonPath, 'utf-8'));
      assert.equal(zedDoc.context_servers.memoreal.headers, undefined, 'zed settings.json memoreal.headers must be removed');
      assert.equal(zedDoc.context_servers.memoria.headers, undefined, 'zed settings.json memoria.headers must be removed');
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it('TTY Option 2: rejects pasted placeholder key with exit 1', async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-pty-opt2-ph-'));
    try {
      const res = await runInstallPty(
        [
          { expect: 'Select [1-3]', send: '2\n' },
          { expect: 'input hidden', delay: 0.1, send: 'mem_dev_your_key_here\n' },
        ],
        {
          HOME: tmpHome,
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
          MEMOREAL_SKIP_BROWSER_OPEN: '1',
          MEMOREAL_NONINTERACTIVE: '0',
          MEMORIA_NONINTERACTIVE: '0',
        }
      );

      assert.notEqual(res.code, 0, 'Must exit with non-zero when placeholder is pasted');
      assert.match(res.output, /Placeholder key/);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it('TTY Option 2: rejects pasted metacharacters with exit 1', async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-pty-opt2-meta-'));
    try {
      const res = await runInstallPty(
        [
          { expect: 'Select [1-3]', send: '2\n' },
          { expect: 'input hidden', delay: 0.1, send: 'bad_key; rm -rf /\n' },
        ],
        {
          HOME: tmpHome,
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
          MEMOREAL_SKIP_BROWSER_OPEN: '1',
          MEMOREAL_NONINTERACTIVE: '0',
          MEMORIA_NONINTERACTIVE: '0',
        }
      );

      assert.notEqual(res.code, 0, 'Must exit with non-zero when metacharacters are pasted');
      assert.match(res.output, /Invalid MEMOREAL_KEY format/);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it('install.sh --local provisions loopback endpoints without API key prompt, persists MEMOREAL_LOCAL_ONLY="1", and preserves settings on re-run', () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-install-local-'));
    try {
      const result = spawnSync('bash', [installShPath, '--local'], {
        env: {
          ...process.env,
          HOME: tmpHome,
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        encoding: 'utf-8',
      });
      assert.equal(result.status, 0, `install.sh --local failed:\n${result.stderr}`);

      const cfgPath = path.join(tmpHome, '.memoreal', 'config.env');
      const legacyCfgPath = path.join(tmpHome, '.memoria', 'config.env');
      assert.ok(fs.existsSync(cfgPath));
      assert.ok(fs.existsSync(legacyCfgPath));
      assert.equal(fs.statSync(cfgPath).mode & 0o777, 0o600);

      const cfgText = fs.readFileSync(cfgPath, 'utf-8');
      assert.match(cfgText, /MEMOREAL_LOCAL_ONLY="1"/);
      assert.match(cfgText, /MEMORIA_LOCAL_ONLY="1"/);
      assert.match(cfgText, /MEMOREAL_URL="http:\/\/127\.0\.0\.1:3000\/v1\/mcp"/);
      assert.match(cfgText, /MEMOREAL_API_URL="http:\/\/127\.0\.0\.1:3000"/);

      const opencodeJsonPath = path.join(tmpHome, '.config', 'opencode', 'opencode.json');
      assert.ok(fs.existsSync(opencodeJsonPath));
      const opencodeJson = JSON.parse(fs.readFileSync(opencodeJsonPath, 'utf-8'));
      assert.equal(opencodeJson.mcp.memoreal.url, 'http://127.0.0.1:3000/v1/mcp');
      assert.equal(opencodeJson.mcp.memoreal.headers, undefined);

      const cursorJsonPath = path.join(tmpHome, '.cursor', 'mcp.json');
      assert.ok(fs.existsSync(cursorJsonPath));
      const cursorJson = JSON.parse(fs.readFileSync(cursorJsonPath, 'utf-8'));
      assert.equal(cursorJson.mcpServers.memoreal.url, 'http://127.0.0.1:3000/v1/mcp');
      assert.equal(cursorJson.mcpServers.memoreal.headers, undefined);

      // Re-run without flags or env vars should preserve MEMOREAL_LOCAL_ONLY and local URL
      const rerunResult = spawnSync('bash', [installShPath], {
        env: {
          ...process.env,
          HOME: tmpHome,
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        encoding: 'utf-8',
      });
      assert.equal(rerunResult.status, 0, `rerun failed:\n${rerunResult.stderr}`);
      const rerunCfgText = fs.readFileSync(cfgPath, 'utf-8');
      assert.match(rerunCfgText, /MEMOREAL_LOCAL_ONLY="1"/);
      assert.match(rerunCfgText, /MEMOREAL_URL="http:\/\/127\.0\.0\.1:3000\/v1\/mcp"/);

      // Explicit --cloud switch restores cloud endpoints
      const cloudResult = spawnSync('bash', [installShPath, '--cloud'], {
        env: {
          ...process.env,
          HOME: tmpHome,
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        encoding: 'utf-8',
      });
      assert.equal(cloudResult.status, 0, `--cloud failed:\n${cloudResult.stderr}`);
      const cloudCfgText = fs.readFileSync(cfgPath, 'utf-8');
      assert.ok(!cloudCfgText.includes('MEMOREAL_LOCAL_ONLY="1"'));
      assert.match(cloudCfgText, /MEMOREAL_URL="https:\/\/memoreal\.kolivri\.com\/v1\/mcp"/);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it('install.sh --local strips trailing /v1/mcp and /mcp from MEMOREAL_API_URL and supports case-insensitive MEMOREAL_LOCAL_ONLY', () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-install-strip-'));
    try {
      const result = spawnSync('bash', [installShPath, '--local'], {
        env: {
          ...process.env,
          HOME: tmpHome,
          MEMOREAL_API_URL: 'http://127.0.0.1:3000/v1/mcp',
          MEMOREAL_LOCAL_ONLY: 'True',
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        encoding: 'utf-8',
      });
      assert.equal(result.status, 0, `install.sh failed:\n${result.stderr}`);

      const cfgPath = path.join(tmpHome, '.memoreal', 'config.env');
      assert.ok(fs.existsSync(cfgPath));
      const cfgText = fs.readFileSync(cfgPath, 'utf-8');
      assert.match(cfgText, /MEMOREAL_LOCAL_ONLY="1"/);
      assert.match(cfgText, /MEMOREAL_URL="http:\/\/127\.0\.0\.1:3000\/v1\/mcp"/);
      assert.match(cfgText, /MEMOREAL_API_URL="http:\/\/127\.0\.0\.1:3000"/);
      assert.ok(!cfgText.includes('/v1/mcp/v1/mcp'), 'Must never produce double /v1/mcp');

      const opencodeJsonPath = path.join(tmpHome, '.config', 'opencode', 'opencode.json');
      assert.ok(fs.existsSync(opencodeJsonPath));
      const opencodeJson = JSON.parse(fs.readFileSync(opencodeJsonPath, 'utf-8'));
      assert.equal(opencodeJson.mcp.memoreal.url, 'http://127.0.0.1:3000/v1/mcp');

      const cursorJsonPath = path.join(tmpHome, '.cursor', 'mcp.json');
      assert.ok(fs.existsSync(cursorJsonPath));
      const cursorJson = JSON.parse(fs.readFileSync(cursorJsonPath, 'utf-8'));
      assert.equal(cursorJson.mcpServers.memoreal.url, 'http://127.0.0.1:3000/v1/mcp');

      // Case-insensitive MEMOREAL_LOCAL_ONLY="False" in env overrides saved config
      const falseResult = spawnSync('bash', [installShPath], {
        env: {
          ...process.env,
          HOME: tmpHome,
          MEMOREAL_LOCAL_ONLY: 'False',
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        encoding: 'utf-8',
      });
      assert.equal(falseResult.status, 0, `install.sh with False failed:\n${falseResult.stderr}`);
      const falseCfgText = fs.readFileSync(cfgPath, 'utf-8');
      assert.ok(!falseCfgText.includes('MEMOREAL_LOCAL_ONLY="1"'));
      assert.match(falseCfgText, /MEMOREAL_URL="https:\/\/memoreal\.kolivri\.com\/v1\/mcp"/);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it('install.sh Cloud mode preserves existing local memoria entries across opencode, cursor, continue, and zed (both jq and node fallbacks)', () => {
    for (const noJq of ['0', '1']) {
      const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), `memoreal-install-preserve-nojq${noJq}-`));
      try {
        const opencodeJsonPath = path.join(tmpHome, '.config', 'opencode', 'opencode.json');
        fs.mkdirSync(path.dirname(opencodeJsonPath), { recursive: true });
        fs.writeFileSync(opencodeJsonPath, JSON.stringify({
          $schema: 'https://opencode.ai/config.json',
          mcp: {
            memoria: {
              type: 'remote',
              url: 'http://localhost:3000/v1/mcp',
              enabled: true,
            },
          },
        }, null, 2));

        const cursorJsonPath = path.join(tmpHome, '.cursor', 'mcp.json');
        fs.mkdirSync(path.dirname(cursorJsonPath), { recursive: true });
        fs.writeFileSync(cursorJsonPath, JSON.stringify({
          mcpServers: {
            memoria: {
              command: '~/.memoria/bin/memoria',
              args: ['serve', '--port', '3000'],
            },
          },
        }, null, 2));

        const continueJsonPath = path.join(tmpHome, '.continue', 'mcpServers', 'memoria.json');
        fs.mkdirSync(path.dirname(continueJsonPath), { recursive: true });
        fs.writeFileSync(continueJsonPath, JSON.stringify({
          name: 'memoria',
          type: 'http',
          url: 'http://127.0.0.1:3000/v1/mcp',
          mcpServers: {
            memoria: {
              type: 'http',
              url: 'http://127.0.0.1:3000/v1/mcp',
            },
          },
        }, null, 2));

        const zedJsonPath = path.join(tmpHome, '.config', 'zed', 'settings.json');
        fs.mkdirSync(path.dirname(zedJsonPath), { recursive: true });
        fs.writeFileSync(zedJsonPath, JSON.stringify({
          context_servers: {
            memoria: {
              url: 'http://localhost:3000/v1/mcp',
            },
          },
        }, null, 2));

        const testKey = 'mem_dev_cloud_123';
        const result = spawnSync('bash', [installShPath], {
          env: {
            ...process.env,
            HOME: tmpHome,
            MEMOREAL_API_KEY: testKey,
            MEMOREAL_NO_JQ: noJq,
            MEMOREAL_NONINTERACTIVE: '1',
            MEMOREAL_SKIP_CLAUDE_CLI: '1',
          },
          encoding: 'utf-8',
        });
        assert.equal(result.status, 0, `install.sh failed (noJq=${noJq}):\n${result.stderr}`);

        // opencode.json check
        const opencodeDoc = JSON.parse(fs.readFileSync(opencodeJsonPath, 'utf-8'));
        assert.equal(opencodeDoc.mcp.memoreal.url, 'https://memoreal.kolivri.com/v1/mcp');
        assert.equal(opencodeDoc.mcp.memoreal.headers?.Authorization, `Bearer ${testKey}`);
        assert.equal(opencodeDoc.mcp.memoria.url, 'http://localhost:3000/v1/mcp', 'Must preserve local memoria URL in opencode.json');
        assert.equal(opencodeDoc.mcp.memoria.headers, undefined, 'Must not attach cloud Authorization header to local memoria');

        // cursor mcp.json check (command-based local memoria preservation)
        const cursorDoc = JSON.parse(fs.readFileSync(cursorJsonPath, 'utf-8'));
        assert.equal(cursorDoc.mcpServers.memoreal.url, 'https://memoreal.kolivri.com/v1/mcp');
        assert.equal(cursorDoc.mcpServers.memoreal.headers?.Authorization, `Bearer ${testKey}`);
        assert.equal(cursorDoc.mcpServers.memoria.command, '~/.memoria/bin/memoria', 'Must preserve local command in cursor mcp.json');
        assert.deepEqual(cursorDoc.mcpServers.memoria.args, ['serve', '--port', '3000']);
        assert.equal(cursorDoc.mcpServers.memoria.headers, undefined);

        // continue json check
        const continueDoc = JSON.parse(fs.readFileSync(continueJsonPath, 'utf-8'));
        assert.equal(continueDoc.url, 'http://127.0.0.1:3000/v1/mcp', 'Must preserve local continue memoria URL');
        assert.equal(continueDoc.headers, undefined);

        // zed settings.json check
        const zedDoc = JSON.parse(fs.readFileSync(zedJsonPath, 'utf-8'));
        assert.equal(zedDoc.context_servers.memoreal.url, 'https://memoreal.kolivri.com/v1/mcp');
        assert.equal(zedDoc.context_servers.memoreal.headers?.Authorization, `Bearer ${testKey}`);
        assert.equal(zedDoc.context_servers.memoria.url, 'http://localhost:3000/v1/mcp', 'Must preserve local memoria URL in zed settings.json');
        assert.equal(zedDoc.context_servers.memoria.headers, undefined, 'Must not attach cloud Authorization header to local memoria');
      } finally {
        fs.rmSync(tmpHome, { recursive: true, force: true });
      }
    }
  });
});

describe('Repository Security & Supply-Chain Hardening', () => {
  it('SECURITY.md exists, specifies supported version 1.1.x, 0600 mode guarantee, and private vulnerability URL with zero PII', () => {
    const secPath = path.join(REPO_ROOT, 'SECURITY.md');
    assert.ok(fs.existsSync(secPath), 'SECURITY.md must exist');
    const content = fs.readFileSync(secPath, 'utf-8');
    assert.match(content, /1\.1\.x/);
    assert.match(content, /0600/);
    assert.match(content, /https:\/\/github\.com\/kolivritech\/memoreal-mcp\/security\/advisories\/new/);
    assert.ok(!content.includes('054-787-5670'), 'SECURITY.md must not include WhatsApp phone number');
    assert.ok(!content.includes('@kolivri.com'), 'SECURITY.md must not include personal email');
  });

  it('.github/dependabot.yml exists and configures weekly updates for npm and github-actions', () => {
    const depPath = path.join(REPO_ROOT, '.github', 'dependabot.yml');
    assert.ok(fs.existsSync(depPath), '.github/dependabot.yml must exist');
    const content = fs.readFileSync(depPath, 'utf-8');
    assert.match(content, /version:\s*2/);
    assert.match(content, /package-ecosystem:\s*["']?npm["']?/);
    assert.match(content, /package-ecosystem:\s*["']?github-actions["']?/);
    assert.match(content, /interval:\s*["']?weekly["']?/);
  });

  it('.github/workflows/ci.yml pins actions/checkout and actions/setup-node to 40-character commit SHAs', () => {
    const ciPath = path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml');
    assert.ok(fs.existsSync(ciPath), '.github/workflows/ci.yml must exist');
    const content = fs.readFileSync(ciPath, 'utf-8');
    assert.match(content, /uses:\s*actions\/checkout@11d5960a326750d5838078e36cf38b85af677262/);
    assert.match(content, /uses:\s*actions\/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020/);
    assert.match(content, /permissions:\s*\n\s*contents:\s*read/);
  });
});

describe('memoreal-connect-helper and Connect Skills Verification', () => {
  it('skills/memoreal-connect/SKILL.md documents action: "wait" and memoreal-connect-helper.mjs without hardcoding claude-code', () => {
    const memorealSkillPath = path.join(REPO_ROOT, 'skills', 'memoreal-connect', 'SKILL.md');

    assert.ok(fs.existsSync(memorealSkillPath), `${memorealSkillPath} must exist`);
    const content = fs.readFileSync(memorealSkillPath, 'utf8');

    // Verifies action: "wait"
    assert.match(content, /action["']?\s*:\s*["']wait["']/);
    assert.match(content, /wait_timeout_sec/);

    // Verifies memoreal-connect-helper.mjs
    assert.match(content, /memoreal-connect-helper\.mjs/);

    // Verifies IDE auto-detection without hardcoding claude-code as sole IDE
    assert.match(content, /opencode/i);
    assert.match(content, /cursor/i);
    assert.match(content, /claude-code/i);
    assert.match(content, /Never hardcode.*claude-code.*when running in OpenCode/i);
    assert.ok(!content.includes('\'{"client_name":"Claude Code","tool":"claude-code"}\''), 'Must not hardcode claude-code in device start payload');
    assert.match(content, /OPENCODE_SESSION_ID/, 'Must check OPENCODE_SESSION_ID in bash fallback');
  });

  it('provisionMemorealAgentAssets provisions memoreal-connect-helper.mjs to ~/.memoreal/bin and opencode/bin', async () => {
    const { provisionMemorealAgentAssets } = await import('../src/config-store.mjs');
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-provision-helper-'));
    const tmpXdg = path.join(tmpHome, 'xdg');
    try {
      const res = provisionMemorealAgentAssets({
        homeDir: tmpHome,
        env: { XDG_CONFIG_HOME: tmpXdg },
        preferredTool: 'opencode',
      });
      assert.ok(Array.isArray(res.provisioned));
      assert.ok(res.provisioned.length > 0);

      const memorealHelper = path.join(tmpHome, '.memoreal', 'bin', 'memoreal-connect-helper.mjs');
      assert.ok(fs.existsSync(memorealHelper), 'Must provision ~/.memoreal/bin/memoreal-connect-helper.mjs');

      const opencodeHelper = path.join(tmpXdg, 'opencode', 'bin', 'memoreal-connect-helper.mjs');
      assert.ok(fs.existsSync(opencodeHelper), 'Must provision opencode/bin/memoreal-connect-helper.mjs');

      if (process.platform !== 'win32') {
        const statMemoreal = fs.statSync(memorealHelper);
        assert.ok((statMemoreal.mode & 0o100) !== 0, 'memoreal-connect-helper.mjs must be executable');
        const statOpencode = fs.statSync(opencodeHelper);
        assert.ok((statOpencode.mode & 0o100) !== 0, 'opencode memoreal-connect-helper.mjs must be executable');
      }
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it('provisionMemorealAgentAssets cleans pre-seeded stale memoria commands and skills', async () => {
    const { provisionMemorealAgentAssets } = await import('../src/config-store.mjs');
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-provision-stale-'));
    const tmpXdg = path.join(tmpHome, 'xdg');
    const opencodeDir = path.join(tmpXdg, 'opencode');
    const claudeDir = path.join(tmpHome, '.claude');
    const codexDir = path.join(tmpHome, '.codex');
    const dotAgentsDir = path.join(tmpHome, '.agents');

    const staleFiles = [
      path.join(opencodeDir, 'commands', 'memoria-connect.md'),
      path.join(opencodeDir, 'commands', 'memoria-doctor.md'),
      path.join(opencodeDir, 'skills', 'memoria-doctor', 'SKILL.md'),
      path.join(claudeDir, 'commands', 'memoria-connect.md'),
      path.join(claudeDir, 'skills', 'memoria-doctor', 'SKILL.md'),
      path.join(codexDir, 'skills', 'memoria-doctor', 'SKILL.md'),
      path.join(dotAgentsDir, 'skills', 'source-command-memoria-doctor', 'SKILL.md'),
    ];

    for (const f of staleFiles) {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, '# stale legacy command\n');
    }

    try {
      provisionMemorealAgentAssets({
        homeDir: tmpHome,
        env: { XDG_CONFIG_HOME: tmpXdg },
        preferredTool: 'opencode',
      });

      for (const f of staleFiles) {
        assert.ok(!fs.existsSync(f), `Stale file ${f} must be removed by provisionMemorealAgentAssets`);
      }
      assert.ok(!fs.existsSync(path.join(opencodeDir, 'skills', 'memoria-doctor')), 'stale skill dir must be removed');
      assert.ok(!fs.existsSync(path.join(dotAgentsDir, 'skills', 'source-command-memoria-doctor')), 'stale source-command dir must be removed');
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it('install.sh actively cleans pre-seeded stale memoria commands and skills', () => {
    const installShPath = path.join(REPO_ROOT, 'install.sh');
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-install-stale-'));
    const tmpXdg = path.join(tmpHome, 'xdg');
    const opencodeDir = path.join(tmpXdg, 'opencode');
    const claudeDir = path.join(tmpHome, '.claude');
    const dotAgentsDir = path.join(tmpHome, '.agents');

    const staleFiles = [
      path.join(claudeDir, 'commands', 'memoria-connect.md'),
      path.join(opencodeDir, 'commands', 'memoria-connect.md'),
      path.join(opencodeDir, 'commands', 'memoria-doctor.md'),
      path.join(opencodeDir, 'skills', 'memoria-doctor', 'SKILL.md'),
      path.join(claudeDir, 'skills', 'memoria-doctor', 'SKILL.md'),
      path.join(dotAgentsDir, 'skills', 'source-command-memoria-doctor', 'SKILL.md'),
    ];

    for (const f of staleFiles) {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, '# stale\n');
    }

    try {
      const result = spawnSync('bash', [installShPath], {
        env: {
          ...process.env,
          HOME: tmpHome,
          XDG_CONFIG_HOME: tmpXdg,
          MEMOREAL_KEY: 'mem_dev_valid_key_for_testing_123',
          MEMOREAL_NONINTERACTIVE: '1',
          MEMOREAL_SKIP_CLAUDE_CLI: '1',
        },
        encoding: 'utf-8',
      });
      assert.equal(result.status, 0, `install.sh failed:\n${result.stderr}`);

      for (const f of staleFiles) {
        assert.ok(!fs.existsSync(f), `install.sh must remove stale file: ${f}`);
      }
      assert.ok(!fs.existsSync(path.join(opencodeDir, 'skills', 'memoria-doctor')), 'stale skill dir must be removed');
      assert.ok(!fs.existsSync(path.join(dotAgentsDir, 'skills', 'source-command-memoria-doctor')), 'stale source-command dir must be removed');
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });
});
