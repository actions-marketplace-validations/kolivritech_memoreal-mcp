import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import cp from 'node:child_process';

import {
  runCliSetupWizard,
  createConnectWizardController,
  openUrlInBrowser,
  normalizeClientToolSlug,
} from '../src/wizard.mjs';

import {
  configureDetectedIdes,
  provisionMemorealAgentAssets,
  resolveOsPaths,
  HARNESS_REGISTRY,
  PACKAGE_ROOT,
} from '../src/config-store.mjs';

import {
  bootstrapProjectContext,
  deriveProjectNamespace,
} from '../src/bootstrap.mjs';

function createMockCloudFetch() {
  return async function mockFetch(url, options = {}) {
    const parsedUrl = new URL(url);
    const pathname = parsedUrl.pathname;

    if (pathname === '/v1/auth/device/start') {
      const body = options.body ? JSON.parse(options.body) : {};
      const toolSuffix = body.tool ? `&tool=${body.tool}` : '';
      return {
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => ({
          device_code: 'dev_code_cross_os_123',
          user_code: 'ABCD-EFGH',
          verification_uri: 'https://memoreal.kolivri.com/connect',
          verification_uri_complete: `https://memoreal.kolivri.com/connect?code=ABCD-EFGH${toolSuffix}`,
          interval: 0.05,
          expires_in: 600,
        }),
      };
    }

    if (pathname === '/v1/auth/device/poll') {
      return {
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => ({
          status: 'approved',
          api_key: 'mem_dev_cross_os_key_999',
          workspace: {
            id: 'ws_cross_os_test',
            name: 'Cross OS Test Workspace',
          },
        }),
      };
    }

    if (pathname === '/v1/mcp') {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ jsonrpc: '2.0', id: 1, result: { status: 'healthy' } }),
        json: async () => ({
          jsonrpc: '2.0',
          id: 1,
          result: { status: 'healthy' },
        }),
      };
    }

    if (pathname === '/v1/health') {
      return {
        ok: true,
        status: 200,
        text: async () => 'Memoreal Cloud healthy (memories: 100, edges: 25)',
        json: async () => ({
          status: 'healthy',
          workspace: { id: 'ws_cross_os_test', name: 'Cross OS Test Workspace' },
        }),
      };
    }

    if (pathname === '/v1/memories/context') {
      return {
        ok: true,
        status: 200,
        text: async () => '<memory_context>\n# Rules\nAlways verify.\n</memory_context>',
        json: async () => ({
          context: '<memory_context>\n# Rules\nAlways verify.\n</memory_context>',
        }),
      };
    }

    // Default mock response for bootstrap or batch endpoints
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true, importedCount: 2, symbolsIndexed: 5 }),
      json: async () => ({ success: true, importedCount: 2, symbolsIndexed: 5 }),
    };
  };
}

// SessionStart executions in this suite pass no cwd option, so the hook process inherits
// the repo root; without a marker there the SessionStart spawn guard fires a real
// detached full sync on any machine exporting credentials or *_LOCAL_ONLY.
const REPO_MEMOREAL_DIR = path.join(process.cwd(), '.memoreal');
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

describe('Cross-OS & 17-Harness End-to-End Suite', () => {
  let repoSyncMarkerState = null;

  before(() => {
    repoSyncMarkerState = seedRepoSyncMarker();
  });

  after(() => {
    restoreRepoSyncMarker(repoSyncMarkerState);
  });

  it('1. Simulated Windows (win32) End-to-End Flow', async () => {
    const winHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-win-home-'));
    const appData = path.join(winHome, 'AppData', 'Roaming');
    const localAppData = path.join(winHome, 'AppData', 'Local');
    const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-win-proj-'));

    const winEnv = {
      USERPROFILE: winHome,
      APPDATA: appData,
      LOCALAPPDATA: localAppData,
    };

    // Pre-create directories and configs for all harnesses on Windows
    // Codex: .codex/config.toml pre-seeded with existing sections, comments, and quoted legacy section
    fs.mkdirSync(path.join(winHome, '.codex'), { recursive: true });
    fs.writeFileSync(
      path.join(winHome, '.codex', 'config.toml'),
      '[mcp_servers."memoreal"]\nurl = "https://old.example.com"\r\n\r\n[[skills.config]]\r\npath = "/custom/skill"\r\n\r\n[model] # comment\r\nprovider = "openai"\r\n',
      'utf8'
    );

    // OpenCode: AppData/Roaming/opencode/AGENTS.md with CRLF
    fs.mkdirSync(path.join(appData, 'opencode'), { recursive: true });
    fs.writeFileSync(
      path.join(appData, 'opencode', 'AGENTS.md'),
      '# OpenCode Agents\r\nUser instructions here.\r\n',
      'utf8'
    );

    // VS Code: AppData/Roaming/Code/User
    fs.mkdirSync(path.join(appData, 'Code', 'User'), { recursive: true });

    // Cline: AppData/Roaming/Code/User/globalStorage/saoudrizwan.claude-dev/settings
    fs.mkdirSync(
      path.join(appData, 'Code', 'User', 'globalStorage', 'saoudrizwan.claude-dev', 'settings'),
      { recursive: true }
    );

    // Roo Code: rooveterinaryinc.roo-cline
    fs.mkdirSync(
      path.join(appData, 'Code', 'User', 'globalStorage', 'rooveterinaryinc.roo-cline', 'settings'),
      { recursive: true }
    );

    // Kilo Code: kilocode.kilo-code
    fs.mkdirSync(
      path.join(appData, 'Code', 'User', 'globalStorage', 'kilocode.kilo-code', 'settings'),
      { recursive: true }
    );

    // Zed: AppData/Roaming/Zed
    fs.mkdirSync(path.join(appData, 'Zed'), { recursive: true });

    // Goose: AppData/Roaming/Block/goose/config
    fs.mkdirSync(path.join(appData, 'Block', 'goose', 'config'), { recursive: true });
    fs.writeFileSync(
      path.join(appData, 'Block', 'goose', 'config', 'config.yaml'),
      'extensions: {} # default empty\n',
      'utf8'
    );

    // Claude Desktop: AppData/Roaming/Claude
    fs.mkdirSync(path.join(appData, 'Claude'), { recursive: true });

    // Claude Code: .claude
    fs.mkdirSync(path.join(winHome, '.claude'), { recursive: true });

    // Cursor: .cursor
    fs.mkdirSync(path.join(winHome, '.cursor'), { recursive: true });

    // Windsurf: .codeium/windsurf
    fs.mkdirSync(path.join(winHome, '.codeium', 'windsurf'), { recursive: true });

    // Gemini CLI: .gemini
    fs.mkdirSync(path.join(winHome, '.gemini'), { recursive: true });

    // Continue: .continue
    fs.mkdirSync(path.join(winHome, '.continue'), { recursive: true });

    // Kiro: .kiro
    fs.mkdirSync(path.join(winHome, '.kiro'), { recursive: true });

    // Amazon Q: .aws/amazonq
    fs.mkdirSync(path.join(winHome, '.aws', 'amazonq'), { recursive: true });

    // Trae: AppData/Roaming/Trae/User
    fs.mkdirSync(path.join(appData, 'Trae', 'User'), { recursive: true });

    // Aider: .aider.conf.yml
    fs.writeFileSync(path.join(winHome, '.aider.conf.yml'), 'model: gpt-4o\r\n', 'utf8');

    // Project directory with CRLF CLAUDE.md and AGENTS.md
    fs.writeFileSync(
      path.join(projectDir, 'package.json'),
      JSON.stringify({ name: 'win-test-proj', version: '1.0.0' }, null, 2),
      'utf8'
    );
    fs.writeFileSync(
      path.join(projectDir, 'CLAUDE.md'),
      '# Project CLAUDE Guidelines\r\nCRLF line 2.\r\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(projectDir, 'AGENTS.md'),
      '# Project AGENTS Guidelines\r\nCRLF line B.\r\n',
      'utf8'
    );

    const spawnCalls = [];
    const mockSpawn = (cmd, args, opts) => {
      spawnCalls.push({ cmd, args, opts });
      return {
        on: () => {},
        unref: () => {},
      };
    };

    const mockFetch = createMockCloudFetch();

    // Execute runCliSetupWizard on simulated Windows targeting codex
    const result = await runCliSetupWizard({
      argv: ['setup', '--browser', '--tool', 'codex'],
      platform: 'win32',
      homeDir: winHome,
      projectDir,
      env: winEnv,
      fetchImpl: mockFetch,
      spawnImpl: mockSpawn,
    });

    assert.equal(result.ok, true);

    // 1. Assert mockSpawn invoked rundll32 with ['url.dll,FileProtocolHandler', ...] preserving &tool=codex
    assert.equal(spawnCalls.length >= 1, true);
    const rundllCall = spawnCalls.find((c) => c.cmd === 'rundll32');
    assert.ok(rundllCall, 'mockSpawn invoked rundll32 on win32');
    assert.equal(rundllCall.args[0], 'url.dll,FileProtocolHandler');
    assert.match(rundllCall.args[1], /https:\/\/memoreal\.kolivri\.com\/connect\?code=ABCD-EFGH/);
    assert.ok(
      rundllCall.args[1].includes('&tool=codex'),
      'preserved &tool=codex without cmd.exe parameter splitting'
    );

    // 2. Assert .codex/config.toml preserved [[skills.config]], [model] # comment, and added [mcp_servers.memoreal] ONCE
    const codexTomlPath = path.join(winHome, '.codex', 'config.toml');
    const codexTomlContent = fs.readFileSync(codexTomlPath, 'utf8');
    assert.ok(codexTomlContent.includes('[[skills.config]]'), 'preserved [[skills.config]]');
    assert.ok(codexTomlContent.includes('path = "/custom/skill"'), 'preserved path = "/custom/skill"');
    assert.ok(codexTomlContent.includes('[model] # comment'), 'preserved [model] # comment');
    assert.ok(codexTomlContent.includes('provider = "openai"'), 'preserved provider = "openai"');
    assert.ok(
      codexTomlContent.includes('[mcp_servers.memoreal]'),
      'added [mcp_servers.memoreal] section'
    );
    const tomlSectionMatches = codexTomlContent.match(/\[mcp_servers(?:\.memoreal|\."memoreal")\]/g) || [];
    assert.equal(tomlSectionMatches.length, 1, '[mcp_servers.memoreal] appears ONCE');
    assert.ok(!codexTomlContent.includes('https://old.example.com'), 'old url replaced');
    assert.ok(
      codexTomlContent.includes('url = "https://memoreal.kolivri.com/v1/mcp"'),
      'configured mcp url'
    );
    assert.ok(
      codexTomlContent.includes('Authorization'),
      'configured authorization header in config.toml'
    );
    assert.ok(fs.existsSync(codexTomlPath + '.bak'), 'created .codex/config.toml.bak');

    const codexSkillPath = path.join(
      winHome,
      '.codex',
      'skills',
      'memoreal-connect',
      'SKILL.md'
    );
    assert.ok(fs.existsSync(codexSkillPath), 'provisioned .codex/skills/memoreal-connect/SKILL.md');

    const codexAgentsPath = path.join(winHome, '.codex', 'AGENTS.md');
    assert.ok(fs.existsSync(codexAgentsPath), 'provisioned .codex/AGENTS.md');
    assert.ok(
      fs.readFileSync(codexAgentsPath, 'utf8').includes('<!-- memoreal:start -->'),
      '.codex/AGENTS.md has memoreal block'
    );

    // 3. Assert Cline, Roo Code, Kilo Code, Continue, and Zed configs use cmd + ['/c', 'npx', '-y', '@kolivri/memoreal-mcp']
    const clinePath = path.join(
      appData,
      'Code',
      'User',
      'globalStorage',
      'saoudrizwan.claude-dev',
      'settings',
      'cline_mcp_settings.json'
    );
    assert.ok(fs.existsSync(clinePath), 'cline config exists');
    const clineJson = JSON.parse(fs.readFileSync(clinePath, 'utf8'));
    assert.equal(clineJson.mcpServers.memoreal.command, 'cmd');
    assert.deepEqual(clineJson.mcpServers.memoreal.args, [
      '/c',
      'npx',
      '-y',
      '@kolivri/memoreal-mcp',
    ]);

    const rooPath = path.join(
      appData,
      'Code',
      'User',
      'globalStorage',
      'rooveterinaryinc.roo-cline',
      'settings',
      'mcp_settings.json'
    );
    assert.ok(fs.existsSync(rooPath), 'roo config exists');
    const rooJson = JSON.parse(fs.readFileSync(rooPath, 'utf8'));
    assert.equal(rooJson.mcpServers.memoreal.command, 'cmd');
    assert.deepEqual(rooJson.mcpServers.memoreal.args, [
      '/c',
      'npx',
      '-y',
      '@kolivri/memoreal-mcp',
    ]);

    const kiloPath = path.join(
      appData,
      'Code',
      'User',
      'globalStorage',
      'kilocode.kilo-code',
      'settings',
      'mcp_settings.json'
    );
    assert.ok(fs.existsSync(kiloPath), 'kilo config exists');
    const kiloJson = JSON.parse(fs.readFileSync(kiloPath, 'utf8'));
    assert.equal(kiloJson.mcpServers.memoreal.command, 'cmd');
    assert.deepEqual(kiloJson.mcpServers.memoreal.args, [
      '/c',
      'npx',
      '-y',
      '@kolivri/memoreal-mcp',
    ]);

    const continuePath = path.join(winHome, '.continue', 'mcpServers', 'memoreal.json');
    assert.ok(fs.existsSync(continuePath), 'continue config exists');
    const continueJson = JSON.parse(fs.readFileSync(continuePath, 'utf8'));
    assert.equal(continueJson.mcpServers.memoreal.command, 'cmd');
    assert.deepEqual(continueJson.mcpServers.memoreal.args, [
      '/c',
      'npx',
      '-y',
      '@kolivri/memoreal-mcp',
    ]);

    const zedPath = path.join(appData, 'Zed', 'settings.json');
    assert.ok(fs.existsSync(zedPath), 'zed config exists');
    const zedJson = JSON.parse(fs.readFileSync(zedPath, 'utf8'));
    assert.equal(zedJson.context_servers.memoreal.command.path, 'cmd');
    assert.deepEqual(zedJson.context_servers.memoreal.command.args, [
      '/c',
      'npx',
      '-y',
      '@kolivri/memoreal-mcp',
    ]);

    // Goose: extensions appears ONCE (no duplicate) and contains name, type, enabled
    const gooseConfigPath = path.join(appData, 'Block', 'goose', 'config', 'config.yaml');
    assert.ok(fs.existsSync(gooseConfigPath), 'goose config exists');
    const gooseYaml = fs.readFileSync(gooseConfigPath, 'utf8');
    const gooseExtOccurrences = gooseYaml.match(/^extensions:/gm) || [];
    assert.equal(gooseExtOccurrences.length, 1, 'extensions: appears ONCE (no duplicate extensions:)');
    assert.ok(gooseYaml.includes('name: memoreal'), 'includes name: memoreal');
    assert.ok(gooseYaml.includes('type: stdio'), 'includes type: stdio');
    assert.ok(gooseYaml.includes('enabled: true'), 'includes enabled: true');
    assert.ok(gooseYaml.includes('cmd: cmd'), 'uses cmd on windows');

    // 4. Assert VS Code AppData/Roaming/Code/User/mcp.json wrote BOTH servers.memoreal and mcpServers.memoreal
    const vscodePath = path.join(appData, 'Code', 'User', 'mcp.json');
    assert.ok(fs.existsSync(vscodePath), 'vscode user mcp.json exists');
    const vscodeJson = JSON.parse(fs.readFileSync(vscodePath, 'utf8'));
    assert.ok(vscodeJson.servers?.memoreal, 'has servers.memoreal');
    assert.equal(vscodeJson.servers.memoreal.type, 'http');
    assert.equal(vscodeJson.servers.memoreal.url, 'https://memoreal.kolivri.com/v1/mcp');
    assert.ok(vscodeJson.mcpServers?.memoreal, 'has mcpServers.memoreal');
    assert.equal(vscodeJson.mcpServers.memoreal.type, 'http');
    assert.equal(vscodeJson.mcpServers.memoreal.url, 'https://memoreal.kolivri.com/v1/mcp');

    // 5. Assert CRLF \r\n was preserved in AppData/Roaming/opencode/AGENTS.md and project CLAUDE.md/AGENTS.md
    const opencodeAgentsPath = path.join(appData, 'opencode', 'AGENTS.md');
    const opencodeAgents = fs.readFileSync(opencodeAgentsPath, 'utf8');
    assert.ok(opencodeAgents.includes('\r\n'), 'CRLF preserved in AppData/Roaming/opencode/AGENTS.md');
    assert.ok(fs.existsSync(opencodeAgentsPath + '.bak'), 'created opencode/AGENTS.md.bak');

    const projClaudePath = path.join(projectDir, 'CLAUDE.md');
    const projClaude = fs.readFileSync(projClaudePath, 'utf8');
    assert.ok(projClaude.includes('\r\n'), 'CRLF preserved in project CLAUDE.md');
    assert.ok(fs.existsSync(projClaudePath + '.bak'), 'created project CLAUDE.md.bak');

    const projAgentsPath = path.join(projectDir, 'AGENTS.md');
    const projAgents = fs.readFileSync(projAgentsPath, 'utf8');
    assert.ok(projAgents.includes('\r\n'), 'CRLF preserved in project AGENTS.md');
    assert.ok(fs.existsSync(projAgentsPath + '.bak'), 'created project AGENTS.md.bak');

    // 6. Assert .claude/settings.json hook commands invoke node ".../.memoreal/bin/memoreal-hook.mjs"
    const claudeSettingsPath = path.join(winHome, '.claude', 'settings.json');
    assert.ok(fs.existsSync(claudeSettingsPath), '.claude/settings.json exists');
    const claudeSettings = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8'));
    assert.ok(claudeSettings.hooks, 'has hooks object');
    assert.ok(claudeSettings.hooks.SessionStart, 'has SessionStart hooks');

    for (const [evtName, groups] of Object.entries(claudeSettings.hooks)) {
      for (const group of groups) {
        for (const hook of group.hooks) {
          assert.match(
            hook.command,
            /^node "[^"]*\/\.memoreal\/bin\/memoreal-hook\.mjs"/,
            `hook ${evtName} command invokes node memoreal-hook.mjs`
          );
        }
      }
    }

    // 7. Verify pure-Node execution of installed memoreal-hook.mjs via process.execPath (zero sh, zero jq)
    const installedHookPath = path.join(winHome, '.memoreal', 'bin', 'memoreal-hook.mjs');
    assert.ok(fs.existsSync(installedHookPath), 'memoreal-hook.mjs exists in bin');
    assert.ok(
      fs.existsSync(path.join(winHome, '.memoreal', 'bin', 'memoreal-ns.cmd')),
      'memoreal-ns.cmd exists in bin'
    );

    // Test SessionStart hook
    const sessionStartOut = cp.execFileSync(
      process.execPath,
      [installedHookPath, 'SessionStart'],
      {
        env: {
          ...process.env,
          ...winEnv,
          MEMOREAL_HOME: winHome,
          MEMOREAL_API_URL: 'http://127.0.0.1:9', // fast fail connection without network wait
        },
        encoding: 'utf8',
      }
    );
    assert.ok(
      sessionStartOut.includes('[memoreal-session-start]'),
      'emitted [memoreal-session-start] prompt'
    );

    // Test UserPromptSubmit hook on correction
    const userPromptOut = cp.execFileSync(
      process.execPath,
      [installedHookPath, 'UserPromptSubmit'],
      {
        input: JSON.stringify({ prompt: 'No, that is incorrect, do not do it that way' }),
        env: {
          ...process.env,
          ...winEnv,
          MEMOREAL_HOME: winHome,
        },
        encoding: 'utf8',
      }
    );
    assert.ok(
      userPromptOut.includes('[memoreal-correction]'),
      'emitted [memoreal-correction] on correction prompt'
    );

    // Test PostToolUse Read on Windows backslash path
    const postToolOut = cp.execFileSync(
      process.execPath,
      [installedHookPath, 'PostToolUse', 'Read'],
      {
        input: JSON.stringify({
          tool_input: { file_path: 'C:\\Users\\alice\\repo\\design-log\\001.md' },
        }),
        env: {
          ...process.env,
          ...winEnv,
          MEMOREAL_HOME: winHome,
        },
        encoding: 'utf8',
      }
    );
    assert.ok(
      postToolOut.includes('[memoreal-recall-doc]'),
      'emitted [memoreal-recall-doc] for Windows path'
    );
    assert.ok(
      postToolOut.includes('C:\\Users\\alice\\repo\\design-log\\001.md'),
      'recalled path preserved backslashes'
    );
  });

  it('2. Simulated Linux (XDG_CONFIG_HOME + CLAUDE_CONFIG_DIR + lowercase claude.md/agents.md) & WSL End-to-End Flow', async () => {
    const linuxHome = fs.mkdtempSync(path.join(os.tmpdir(), 'Jane Doe Linux-'));
    const xdgConfig = path.join(linuxHome, '.custom-config');
    const claudeDir = path.join(linuxHome, '.custom-claude');
    const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-linux-proj-'));

    const linuxEnv = {
      HOME: linuxHome,
      XDG_CONFIG_HOME: xdgConfig,
      CLAUDE_CONFIG_DIR: claudeDir,
      WSL_DISTRO_NAME: 'Ubuntu',
    };

    // Pre-create directories and lowercase files
    fs.mkdirSync(path.join(xdgConfig, 'opencode'), { recursive: true });
    fs.writeFileSync(
      path.join(xdgConfig, 'opencode', 'agents.md'),
      '# OpenCode Lowercase Agents\nInitial instructions.\n',
      'utf8'
    );

    fs.mkdirSync(claudeDir, { recursive: true });
    fs.writeFileSync(
      path.join(claudeDir, 'claude.md'),
      '# Claude Lowercase Instructions\nInitial instructions.\n',
      'utf8'
    );

    // Pre-seed .claude/settings.json with a legacy [memoria-session-start] hook in a path containing spaces
    fs.writeFileSync(
      path.join(claudeDir, 'settings.json'),
      JSON.stringify(
        {
          hooks: {
            SessionStart: [
              {
                matcher: '',
                hooks: [
                  {
                    command:
                      'node "/tmp/Jane Doe/.memoria/bin/memoria-hook.mjs" SessionStart all [memoria-session-start]',
                  },
                ],
              },
            ],
          },
        },
        null,
        2
      ),
      'utf8'
    );

    // Pre-seed Goose config.yaml with default empty extensions
    fs.mkdirSync(path.join(xdgConfig, 'goose'), { recursive: true });
    fs.writeFileSync(
      path.join(xdgConfig, 'goose', 'config.yaml'),
      'extensions: {} # default empty\n',
      'utf8'
    );
    fs.mkdirSync(path.join(xdgConfig, 'amp'), { recursive: true });
    fs.mkdirSync(path.join(xdgConfig, 'zed'), { recursive: true });

    // Project with lowercase claude.md and .claude/CLAUDE.md
    fs.writeFileSync(
      path.join(projectDir, 'package.json'),
      JSON.stringify({ name: 'linux-wsl-proj', version: '1.0.0' }, null, 2),
      'utf8'
    );
    fs.writeFileSync(
      path.join(projectDir, 'claude.md'),
      '# Project Lowercase Claude\nContent.\n',
      'utf8'
    );
    fs.mkdirSync(path.join(projectDir, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, '.claude', 'CLAUDE.md'),
      '# Project Sub Claude\nSub-rules.\n',
      'utf8'
    );

    const spawnCallsWsl = [];
    const mockSpawnWsl = (cmd, args, opts) => {
      spawnCallsWsl.push({ cmd, args, opts });
      return {
        on: () => {},
        unref: () => {},
      };
    };

    const mockFetch = createMockCloudFetch();

    // Test openUrlInBrowser on WSL
    const browserOpened = openUrlInBrowser(
      'https://memoreal.kolivri.com/connect?code=WSL-1234&tool=opencode',
      {
        env: linuxEnv,
        platform: 'linux',
        spawnImpl: mockSpawnWsl,
      }
    );
    assert.equal(browserOpened, true);

    // 1. Assert rundll32.exe was spawned for WSL
    const wslBrowserCall = spawnCallsWsl.find((c) => c.cmd === 'rundll32.exe');
    assert.ok(wslBrowserCall, 'spawned rundll32.exe on WSL Linux');
    assert.equal(wslBrowserCall.args[0], 'url.dll,FileProtocolHandler');
    assert.match(wslBrowserCall.args[1], /https:\/\/memoreal\.kolivri\.com\/connect\?code=WSL-1234/);

    // Run createConnectWizardController
    const controller = createConnectWizardController({
      getApiUrl: () => 'https://memoreal.kolivri.com',
      homeDir: linuxHome,
      projectDir,
      env: linuxEnv,
      platform: 'linux',
      spawnImpl: mockSpawnWsl,
      fetchImpl: mockFetch,
    });

    const startRes = await controller.handleConnectAccount({
      action: 'start',
      client_name: 'opencode',
      open_browser: true,
    });
    assert.equal(startRes.status, 'waiting_for_browser');

    // Wait for the fast poll loop to approve (interval is 50ms)
    await new Promise((resolve) => setTimeout(resolve, 120));

    const statusRes = await controller.handleConnectAccount({ action: 'status' });
    assert.equal(statusRes.status, 'connected');
    controller.close();

    // 2. Assert lowercase claude.md and agents.md were updated IN-PLACE without creating duplicate uppercase files
    const opencodeDir = path.join(xdgConfig, 'opencode');
    const opencodeEntries = fs.readdirSync(opencodeDir);
    assert.ok(opencodeEntries.includes('agents.md'), 'directory contains lowercase agents.md');
    assert.equal(
      opencodeEntries.includes('AGENTS.md'),
      false,
      'no duplicate uppercase AGENTS.md created'
    );
    assert.ok(
      fs.readFileSync(path.join(opencodeDir, 'agents.md'), 'utf8').includes('<!-- memoreal:start -->'),
      'updated agents.md in-place'
    );

    const claudeEntries = fs.readdirSync(claudeDir);
    assert.ok(claudeEntries.includes('claude.md'), 'directory contains lowercase claude.md');
    assert.equal(
      claudeEntries.includes('CLAUDE.md'),
      false,
      'no duplicate uppercase CLAUDE.md created'
    );
    assert.ok(
      fs.readFileSync(path.join(claudeDir, 'claude.md'), 'utf8').includes('<!-- memoreal:start -->'),
      'updated claude.md in-place'
    );

    const projEntries = fs.readdirSync(projectDir);
    assert.ok(projEntries.includes('claude.md'), 'project directory contains lowercase claude.md');
    assert.equal(
      projEntries.includes('CLAUDE.md'),
      false,
      'no duplicate uppercase CLAUDE.md created in project'
    );
    assert.ok(
      fs.readFileSync(path.join(projectDir, 'claude.md'), 'utf8').includes('<!-- memoreal:start -->'),
      'updated project claude.md in-place'
    );

    // 3. Assert Goose, Amp, Zed, OpenCode, and Claude Code configs are valid
    const goosePath = path.join(xdgConfig, 'goose', 'config.yaml');
    assert.ok(fs.existsSync(goosePath), 'goose config.yaml exists');
    const gooseYaml = fs.readFileSync(goosePath, 'utf8');
    const gooseExtMatches = gooseYaml.match(/^extensions:/gm) || [];
    assert.equal(gooseExtMatches.length, 1, 'extensions: appears ONCE in goose config.yaml');
    assert.ok(gooseYaml.includes('name: memoreal'), 'goose config includes name: memoreal');
    assert.ok(gooseYaml.includes('type: stdio'), 'goose config includes type: stdio');
    assert.ok(gooseYaml.includes('enabled: true'), 'goose config includes enabled: true');
    assert.ok(gooseYaml.includes('cmd: npx'), 'goose uses npx on linux');
    assert.ok(gooseYaml.includes('- -y'), 'goose args include -y');

    const ampPath = path.join(xdgConfig, 'amp', 'settings.json');
    assert.ok(fs.existsSync(ampPath), 'amp settings.json exists');
    const ampJson = JSON.parse(fs.readFileSync(ampPath, 'utf8'));
    assert.equal(ampJson['amp.mcpServers']?.memoreal?.url, 'https://memoreal.kolivri.com/v1/mcp');

    const ampAgentsPath = path.join(xdgConfig, 'amp', 'AGENTS.md');
    assert.ok(fs.existsSync(ampAgentsPath), 'amp AGENTS.md provisioned');

    const zedPath = path.join(xdgConfig, 'zed', 'settings.json');
    assert.ok(fs.existsSync(zedPath), 'zed settings.json exists');
    const zedJson = JSON.parse(fs.readFileSync(zedPath, 'utf8'));
    assert.equal(zedJson.context_servers?.memoreal?.command?.path, 'npx');

    const opencodeJsonPath = path.join(xdgConfig, 'opencode', 'opencode.json');
    assert.ok(fs.existsSync(opencodeJsonPath), 'opencode.json exists');
    const opencodeJson = JSON.parse(fs.readFileSync(opencodeJsonPath, 'utf8'));
    assert.equal(opencodeJson.mcp?.memoreal?.type, 'remote');
    assert.equal(opencodeJson.mcp?.memoreal?.url, 'https://memoreal.kolivri.com/v1/mcp');

    const claudeSettingsPath = path.join(claudeDir, 'settings.json');
    assert.ok(fs.existsSync(claudeSettingsPath), 'claude settings.json exists in custom dir');
    const claudeSettings = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8'));
    assert.ok(claudeSettings.hooks?.SessionStart, 'claude hooks configured');

    const sessionStartGroup = claudeSettings.hooks.SessionStart.find((g) => (g.matcher || '') === '');
    assert.ok(sessionStartGroup, 'found SessionStart group');
    assert.equal(sessionStartGroup.hooks.length, 1, 'legacy hook upgraded in-place (not duplicated!)');

    const upgradedCmd = sessionStartGroup.hooks[0].command;
    assert.ok(
      upgradedCmd.includes('"[memoreal-session-start]"'),
      'generated hook command quotes "[memoreal-session-start]"'
    );
    assert.ok(
      upgradedCmd.includes(linuxHome.replace(/\\/g, '/')),
      'command quotes path containing spaces'
    );

    // Execute the generated command string directly through zsh -c (if /bin/zsh exists) or sh -c
    const shellBin = fs.existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/sh';
    const shellExec = cp.spawnSync(shellBin, ['-c', upgradedCmd], {
      encoding: 'utf8',
      env: {
        ...process.env,
        ...linuxEnv,
        MEMOREAL_HOME: linuxHome,
        MEMOREAL_API_URL: 'http://127.0.0.1:9', // fast fail fetch without network wait
      },
    });
    assert.equal(
      shellExec.status,
      0,
      `executing generated hook command directly through ${shellBin} succeeds with exit code 0`
    );

    // 4. Assert bootstrapProjectContext imported lowercase claude.md and .claude/CLAUDE.md cleanly
    const bootstrapRes = await bootstrapProjectContext({
      projectDir,
      apiUrl: 'https://memoreal.kolivri.com',
      apiKey: 'mem_dev_cross_os_key_999',
      fetchImpl: mockFetch,
    });
    assert.equal(bootstrapRes.success, true);
    assert.equal(bootstrapRes.importedCount >= 1, true);
  });

  it('3. Simulated macOS (darwin) & README.md 5 Market Tracks Check', async () => {
    const macHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-mac-home-'));
    const macEnv = { HOME: macHome };

    // Pre-create macOS app support directories
    const vscodeDir = path.join(macHome, 'Library', 'Application Support', 'Code', 'User');
    const claudeDesktopDir = path.join(macHome, 'Library', 'Application Support', 'Claude');
    const traeDir = path.join(macHome, 'Library', 'Application Support', 'Trae', 'User');
    const zedDir = path.join(macHome, 'Library', 'Application Support', 'Zed');

    fs.mkdirSync(vscodeDir, { recursive: true });
    fs.mkdirSync(claudeDesktopDir, { recursive: true });
    fs.mkdirSync(traeDir, { recursive: true });
    fs.mkdirSync(zedDir, { recursive: true });

    const spawnCallsMac = [];
    const mockSpawnMac = (cmd, args, opts) => {
      spawnCallsMac.push({ cmd, args, opts });
      return {
        on: () => {},
        unref: () => {},
      };
    };

    // Test openUrlInBrowser on darwin
    const opened = openUrlInBrowser('https://memoreal.kolivri.com/connect?code=MAC-4321', {
      env: macEnv,
      platform: 'darwin',
      spawnImpl: mockSpawnMac,
    });
    assert.equal(opened, true);
    assert.equal(spawnCallsMac.length, 1);
    assert.equal(spawnCallsMac[0].cmd, 'open');
    assert.deepEqual(spawnCallsMac[0].args, [
      'https://memoreal.kolivri.com/connect?code=MAC-4321',
    ]);

    // Configure IDEs on darwin
    const idesResult = configureDetectedIdes({
      apiKey: 'mem_dev_mac_key_555',
      apiUrl: 'https://memoreal.kolivri.com',
      homeDir: macHome,
      env: macEnv,
      platform: 'darwin',
    });
    assert.equal(idesResult.updated.length >= 4, true);

    // Verify VS Code User mcp.json has both servers and mcpServers
    const vscodePath = path.join(vscodeDir, 'mcp.json');
    assert.ok(fs.existsSync(vscodePath));
    const vscodeJson = JSON.parse(fs.readFileSync(vscodePath, 'utf8'));
    assert.equal(vscodeJson.servers?.memoreal?.type, 'http');
    assert.equal(vscodeJson.servers?.memoreal?.url, 'https://memoreal.kolivri.com/v1/mcp');
    assert.equal(vscodeJson.mcpServers?.memoreal?.type, 'http');

    // Verify Claude Desktop config has Authorization header
    const claudeDesktopPath = path.join(claudeDesktopDir, 'claude_desktop_config.json');
    assert.ok(fs.existsSync(claudeDesktopPath));
    const claudeJson = JSON.parse(fs.readFileSync(claudeDesktopPath, 'utf8'));
    assert.equal(claudeJson.mcpServers?.memoreal?.type, 'http');
    assert.equal(
      claudeJson.mcpServers?.memoreal?.headers?.Authorization,
      'Bearer mem_dev_mac_key_555'
    );

    // Verify Trae User mcp.json
    const traePath = path.join(traeDir, 'mcp.json');
    assert.ok(fs.existsSync(traePath));
    const traeJson = JSON.parse(fs.readFileSync(traePath, 'utf8'));
    assert.equal(traeJson.mcpServers?.memoreal?.url, 'https://memoreal.kolivri.com/v1/mcp');

    // Verify Zed on darwin
    const zedPath = path.join(zedDir, 'settings.json');
    assert.ok(fs.existsSync(zedPath));
    const zedJson = JSON.parse(fs.readFileSync(zedPath, 'utf8'));
    assert.equal(zedJson.context_servers?.memoreal?.command?.path, 'npx');

    // Verify README.md contains all 5 Market Tracks and all 17 local AI agent harnesses
    const readmePath = path.join(PACKAGE_ROOT, 'README.md');
    assert.ok(fs.existsSync(readmePath), 'README.md exists');
    const readme = fs.readFileSync(readmePath, 'utf8');

    // Verify 5 Market Tracks
    assert.ok(
      readme.includes('## The 5 Market Tracks & Automated Feature Showcases'),
      'README has Market Tracks section'
    );
    assert.ok(
      readme.includes('Software Developers & Engineering Teams') &&
        readme.includes('organizational'),
      'Track 1: organizational'
    );
    assert.ok(
      readme.includes('Automated Call & Customer Support Centers') &&
        readme.includes('support'),
      'Track 2: support'
    );
    assert.ok(
      readme.includes('Autonomous & Multi-Agent Builders') &&
        readme.includes('operational'),
      'Track 3: operational'
    );
    assert.ok(
      readme.includes('Sales, CRM & Revenue Operations AI') &&
        readme.includes('sales'),
      'Track 4: sales'
    );
    assert.ok(
      readme.includes('Security- & Compliance-First Organizations') &&
        readme.includes('research'),
      'Track 5: research'
    );

    // Verify all 17 local AI agent harnesses documented in README.md
    const expectedHarnesses = [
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
      'Goose',
      'Amp',
      'Kiro',
      'Amazon Q',
      'Trae',
    ];

    for (const harness of expectedHarnesses) {
      assert.ok(
        readme.includes(harness),
        `README.md documents harness: ${harness}`
      );
    }

    assert.ok(readme.includes('config.toml'), 'README.md documents config.toml');
  });

  it('4. HARNESS_REGISTRY contains all 17+ local AI agent harnesses and slugs normalize', () => {
    assert.equal(HARNESS_REGISTRY.length >= 17, true);
    const registryIds = HARNESS_REGISTRY.map((h) => h.id);

    const requiredSlugs = [
      'opencode',
      'cursor',
      'claude-code',
      'claude-desktop',
      'vscode',
      'windsurf',
      'zed',
      'codex',
      'gemini',
      'cline',
      'roo-code',
      'kilo-code',
      'continue',
      'goose',
      'amp',
      'kiro',
      'amazon-q',
      'trae',
      'aider',
    ];

    for (const slug of requiredSlugs) {
      assert.ok(registryIds.includes(slug), `HARNESS_REGISTRY includes ${slug}`);
      assert.equal(normalizeClientToolSlug(slug), slug, `normalizeClientToolSlug('${slug}') matches`);
    }

    // Windows drive colon stripping in deriveProjectNamespace
    const winProjectDir = 'C:\\Users\\alice\\repo\\.codex\\worktrees\\feat-test';
    const winNamespace = deriveProjectNamespace(winProjectDir);
    assert.equal(winNamespace.includes(':'), false, 'Windows namespace contains zero colons');
    assert.ok(winNamespace.endsWith('repo'), 'strips .codex/worktrees');
  });
});
