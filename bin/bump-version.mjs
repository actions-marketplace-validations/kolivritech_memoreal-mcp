#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SEMVER = /^\d+\.\d+\.\d+$/;

const JSON_VERSION_FILES = [
  'package.json',
  'server.json',
  'gemini-extension.json',
  'manifest.json',
  '.claude-plugin/plugin.json',
  '.cursor-plugin/plugin.json',
];

const TEST_LITERAL_FILES = [
  'test/bootstrap.test.mjs',
  'test/opencode-win-linux.test.mjs',
  'test/readme-and-install.test.mjs',
  'test/npx-auto-connect.e2e.test.mjs',
  'test/e2e-npx-32-tools.e2e.test.mjs',
  'test/namespace-manifests.test.mjs',
  'test/memoria-mcp.test.mjs',
  'test/manifest-namespace-migration.e2e.test.mjs',
  'test/hooks-onboarding.test.mjs',
];

const REQUIRED_FILES = new Set(['package.json', 'server.json', 'hooks/hooks.json', 'src/server.mjs']);

const JSON_VERSION_REGEX = /("version":\s*)"\d+\.\d+\.\d+"/g;
const JSON_VERSION_CAPTURE = /"version":\s*"([^"]*)"/g;
const HOOKS_HEADER_REGEX = /X-Memoreal-Client-Version: \d+\.\d+\.\d+/g;
const HOOKS_HEADER_CAPTURE = /X-Memoreal-Client-Version: (\d+\.\d+\.\d+)/g;
const SERVER_IIFE_REGEX = /const PACKAGE_VERSION = \(\(\) => \{[\s\S]*?\n\}\)\(\);/;
const NS_FALLBACK_FN_REGEX = /function resolveClientVersion\(\)[\s\S]*?\n\}/;
const QUOTED_RETURN_SEMVER = /return\s+(['"])(\d+\.\d+\.\d+)\1(;?)/;
const OPENCODE_FALLBACK_REGEX = /(MEMOREAL_CLIENT_VERSION\s*\|\|\s*['"])(\d+\.\d+\.\d+)(['"])/g;

function readText(rootAbs, rel) {
  const p = path.join(rootAbs, rel);
  if (!fs.existsSync(p)) return null;
  return fs.readFileSync(p, 'utf8');
}

function countRegex(text, regex) {
  const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
  const matches = text.match(new RegExp(regex.source, flags));
  return matches ? matches.length : 0;
}

function applyJsonVersionFields(text, target) {
  let count = 0;
  const out = text.replace(JSON_VERSION_REGEX, (_full, prefix) => {
    count += 1;
    return `${prefix}"${target}"`;
  });
  return { text: out, count: out === text ? 0 : count };
}

function applySplicedReturn(text, spanRegex, anchorError, target) {
  const m = text.match(spanRegex);
  if (!m) throw new Error(anchorError);
  const span = m[0];
  let replaced = false;
  const updated = span.replace(QUOTED_RETURN_SEMVER, (full, quote, _value, semi) => {
    if (replaced) return full;
    replaced = true;
    return `return ${quote}${target}${quote}${semi}`;
  });
  if (!replaced) throw new Error(`${anchorError} (no quoted semver fallback found inside the anchor)`);
  const out = text.slice(0, m.index) + updated + text.slice(m.index + span.length);
  return { text: out, count: out === text ? 0 : 1 };
}

function extractSplicedReturn(text, spanRegex, anchorError) {
  const m = text.match(spanRegex);
  if (!m) throw new Error(anchorError);
  const rm = m[0].match(QUOTED_RETURN_SEMVER);
  return rm ? rm[2] : null;
}

function applyOpencodeFallback(text, target) {
  let count = 0;
  const out = text.replace(OPENCODE_FALLBACK_REGEX, (_full, prefix, _value, suffix) => {
    count += 1;
    return `${prefix}${target}${suffix}`;
  });
  return { text: out, count: out === text ? 0 : count };
}

function applyHooksHeaders(text, target) {
  let count = 0;
  const out = text.replace(HOOKS_HEADER_REGEX, () => {
    count += 1;
    return `X-Memoreal-Client-Version: ${target}`;
  });
  return { text: out, count: out === text ? 0 : count };
}

function applyTestLiterals(text, oldVersion, target) {
  if (typeof oldVersion !== 'string' || oldVersion === target) return { text, count: 0 };
  // Boundary guards stop '1.1.2' from corrupting adjacent literals like '1.1.20', '11.1.2', or '1.1.2-rc1'.
  const escaped = oldVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const boundary = new RegExp(`(?<![\\d.\\-])${escaped}(?![\\d.\\-])`, 'g');
  const count = (text.match(boundary) || []).length;
  return { text: text.replace(boundary, target), count };
}

function checkJsonFile(rootAbs, rel, target, deviations, notes) {
  const text = readText(rootAbs, rel);
  if (text === null) {
    if (REQUIRED_FILES.has(rel)) {
      deviations.push({ file: rel, detail: 'missing (required)' });
    } else {
      notes.push(`${rel}: missing (skipped)`);
    }
    return;
  }
  for (const m of text.matchAll(JSON_VERSION_CAPTURE)) {
    if (m[1] !== target) {
      deviations.push({ file: rel, detail: `version "${m[1]}" != target ${target}` });
    }
  }
}

function runCheck(rootAbs, target, log) {
  const deviations = [];
  const notes = [];

  for (const rel of JSON_VERSION_FILES) {
    checkJsonFile(rootAbs, rel, target, deviations, notes);
  }

  const serverText = readText(rootAbs, 'src/server.mjs');
  if (serverText === null) {
    deviations.push({ file: 'src/server.mjs', detail: 'missing (required)' });
  } else {
    try {
      const value = extractSplicedReturn(serverText, SERVER_IIFE_REGEX, 'src/server.mjs: PACKAGE_VERSION IIFE anchor not found');
      if (value !== target) {
        deviations.push({ file: 'src/server.mjs', detail: `PACKAGE_VERSION fallback "${value}" != target ${target}` });
      }
    } catch (err) {
      deviations.push({ file: 'src/server.mjs', detail: err.message });
    }
  }

  const opencodeText = readText(rootAbs, 'opencode/memoreal-hooks.js');
  if (opencodeText !== null) {
    for (const m of opencodeText.matchAll(OPENCODE_FALLBACK_REGEX)) {
      if (m[2] !== target) {
        deviations.push({ file: 'opencode/memoreal-hooks.js', detail: `MEMOREAL_CLIENT_VERSION fallback "${m[2]}" != target ${target}` });
      }
    }
  }

  const nsText = readText(rootAbs, 'bin/memoreal-ns.mjs');
  if (nsText !== null) {
    try {
      const value = extractSplicedReturn(nsText, NS_FALLBACK_FN_REGEX, 'bin/memoreal-ns.mjs: resolveClientVersion() anchor not found');
      if (value !== target) {
        deviations.push({ file: 'bin/memoreal-ns.mjs', detail: `resolveClientVersion fallback "${value}" != target ${target}` });
      }
    } catch (err) {
      deviations.push({ file: 'bin/memoreal-ns.mjs', detail: err.message });
    }
  }

  const hooksText = readText(rootAbs, 'hooks/hooks.json');
  if (hooksText === null) {
    deviations.push({ file: 'hooks/hooks.json', detail: 'missing (required)' });
  } else {
    for (const m of hooksText.matchAll(HOOKS_HEADER_CAPTURE)) {
      if (m[1] !== target) {
        deviations.push({ file: 'hooks/hooks.json', detail: `X-Memoreal-Client-Version: ${m[1]} != target ${target}` });
      }
    }
  }

  for (const rel of TEST_LITERAL_FILES) {
    if (readText(rootAbs, rel) === null) notes.push(`${rel}: missing (skipped)`);
  }

  for (const note of notes) log(note);
  if (deviations.length > 0) {
    for (const d of deviations) log(`DRIFT ${d.file}: ${d.detail}`);
    return { mode: 'check', ok: false, target, deviations, notes };
  }
  log(`OK: all curated locations at ${target}`);
  return { mode: 'check', ok: true, target, deviations, notes };
}

export function bumpVersion({ root, target = null, dryRun = false, check = false, log = () => {} } = {}) {
  if (!root) throw new Error('root is required');
  const rootAbs = path.resolve(root);

  const pkgText = readText(rootAbs, 'package.json');
  if (pkgText === null) throw new Error(`package.json not found under root: ${rootAbs}`);
  let parsed;
  try {
    parsed = JSON.parse(pkgText);
  } catch {
    throw new Error(`package.json is not valid JSON: ${path.join(rootAbs, 'package.json')}`);
  }
  const oldVersion = parsed?.version ?? null;

  if (check && target === null) target = oldVersion;
  if (target !== null && !SEMVER.test(String(target))) {
    throw new Error(`invalid target version "${target}": expected X.Y.Z`);
  }
  if (!check && target === null) throw new Error('target version is required');

  if (check) return runCheck(rootAbs, target, log);

  for (const rel of REQUIRED_FILES) {
    if (readText(rootAbs, rel) === null) throw new Error(`required file missing: ${rel}`);
  }

  const changes = [];
  const skipped = [];
  const planned = [];
  const apply = (rel, fn) => {
    const text = readText(rootAbs, rel);
    if (text === null) {
      skipped.push(rel);
      return;
    }
    const { text: out, count } = fn(text);
    if (count > 0) {
      changes.push({ file: rel, count });
      planned.push({ rel, out });
    }
  };

  for (const rel of JSON_VERSION_FILES) {
    apply(rel, (text) => applyJsonVersionFields(text, target));
  }

  apply('src/server.mjs', (text) =>
    applySplicedReturn(text, SERVER_IIFE_REGEX, 'src/server.mjs: PACKAGE_VERSION IIFE anchor not found', target));
  apply('opencode/memoreal-hooks.js', (text) => applyOpencodeFallback(text, target));
  apply('bin/memoreal-ns.mjs', (text) =>
    applySplicedReturn(text, NS_FALLBACK_FN_REGEX, 'bin/memoreal-ns.mjs: resolveClientVersion() anchor not found', target));
  apply('hooks/hooks.json', (text) => applyHooksHeaders(text, target));

  for (const rel of TEST_LITERAL_FILES) {
    apply(rel, (text) => applyTestLiterals(text, oldVersion, target));
  }

  // Phase 1 above validates every anchor and computes every output in memory; only now,
  // with nothing left that can throw, does phase 2 touch disk — otherwise a mid-inventory
  // failure would leave a partially bumped repo whose package.json poisons the retry's oldVersion.
  if (!dryRun) {
    for (const { rel, out } of planned) {
      fs.writeFileSync(path.join(rootAbs, rel), out);
    }
  }

  const totalReplacements = changes.reduce((sum, c) => sum + c.count, 0);
  for (const c of changes) {
    log(`${c.file}: ${c.count} replacement${c.count === 1 ? '' : 's'} -> ${target}`);
  }
  for (const rel of skipped) {
    log(`${rel}: missing (skipped)`);
  }
  log(`total: ${totalReplacements} replacement${totalReplacements === 1 ? '' : 's'} across ${changes.length} file${changes.length === 1 ? '' : 's'}${dryRun ? ' (dry run — nothing written)' : ''}`);

  return { mode: dryRun ? 'dry-run' : 'bump', oldVersion, target, changes, skipped, totalReplacements };
}

function parseArgs(argv) {
  const opts = { dryRun: false, check: false, root: null, target: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--check') opts.check = true;
    else if (a === '--root') {
      i += 1;
      if (i >= argv.length) throw new Error('--root requires a value');
      opts.root = argv[i];
    } else if (a.startsWith('--root=')) opts.root = a.slice('--root='.length);
    else if (a.startsWith('--')) throw new Error(`unknown option: ${a}`);
    else if (opts.target === null) opts.target = a;
    else throw new Error(`unexpected argument: ${a}`);
  }
  return opts;
}

export function main(argv, log = console.log, errLog = console.error) {
  try {
    const opts = parseArgs(argv);
    const root = opts.root || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const result = bumpVersion({ root, target: opts.target, dryRun: opts.dryRun, check: opts.check, log });
    if (opts.check && !result.ok) return 1;
    return 0;
  } catch (err) {
    errLog(`bump-version: ${err.message}`);
    return 1;
  }
}

const invokedHref = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedHref) {
  process.exitCode = main(process.argv.slice(2));
}