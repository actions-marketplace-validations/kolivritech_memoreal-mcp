import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bumpVersion } from '../bin/bump-version.mjs';

const SCRIPT_PATH = fileURLToPath(new URL('../bin/bump-version.mjs', import.meta.url));
const TARGET = '9.9.9';

const JSON_FILES = [
  'package.json',
  'server.json',
  'gemini-extension.json',
  'manifest.json',
  '.claude-plugin/plugin.json',
  '.cursor-plugin/plugin.json',
];

const TEST_FILES = [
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

const NEVER_TOUCH_FILES = [
  'prd/014-fake.md',
  'design-log/002-fake.md',
  'SECURITY.md',
  '.github/workflows/ci.yml',
  'README.md',
];

const HOOKS_JSON = `{
  "hooks": {
    "SessionStart": [
      {
        "command": "curl -fsS -X POST https://memoreal.example/hook -H \\"X-Memoreal-Client-Version: 1.1.1\\" --data '{}' && curl -fsS https://memoreal.example/ping -H \\"X-Memoreal-Client-Version: 1.1.1\\" && node -e \\"console.log('X-Memoreal-Client-Version: 1.1.1')\\""
      }
    ]
  }
}
`;

const FIXTURE_FILES = {
  'package.json': `{
  "name": "fixture-pkg",
  "version": "1.1.2",
  "type": "module",
  "scripts": {
    "test": "node --test"
  }
}
`,
  'server.json': `{
  "name": "fixture-server",
  "description": "fixture",
  "version": "1.1.2",
  "packages": [
    {
      "registry": "npm",
      "identifier": "fixture-pkg",
      "version": "1.1.2"
    }
  ]
}
`,
  'gemini-extension.json': `{
  "name": "fixture-extension",
  "version": "1.1.2"
}
`,
  'manifest.json': `{
  "name": "fixture-manifest",
  "version": "1.1.3"
}
`,
  '.claude-plugin/plugin.json': `{
  "name": "fixture-claude-plugin",
  "version": "1.1.3"
}
`,
  '.cursor-plugin/plugin.json': `{
  "name": "fixture-cursor-plugin",
  "version": "1.1.1"
}
`,
  'src/server.mjs': `import fs from 'node:fs';

const PACKAGE_VERSION = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    if (typeof pkg?.version === 'string' && pkg.version.trim()) {
      return pkg.version.trim();
    }
  } catch {
    // Fallback below if package.json cannot be read
  }
  return '1.1.1';
})();
`,
  'opencode/memoreal-hooks.js': `export const MEMOREAL_CLIENT_VERSION = nsModule?.MEMOREAL_CLIENT_VERSION || "1.1.2"
`,
  'bin/memoreal-ns.mjs': `function resolveClientVersion() {
  try {
    const raw = readSmallText(pkgPath)
  } catch {}
  return "1.1.3"
}
`,
  'hooks/hooks.json': HOOKS_JSON,
  'test/bootstrap.test.mjs': `import test from 'node:test'
test('bootstrap sends user agent', () => {
  const ua = 'memoreal-mcp/1.1.2'
  assert.ok(ua.includes('1.1.2'))
})
`,
  'test/opencode-win-linux.test.mjs': `import test from 'node:test'
test('opencode win/linux hooks on 1.1.2', () => {
  assert.equal(header, 'X-Memoreal-Client-Version: 1.1.2')
  assert.ok(name.includes('1.1.2'))
})
`,
  'test/readme-and-install.test.mjs': `import test from 'node:test'
test('readme install instructions', () => {
  assert.equal(readmeVersion, '1.1.2') // expected 1.1.2 in docs
  assert.equal(pluginVersion, '1.1.2')
  assert.equal(manifestVersion, '1.1.2')
})
`,
  'test/npx-auto-connect.e2e.test.mjs': `import test from 'node:test'
test('npx auto connect mock payload', () => {
  assert.deepEqual(payload, { client: 'memoreal-mcp/1.1.2' })
  // mock server records 1.1.2 user agents
  assert.equal(recorded, '1.1.2') // expected user agent 1.1.2
})
`,
  'test/e2e-npx-32-tools.e2e.test.mjs': `import test from 'node:test'
test('npx exposes 32 tools on 1.1.2', () => {
  assert.equal(report.version, '1.1.2')
  assert.equal(selfReport, '1.1.0') // client-self-report literal, never a package version
})
`,
  'test/namespace-manifests.test.mjs': `import test from 'node:test'
test('namespace manifest user agent', () => {
  assert.equal(ua, 'memoreal-mcp/1.1.2')
  assert.ok(ua.startsWith('memoreal-mcp/1.1.2'))
})
`,
  'test/memoria-mcp.test.mjs': `import test from 'node:test'
test('memoria mcp user agent', () => {
  assert.equal(ua, 'memoria-mcp/1.1.2') // user agent 1.1.2
  assert.equal(header, '1.1.2')
  assert.equal(fallback, '1.1.2')
})
`,
  'test/manifest-namespace-migration.e2e.test.mjs': `import test from 'node:test'
import assert from 'node:assert/strict'
test('manifest namespace migration', () => {
  assert.equal(migrated, '1.1.2')
  assert.ok(['1.1.0', '1.0.4'].includes(legacy)) // gate literals, never matched
})
`,
  'test/hooks-onboarding.test.mjs': `import test from 'node:test'
test('hooks onboarding on 1.1.2', () => {
  assert.equal(header, 'X-Memoreal-Client-Version: 1.1.2')
  assert.ok(prompt.includes('1.1.2'))
})
`,
  'prd/014-fake.md': `# PRD 014 (historical)\n\nBumped from 1.1.1 to 1.1.2 in this release.\n`,
  'design-log/002-fake.md': `# Design 002 (historical)\n\nVersion at the time: 1.1.2.\n`,
  'SECURITY.md': `# Security\n\nSupported versions: < 1.1.0 unsupported, >= 1.1.2 supported.\n`,
  '.github/workflows/ci.yml': `name: ci\njobs:\n  test:\n    steps:\n      - run: echo "client self-report version: 1.1.0"\n`,
  'README.md': `# Fixture\n\nNo version references here.\n`,
};

function writeFixture(root) {
  for (const [rel, content] of Object.entries(FIXTURE_FILES)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
  }
}

function createFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'bump-version-fixture-'));
  writeFixture(root);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function read(root, rel) {
  return readFileSync(join(root, rel), 'utf8');
}

function snapshot(root) {
  const map = new Map();
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else map.set(relative(root, p), readFileSync(p));
    }
  };
  walk(root);
  return map;
}

function countOccurrences(text, needle) {
  return text.split(needle).length - 1;
}

function runCli(args) {
  return execFileSync(process.execPath, [SCRIPT_PATH, ...args], { encoding: 'utf8' });
}

function collectLog() {
  const lines = [];
  return { lines, log: (line) => lines.push(line) };
}

test('bump updates every curated location to the target', (t) => {
  const root = createFixture(t);
  const { log } = collectLog();
  const result = bumpVersion({ root, target: TARGET, log });

  assert.equal(result.oldVersion, '1.1.2');
  assert.equal(result.totalReplacements > 0, true);

  let jsonKeys = 0;
  for (const rel of JSON_FILES) {
    const text = read(root, rel);
    const matches = text.match(/"version":\s*"(\d+\.\d+\.\d+)"/g) || [];
    for (const m of matches) {
      assert.equal(m.includes(TARGET), true, `${rel}: ${m} should read target`);
      jsonKeys += 1;
    }
  }
  assert.equal(jsonKeys, 7, 'expected 7 JSON version keys across 6 files');

  const serverText = read(root, 'src/server.mjs');
  assert.equal(serverText.includes(`return '${TARGET}';`), true);
  assert.equal(serverText.includes(`return '1.1.1';`), false);

  const opencodeText = read(root, 'opencode/memoreal-hooks.js');
  assert.equal(opencodeText.includes(`MEMOREAL_CLIENT_VERSION || "${TARGET}"`), true);

  const nsText = read(root, 'bin/memoreal-ns.mjs');
  assert.equal(nsText.includes(`return "${TARGET}"`), true);

  const hooksText = read(root, 'hooks/hooks.json');
  assert.equal(countOccurrences(hooksText, `X-Memoreal-Client-Version: ${TARGET}`), 3);
  assert.equal(countOccurrences(hooksText, 'X-Memoreal-Client-Version: 1.1.1'), 0);

  for (const rel of TEST_FILES) {
    const text = read(root, rel);
    assert.ok(text.includes(TARGET), `${rel} should contain the target`);
    assert.equal(text.includes('1.1.2'), false, `${rel} should have no stale 1.1.2 literals`);
  }
  assert.ok(log.length > 0);
});

test('never-touch files stay byte-identical', (t) => {
  const root = createFixture(t);
  const before = new Map(NEVER_TOUCH_FILES.map((rel) => [rel, readFileSync(join(root, rel))]));
  bumpVersion({ root, target: TARGET });
  for (const rel of NEVER_TOUCH_FILES) {
    assert.deepEqual(readFileSync(join(root, rel)), before.get(rel), `${rel} must be byte-identical`);
  }
});

test('gate literals inside curated test files are unchanged', (t) => {
  const root = createFixture(t);
  bumpVersion({ root, target: TARGET });

  const migration = read(root, 'test/manifest-namespace-migration.e2e.test.mjs');
  assert.ok(migration.includes("'1.1.0'"), 'gate literal 1.1.0 must survive');
  assert.ok(migration.includes("'1.0.4'"), 'gate literal 1.0.4 must survive');

  const npx32 = read(root, 'test/e2e-npx-32-tools.e2e.test.mjs');
  assert.ok(npx32.includes("'1.1.0'"), 'client-self-report literal 1.1.0 must survive');
});

test('JSON formatting is preserved — only version lines change', (t) => {
  const root = createFixture(t);
  const before = new Map(JSON_FILES.map((rel) => [rel, read(root, rel)]));
  bumpVersion({ root, target: TARGET });
  for (const rel of JSON_FILES) {
    const beforeLines = before.get(rel).split('\n');
    const afterLines = read(root, rel).split('\n');
    assert.equal(afterLines.length, beforeLines.length, `${rel} line count must be unchanged`);
    let changed = 0;
    beforeLines.forEach((line, i) => {
      if (line !== afterLines[i]) {
        changed += 1;
        assert.match(line, /"version"/, `${rel} line ${i + 1} must be a version line`);
        assert.match(afterLines[i], new RegExp(`"version":\\s*"${TARGET.replace(/\./g, '\\.')}"`));
      }
    });
    assert.ok(changed > 0, `${rel} should have had version lines updated`);
  }
});

test('bump is idempotent and --check detects drift', (t) => {
  const root = createFixture(t);
  bumpVersion({ root, target: TARGET });

  const { lines, log } = collectLog();
  const second = bumpVersion({ root, target: TARGET, log });
  assert.equal(second.totalReplacements, 0);
  assert.deepEqual(second.changes, []);
  assert.ok(lines.some((l) => l.startsWith('total: 0 replacements')));

  const synced = bumpVersion({ root, check: true, log });
  assert.equal(synced.ok, true);
  assert.deepEqual(synced.deviations, []);

  const cursorPath = join(root, '.cursor-plugin/plugin.json');
  writeFileSync(cursorPath, readFileSync(cursorPath, 'utf8').replace(`"version": "${TARGET}"`, '"version": "1.1.1"'));
  const drifted = bumpVersion({ root, check: true, log });
  assert.equal(drifted.ok, false);
  assert.ok(drifted.deviations.some((d) => d.file === '.cursor-plugin/plugin.json'));

  assert.throws(
    () => runCli([TARGET, '--check', '--root', root]),
    (err) => err.status === 1 && String(err.stdout).includes('DRIFT .cursor-plugin/plugin.json'),
  );

  writeFileSync(cursorPath, readFileSync(cursorPath, 'utf8').replace('"version": "1.1.1"', `"version": "${TARGET}"`));
  assert.ok(runCli([TARGET, '--check', '--root', root]).includes(`OK: all curated locations at ${TARGET}`));
});

test('--dry-run writes nothing but reports planned changes', (t) => {
  const root = createFixture(t);
  const before = snapshot(root);
  const { lines, log } = collectLog();
  const result = bumpVersion({ root, target: TARGET, dryRun: true, log });

  assert.equal(result.mode, 'dry-run');
  assert.ok(result.totalReplacements > 0);
  const after = snapshot(root);
  assert.deepEqual([...after], [...before]);
  assert.ok(lines.some((l) => l.includes('(dry run — nothing written)')));
});

test('invalid target versions are rejected', (t) => {
  const root = createFixture(t);
  for (const bad of ['abc', '1.2', '1.2.3.4', '1.2.3-beta', '']) {
    assert.throws(
      () => bumpVersion({ root, target: bad }),
      (err) => /invalid target version/.test(err.message),
      `target "${bad}" must be rejected`,
    );
  }
  assert.throws(
    () => runCli(['abc', '--root', root]),
    (err) => err.status === 1 && String(err.stderr).includes('invalid target version'),
  );
  assert.throws(
    () => runCli(['9.9.9', '--nope', '--root', root]),
    (err) => err.status === 1 && String(err.stderr).includes('unknown option'),
  );
});

test('package.json is the source of truth under three-way drift', (t) => {
  const root = createFixture(t);
  assert.equal(JSON.parse(read(root, 'package.json')).version, '1.1.2');
  assert.equal(read(root, 'manifest.json').includes('"version": "1.1.3"'), true);
  assert.equal(read(root, '.cursor-plugin/plugin.json').includes('"version": "1.1.1"'), true);

  const result = bumpVersion({ root, target: TARGET });
  assert.equal(result.oldVersion, '1.1.2', 'old version must come from package.json');

  for (const rel of JSON_FILES) {
    const text = read(root, rel);
    assert.equal(text.includes('1.1.3'), false, `${rel} stale 1.1.3 must be gone`);
    assert.equal(text.includes('1.1.1'), false, `${rel} stale 1.1.1 must be gone`);
  }
  for (const rel of TEST_FILES) {
    const text = read(root, rel);
    assert.equal(text.includes('1.1.2'), false, `${rel} stale 1.1.2 literals must be replaced`);
    assert.ok(text.includes(TARGET), `${rel} should read the target`);
  }
});

test('anchor failure aborts before any write and retry is not poisoned', (t) => {
  const root = createFixture(t);
  const serverRel = 'src/server.mjs';
  const serverPath = join(root, serverRel);
  writeFileSync(serverPath, `const PACKAGE_VERSION = 'not-an-iife';\n`);

  const before = snapshot(root);
  assert.throws(
    () => bumpVersion({ root, target: TARGET }),
    (err) => /PACKAGE_VERSION IIFE anchor not found/.test(err.message),
  );
  const afterFailure = snapshot(root);
  assert.deepEqual([...afterFailure], [...before], 'no file may be written when an anchor fails mid-inventory');
  assert.equal(read(root, 'package.json').includes('"version": "1.1.2"'), true, 'package.json must stay untouched');
  assert.equal(read(root, 'test/bootstrap.test.mjs').includes('1.1.2'), true, 'test literals must stay untouched');

  writeFileSync(serverPath, FIXTURE_FILES[serverRel]);
  const retry = bumpVersion({ root, target: TARGET });
  assert.equal(retry.oldVersion, '1.1.2', 'old version must still come from the unbumped package.json');
  assert.ok(read(root, 'package.json').includes(`"version": "${TARGET}"`));
  for (const rel of TEST_FILES) {
    const text = read(root, rel);
    assert.equal(text.includes('1.1.2'), false, `${rel} stale literal must be replaced on retry`);
    assert.ok(text.includes(TARGET), `${rel} should read the target after retry`);
  }
});

test('test-literal replacement respects version boundaries', (t) => {
  const root = createFixture(t);
  const rel = 'test/bootstrap.test.mjs';
  writeFileSync(
    join(root, rel),
    `import test from 'node:test'\n` +
      `test('boundary cases', () => {\n` +
      `  assert.equal(ua, 'memoreal-mcp/1.1.2')\n` +
      `  assert.equal(standalone, '1.1.2')\n` +
      `  assert.equal(patch, '1.1.20')\n` +
      `  assert.equal(other, '11.1.2')\n` +
      `  assert.equal(rc, '1.1.2-rc1')\n` +
      `  assert.equal(deep, '0.1.1.2')\n` +
      `})\n`,
  );

  const result = bumpVersion({ root, target: TARGET });
  const changed = result.changes.find((c) => c.file === rel);
  assert.equal(changed.count, 2, 'only the two standalone 1.1.2 occurrences may match');

  const out = read(root, rel);
  assert.ok(out.includes(`'memoreal-mcp/${TARGET}'`), 'user-agent form must be replaced');
  assert.ok(out.includes(`'${TARGET}'`), 'quoted standalone form must be replaced');
  assert.ok(out.includes("'1.1.20'"), 'decoy 1.1.20 must survive');
  assert.ok(out.includes("'11.1.2'"), 'decoy 11.1.2 must survive');
  assert.ok(out.includes("'1.1.2-rc1'"), 'decoy 1.1.2-rc1 must survive');
  assert.ok(out.includes("'0.1.1.2'"), 'decoy 0.1.1.2 must survive');
  assert.equal(out.includes("'1.1.2'"), false, 'stale standalone literal must be gone');
});

test('missing optional files are skipped; missing package.json is fatal', (t) => {
  const root = createFixture(t);
  rmSync(join(root, 'gemini-extension.json'));
  const { lines, log } = collectLog();
  const result = bumpVersion({ root, target: TARGET, log });
  assert.ok(result.skipped.includes('gemini-extension.json'));
  assert.ok(lines.some((l) => l.startsWith('gemini-extension.json: missing (skipped)')));
  assert.ok(read(root, 'server.json').includes(TARGET));

  const emptyRoot = mkdtempSync(join(tmpdir(), 'bump-version-empty-'));
  t.after(() => rmSync(emptyRoot, { recursive: true, force: true }));
  assert.throws(
    () => bumpVersion({ root: emptyRoot, target: TARGET }),
    (err) => /package\.json not found/.test(err.message),
  );
});

test('e2e: CLI bump then --check across the full curated inventory', (t) => {
  const root = createFixture(t);
  const neverTouchBefore = new Map(NEVER_TOUCH_FILES.map((rel) => [rel, readFileSync(join(root, rel))]));

  const bumpOut = runCli([TARGET, '--root', root]);
  assert.ok(bumpOut.includes(`total:`), 'bump report must print a summary total');
  assert.ok(bumpOut.includes('hooks/hooks.json'), 'bump report must list hooks.json');

  const checkOut = runCli([TARGET, '--check', '--root', root]);
  assert.ok(checkOut.includes(`OK: all curated locations at ${TARGET}`));

  for (const rel of JSON_FILES) {
    const text = read(root, rel);
    assert.equal(text.match(new RegExp(`"version":\\s*"${TARGET.replace(/\./g, '\\.')}"`, 'g')).length > 0, true);
    assert.equal(/"version":\s*"(?!9\.9\.9)\d+\.\d+\.\d+"/.test(text), false, `${rel} has stale versions`);
  }
  assert.equal(read(root, 'src/server.mjs').includes(`return '${TARGET}';`), true);
  assert.equal(read(root, 'opencode/memoreal-hooks.js').includes(`|| "${TARGET}"`), true);
  assert.equal(read(root, 'bin/memoreal-ns.mjs').includes(`return "${TARGET}"`), true);
  assert.equal(countOccurrences(read(root, 'hooks/hooks.json'), `X-Memoreal-Client-Version: ${TARGET}`), 3);
  for (const rel of TEST_FILES) {
    const text = read(root, rel);
    assert.ok(text.includes(TARGET), `${rel} should read the target`);
    assert.equal(text.includes('1.1.2'), false, `${rel} stale literal remains`);
  }
  assert.ok(read(root, 'test/manifest-namespace-migration.e2e.test.mjs').includes("'1.0.4'"));
  assert.ok(read(root, 'test/e2e-npx-32-tools.e2e.test.mjs').includes("'1.1.0'"));
  for (const rel of NEVER_TOUCH_FILES) {
    assert.deepEqual(readFileSync(join(root, rel)), neverTouchBefore.get(rel), `${rel} must be byte-identical`);
  }
});