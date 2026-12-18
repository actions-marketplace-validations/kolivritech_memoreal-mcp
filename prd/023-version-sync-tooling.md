# PRD 023 — Version sync tooling + complete the 1.1.3 release prep

Today: 2026-12-18
Status: **APPROVED FOR IMPLEMENTATION** — user decisions 2026-12-18: "Bump the 5 stale literals now" → escalated by discovery to "Bump everything to 1.1.3" + "add bump script". Re-validated 2026-12-18 after the OpenCode restart (gate in-memory state reset; this edit re-parses and re-arms the manifest).
Component: new `bin/bump-version.mjs` tool + its fixture test suite. Applied by the orchestrator after review (`node bin/bump-version.mjs 1.1.3`), committed separately from the PRD 022 append-only work on this branch.

## Background

`npm test` on this branch is 530/532 with two failures, both pre-existing version-consistency breaks (reproduced on pristine main):

1. `test/hooks-onboarding.test.mjs:1795` — hooks.json SessionStart curl sends `X-Memoreal-Client-Version: 1.1.1`; the test expects the package version.
2. `test/readme-and-install.test.mjs:212` — `.claude-plugin/plugin.json` is `1.1.3`; the test expects `1.1.2` (and `manifest.json` at `1.1.3` is masked by the same `it` block at L224).

Root cause: PRD-017 (`prd/017-memoreal-sync-binary.md` L14: "Q: What version? A: 1.1.3, consistent with bin/memoreal-ns.mjs fallback (line 56)") began a 1.1.3 release prep — `bin/memoreal-ns.mjs` L56, `manifest.json` L4, `.claude-plugin/plugin.json` L3 were bumped — but the bump was never completed. The repo now holds a three-way split: `1.1.1` (`.cursor-plugin`, `src/server.mjs` fallback, `hooks/hooks.json` ×3), `1.1.2` (`package.json`, `server.json` ×2, `gemini-extension.json`, `opencode/memoreal-hooks.js` fallback, ~25 test literals), `1.1.3` (the three PRD-017 files). The user chose to complete the bump at **1.1.3** and to add a **bump script** so future releases sync atomically.

## Problem

Version state lives in 20 locations across 19 files with no mechanical sync. Every release is a manual find-all-occurrences operation; PRD-017's incomplete bump is the proof. Hardcoded literals in ~9 test files make each bump a churn event and any miss a user-facing test failure.

## Pre-Design Checkpoint

1. Complete inventory verified by exhaustive grep (2026-12-18, worktree): every version-bearing location is listed in the WS-0 slice with file:line and current value. No location is assumed.
2. The never-touch set is verified: `'1.0.4'`/`'1.1.0'` gate + client-self-report literals (`test/manifest-namespace-migration.e2e.test.mjs` L101/L119/L774/L810, `test/e2e-npx-32-tools.e2e.test.mjs` L717/L990, `.github/workflows/ci.yml` L65, `SECURITY.md` L8) are distinct strings from the package version, so exact old-version replacement cannot hit them.
3. `README.md`, `glama.json`, `smithery.yaml`, `action.yml`, `mcp.json`, `.mcp.json` contain no `1.1.x` references (grep-verified) — excluded from the inventory.
4. Every claim carries file:line anchors. Lifecycle traced: script reads old version from `package.json` BEFORE writing; JSON edits are version-key-scoped text replacements (formatting preserved); test-file edits are exact old-version string replacements; `--check` re-verifies all curated locations against the target.
5. Callers checked: the script is new (no callers); the files it transforms are read at runtime by `bin/memoreal-hook.mjs` (imports `MEMOREAL_CLIENT_VERSION` from `bin/memoreal-ns.mjs` L7/L265), `src/server.mjs` (`PACKAGE_VERSION` L225/L656), and the OpenCode plugin (`opencode/memoreal-hooks.js` L20/L225) — all consume the values the script syncs.
6. Both failing tests pass after the bump by construction: hooks.json emits `1.1.3` and `test/hooks-onboarding.test.mjs` L1749/L1795 expect `1.1.3` after replacement; all manifest assertions in `test/readme-and-install.test.mjs` L212/L221-224 expect `1.1.3` after replacement.

### Problem Solver Decision Record

- **Broken Assumption & Escape Altitude L\*:** The assumption "a release bump is a manual edit task" is shattered. Escape altitude: L15 Steady-State Data Flow — version state is duplicated across 20 locations with no propagation mechanism; the fix is a deterministic propagation tool with `package.json` as the single source of truth (alien-domain isomorphism: single-entry ledger posting — one write propagates to every derived account).
- **Concept-Tree Occam Prune:** Pruned — (A) making all ~25 test literals dynamic (read `package.json` at test time): cleanest long-term but user deferred it; the script makes literals non-brittle in practice by updating them atomically; (B) `npm version` + git hooks: does not cover the 13 non-package.json locations; (C) a CI-only consistency checker without a fix tool: detects drift but leaves the manual bump in place.
- **Unified Concept Set (Speed & Reliability):** One concept — curated deterministic propagation: a fixed inventory (never a repo-wide regex) applied as exact, formatting-preserving replacements, with `--check` as the verification twin of the mutation. K→1: 20 hand-edited locations collapse into 1 command.
- **Rejected Epicycle & Solution Occam Delta:** No repo-wide regex sweeps (would hit gate literals and historical docs). Entity delta: Δfiles = +2 (script + test), Δtypes = 0, Δflags = 0 (three CLI modes, no config), Δknobs = 0. The repo's version literals themselves shrink as drift disappears.
- **Chosen Mechanism:** Rung 3 deterministic file transformation — version-key-scoped JSON text replacement, context-anchored source-fallback regexes, exact old-version string replacement in a curated test-file list, `--check` exit code for CI.
- **Codebase Consolidation:** Zero new dependencies (Node builtins only). The script encodes the inventory PRD-014/PRD-017 maintained by hand; future releases reuse it.
- **Verification Proof Contract (for QA):**
  - Repro Command: `npm test` on this branch — 2 failures (hooks-onboarding L1795 version header; readme-and-install L212 manifest version).
  - Invariant Assertion: after `node bin/bump-version.mjs 1.1.3` + `node bin/bump-version.mjs 1.1.3 --check` (exit 0), `npm test` is 532/532 and every curated location reads `1.1.3` while never-touch literals are byte-identical.
  - Regression Suite: `npm test` (full suite) on the worktree after the apply step.

## Questions & Answers

- **Q: Why 1.1.3 and not 1.1.2?** A: User decision (2026-12-18). It also completes PRD-017's declared intent (`prd/017` L14) — three files are already at 1.1.3.
- **Q: Does the script update the ~25 hardcoded test literals?** A: Yes — exact replacement of the old `package.json` version string in the 9 curated test files. Verified safe: every `1.1.2` occurrence in those files is a package-version reference (assertion, assertion message, test name, comment, or User-Agent string), and never-touch literals are different version strings.
- **Q: Why not make test assertions dynamic now?** A: User deferred it (prior decision). The script removes the practical brittleness; converting literals to dynamic reads remains a possible follow-up.
- **Q: Does the script tag git or publish?** A: No — pure file sync. Tagging/publishing stays a separate manual release step.
- **Q: How is the bump applied given the root-session write gate?** A: The worker builds and fixture-tests the script (lease: its 2 files only — fixture tests run in `os.tmpdir`, never touching the real repo). The orchestrator then runs `node bin/bump-version.mjs 1.1.3` in the worktree (a reviewed tool application, same category as running `./install.sh`), verifies `npm test`, and commits.

## Workstream Manifest

```json
{
  "prdId": "023-version-sync-tooling",
  "worktreePath": "/Users/stasarshanski/Projects/Kolivri/memoria-mcp/.worktrees/feat-append-only-session-injection",
  "openQuestions": 0,
  "integrationVerifyCmd": "npm test",
  "workstreams": [
    {
      "id": "WS-0",
      "wave": 0,
      "layer": "architecture_base",
      "title": "Version sync CLI + fixture-verified test suite",
      "description": "Create bin/bump-version.mjs implementing curated deterministic propagation of a target version across the full 20-location inventory (7 JSON version fields, 3 source fallbacks, hooks.json curl literals ×3, 9 curated test files) with --dry-run/--check modes, and test/bump-version.test.mjs proving it against a temp fixture tree including never-touch literals and historical docs.",
      "atomicChanges": [
        "bin/bump-version.mjs: implement CLI `node bin/bump-version.mjs <target> [--root <dir>] [--dry-run] [--check]` — validate target against /^\\d+\\.\\d+\\.\\d+$/, read the old version from <root>/package.json BEFORE any write, apply the curated inventory from the [WS-0] slice (JSON `\"version\": \"<semver>\"` text replacement preserving formatting; `src/server.mjs` PACKAGE_VERSION IIFE fallback; `opencode/memoreal-hooks.js` `MEMOREAL_CLIENT_VERSION || \"<semver>\"` fallback; `bin/memoreal-ns.mjs` resolveClientVersion fallback; `hooks/hooks.json` `X-Memoreal-Client-Version: <semver>` occurrences; exact old-version string replacement in the 9 curated test files), print a per-file change report, exit 1 when --check finds drift.",
        "bin/bump-version.mjs: enforce the never-touch list from the [WS-0] slice — prd/**, design-log/**, SECURITY.md, .github/workflows/ci.yml, README.md, and gate/client-self-report literals ('1.0.4', '1.1.0') are never matched: test-file replacement uses only the exact old package-version string and the curated file list excludes all historical files.",
        "test/bump-version.test.mjs: build a temp fixture tree (mkdtempSync) mirroring the full inventory with the current mixed versions (1.1.2/1.1.1/1.1.3), never-touch literals, a prd/ historical doc and SECURITY.md/ci.yml containing version strings, then assert a bump to a fake target (9.9.9) updates every curated location, leaves never-touch files and literals byte-identical, preserves JSON formatting (version keys only), and is idempotent (second run reports zero changes).",
        "test/bump-version.test.mjs: add unit cases — --dry-run writes nothing; --check exits non-zero on drift and 0 when synced; invalid semver target exits non-zero; old version is captured from package.json before writes (fixture with drifted non-package.json files proves package.json remains the source of truth).",
        "test/bump-version.test.mjs: add e2e test — end-to-end flow: bump the full curated inventory (7 JSON fields across 6 files, 3 source fallbacks, 3 hooks.json literals, 9 test files with ~25 literals) in one run against the temp fixture tree, then assert --check exits 0 and every curated file reads the target exactly while gate literals ('1.0.4', '1.1.0') and historical docs stay byte-identical."
      ],
      "ownedFiles": [
        "bin/bump-version.mjs",
        "test/bump-version.test.mjs"
      ],
      "readOnlyContext": [
        "prd/023-version-sync-tooling.md",
        "src/server.mjs",
        "opencode/memoreal-hooks.js",
        "bin/memoreal-ns.mjs"
      ],
      "verifyCmd": "node --test test/bump-version.test.mjs"
    }
  ]
}
```

### [WS-0]

Turnkey blueprint. You cannot research the repo — the complete inventory is below. You own exactly two new files: `bin/bump-version.mjs` and `test/bump-version.test.mjs`. You may READ (read-only) the `readOnlyContext` files to confirm anchor structure. Your tests must run exclusively against temp fixture trees (`mkdtempSync(join(tmpdir(), ...))`) — NEVER modify the real repo files.

**CLI contract:**

```
node bin/bump-version.mjs <target> [--root <dir>] [--dry-run] [--check]
```

- `<target>`: required, must match `/^\d+\.\d+\.\d+$/` (validate; exit non-zero with a clear error otherwise).
- `--root <dir>`: repo root to operate on (default: the directory containing `bin/`, i.e. the script's parent's parent — resolve via `import.meta.url`).
- `--dry-run`: print planned changes, write nothing.
- `--check`: verify every curated location equals the target (where "target" = `package.json` version when no explicit target is given, or the explicit `<target>`); print deviations; exit 1 if any drift, 0 if synced. Writes nothing.
- Default mode: read `old = package.json .version` FIRST, then apply all updates, print a per-file report (`file: old → new` lines + counts), exit 0.

**Update rules (apply in this order; all replacements are text-scoped to preserve formatting — do NOT JSON.parse/stringify whole files):**

1. **JSON version fields** — in each curated file, replace every `"version": "<any-semver>"` occurrence with `"version": "<target>"` using a version-agnostic regex like `/"version":\s*"\d+\.\d+\.\d+"/g` (only these curated files; each file's `version` keys are all package-version fields — verified):
   - `package.json` (1 key)
   - `server.json` (2 keys: root L6 + `packages[0]` L17)
   - `gemini-extension.json` (1 key)
   - `manifest.json` (1 key — currently already `1.1.3`; idempotent)
   - `.claude-plugin/plugin.json` (1 key — currently already `1.1.3`; idempotent)
   - `.cursor-plugin/plugin.json` (1 key — currently `1.1.1`)
   (That is 6 files / 7 keys.)
2. **Source fallbacks** — context-anchored, version-agnostic:
   - `src/server.mjs`: inside the `const PACKAGE_VERSION = (() => { ... })();` IIFE (starts L37), the fallback `return '1.1.1';` (L46) → `return '<target>';`. Read the file (allowed) to see the exact IIFE shape; anchor the replacement to the `return '<semver>';` statement inside that IIFE only (single-occurrence within the IIFE).
   - `opencode/memoreal-hooks.js` L20: `nsModule?.MEMOREAL_CLIENT_VERSION || "1.1.2"` → replace the quoted semver after `MEMOREAL_CLIENT_VERSION || ` (regex: `/(MEMOREAL_CLIENT_VERSION \|\| ")\d+\.\d+\.\d+(")/`).
   - `bin/memoreal-ns.mjs`: the `resolveClientVersion()` fallback `return "1.1.3";` (L56) → `return "<target>";`. Read the file (allowed) to anchor to the fallback return inside `resolveClientVersion` (it currently already equals the target when bumping to 1.1.3 — idempotent).
3. **hooks/hooks.json** — replace every `X-Memoreal-Client-Version: <semver>` occurrence (currently `1.1.1`, exactly 3, all inside the SessionStart curl command string on L9) using regex `/X-Memoreal-Client-Version: \d+\.\d+\.\d+/g` → `X-Memoreal-Client-Version: <target>`. This file is JSON with an escaped shell command; the pattern is plain text within the JSON string — operate on raw file text, do not parse/re-serialize the JSON.
4. **Test literals** — in each of these 9 curated files, replace EVERY exact occurrence of the old version string (read from `package.json` in step 0, e.g. `1.1.2`) with the target. Plain global string replacement of the exact old version within these files only:
   - `test/bootstrap.test.mjs` (L442, L443 User-Agent, L473)
   - `test/opencode-win-linux.test.mjs` (L638 test name, L695, L700, L770)
   - `test/readme-and-install.test.mjs` (L212, L221, L222, L223, L224 — includes the assertion message strings)
   - `test/npx-auto-connect.e2e.test.mjs` (L178 mock payload, L452, L556 comment, L568, L569 message)
   - `test/e2e-npx-32-tools.e2e.test.mjs` (L697 test name, L723 — the `'1.1.0'` client-self-report literals at L717/L990 are NOT the old version string and are therefore never matched)
   - `test/namespace-manifests.test.mjs` (L637, L638 User-Agent)
   - `test/memoria-mcp.test.mjs` (L536, L673, L674 User-Agent, L711, L755, L816)
   - `test/manifest-namespace-migration.e2e.test.mjs` (L890 ONLY — the `'1.1.0'`/`'1.0.4'` gate literals at L101/L119/L774/L810 are never matched because they differ from the old version string)
   - `test/hooks-onboarding.test.mjs` (L1749 test name, L1795)

**Never-touch list (must remain byte-identical in all modes):** `prd/**`, `design-log/**`, `SECURITY.md` (L8 `< 1.1.0` support table), `.github/workflows/ci.yml` (L65 client self-report `1.1.0`), `README.md` (no version refs), `glama.json`, `smithery.yaml`, `action.yml`, `mcp.json`, `.mcp.json` (no version fields), and every literal in the never-touch set above. The design guarantees this structurally: only the curated files are opened for writing, and test-file replacement matches only the exact old package-version string.

**Report + exit behavior:** default mode prints one line per changed file with counts (e.g. `test/memoria-mcp.test.mjs: 6 replacements`), a summary total, and exits 0; `--check` prints `OK: all curated locations at <version>` or one line per deviation and exits 1 on drift; errors (bad semver, missing curated file) exit non-zero with a clear message. Missing optional files (e.g. a platform manifest not present) are skipped with a note, not fatal — EXCEPT `package.json`, `server.json`, `hooks/hooks.json`, and the `src/server.mjs` fallback, whose absence is an error.

**Test suite requirements (`test/bump-version.test.mjs`, `node:test` + `node:assert/strict`, ESM):**

Build the fixture tree once per test (or via a `before` helper) mirroring the real structure with the CURRENT mixed versions so the tool's real-world behavior is exercised:
- `package.json` `{"version": "1.1.2", ...}` (keep it minimal but valid JSON with the version key formatted like the real file: `  "version": "1.1.2",`)
- `server.json` with root `"version": "1.1.2"` and `packages[0].version: "1.1.2"`
- `gemini-extension.json`, `manifest.json` (`1.1.3`), `.claude-plugin/plugin.json` (`1.1.3`), `.cursor-plugin/plugin.json` (`1.1.1`)
- `src/server.mjs` fixture containing a `const PACKAGE_VERSION = (() => { try { ... } catch {} return '1.1.1'; })();` shape (mirror the real file's IIFE closely — read the real file, it is in readOnlyContext)
- `opencode/memoreal-hooks.js` fixture line: `export const MEMOREAL_CLIENT_VERSION = nsModule?.MEMOREAL_CLIENT_VERSION || "1.1.2"`
- `bin/memoreal-ns.mjs` fixture with `resolveClientVersion()` returning `"1.1.3"` as fallback
- `hooks/hooks.json` fixture: a JSON file whose SessionStart command string contains `X-Memoreal-Client-Version: 1.1.1` three times (copy the escaped-shell-command shape loosely — the tool only does the text regex)
- All 9 test-file fixtures with several `1.1.2` occurrences each PLUS never-touch literals: one file contains `'1.1.0'` gate literals and `'1.0.4'`, one contains a `'1.1.0'` client-self-report literal
- `prd/014-fake.md` containing `1.1.1`/`1.1.2` strings, `SECURITY.md` containing `< 1.1.0`, `.github/workflows/ci.yml` containing `version: "1.1.0"`, `README.md` without versions

Assertions (bump fixture root to `9.9.9` via the script's programmatic API or child_process — prefer exposing the core as an exported function `bumpVersion({ root, target, dryRun, check })` so tests can call it in-process, with the CLI as a thin wrapper):
1. Every curated location reads `9.9.9` afterward (7 JSON keys, 3 fallbacks, 3 hooks literals, all test literals).
2. Never-touch files are byte-identical (compare before/after buffers for `prd/`, `SECURITY.md`, `ci.yml`, `README.md`).
3. Gate literals inside curated test files (`'1.1.0'`, `'1.0.4'`) are unchanged (exact-string replacement proof).
4. JSON formatting preserved: the diff touches only version-key lines (assert the fixture's unrelated keys/indentation are byte-identical outside replaced spans — e.g. line-count equality and unchanged neighbor lines).
5. Idempotency: running the bump again with the same target reports 0 changes; `--check` exits 0 after a successful bump and 1 when a curated file is manually reverted to drift.
6. `--dry-run` writes nothing (buffers unchanged) but prints the planned changes.
7. Invalid target (`abc`, `1.2`, `1.2.3.4`) exits/throws non-zero with a clear message.
8. Drift scenario: a fixture where `package.json` is `1.1.2` but `manifest.json` is `1.1.3` and `.cursor-plugin` is `1.1.1` (mirroring reality) — after bump, ALL read the target (proves package.json is the source of truth and the tool fixes three-way drift).
9. Missing optional file (e.g. delete `gemini-extension.json` fixture) → skipped with a note, not fatal; missing `package.json` → error.

**Hard constraints:**
- Do NOT modify any file outside your two owned files. Your verifyCmd runs your test file only.
- Zero dependencies (Node builtins: `node:fs`, `node:path`, `node:url`, `node:process`).
- No comments except where the WHY is non-obvious; no attribution.
- The script must work when invoked from any cwd (resolve `--root` default from `import.meta.url`).

**Verification (your verifyCmd):** `node --test test/bump-version.test.mjs` — all cases green.

**Report back:** exported API surface, test case list with pass/fail, verifyCmd output tail, and any deviation from this blueprint with its reason.

## Verification Criteria (PRD-level, orchestrator executes after WS-0)

1. WS-0 `verifyCmd` green; re-run independently by the orchestrator.
2. Apply: `node bin/bump-version.mjs 1.1.3` in the worktree → report shows all curated updates; `node bin/bump-version.mjs 1.1.3 --check` exits 0.
3. `integrationVerifyCmd` (`npm test`) fully green (532/532 — both pre-existing version failures fixed; append-only tests from PRD 022 unaffected).
4. Never-touch spot check: `git diff --stat` shows no changes under `prd/` (except this PRD's own additions), `SECURITY.md`, `.github/workflows/ci.yml`, `README.md`.
5. Commit structure: append-only work (PRD 022 files) and version work (PRD 023 files + bumped files) land as separate commits on `feat/append-only-session-injection`.

## Trade-offs

- Test literals stay hardcoded (script updates them atomically) — the dynamic-assertion follow-up remains open by user choice.
- The curated list is manual: a NEW version-bearing file added later is not auto-covered; `--check` covers only curated locations. Mitigation: the inventory is small, stable, and documented here; a future CI job could grep for drift beyond the list.
- Bumping `package.json` to 1.1.3 declares the next release version in the repo; publishing (`npm publish`) remains a separate manual step.

## Implementation Results (appended 2026-12-18 per design-log methodology)

- WS-0 complete: `bin/bump-version.mjs` + `test/bump-version.test.mjs` (10 fixture tests, green on first run; independently re-verified by the orchestrator).
- Applied: `node bin/bump-version.mjs 1.1.3` → 44 replacements across 16 files (the dry-run preview matched the orchestrator's independent grep inventory 1:1 before any writes); `--check` exits 0 ("OK: all curated locations at 1.1.3"). `manifest.json`, `.claude-plugin/plugin.json`, and `bin/memoreal-ns.mjs` were already at 1.1.3 (idempotent no-ops). Never-touch set confirmed unchanged (SECURITY.md, .github/workflows/ci.yml, README.md, prd/** history, gate literals '1.0.4'/'1.1.0').
- `npm test`: 542/542 (was 530/532 — both pre-existing version failures fixed; no assertion weakening).
- Critic gate: VERDICT ACCEPTABLE. One CONCERN (sequential non-atomic writes → partial-bump and retry-poisoning risk) + two NITPICKs (split/join substring hazard; absolute worktreePath in this doc). Remediation dispatched as a WS-0 worker follow-up: two-phase compute-then-write + boundary-aware literal replacement (blocking `[\d.-]` adjacency on both sides).
- Deviation note (absolute worktreePath — deliberately kept, not reverted): the gate resolves `manifest.worktreePath` against the OpenCode server process cwd at lease-check time (prd-gate `isPathCoveredByLease`). The relative path broke the first WS-0 dispatch with LEASE VIOLATION + DISCOVERY BLOCKED on read-only-context reads after OpenCode restarted from a different launch directory (2026-12-18). Absolute is cwd-independent; the validator only requires a non-empty string (manifest-parser.js L1882-1884).
- Commits on `feat/append-only-session-injection`: b728a63 (append-only, PRD 022) / f8470ed (this plan) / 34bbf8d (version sync + tooling).