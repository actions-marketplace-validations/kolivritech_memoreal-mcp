import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const INSTALL_SH = path.join(REPO_ROOT, 'install.sh');

// Without this probe, the jq-path claim is silently unverifiable on jq-less machines
// (install.sh degrades to the node fallback, so run #1 would exercise the fallback twice).
const jqProbe = spawnSync('jq', ['--version'], { encoding: 'utf-8' });
const hasJq = !jqProbe.error && jqProbe.status === 0;

const LEGACY_POST_TOOL_USE_COMMAND =
  'node "${MEMOREAL_HOME:-$HOME}/.memoreal/bin/memoreal-hook.mjs" post-tool-use';

function makeLegacyPostToolUseEntry() {
  return {
    matcher: 'Edit|Write|MultiEdit',
    hooks: [
      {
        type: 'command',
        command: LEGACY_POST_TOOL_USE_COMMAND,
        timeout: 3,
      },
    ],
  };
}

const SENTINEL_ENTRY = {
  matcher: 'Bash',
  hooks: [{ type: 'command', command: 'echo hello', timeout: 3 }],
};

function makeSeedSettings() {
  return {
    hooks: {
      PostToolUse: [makeLegacyPostToolUseEntry(), makeLegacyPostToolUseEntry(), SENTINEL_ENTRY],
      SessionStart: [
        {
          matcher: '',
          hooks: [
            {
              type: 'command',
              command:
                'node "${MEMOREAL_HOME:-$HOME}/.memoreal/bin/memoreal-hook.mjs" SessionStart all "[memoreal-session-start]"',
              timeout: 15,
            },
          ],
        },
      ],
    },
  };
}

function runInstall(home, extraEnv) {
  return spawnSync('bash', [INSTALL_SH], {
    env: {
      ...process.env,
      HOME: home,
      XDG_CONFIG_HOME: path.join(home, '.config'),
      MEMOREAL_NONINTERACTIVE: '1',
      MEMOREAL_SKIP_CLAUDE_CLI: '1',
      ...extraEnv,
    },
    encoding: 'utf-8',
    timeout: 25000,
  });
}

describe('install.sh PostToolUse marker self-heal (end-to-end)', () => {
  const repoHooks = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'hooks', 'hooks.json'), 'utf-8')
  );
  const repoSessionStartGroupCount = (repoHooks.hooks.SessionStart || []).length;
  assert.ok(repoSessionStartGroupCount > 0, 'repo hooks.json must define SessionStart groups');

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-selfheal-e2e-'));

  after(() => {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  });

  function assertSelfHealed(settings, label) {
    const postToolUse = settings.hooks.PostToolUse || [];

    const fileSyncGroups = postToolUse.filter((e) => e.matcher === 'Edit|Write|MultiEdit');
    assert.equal(
      fileSyncGroups.length,
      1,
      `${label}: expected exactly one Edit|Write|MultiEdit group, got ${fileSyncGroups.length}`
    );
    const fileSyncCommands = fileSyncGroups[0].hooks.map((h) => h.command || '');
    assert.equal(
      fileSyncCommands.filter((c) => c.includes('[memoreal-file-sync]')).length,
      1,
      `${label}: the single Edit|Write|MultiEdit group must carry [memoreal-file-sync]`
    );
    assert.ok(
      fileSyncCommands[0].includes('post-tool-use'),
      `${label}: merged file-sync command must still invoke post-tool-use`
    );

    const unmarked = postToolUse.filter((e) => {
      const text = JSON.stringify(e);
      return text.includes('post-tool-use') && !text.includes('[memoreal-file-sync]');
    });
    assert.equal(
      unmarked.length,
      0,
      `${label}: zero unmarked post-tool-use entries may remain, found ${unmarked.length}`
    );

    const sessionStart = (settings.hooks.SessionStart || []).filter((e) =>
      JSON.stringify(e).includes('[memoreal-session-start]')
    );
    assert.equal(
      sessionStart.length,
      repoSessionStartGroupCount,
      `${label}: repo SessionStart groups must replace the seeded one exactly (${repoSessionStartGroupCount} expected)`
    );

    const sentinels = (settings.hooks.PostToolUse || []).filter((e) => e.matcher === 'Bash');
    assert.deepEqual(
      sentinels,
      [SENTINEL_ENTRY],
      `${label}: non-memoreal sentinel entry must survive untouched`
    );
  }

  it('self-heals legacy duplicate post-tool-use entries via jq merge, then stays idempotent via node fallback', () => {
    const settingsPath = path.join(tmpHome, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(settingsPath, JSON.stringify(makeSeedSettings(), null, 2) + '\n');

    const run1Label = hasJq ? 'run #1 (jq)' : 'run #1 (node fallback — jq absent)';
    if (!hasJq) {
      console.log('note: jq not found; run #1 exercises the node fallback with an explicit MEMOREAL_NO_JQ=1');
    }
    const run1 = hasJq ? runInstall(tmpHome, {}) : runInstall(tmpHome, { MEMOREAL_NO_JQ: '1' });
    assert.equal(run1.status, 0, `install.sh ${run1Label} failed:\n${run1.stderr}`);
    assertSelfHealed(JSON.parse(fs.readFileSync(settingsPath, 'utf-8')), run1Label);

    const run2 = runInstall(tmpHome, { MEMOREAL_NO_JQ: '1' });
    assert.equal(run2.status, 0, `install.sh run #2 (node fallback) failed:\n${run2.stderr}`);
    assertSelfHealed(JSON.parse(fs.readFileSync(settingsPath, 'utf-8')), 'run #2 (node fallback)');
  });
});