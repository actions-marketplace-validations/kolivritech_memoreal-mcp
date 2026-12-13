import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const POLITE_ONBOARDING_ACTION =
  'Polite Onboarding Action: Invite the user in chat to connect their free Memoreal account (1,000 free API calls & memories) in 1 click by calling the connect_account tool (opens Chrome OAuth automatically, zero copy-paste), or share https://memoreal.kolivri.com/connect (terminal wizard: npx -y @kolivri/memoreal-mcp setup). Never ask the user to paste their raw API key into chat.\n\n' +
  'Drive the 3-Click Interactive In-Chat Wizard using AskUserQuestion (Claude Code) or question (OpenCode & Cursor):\n' +
  '- Step 1: Present choice card "Connect in 1 Click via Google / Browser (Recommended)" vs "Skip for this session".\n' +
  '- Step 2: Call connect_account({ action: "start" }), present clickable https://memoreal.kolivri.com/connect?code=XXXX-YYYY link, and immediately call connect_account({ action: "wait", wait_timeout_sec: 120 }) (showing the "I clicked Authorize — Verify" card calling connect_account({ action: "status" }) only if wait times out).\n' +
  '- Step 3: Once connected, present choice card "Yes — Index repo now (Recommended)" vs "Later".\n\n' +
  'For MCP clients without AskUserQuestion/question tools (such as Claude Desktop, Windsurf, VS Code, Cline, or Zed): immediately call connect_account({ action: "start" }), display the clickable verification link, and call connect_account({ action: "wait", wait_timeout_sec: 120 }).';

export const ONBOARDING_WIZARD_PROMPT = POLITE_ONBOARDING_ACTION;

export function isPlaceholderApiKey(raw) {
  if (typeof raw !== 'string') return true;
  let str = raw.trim();
  while ((str.startsWith('"') && str.endsWith('"')) || (str.startsWith("'") && str.endsWith("'"))) {
    str = str.slice(1, -1).trim();
  }
  if (!str) return true;
  if (str.includes('...')) return true;
  if (str.startsWith('<') && str.endsWith('>')) return true;
  if (str.startsWith('${') && str.endsWith('}')) return true;
  const lower = str.toLowerCase();
  if (
    lower === 'mem_dev_your_key_here' ||
    lower === 'your_api_key' ||
    lower === 'your-api-key' ||
    lower === 'your-memoreal-api-key' ||
    lower === 'your_memoreal_api_key' ||
    lower === 'placeholder' ||
    lower.includes('your_key_here') ||
    lower.includes('your_api_key') ||
    lower.includes('your-api-key') ||
    lower.includes('your-memoreal-api-key')
  ) {
    return true;
  }
  return false;
}

export function sanitizeApiKey(raw) {
  if (typeof raw !== 'string') return '';
  let str = raw.trim();
  while ((str.startsWith('"') && str.endsWith('"')) || (str.startsWith("'") && str.endsWith("'"))) {
    str = str.slice(1, -1).trim();
  }
  if (isPlaceholderApiKey(str)) return '';
  if (!/^[A-Za-z0-9_.-]+$/.test(str)) return '';
  return str;
}

export function resolveHomeDir(options = {}) {
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const envHome =
    platform === 'win32'
      ? env.USERPROFILE || env.HOME
      : env.HOME || env.USERPROFILE;
  return (
    options.homeDir ||
    env.MEMOREAL_HOME ||
    envHome ||
    (env.HOMEDRIVE && env.HOMEPATH ? path.join(env.HOMEDRIVE, env.HOMEPATH) : '') ||
    os.homedir()
  );
}

export function resolveOsPaths({ homeDir, env = process.env, platform = process.platform } = {}) {
  const home = resolveHomeDir({ homeDir, env, platform });
  const xdgConfig = env.XDG_CONFIG_HOME || path.join(home, '.config');
  const appData = env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const localAppData = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const claudeDir = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  const codexDir = env.CODEX_HOME || path.join(home, '.codex');
  const vscodeUserDir =
    platform === 'win32'
      ? path.join(appData, 'Code', 'User')
      : platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support', 'Code', 'User')
      : path.join(xdgConfig, 'Code', 'User');
  const vscodeGlobalStorage = path.join(vscodeUserDir, 'globalStorage');
  const traeUserDir =
    platform === 'win32'
      ? path.join(appData, 'Trae', 'User')
      : platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support', 'Trae', 'User')
      : path.join(xdgConfig, 'Trae', 'User');

  const claudeDesktopCandidates =
    platform === 'win32'
      ? [
          path.join(appData, 'Claude', 'claude_desktop_config.json'),
          path.join(localAppData, 'Claude', 'claude_desktop_config.json'),
        ]
      : platform === 'darwin'
      ? [
          path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
          path.join(xdgConfig, 'Claude', 'claude_desktop_config.json'),
          path.join(home, '.config', 'Claude', 'claude_desktop_config.json'),
        ]
      : [
          path.join(xdgConfig, 'Claude', 'claude_desktop_config.json'),
          path.join(home, '.config', 'Claude', 'claude_desktop_config.json'),
        ];
  const claudeDesktopPaths = [...new Set(claudeDesktopCandidates)];

  return {
    home,
    platform,
    xdgConfig,
    appData,
    localAppData,
    vscodeUserDir,
    vscodeGlobalStorage,
    traeUserDir,
    claudeDesktopPaths,
    codexDir,
    claudeDir,
  };
}

export function resolveCaseInsensitiveMdPath(dir, defaultName) {
  try {
    if (fs.existsSync(dir)) {
      const entries = fs.readdirSync(dir);
      const targetLower = defaultName.toLowerCase();
      const match = entries.find((e) => e.toLowerCase() === targetLower);
      if (match) {
        return path.join(dir, match);
      }
    }
  } catch {}
  return path.join(dir, defaultName);
}

export function safeBackupFile(filePath, mode) {
  try {
    if (!fs.existsSync(filePath)) return false;
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile()) return false;
    const bakPath = filePath + '.bak';
    try {
      if (fs.existsSync(bakPath) || fs.lstatSync(bakPath)) {
        if (fs.lstatSync(bakPath).isSymbolicLink()) {
          fs.unlinkSync(bakPath);
        }
      }
    } catch {}
    fs.copyFileSync(filePath, bakPath);
    if (mode !== undefined) {
      try {
        fs.chmodSync(bakPath, mode);
      } catch {}
    }
    return true;
  } catch {
    return false;
  }
}

export const HARNESS_REGISTRY = [
  { id: 'opencode', name: 'OpenCode', configType: 'native' },
  { id: 'cursor', name: 'Cursor', configType: 'mcp.json' },
  { id: 'claude-code', name: 'Claude Code', configType: 'claude.json' },
  { id: 'claude-desktop', name: 'Claude Desktop', configType: 'claude_desktop_config.json' },
  { id: 'codex', name: 'OpenAI Codex', configType: 'config.toml' },
  { id: 'vscode', name: 'VS Code / GitHub Copilot', configType: 'mcp.json' },
  { id: 'windsurf', name: 'Windsurf', configType: 'mcp_config.json' },
  { id: 'zed', name: 'Zed', configType: 'settings.json' },
  { id: 'gemini', name: 'Gemini CLI', configType: 'settings.json' },
  { id: 'cline', name: 'Cline', configType: 'cline_mcp_settings.json' },
  { id: 'roo-code', name: 'Roo Code', configType: 'mcp_settings.json' },
  { id: 'kilo-code', name: 'Kilo Code', configType: 'mcp_settings.json' },
  { id: 'continue', name: 'Continue', configType: 'memoreal.json' },
  { id: 'goose', name: 'Goose', configType: 'config.yaml' },
  { id: 'amp', name: 'Amp', configType: 'settings.json' },
  { id: 'kiro', name: 'AWS Kiro', configType: 'mcp.json' },
  { id: 'amazon-q', name: 'Amazon Q', configType: 'mcp.json' },
  { id: 'trae', name: 'Trae', configType: 'mcp.json' },
  { id: 'aider', name: 'Aider', configType: 'conventions' },
];

for (const entry of HARNESS_REGISTRY) {
  HARNESS_REGISTRY[entry.id] = entry;
}

export const DEFAULT_LOCAL_API_URL = 'http://127.0.0.1:3000';

export function normalizeApiUrl(raw) {
  if (typeof raw !== 'string') return '';
  let url = raw.trim();
  while ((url.startsWith('"') && url.endsWith('"')) || (url.startsWith("'") && url.endsWith("'"))) {
    url = url.slice(1, -1).trim();
  }
  if (!url) return '';
  url = url.replace(/\/(?:v1\/)?mcp(?:\/+)?$/i, '');
  url = url.replace(/\/+$/, '');
  if (!url) return '';

  if (/[\"$`\\\s<>]|\x27/.test(url)) {
    return '';
  }

  const isHttps = /^https:\/\/[A-Za-z0-9._:-]+(?:\/[A-Za-z0-9._/-]*)?$/i.test(url);
  const isLoopbackHttp = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/[A-Za-z0-9._/-]*)?$/i.test(url);

  if (!isHttps && !isLoopbackHttp) {
    return '';
  }

  return url;
}

export function isLocalLoopbackUrl(raw) {
  const norm = normalizeApiUrl(raw);
  return /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(norm);
}

export function parseConfigEnv(content) {
  const result = {};
  if (typeof content !== 'string') return result;
  const lines = content.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const cleanLine = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = cleanLine.indexOf('=');
    if (eqIdx === -1) continue;
    const key = cleanLine.slice(0, eqIdx).trim();
    let val = cleanLine.slice(eqIdx + 1).trim();
    while ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).trim();
    }
    result[key] = val;
  }
  return result;
}

export function readSavedMemorealConfig(options = {}) {
  const env = options.env || process.env;
  let candidates = [];

  const configDir = options.configDir || env.MEMOREAL_CONFIG_DIR;
  const explicitHome = options.homeDir || env.MEMOREAL_HOME;

  if (configDir) {
    candidates = [path.join(configDir, 'config.env')];
  } else if (explicitHome) {
    candidates = [
      path.join(explicitHome, '.memoreal', 'config.env'),
      path.join(explicitHome, '.memoria', 'config.env'),
    ];
  } else {
    const home = resolveHomeDir(options);
    candidates = [
      path.join(home, '.memoreal', 'config.env'),
      path.join(home, '.memoria', 'config.env'),
    ];
  }

  let firstFound = null;

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const content = fs.readFileSync(candidate, 'utf8');
        const parsed = parseConfigEnv(content);
        const apiKey =
          sanitizeApiKey(parsed.MEMOREAL_API_KEY) ||
          sanitizeApiKey(parsed.MEMOREAL_KEY) ||
          sanitizeApiKey(parsed.MEMORIA_API_KEY) ||
          sanitizeApiKey(parsed.MEMORIA_KEY);
        const rawUrl =
          parsed.MEMOREAL_API_URL ||
          parsed.MEMOREAL_URL ||
          parsed.MEMORIA_API_URL ||
          parsed.MEMORIA_URL ||
          '';
        const apiUrl = normalizeApiUrl(rawUrl);
        const rawLo = String(
          parsed.MEMOREAL_LOCAL_ONLY !== undefined && String(parsed.MEMOREAL_LOCAL_ONLY).trim() !== ''
            ? parsed.MEMOREAL_LOCAL_ONLY
            : (parsed.MEMORIA_LOCAL_ONLY ?? '')
        ).trim().toLowerCase();
        const localOnly = rawLo === '1' || rawLo === 'true';
        const entry = { apiKey, apiUrl, localOnly, configPath: candidate };
        if (apiKey || localOnly) {
          return entry;
        }
        if (!firstFound) {
          firstFound = entry;
        }
      }
    } catch {
      // Continue searching next candidate
    }
  }

  return firstFound || { apiKey: '', apiUrl: '', localOnly: false, configPath: null };
}

export function isLocalOnlyMode(options = {}) {
  const env = options.env || process.env;

  if (options.localOnly === true) return true;
  if (options.localOnly === false) return false;

  const rawEnv =
    env.MEMOREAL_LOCAL_ONLY !== undefined && String(env.MEMOREAL_LOCAL_ONLY).trim() !== ''
      ? env.MEMOREAL_LOCAL_ONLY
      : (env.MEMORIA_LOCAL_ONLY !== undefined && String(env.MEMORIA_LOCAL_ONLY).trim() !== ''
          ? env.MEMORIA_LOCAL_ONLY
          : '');
  const rawEnvLo = String(rawEnv).trim().toLowerCase();

  if (rawEnvLo === '1' || rawEnvLo === 'true') {
    return true;
  }

  if (rawEnvLo === '0' || rawEnvLo === 'false') {
    return false;
  }

  if (options.disableConfigFileFallback !== true) {
    const saved = readSavedMemorealConfig(options);
    return Boolean(saved.localOnly);
  }

  return false;
}

export function resolveEffectiveApiKey(overrideKey, options = {}) {
  const env = options.env || process.env;

  const key1 = sanitizeApiKey(overrideKey);
  if (key1) return key1;

  const key2 = sanitizeApiKey(options.runtimePairedApiKey);
  if (key2) return key2;

  const key3 = sanitizeApiKey(options.apiKey);
  if (key3) return key3;

  const key4 =
    sanitizeApiKey(env.MEMOREAL_API_KEY) ||
    sanitizeApiKey(env.MEMOREAL_KEY) ||
    sanitizeApiKey(env.MEMORIA_API_KEY) ||
    sanitizeApiKey(env.MEMORIA_KEY);
  if (key4) return key4;

  const isExplicitEmptyAmbientKey =
    'MEMOREAL_API_KEY' in env &&
    env.MEMOREAL_API_KEY === '' &&
    !options.homeDir &&
    !options.configDir &&
    !env.MEMOREAL_CONFIG_DIR &&
    !env.MEMOREAL_HOME;

  if (options.disableConfigFileFallback === true || isExplicitEmptyAmbientKey) {
    return '';
  }

  const saved = readSavedMemorealConfig(options);
  return saved.apiKey || '';
}

export function resolveEffectiveApiUrl(overrideUrl, options = {}) {
  const env = options.env || process.env;

  const url1 = normalizeApiUrl(overrideUrl);
  if (url1) return url1;

  const url2 = normalizeApiUrl(options.apiUrl);
  if (url2) return url2;

  const url3 = normalizeApiUrl(env.MEMOREAL_API_URL || env.MEMOREAL_URL);
  if (url3) return url3;

  const url4 = normalizeApiUrl(env.MEMORIA_API_URL || env.MEMORIA_URL);
  if (url4) return url4;

  const isExplicitEmptyAmbientKey =
    'MEMOREAL_API_KEY' in env &&
    env.MEMOREAL_API_KEY === '' &&
    !options.homeDir &&
    !options.configDir &&
    !env.MEMOREAL_CONFIG_DIR &&
    !env.MEMOREAL_HOME;

  if (options.disableConfigFileFallback !== true && !isExplicitEmptyAmbientKey) {
    const saved = readSavedMemorealConfig(options);
    if (saved.apiUrl) {
      if (!isLocalOnlyMode(options) || isLocalLoopbackUrl(saved.apiUrl)) {
        return saved.apiUrl;
      }
    }
  }

  if (isLocalOnlyMode(options)) {
    return DEFAULT_LOCAL_API_URL;
  }

  return 'https://memoreal.kolivri.com';
}

export function saveMemorealConfig({ apiKey, apiUrl, homeDir, env, configDir } = {}) {
  const cleanKey = sanitizeApiKey(apiKey);
  if (!cleanKey) {
    throw new Error('Cannot save empty or placeholder Memoreal API key');
  }

  if (apiUrl !== undefined && String(apiUrl).trim() !== '' && !normalizeApiUrl(String(apiUrl))) {
    throw new Error('Invalid or insecure Memoreal API URL');
  }

  const resolvedHome = resolveHomeDir({ homeDir, env });
  const cleanUrl = resolveEffectiveApiUrl(apiUrl, { homeDir, env });
  const mcpUrl = cleanUrl.endsWith('/v1/mcp') ? cleanUrl : `${cleanUrl}/v1/mcp`;

  const configContent =
    `MEMOREAL_URL="${mcpUrl}"\n` +
    `MEMOREAL_API_URL="${cleanUrl}"\n` +
    `MEMOREAL_API_KEY="${cleanKey}"\n` +
    `MEMORIA_URL="${mcpUrl}"\n` +
    `MEMORIA_API_URL="${cleanUrl}"\n` +
    `MEMORIA_API_KEY="${cleanKey}"\n`;

  const writtenPaths = [];

  function writeConfigFile(targetDir) {
    fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(targetDir, 0o700);
    } catch {}

    const targetFile = path.join(targetDir, 'config.env');
    if (fs.existsSync(targetFile)) {
      safeBackupFile(targetFile, 0o600);
    }

    fs.writeFileSync(targetFile, configContent, { mode: 0o600 });
    try {
      fs.chmodSync(targetFile, 0o600);
    } catch {}
    writtenPaths.push(targetFile);
    return targetFile;
  }

  const memorealDir = path.join(resolvedHome, '.memoreal');
  const memoriaDir = path.join(resolvedHome, '.memoria');

  const primaryFile = writeConfigFile(memorealDir);

  let isSameDir = false;
  try {
    if (fs.existsSync(memoriaDir)) {
      const realMemoreal = fs.realpathSync(memorealDir);
      const realMemoria = fs.realpathSync(memoriaDir);
      if (realMemoreal === realMemoria) {
        isSameDir = true;
      }
    }
  } catch {}

  if (!isSameDir) {
    writeConfigFile(memoriaDir);
  }

  const extraDir = configDir || env?.MEMOREAL_CONFIG_DIR;
  if (extraDir) {
    writeConfigFile(extraDir);
  }

  return {
    apiKey: cleanKey,
    apiUrl: cleanUrl,
    configPath: primaryFile,
    writtenPaths,
  };
}

export function configureDetectedIdes({ apiKey, apiUrl, homeDir, env, preferredTool, platform } = {}) {
  const cleanKey = sanitizeApiKey(apiKey);
  const osPaths = resolveOsPaths({ homeDir, env, platform });
  const {
    home: resolvedHome,
    xdgConfig,
    appData,
    localAppData,
    vscodeUserDir,
    vscodeGlobalStorage,
    traeUserDir,
    claudeDesktopPaths,
    codexDir,
  } = osPaths;
  const isWin = (platform || process.platform) === 'win32';
  const localOnly = isLocalOnlyMode({ homeDir: resolvedHome, env });
  const cleanUrl = resolveEffectiveApiUrl(apiUrl, { homeDir: resolvedHome, env, localOnly });
  const mcpUrl = cleanUrl.endsWith('/v1/mcp') ? cleanUrl : `${cleanUrl}/v1/mcp`;

  const updated = [];
  const normalizedPreferred = (preferredTool || '').toLowerCase().trim();

  function writeIdeJson(filePath, newObj, isCreate) {
    if (!isCreate && fs.existsSync(filePath)) {
      safeBackupFile(filePath, 0o600);
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(newObj, null, 2) + '\n', { mode: 0o600 });
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {}
    updated.push({ file: filePath, status: isCreate ? 'created' : 'updated' });
  }

  function readIdeJson(filePath) {
    if (!fs.existsSync(filePath)) {
      return { parsed: null, isCreate: true, malformed: false };
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return { parsed: null, isCreate: false, malformed: true };
      }
      return { parsed, isCreate: false, malformed: false };
    } catch {
      return { parsed: null, isCreate: false, malformed: true };
    }
  }

  // Helper for IDEs using .mcpServers.memoreal HTTP/stdio
  function handleMcpServersIde(filePath, shouldTouch) {
    if (!shouldTouch) return;
    const { parsed, isCreate, malformed } = readIdeJson(filePath);
    if (malformed) {
      updated.push({ file: filePath, status: 'skipped_malformed_json' });
      return;
    }
    const config = parsed || { mcpServers: {} };
    config.mcpServers = config.mcpServers || {};

    const existing = config.mcpServers.memoreal;
    if (existing && (existing.command || existing.type === 'stdio' || (!existing.type && existing.command))) {
      config.mcpServers.memoreal.env = config.mcpServers.memoreal.env || {};
      if (cleanKey) {
        config.mcpServers.memoreal.env.MEMOREAL_API_KEY = cleanKey;
        config.mcpServers.memoreal.env.MEMORIA_API_KEY = cleanKey;
      }
    } else {
      const memorealEntry = {
        type: 'http',
        url: mcpUrl,
      };
      if (cleanKey) {
        memorealEntry.headers = { Authorization: `Bearer ${cleanKey}` };
      }
      config.mcpServers.memoreal = {
        ...(existing || {}),
        ...memorealEntry,
      };
      if (!cleanKey && config.mcpServers.memoreal.headers) {
        delete config.mcpServers.memoreal.headers;
      }
    }
    writeIdeJson(filePath, config, isCreate);
  }

  // Helper for IDEs using stdio entry
  function writeStdioMcpJson(filePath, shouldTouch) {
    if (!shouldTouch) return;
    const { parsed, isCreate, malformed } = readIdeJson(filePath);
    if (malformed) {
      updated.push({ file: filePath, status: 'skipped_malformed_json' });
      return;
    }
    const config = parsed || { mcpServers: {} };
    config.mcpServers = config.mcpServers || {};
    const existingMcp = config.mcpServers.memoreal || {};
    config.mcpServers.memoreal = {
      ...existingMcp,
      command: isWin ? 'cmd' : 'npx',
      args: isWin ? ['/c', 'npx', '-y', '@kolivri/memoreal-mcp'] : ['-y', '@kolivri/memoreal-mcp'],
      env: {
        ...(existingMcp.env || {}),
        ...(cleanKey ? { MEMOREAL_API_KEY: cleanKey } : {}),
        MEMOREAL_API_URL: cleanUrl,
      },
    };
    writeIdeJson(filePath, config, isCreate);
  }

  // Helper for VS Code mcp.json (both servers.memoreal and mcpServers.memoreal)
  function handleVscodeMcp(filePath, shouldTouch) {
    if (!shouldTouch) return;
    const { parsed, isCreate, malformed } = readIdeJson(filePath);
    if (malformed) {
      updated.push({ file: filePath, status: 'skipped_malformed_json' });
      return;
    }
    const config = parsed || {};
    config.servers = config.servers || {};
    config.mcpServers = config.mcpServers || {};

    const serverEntry = {
      type: 'http',
      url: mcpUrl,
      ...(cleanKey ? { headers: { Authorization: `Bearer ${cleanKey}` } } : {}),
    };

    config.servers.memoreal = {
      ...(config.servers.memoreal || {}),
      ...serverEntry,
    };
    if (!cleanKey && config.servers.memoreal.headers) {
      delete config.servers.memoreal.headers;
    }

    const existingMcp = config.mcpServers.memoreal;
    if (existingMcp && (existingMcp.command || existingMcp.type === 'stdio' || (!existingMcp.type && existingMcp.command))) {
      config.mcpServers.memoreal.env = config.mcpServers.memoreal.env || {};
      if (cleanKey) {
        config.mcpServers.memoreal.env.MEMOREAL_API_KEY = cleanKey;
        config.mcpServers.memoreal.env.MEMORIA_API_KEY = cleanKey;
      }
    } else {
      config.mcpServers.memoreal = {
        ...(existingMcp || {}),
        ...serverEntry,
      };
      if (!cleanKey && config.mcpServers.memoreal.headers) {
        delete config.mcpServers.memoreal.headers;
      }
    }

    writeIdeJson(filePath, config, isCreate);
  }

  // Helper for OpenAI Codex config.toml
  function upsertCodexToml(filePath, targetMcpUrl, targetCleanKey) {
    const memorealSectionLines = [
      '[mcp_servers.memoreal]',
      `url = "${targetMcpUrl}"`,
    ];
    if (targetCleanKey) {
      memorealSectionLines.push(`http_headers = { "Authorization" = "Bearer ${targetCleanKey}" }`);
    }

    if (!fs.existsSync(filePath)) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, memorealSectionLines.join('\n') + '\n', { mode: 0o600 });
      try {
        fs.chmodSync(filePath, 0o600);
      } catch {}
      updated.push({ file: filePath, status: 'created' });
      return;
    }

    let raw;
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch {
      updated.push({ file: filePath, status: 'skipped_malformed_toml' });
      return;
    }

    if (raw.includes('\0')) {
      updated.push({ file: filePath, status: 'skipped_malformed_toml' });
      return;
    }

    safeBackupFile(filePath, 0o600);

    const eol = raw.includes('\r\n') ? '\r\n' : '\n';
    const lines = raw.split(/\r?\n/);
    const outLines = [];
    let inMemoreal = false;
    let replaced = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const arrayHeader = line.match(/^\s*\[\[([^\]]+)\]\]\s*(?:#.*)?$/);
      const tableHeader = !arrayHeader ? line.match(/^\s*\[([^\[\]]+)\]\s*(?:#.*)?$/) : null;

      if (arrayHeader) {
        inMemoreal = false;
      } else if (tableHeader) {
        const normSec = tableHeader[1].trim().replace(/["']/g, '').replace(/\s*\.\s*/g, '.');
        if (normSec === 'mcp_servers.memoreal' || normSec.startsWith('mcp_servers.memoreal.')) {
          if (!replaced) {
            outLines.push(...memorealSectionLines);
            replaced = true;
          }
          inMemoreal = true;
          continue;
        } else {
          inMemoreal = false;
        }
      }

      if (!inMemoreal) {
        outLines.push(line);
      }
    }

    if (!replaced) {
      const joined = outLines.join(eol).trimEnd();
      const memBlock = memorealSectionLines.join(eol) + eol;
      const finalContent = joined ? joined + eol + eol + memBlock : memBlock;
      fs.writeFileSync(filePath, finalContent, { mode: 0o600 });
    } else {
      fs.writeFileSync(
        filePath,
        outLines.join(eol) + (outLines[outLines.length - 1] === '' ? '' : eol),
        { mode: 0o600 }
      );
    }
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {}
    updated.push({ file: filePath, status: 'updated' });
  }

  // Helper for Goose config.yaml
  function upsertGooseYaml(filePath, targetApiUrl, targetCleanKey, winTarget) {
    const memorealLines = [
      '  memoreal:',
      '    name: memoreal',
      '    type: stdio',
      '    enabled: true',
      `    cmd: ${winTarget ? 'cmd' : 'npx'}`,
      '    args:',
      ...(winTarget
        ? ['      - /c', '      - npx', '      - -y', '      - "@kolivri/memoreal-mcp"']
        : ['      - -y', '      - "@kolivri/memoreal-mcp"']),
      '    envs:',
      `      MEMOREAL_API_URL: ${targetApiUrl}`,
    ];
    if (targetCleanKey) {
      memorealLines.push(`      MEMOREAL_API_KEY: ${targetCleanKey}`);
    }

    if (!fs.existsSync(filePath)) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const content = `extensions:\n${memorealLines.join('\n')}\n`;
      fs.writeFileSync(filePath, content, { mode: 0o600 });
      try {
        fs.chmodSync(filePath, 0o600);
      } catch {}
      updated.push({ file: filePath, status: 'created' });
      return;
    }

    let raw;
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch {
      updated.push({ file: filePath, status: 'skipped_malformed_yaml' });
      return;
    }

    if (raw.includes('\0')) {
      updated.push({ file: filePath, status: 'skipped_malformed_yaml' });
      return;
    }

    safeBackupFile(filePath, 0o600);

    const eol = raw.includes('\r\n') ? '\r\n' : '\n';
    const lines = raw.split(/\r?\n/);
    const extIndex = lines.findIndex((l) =>
      /^extensions:\s*(?:\{\s*\}|\[\s*\])?\s*(?:#.*)?$/.test(l)
    );

    if (extIndex === -1) {
      const joined = raw.trimEnd();
      const finalContent = joined
        ? `${joined}${eol}${eol}extensions:${eol}${memorealLines.join(eol)}${eol}`
        : `extensions:${eol}${memorealLines.join(eol)}${eol}`;
      fs.writeFileSync(filePath, finalContent, { mode: 0o600 });
      try {
        fs.chmodSync(filePath, 0o600);
      } catch {}
      updated.push({ file: filePath, status: 'updated' });
      return;
    }

    lines[extIndex] = 'extensions:';

    let memorealStart = -1;
    let memorealEnd = -1;
    for (let i = extIndex + 1; i < lines.length; i++) {
      const line = lines[i];
      if (/^[^\s#]/.test(line)) {
        break;
      }
      if (/^ {2}memoreal:\s*$/.test(line)) {
        memorealStart = i;
        memorealEnd = i + 1;
        while (memorealEnd < lines.length) {
          const nextLine = lines[memorealEnd];
          if (/^ {2}[a-zA-Z0-9_-]+:/.test(nextLine) || /^[^\s#]/.test(nextLine)) {
            break;
          }
          memorealEnd++;
        }
        break;
      }
    }

    if (memorealStart !== -1) {
      lines.splice(memorealStart, memorealEnd - memorealStart, ...memorealLines);
    } else {
      lines.splice(extIndex + 1, 0, ...memorealLines);
    }

    fs.writeFileSync(
      filePath,
      lines.join(eol) + (lines[lines.length - 1] === '' ? '' : eol),
      { mode: 0o600 }
    );
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {}
    updated.push({ file: filePath, status: 'updated' });
  }

  // 1. OpenAI Codex: <codexDir>/config.toml and <codexDir>/mcp.json
  const codexTomlPath = path.join(codexDir, 'config.toml');
  const codexJsonPath = path.join(codexDir, 'mcp.json');
  const shouldTouchCodex =
    fs.existsSync(codexDir) ||
    fs.existsSync(codexTomlPath) ||
    fs.existsSync(codexJsonPath) ||
    normalizedPreferred === 'codex';

  if (shouldTouchCodex) {
    upsertCodexToml(codexTomlPath, mcpUrl, cleanKey);
    handleMcpServersIde(codexJsonPath, true);
  }

  // 2. OpenCode: <xdgConfig>/opencode/opencode.json (+ legacy / win32 candidates)
  const opencodeCandidates = [path.join(xdgConfig, 'opencode', 'opencode.json')];
  const legacyOpencode = path.join(resolvedHome, '.config', 'opencode', 'opencode.json');
  if (!opencodeCandidates.includes(legacyOpencode)) {
    opencodeCandidates.push(legacyOpencode);
  }
  if (isWin) {
    const winOpencode = path.join(appData, 'opencode', 'opencode.json');
    if (!opencodeCandidates.includes(winOpencode)) {
      opencodeCandidates.push(winOpencode);
    }
  }

  for (const opencodePath of opencodeCandidates) {
    const opencodeDir = path.dirname(opencodePath);
    const shouldTouchOpencode =
      fs.existsSync(opencodePath) ||
      fs.existsSync(opencodeDir) ||
      (opencodePath === opencodeCandidates[0] && normalizedPreferred === 'opencode');

    if (shouldTouchOpencode) {
      const { parsed, isCreate, malformed } = readIdeJson(opencodePath);
      if (malformed) {
        updated.push({ file: opencodePath, status: 'skipped_malformed_json' });
      } else {
        const config = parsed || {
          '$schema': 'https://opencode.ai/config.json',
          mcp: {},
        };
        config.mcp = config.mcp || {};

        if (config.mcp.memoreal && config.mcp.memoreal.type === 'local') {
          config.mcp.memoreal.environment = config.mcp.memoreal.environment || {};
          if (cleanKey) {
            config.mcp.memoreal.environment.MEMOREAL_API_KEY = cleanKey;
            config.mcp.memoreal.environment.MEMORIA_API_KEY = cleanKey;
          }
        } else {
          const memorealEntry = {
            type: 'remote',
            url: mcpUrl,
            enabled: true,
          };
          if (cleanKey) {
            memorealEntry.headers = { Authorization: `Bearer ${cleanKey}` };
          }
          config.mcp.memoreal = {
            ...(config.mcp.memoreal || {}),
            ...memorealEntry,
          };
          if (!cleanKey && config.mcp.memoreal.headers) {
            delete config.mcp.memoreal.headers;
          }
        }
        if (config.mcpServers?.memoreal) {
          delete config.mcpServers.memoreal;
          if (Object.keys(config.mcpServers).length === 0) {
            delete config.mcpServers;
          }
        }
        writeIdeJson(opencodePath, config, isCreate);
      }
    }
  }

  // 3. Cursor: <resolvedHome>/.cursor/mcp.json
  const cursorPath = path.join(resolvedHome, '.cursor', 'mcp.json');
  const shouldTouchCursor =
    fs.existsSync(cursorPath) ||
    fs.existsSync(path.dirname(cursorPath)) ||
    normalizedPreferred === 'cursor';
  handleMcpServersIde(cursorPath, shouldTouchCursor);

  // 4. Windsurf: <resolvedHome>/.codeium/windsurf/mcp_config.json
  const windsurfPath = path.join(resolvedHome, '.codeium', 'windsurf', 'mcp_config.json');
  const shouldTouchWindsurf =
    fs.existsSync(windsurfPath) ||
    fs.existsSync(path.dirname(windsurfPath)) ||
    normalizedPreferred === 'windsurf';
  handleMcpServersIde(windsurfPath, shouldTouchWindsurf);

  // 5. VS Code / GitHub Copilot: <resolvedHome>/.vscode/mcp.json & <vscodeUserDir>/mcp.json
  const vscodeHomePath = path.join(resolvedHome, '.vscode', 'mcp.json');
  const shouldTouchVscodeHome =
    fs.existsSync(vscodeHomePath) ||
    fs.existsSync(path.dirname(vscodeHomePath)) ||
    normalizedPreferred === 'vscode' ||
    normalizedPreferred === 'copilot';
  handleVscodeMcp(vscodeHomePath, shouldTouchVscodeHome);

  const vscodeUserPath = path.join(vscodeUserDir, 'mcp.json');
  const shouldTouchVscodeUser =
    fs.existsSync(vscodeUserPath) ||
    fs.existsSync(vscodeUserDir) ||
    normalizedPreferred === 'vscode' ||
    normalizedPreferred === 'copilot';
  if (vscodeUserPath !== vscodeHomePath) {
    handleVscodeMcp(vscodeUserPath, shouldTouchVscodeUser);
  }

  // 6. Claude Desktop: OS-specific desktop paths
  for (const desktopPath of claudeDesktopPaths) {
    const shouldTouchDesktop =
      fs.existsSync(desktopPath) ||
      fs.existsSync(path.dirname(desktopPath)) ||
      (desktopPath === claudeDesktopPaths[0] && normalizedPreferred === 'claude-desktop');
    if (shouldTouchDesktop) {
      handleMcpServersIde(desktopPath, true);
    }
  }

  // 7. Claude Code: <resolvedHome>/.claude.json (ONLY if already exists!)
  const claudeCodePath = path.join(resolvedHome, '.claude.json');
  if (fs.existsSync(claudeCodePath)) {
    handleMcpServersIde(claudeCodePath, true);
  }

  // 8. Zed: <xdgConfig>/zed/settings.json, win32 <appData>/Zed/settings.json, darwin Library/...
  const zedCandidates = isWin
    ? [path.join(appData, 'Zed', 'settings.json'), path.join(xdgConfig, 'zed', 'settings.json')]
    : [path.join(xdgConfig, 'zed', 'settings.json')];
  if (platform === 'darwin') {
    const macZed = path.join(resolvedHome, 'Library', 'Application Support', 'Zed', 'settings.json');
    if (!zedCandidates.includes(macZed)) {
      zedCandidates.push(macZed);
    }
  }

  for (const zedPath of zedCandidates) {
    const shouldTouchZed =
      fs.existsSync(zedPath) ||
      fs.existsSync(path.dirname(zedPath)) ||
      (zedPath === zedCandidates[0] && normalizedPreferred === 'zed');

    if (shouldTouchZed) {
      const { parsed, isCreate, malformed } = readIdeJson(zedPath);
      if (malformed) {
        updated.push({ file: zedPath, status: 'skipped_malformed_json' });
      } else {
        const config = parsed || {};
        config.context_servers = config.context_servers || {};
        config.context_servers.memoreal = {
          command: {
            path: isWin ? 'cmd' : 'npx',
            args: isWin
              ? ['/c', 'npx', '-y', '@kolivri/memoreal-mcp']
              : ['-y', '@kolivri/memoreal-mcp'],
            env: {
              ...(cleanKey ? { MEMOREAL_API_KEY: cleanKey } : {}),
              MEMOREAL_API_URL: cleanUrl,
            },
          },
        };
        writeIdeJson(zedPath, config, isCreate);
      }
    }
  }

  // 9. Gemini CLI: <resolvedHome>/.gemini/settings.json
  const geminiPath = path.join(resolvedHome, '.gemini', 'settings.json');
  const shouldTouchGemini =
    fs.existsSync(geminiPath) ||
    fs.existsSync(path.dirname(geminiPath)) ||
    normalizedPreferred === 'gemini' ||
    normalizedPreferred === 'gemini-cli';
  handleMcpServersIde(geminiPath, shouldTouchGemini);

  // 10. Cline: <vscodeGlobalStorage>/saoudrizwan.claude-dev/settings/cline_mcp_settings.json
  const clineDir = path.join(vscodeGlobalStorage, 'saoudrizwan.claude-dev');
  const clinePath = path.join(clineDir, 'settings', 'cline_mcp_settings.json');
  const shouldTouchCline =
    fs.existsSync(clinePath) || fs.existsSync(clineDir) || normalizedPreferred === 'cline';
  writeStdioMcpJson(clinePath, shouldTouchCline);

  // 11. Roo Code: <vscodeGlobalStorage>/rooveterinaryinc.roo-cline/settings/mcp_settings.json
  const rooDir = path.join(vscodeGlobalStorage, 'rooveterinaryinc.roo-cline');
  const rooPath = path.join(rooDir, 'settings', 'mcp_settings.json');
  const shouldTouchRoo =
    fs.existsSync(rooPath) ||
    fs.existsSync(rooDir) ||
    normalizedPreferred === 'roo-code' ||
    normalizedPreferred === 'roo';
  writeStdioMcpJson(rooPath, shouldTouchRoo);

  // 12. Kilo Code: <vscodeGlobalStorage>/kilocode.kilo-code/settings/mcp_settings.json
  const kiloDir = path.join(vscodeGlobalStorage, 'kilocode.kilo-code');
  const kiloPath = path.join(kiloDir, 'settings', 'mcp_settings.json');
  const shouldTouchKilo =
    fs.existsSync(kiloPath) ||
    fs.existsSync(kiloDir) ||
    normalizedPreferred === 'kilo-code' ||
    normalizedPreferred === 'kilo';
  writeStdioMcpJson(kiloPath, shouldTouchKilo);

  // 13. Continue: <resolvedHome>/.continue/mcpServers/memoreal.json
  const continueDir = path.join(resolvedHome, '.continue');
  const continuePath = path.join(continueDir, 'mcpServers', 'memoreal.json');
  const shouldTouchContinue =
    fs.existsSync(continuePath) || fs.existsSync(continueDir) || normalizedPreferred === 'continue';
  writeStdioMcpJson(continuePath, shouldTouchContinue);

  // 14. Goose: <xdgConfig>/goose/config.yaml or <appData>/Block/goose/config/config.yaml
  const gooseCandidates = isWin
    ? [
        path.join(appData, 'Block', 'goose', 'config', 'config.yaml'),
        path.join(xdgConfig, 'goose', 'config.yaml'),
      ]
    : [path.join(xdgConfig, 'goose', 'config.yaml')];

  for (const goosePath of gooseCandidates) {
    const shouldTouchGoose =
      fs.existsSync(goosePath) ||
      fs.existsSync(path.dirname(goosePath)) ||
      (goosePath === gooseCandidates[0] && normalizedPreferred === 'goose');
    if (shouldTouchGoose) {
      upsertGooseYaml(goosePath, cleanUrl, cleanKey, isWin);
    }
  }

  // 15. Sourcegraph Amp: <xdgConfig>/amp/settings.json and win32 <appData>/amp/settings.json
  const ampCandidates = [
    path.join(xdgConfig, 'amp', 'settings.json'),
    ...(isWin ? [path.join(appData, 'amp', 'settings.json')] : []),
  ];
  const uniqueAmpCandidates = [...new Set(ampCandidates)];

  for (const aPath of uniqueAmpCandidates) {
    const shouldTouchAmp =
      fs.existsSync(aPath) ||
      fs.existsSync(path.dirname(aPath)) ||
      (aPath === uniqueAmpCandidates[0] && normalizedPreferred === 'amp');
    if (shouldTouchAmp) {
      const { parsed, isCreate, malformed } = readIdeJson(aPath);
      if (malformed) {
        updated.push({ file: aPath, status: 'skipped_malformed_json' });
      } else {
        const config = parsed || {};
        config['amp.mcpServers'] = config['amp.mcpServers'] || {};
        const memorealEntry = { url: mcpUrl };
        if (cleanKey) {
          memorealEntry.headers = { Authorization: `Bearer ${cleanKey}` };
        }
        config['amp.mcpServers'].memoreal = {
          ...(config['amp.mcpServers'].memoreal || {}),
          ...memorealEntry,
        };
        writeIdeJson(aPath, config, isCreate);
      }
    }
  }

  // 16. AWS Kiro: <resolvedHome>/.kiro/settings/mcp.json
  const kiroDir = path.join(resolvedHome, '.kiro');
  const kiroPath = path.join(kiroDir, 'settings', 'mcp.json');
  const shouldTouchKiro =
    fs.existsSync(kiroPath) ||
    fs.existsSync(path.dirname(kiroPath)) ||
    fs.existsSync(kiroDir) ||
    normalizedPreferred === 'kiro';
  handleMcpServersIde(kiroPath, shouldTouchKiro);

  // 17. Amazon Q: <resolvedHome>/.aws/amazonq/mcp.json
  const qPath = path.join(resolvedHome, '.aws', 'amazonq', 'mcp.json');
  const shouldTouchQ =
    fs.existsSync(qPath) ||
    fs.existsSync(path.dirname(qPath)) ||
    normalizedPreferred === 'amazon-q' ||
    normalizedPreferred === 'amazonq' ||
    normalizedPreferred === 'q';
  handleMcpServersIde(qPath, shouldTouchQ);

  // 18. Trae: <traeUserDir>/mcp.json
  const traePath = path.join(traeUserDir, 'mcp.json');
  const shouldTouchTrae =
    fs.existsSync(traePath) || fs.existsSync(traeUserDir) || normalizedPreferred === 'trae';
  handleMcpServersIde(traePath, shouldTouchTrae);

  return { updated };
}

export function provisionMemorealAgentAssets({ homeDir, projectDir, env, preferredTool, platform } = {}) {
  const osPaths = resolveOsPaths({ homeDir, env, platform });
  const {
    home: resolvedHome,
    xdgConfig,
    appData,
    localAppData,
    vscodeUserDir,
    codexDir,
  } = osPaths;
  const isWin = (platform || process.platform) === 'win32';
  const normalizedPreferred = (preferredTool || '').toLowerCase().trim();
  const provisioned = [];
  const updated = [];
  const skipped = [];

  function recordAction(filePath, status) {
    provisioned.push(filePath);
    updated.push({ file: filePath, status });
  }

  function copyFileWithBak(srcFile, destFile, mode = 0o644) {
    if (!fs.existsSync(srcFile)) return false;
    fs.mkdirSync(path.dirname(destFile), { recursive: true });
    let destExists = false;
    try {
      destExists = fs.existsSync(destFile) || fs.lstatSync(destFile);
    } catch {}

    if (destExists) {
      try {
        if (fs.realpathSync(srcFile) === fs.realpathSync(destFile)) {
          return false;
        }
      } catch {}
      try {
        if (fs.lstatSync(destFile).isSymbolicLink()) {
          fs.unlinkSync(destFile);
          destExists = false;
        }
      } catch {}
    }

    const isCreate = !destExists;
    if (!isCreate) {
      safeBackupFile(destFile, mode);
    }
    fs.copyFileSync(srcFile, destFile);
    if (mode !== undefined) {
      try {
        fs.chmodSync(destFile, mode);
      } catch {}
    }
    recordAction(destFile, isCreate ? 'created' : 'updated');
    return true;
  }

  function copyDirectoryRecursiveWithBak(srcDir, destDir) {
    if (!fs.existsSync(srcDir)) return;
    fs.mkdirSync(destDir, { recursive: true });
    const entries = fs.readdirSync(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      const srcPath = path.join(srcDir, entry.name);
      const destPath = path.join(destDir, entry.name);
      if (entry.isDirectory()) {
        copyDirectoryRecursiveWithBak(srcPath, destPath);
      } else if (entry.isFile()) {
        copyFileWithBak(srcPath, destPath, 0o644);
      }
    }
  }

  const LEGACY_MEMORIA_SKILL_NAMES = [
    'memoria-connect',
    'memoria-doctor',
    'memoria-sync',
    'memoria-sync-code',
    'memoria-wrap-up',
  ];

  function removeLegacyMemoriaCommands(baseDir) {
    if (!baseDir) return;
    for (const name of LEGACY_MEMORIA_SKILL_NAMES) {
      const targets = [
        path.join(baseDir, 'commands', `${name}.md`),
        path.join(baseDir, 'skills', name),
        path.join(baseDir, 'skills', `source-command-${name}`),
      ];
      for (const target of targets) {
        try {
          fs.rmSync(target, { recursive: true, force: true });
        } catch {}
      }
    }
  }

  function getMemorealMarkdownBlock() {
    const claudeMdPath = path.join(PACKAGE_ROOT, 'CLAUDE.md');
    if (fs.existsSync(claudeMdPath)) {
      const content = fs.readFileSync(claudeMdPath, 'utf8');
      const startTag = '<!-- memoreal:start -->';
      const endTag = '<!-- memoreal:end -->';
      const startIdx = content.indexOf(startTag);
      const endIdx = content.indexOf(endTag);
      if (startIdx !== -1 && endIdx !== -1 && endIdx >= startIdx) {
        return content.slice(startIdx, endIdx + endTag.length);
      }
    }
    return '<!-- memoreal:start -->\n## Memoreal Long-Term Memory (32 MCP Tools)\n<!-- memoreal:end -->';
  }

  function upsertMarkdownWithBak(targetFile) {
    const rawBlockContent = getMemorealMarkdownBlock();
    if (!rawBlockContent) return;
    fs.mkdirSync(path.dirname(targetFile), { recursive: true });

    let targetExists = false;
    try {
      targetExists = fs.existsSync(targetFile) || fs.lstatSync(targetFile);
    } catch {}

    if (targetExists) {
      try {
        if (fs.lstatSync(targetFile).isSymbolicLink()) {
          fs.unlinkSync(targetFile);
          targetExists = false;
        }
      } catch {}
    }

    const isCreate = !targetExists;
    if (!isCreate) {
      const existing = fs.readFileSync(targetFile, 'utf8');
      const eol = existing.includes('\r\n') ? '\r\n' : '\n';
      const blockContent =
        eol === '\r\n' ? rawBlockContent.replace(/\r?\n/g, '\r\n') : rawBlockContent;

      safeBackupFile(targetFile, fs.lstatSync(targetFile).mode);

      const memorealRegex = /<!-- memoreal:start -->[\s\S]*?<!-- memoreal:end -->/;
      const memoriaRegex = /<!-- memoria:start -->[\s\S]*?<!-- memoria:end -->/;

      let updatedContent;
      if (memorealRegex.test(existing)) {
        updatedContent = existing.replace(memorealRegex, blockContent);
      } else if (memoriaRegex.test(existing)) {
        updatedContent = existing.replace(memoriaRegex, blockContent);
      } else {
        const trimmed = existing.trimEnd();
        updatedContent = trimmed
          ? `${trimmed}${eol}${eol}${blockContent}${eol}`
          : `${blockContent}${eol}`;
      }
      fs.writeFileSync(targetFile, updatedContent, { mode: 0o644 });
      recordAction(targetFile, 'updated');
    } else {
      fs.writeFileSync(targetFile, `${rawBlockContent}\n`, { mode: 0o644 });
      recordAction(targetFile, 'created');
    }
  }

  // 1. Install <homeDir>/.memoreal/bin/ {memoreal-ns, memoreal-ns.mjs, memoreal-ns.cmd, memoreal-hook.mjs, memoreal-sync-contract.mjs, memoreal-sync.mjs, memoreal-connect-helper.mjs} (0o755) with .bak backup
  const binScripts = ['memoreal-ns', 'memoreal-ns.mjs', 'memoreal-ns.cmd', 'memoreal-hook.mjs', 'memoreal-sync-contract.mjs', 'memoreal-sync.mjs', 'memoreal-connect-helper.mjs'];
  for (const scriptName of binScripts) {
    const binSource = path.join(PACKAGE_ROOT, 'bin', scriptName);
    const binTarget = path.join(resolvedHome, '.memoreal', 'bin', scriptName);
    copyFileWithBak(binSource, binTarget, 0o755);
    const memoriaBinTarget = path.join(resolvedHome, '.memoria', 'bin', scriptName);
    if (fs.existsSync(path.dirname(memoriaBinTarget))) {
      copyFileWithBak(binSource, memoriaBinTarget, 0o755);
    }
  }

  const dotAgentsDir = path.join(resolvedHome, '.agents');
  if (fs.existsSync(dotAgentsDir) || fs.existsSync(path.join(dotAgentsDir, 'skills'))) {
    removeLegacyMemoriaCommands(dotAgentsDir);
  }

  // 2. OpenCode: xdgConfig/opencode (+ legacy ~/.config/opencode and win32 appData/opencode)
  const opencodeDirs = [path.join(xdgConfig, 'opencode')];
  const legacyOpencodeDir = path.join(resolvedHome, '.config', 'opencode');
  if (!opencodeDirs.includes(legacyOpencodeDir)) {
    opencodeDirs.push(legacyOpencodeDir);
  }
  if (isWin) {
    const winOpencodeDir = path.join(appData, 'opencode');
    if (!opencodeDirs.includes(winOpencodeDir)) {
      opencodeDirs.push(winOpencodeDir);
    }
  }

  for (const opDir of opencodeDirs) {
    const shouldTouchOpencode =
      fs.existsSync(opDir) ||
      (opDir === opencodeDirs[0] && normalizedPreferred === 'opencode');

    if (shouldTouchOpencode) {
      removeLegacyMemoriaCommands(opDir);
      const opencodePluginSrc = path.join(PACKAGE_ROOT, 'opencode', 'memoreal-hooks.js');
      const opencodePluginDest = path.join(opDir, 'plugins', 'memoreal-hooks.js');
      copyFileWithBak(opencodePluginSrc, opencodePluginDest, 0o644);

      const opencodeBinSrc = path.join(PACKAGE_ROOT, 'bin', 'memoreal-ns.mjs');
      const opencodeBinDest = path.join(opDir, 'bin', 'memoreal-ns.mjs');
      copyFileWithBak(opencodeBinSrc, opencodeBinDest, 0o755);

      const opencodeConnectSrc = path.join(PACKAGE_ROOT, 'bin', 'memoreal-connect-helper.mjs');
      const opencodeConnectDest = path.join(opDir, 'bin', 'memoreal-connect-helper.mjs');
      copyFileWithBak(opencodeConnectSrc, opencodeConnectDest, 0o755);

      const skillsSrc = path.join(PACKAGE_ROOT, 'skills');
      const opencodeSkillsDest = path.join(opDir, 'skills');
      copyDirectoryRecursiveWithBak(skillsSrc, opencodeSkillsDest);

      const opencodeAgentsMd = resolveCaseInsensitiveMdPath(opDir, 'AGENTS.md');
      upsertMarkdownWithBak(opencodeAgentsMd);
    }
  }

  // 3. Claude Code: <claudeDir> exists or preferredTool === 'claude-code' | 'claude'
  const claudeDir = osPaths.claudeDir;
  const shouldTouchClaude =
    fs.existsSync(claudeDir) ||
    normalizedPreferred === 'claude-code' ||
    normalizedPreferred === 'claude';

  if (shouldTouchClaude) {
    removeLegacyMemoriaCommands(claudeDir);
    const claudeSettingsPath = path.join(claudeDir, 'settings.json');
    const hooksSourcePath = path.join(PACKAGE_ROOT, 'hooks', 'hooks.json');

    if (fs.existsSync(hooksSourcePath)) {
      try {
        const hooksJsonRaw = fs.readFileSync(hooksSourcePath, 'utf8');
        const hooksConfig = JSON.parse(hooksJsonRaw);
        const sourceHooks = hooksConfig.hooks || {};

        let parsedSettings = null;
        let isCreate = !fs.existsSync(claudeSettingsPath);
        let malformed = false;

        if (!isCreate) {
          const rawSettings = fs.readFileSync(claudeSettingsPath, 'utf8');
          try {
            parsedSettings = JSON.parse(rawSettings);
            if (
              typeof parsedSettings !== 'object' ||
              parsedSettings === null ||
              Array.isArray(parsedSettings)
            ) {
              malformed = true;
            }
          } catch {
            malformed = true;
          }
        } else {
          parsedSettings = { hooks: {} };
        }

        if (malformed) {
          skipped.push({
            file: claudeSettingsPath,
            status: 'skipped_malformed_json',
          });
        } else {
          const forwardSlashedHome = resolvedHome.replace(/\\/g, '/');
          if (/["`\r\n\0$]/.test(forwardSlashedHome)) {
            skipped.push({
              file: claudeSettingsPath,
              status: 'skipped_unsafe_home_path',
            });
          } else {
            if (!isCreate) {
              safeBackupFile(claudeSettingsPath, fs.statSync(claudeSettingsPath).mode);
            }
            parsedSettings.hooks = parsedSettings.hooks || {};

            for (const [eventName, eventGroups] of Object.entries(sourceHooks)) {
              if (!Array.isArray(eventGroups)) continue;
              if (!/^[A-Za-z0-9_-]+$/.test(eventName)) continue;

              if (!Array.isArray(parsedSettings.hooks[eventName])) {
                parsedSettings.hooks[eventName] = [];
              }
              const existingGroups = parsedSettings.hooks[eventName];

              for (const group of eventGroups) {
                const matcher = group.matcher || '';
                const hooksList = Array.isArray(group.hooks) ? group.hooks : [];
                const matcherArg = matcher || 'all';
                if (!/^[A-Za-z0-9_-]+$/.test(matcherArg)) continue;

                const nonDuplicateHooks = [];

                for (const hook of hooksList) {
                  const marker = hook.command
                    ? (hook.command.match(/\[(memoreal|memoria)-[^\]]+\]/)?.[0] || null)
                    : null;

                  const rewrittenCommand = marker
                    ? `node "${forwardSlashedHome}/.memoreal/bin/memoreal-hook.mjs" ${eventName} ${matcherArg} "${marker}"`
                    : hook.command;

                  const targetHook = { ...hook, command: rewrittenCommand };

                  let isDuplicate = false;
                  for (const eg of existingGroups) {
                    if ((eg.matcher || '') !== matcher) continue;
                    for (const eh of (eg.hooks || [])) {
                      if (eh.command === rewrittenCommand) {
                        isDuplicate = true;
                        break;
                      }
                      if (marker && typeof eh.command === 'string') {
                        const memorealMarker = marker.replace('[memoria-', '[memoreal-');
                        const legacyMarker = memorealMarker.replace('[memoreal-', '[memoria-');
                        if (eh.command.includes(memorealMarker) || eh.command.includes(legacyMarker)) {
                          eh.command = rewrittenCommand;
                          isDuplicate = true;
                          break;
                        }
                      }
                    }
                    if (isDuplicate) break;
                  }

                  if (!isDuplicate) {
                    nonDuplicateHooks.push(targetHook);
                  }
                }

                if (nonDuplicateHooks.length === 0) continue;

                const matchingGroup = existingGroups.find(
                  (eg) => (eg.matcher || '') === matcher
                );
                if (matchingGroup) {
                  matchingGroup.hooks = matchingGroup.hooks || [];
                  matchingGroup.hooks.push(...nonDuplicateHooks);
                } else {
                  existingGroups.push({
                    matcher,
                    hooks: nonDuplicateHooks,
                  });
                }
              }
            }

            fs.mkdirSync(claudeDir, { recursive: true });
            fs.writeFileSync(
              claudeSettingsPath,
              JSON.stringify(parsedSettings, null, 2) + '\n',
              { mode: 0o600 }
            );
            try {
              fs.chmodSync(claudeSettingsPath, 0o600);
            } catch {}
            recordAction(claudeSettingsPath, isCreate ? 'created' : 'updated');
          }
        }
      } catch {
        // Safe fallback if hooks.json cannot be read
      }
    }

    const skillsSrc = path.join(PACKAGE_ROOT, 'skills');
    const claudeSkillsDest = path.join(claudeDir, 'skills');
    copyDirectoryRecursiveWithBak(skillsSrc, claudeSkillsDest);

    const claudeMdPath = resolveCaseInsensitiveMdPath(claudeDir, 'CLAUDE.md');
    upsertMarkdownWithBak(claudeMdPath);
  }

  // 4. Cursor: <resolvedHome>/.cursor exists or preferredTool === 'cursor'
  const cursorDir = path.join(resolvedHome, '.cursor');
  const shouldTouchCursor =
    fs.existsSync(cursorDir) || normalizedPreferred === 'cursor';

  if (shouldTouchCursor) {
    const rulesSource = path.join(PACKAGE_ROOT, 'rules', 'memoreal.mdc');
    const userRuleTarget = path.join(cursorDir, 'rules', 'memoreal.mdc');
    copyFileWithBak(rulesSource, userRuleTarget, 0o644);
  }

  // projectDir/.cursor/rules/memoreal.mdc when projectDir/.cursor exists
  if (projectDir) {
    const projectCursorDir = path.join(projectDir, '.cursor');
    if (fs.existsSync(projectCursorDir)) {
      const rulesSource = path.join(PACKAGE_ROOT, 'rules', 'memoreal.mdc');
      const projectRuleTarget = path.join(projectCursorDir, 'rules', 'memoreal.mdc');
      copyFileWithBak(rulesSource, projectRuleTarget, 0o644);
    }
  }

  // 5. Codex: <codexDir> exists or preferredTool === 'codex' (.codex/AGENTS.md + .codex/skills/*)
  const shouldTouchCodex =
    fs.existsSync(codexDir) || normalizedPreferred === 'codex';

  if (shouldTouchCodex) {
    removeLegacyMemoriaCommands(codexDir);
    const codexAgentsMd = resolveCaseInsensitiveMdPath(codexDir, 'AGENTS.md');
    upsertMarkdownWithBak(codexAgentsMd);

    const skillsSrc = path.join(PACKAGE_ROOT, 'skills');
    const codexSkillsDest = path.join(codexDir, 'skills');
    copyDirectoryRecursiveWithBak(skillsSrc, codexSkillsDest);
  }

  // 6. Windsurf: memories/global_rules.md
  const windsurfDir = path.join(resolvedHome, '.codeium', 'windsurf');
  const shouldTouchWindsurf =
    fs.existsSync(windsurfDir) || normalizedPreferred === 'windsurf';

  if (shouldTouchWindsurf) {
    const windsurfRules = path.join(windsurfDir, 'memories', 'global_rules.md');
    upsertMarkdownWithBak(windsurfRules);
  }

  // 7. Gemini CLI: .gemini/GEMINI.md
  const geminiDir = path.join(resolvedHome, '.gemini');
  const shouldTouchGemini =
    fs.existsSync(geminiDir) ||
    normalizedPreferred === 'gemini' ||
    normalizedPreferred === 'gemini-cli';

  if (shouldTouchGemini) {
    const geminiMd = resolveCaseInsensitiveMdPath(geminiDir, 'GEMINI.md');
    upsertMarkdownWithBak(geminiMd);
  }

  // 8. Amp: <xdgConfig>/amp/AGENTS.md and win32 <appData>/amp/AGENTS.md
  const ampDirs = [path.join(xdgConfig, 'amp')];
  if (isWin) {
    const winAmpDir = path.join(appData, 'amp');
    if (!ampDirs.includes(winAmpDir)) {
      ampDirs.push(winAmpDir);
    }
  }

  for (const aDir of ampDirs) {
    const shouldTouchAmp =
      fs.existsSync(aDir) || (aDir === ampDirs[0] && normalizedPreferred === 'amp');

    if (shouldTouchAmp) {
      const ampAgentsMd = resolveCaseInsensitiveMdPath(aDir, 'AGENTS.md');
      upsertMarkdownWithBak(ampAgentsMd);
    }
  }

  // 9. Kiro: <resolvedHome>/.kiro/steering/memoreal.md
  const kiroDir = path.join(resolvedHome, '.kiro');
  const shouldTouchKiro =
    fs.existsSync(kiroDir) || normalizedPreferred === 'kiro';

  if (shouldTouchKiro) {
    const kiroSteering = path.join(kiroDir, 'steering', 'memoreal.md');
    upsertMarkdownWithBak(kiroSteering);
  }

  // 10. Aider: <resolvedHome>/.memoreal/CONVENTIONS.md
  const aiderConfig = path.join(resolvedHome, '.aider.conf.yml');
  const shouldTouchAider =
    fs.existsSync(aiderConfig) || normalizedPreferred === 'aider';

  if (shouldTouchAider) {
    const aiderConventions = path.join(resolvedHome, '.memoreal', 'CONVENTIONS.md');
    upsertMarkdownWithBak(aiderConventions);
  }

  // 11. Project instructions: CLAUDE.md, .claude/CLAUDE.md, AGENTS.md, .github/copilot-instructions.md, .clinerules, .roorules
  if (projectDir) {
    // Project-level CLAUDE.md (or case-insensitive claude.md) if existing
    const projClaudeMd = resolveCaseInsensitiveMdPath(projectDir, 'CLAUDE.md');
    if (fs.existsSync(projClaudeMd)) {
      upsertMarkdownWithBak(projClaudeMd);
    }

    // Project-level .claude/CLAUDE.md (or claude.md) if existing
    const projDotClaudeDir = path.join(projectDir, '.claude');
    if (fs.existsSync(projDotClaudeDir)) {
      const projDotClaudeMd = resolveCaseInsensitiveMdPath(projDotClaudeDir, 'CLAUDE.md');
      if (fs.existsSync(projDotClaudeMd)) {
        upsertMarkdownWithBak(projDotClaudeMd);
      }
    }

    // Project-level AGENTS.md (or case-insensitive agents.md) if existing
    const projAgentsMd = resolveCaseInsensitiveMdPath(projectDir, 'AGENTS.md');
    if (fs.existsSync(projAgentsMd)) {
      upsertMarkdownWithBak(projAgentsMd);
    }

    const githubDir = path.join(projectDir, '.github');
    const copilotMd = path.join(githubDir, 'copilot-instructions.md');
    if (
      fs.existsSync(githubDir) &&
      (normalizedPreferred === 'vscode' ||
        normalizedPreferred === 'copilot' ||
        fs.existsSync(copilotMd))
    ) {
      upsertMarkdownWithBak(copilotMd);
    }

    const clineRules = path.join(projectDir, '.clinerules');
    if (
      fs.existsSync(clineRules) ||
      (normalizedPreferred === 'cline' && fs.existsSync(path.join(projectDir, '.vscode')))
    ) {
      upsertMarkdownWithBak(clineRules);
    }

    const rooRules = path.join(projectDir, '.roorules');
    if (
      fs.existsSync(rooRules) ||
      ((normalizedPreferred === 'roo-code' || normalizedPreferred === 'roo') &&
        fs.existsSync(path.join(projectDir, '.vscode')))
    ) {
      upsertMarkdownWithBak(rooRules);
    }
  }

  return {
    provisioned,
    updated,
    skipped,
  };
}
