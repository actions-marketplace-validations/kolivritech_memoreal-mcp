# PRD 025 — PostToolUse marker-token self-replacement + legacy duplicate self-heal

Today: 2026-12-23
Status: **APPROVED FOR IMPLEMENTATION** — user decision 2026-12-23: "give it the same self-replacing trick the release just used. yes."
Component: `hooks/hooks.json` PostToolUse file-sync entry + `install.sh` settings merge (jq + node fallback). Follow-up recorded in PRD 024 Trade-offs: "The PostToolUse node entry (PRD 020) still accumulates on re-install — same fix pattern, recorded as a follow-up."

## Background

`install.sh` merges the repo's `hooks/hooks.json` into `~/.claude/settings.json` by DROPPING existing entries whose command contains a `[memoreal-*]`/`[memoria-*]` marker token, then appending the repo entries (jq path L511-521; node fallback L529-547). Unmarked entries are never dropped, so the PRD 020 PostToolUse file-sync entry — matcher `Edit|Write|MultiEdit`, command `node "${MEMOREAL_HOME:-$HOME}/.memoreal/bin/memoreal-hook.mjs" post-tool-use` (hooks.json L93-102) — survives every merge and gains a fresh copy on every install. Empirical: the user's live `~/.claude/settings.json` held **4 copies** (`grep -c "post-tool-use"` = 4, verified 2026-12-23). PRD 024 WS-3 fixed SessionStart with exactly this pattern: a marker token in the command makes the entry recognizable → self-replacing.

## Pre-Design Checkpoint

1. Merge predicates verified in source: install.sh jq L516-518 `select((.hooks | tostring | test("\\[(memoreal|memoria)[\\]-]")) | not)`; node fallback L543 `!/\[(memoreal|memoria)[\-]/.test(JSON.stringify(h))`.
2. Marker pattern `[memoreal-file-sync]` matches all three recognition regexes: the jq test, the node-fallback regex, and `src/config-store.mjs` L1422-1424 `/\[(memoreal|memoria)-[^\]]+\]/` (compatibility asserted in tests).
3. Hook argv handling verified: `bin/memoreal-hook.mjs` L246-258 (`arg1 === "post-tool-use"` → `eventName = "PostToolUse"`; `arg2` → matcher) and the PostToolUse branch L402+ (only `matcher === "TaskCreate"` is special-cased; otherwise the file-sync spawn reads stdin). Placing the marker in the matcher argument position preserves behavior exactly — **no `memoreal-hook.mjs` change**.
4. `src/config-store.mjs` never processes this entry: its matcher gate L1417 (`^[A-Za-z0-9_-]+$`) rejects `Edit|Write|MultiEdit` → no config-store change; its test expectation "PostToolUse must still have exactly 4 groups" (test/config-store.test.mjs L1413-1414) stays valid.
5. Existing test `test/memoreal-file-edit-hook.test.mjs` L454-461 asserts the entry command includes `post-tool-use` — the chosen two-arg + marker form keeps that substring, so no test churn from the hooks.json edit itself.
6. Lifecycle traced: `./install.sh` → merge drops marked entries (including the new `[memoreal-file-sync]` one) AND — with the extended predicate — legacy unmarked `post-tool-use` entries → appends current repo entries → settings converge to exactly one copy regardless of install history.

### Problem Solver Decision Record

- **Broken Assumption & Escape Altitude L\*:** The assumption "accumulation needs a new dedupe mechanism" is shattered — the recognition machinery already exists; the entry simply lacks a marker. Escape: L15 Steady-State Data Flow (install-time merge state) projected to L1 (one token + two predicate extensions).
- **Concept-Tree Occam Prune:** (A) config-store-side dedupe — rejected: config-store never sees pipe-matcher entries (L1417); install.sh is the accumulating writer. (B) one-time user cleanup command — rejected: not self-healing, not repo-testable. (C) extracting the merge into a shared testable module — rejected: speculative refactor beyond the contradiction. Chosen: replicate the proven PRD 024 WS-3 SessionStart pattern.
- **Unified Concept Set (Speed & Reliability):** one marker token + one predicate extension applied to both merge paths. K→1: every memoreal hook entry is now marker-recognized.
- **Rejected Epicycle & Solution Occam Delta:** Δfiles = 0 new production files, Δtypes = 0, Δflags = 0, Δknobs = 0; +1 new test file.
- **Chosen Mechanism:** Rung 0 — with the marker present, unbounded duplication is unrepresentable; the predicate extension makes legacy unmarked copies unretainable.
- **Codebase Consolidation:** reuses the SessionStart marker pattern, the existing isolated-HOME install.sh test harness (test/readme-and-install.test.mjs), and the `MEMOREAL_NO_JQ=1` env switch (install.sh L43) for exercising the node fallback.
- **Verification Proof Contract (for QA):**
  - Repro Command: `grep -c "post-tool-use" ~/.claude/settings.json` → currently 4 on the user's machine.
  - Invariant Assertion: after the fix, two consecutive isolated-HOME `install.sh` runs (jq path and `MEMOREAL_NO_JQ=1` path) each end with exactly ONE post-tool-use entry carrying `[memoreal-file-sync]`, ZERO unmarked `post-tool-use` entries, and the seeded marked SessionStart entry intact exactly once.
  - Regression Suite: `npm test` full suite on the worktree.

## Questions & Answers

- **Q: Why keep the two-arg `post-tool-use` form instead of the canonical `PostToolUse <matcher> <marker>`?** A: It preserves the existing test assertion (`command.includes("post-tool-use")`, L461), the hook's argv mapping (L256-258), and behavior exactly; the marker regexes match anywhere in the command, so dedupe works identically.
- **Q: Why extend the drop predicate to unmarked `post-tool-use` entries?** A: Without it, existing copies survive (they carry no marker, so no filter recognizes them) and the fix would only prevent FUTURE accumulation. The literal lowercase `post-tool-use` is memoreal's own arg form; canonical entries use capitalized `PostToolUse` and are dropped by the marker test anyway — no false-positive path for third-party hooks.
- **Q: Does this need an npm release?** A: Not for local effect — `./install.sh` from main applies it (and self-heals the user's 4 copies). Package consumers receive it in the next release; publish timing is the user's separate decision.

## Workstream Manifest

```json
{
  "prdId": "025-posttooluse-marker-selfheal",
  "worktreePath": "/Users/stasarshanski/Projects/Kolivri/memoria-mcp/.worktrees/fix-posttooluse-marker",
  "openQuestions": 0,
  "integrationVerifyCmd": "npm test",
  "workstreams": [
    {
      "id": "WS-0",
      "wave": 0,
      "layer": "architecture_base",
      "title": "Marker-token self-replacement for the PostToolUse file-sync entry + legacy duplicate self-heal",
      "description": "Add the [memoreal-file-sync] marker token to the hooks.json PostToolUse Edit|Write|MultiEdit entry, extend both install.sh merge predicates (jq + node fallback) to also drop legacy unmarked post-tool-use entries so reinstalls self-heal existing duplicates, and cover with entry-shape unit assertions plus an isolated-HOME end-to-end self-heal test that runs install.sh twice on both merge paths.",
      "atomicChanges": [
        "hooks/hooks.json (L98): change the PostToolUse Edit|Write|MultiEdit entry command from `node \"${MEMOREAL_HOME:-$HOME}/.memoreal/bin/memoreal-hook.mjs\" post-tool-use` to `node \"${MEMOREAL_HOME:-$HOME}/.memoreal/bin/memoreal-hook.mjs\" post-tool-use \"[memoreal-file-sync]\"` — marker token appended as the trailing argv; matcher and timeout unchanged.",
        "install.sh jq merge (L517): extend the drop predicate from `test(\"\\\\[(memoreal|memoria)[\\\\]-]\")` to `test(\"\\\\[(memoreal|memoria)[\\\\]-]|post-tool-use\")` so legacy unmarked post-tool-use entries are dropped during merge (self-heal).",
        "install.sh node fallback merge (L543): extend the filter regex from `/\\[(memoreal|memoria)[\\-]/` to `/\\[(memoreal|memoria)[\\-]|post-tool-use/` — identical self-heal on the no-jq path.",
        "test/memoreal-file-edit-hook.test.mjs (extend the 'hooks/hooks.json PostToolUse wiring' describe, L440-461): add assertions that the Edit|Write|MultiEdit entry command contains BOTH `post-tool-use` and `[memoreal-file-sync]`, and that `[memoreal-file-sync]` matches the config-store marker regex `/\\[(memoreal|memoria)-[^\\]]+\\]/` from src/config-store.mjs L1422-1424.",
        "test/install-hooks-selfheal.e2e.test.mjs (new file): end-to-end flow — build an isolated HOME (mkdtemp + XDG_CONFIG_HOME, mirroring test/readme-and-install.test.mjs's install.sh harness), seed `$HOME/.claude/settings.json` with TWO unmarked `post-tool-use` entries plus ONE marked `[memoreal-session-start]` SessionStart entry, run install.sh twice (first run default path, second run with MEMOREAL_NO_JQ=1 forcing the node fallback), and after EACH run assert: exactly one post-tool-use entry exists, it contains `[memoreal-file-sync]`, zero unmarked post-tool-use entries remain, and the seeded SessionStart marker entry survives exactly once."
      ],
      "ownedFiles": [
        "hooks/hooks.json",
        "install.sh",
        "test/memoreal-file-edit-hook.test.mjs",
        "test/install-hooks-selfheal.e2e.test.mjs"
      ],
      "readOnlyContext": [
        "prd/025-posttooluse-marker-selfheal.md",
        "test/readme-and-install.test.mjs",
        "bin/memoreal-hook.mjs",
        "src/config-store.mjs"
      ],
      "verifyCmd": "node --test test/memoreal-file-edit-hook.test.mjs test/install-hooks-selfheal.e2e.test.mjs"
    }
  ]
}
```

### [WS-0]

Turnkey blueprint. You own exactly four files: `hooks/hooks.json`, `install.sh`, `test/memoreal-file-edit-hook.test.mjs`, `test/install-hooks-selfheal.e2e.test.mjs` (new). Read-only context: this PRD, `test/readme-and-install.test.mjs` (isolated-HOME install.sh harness to mirror), `bin/memoreal-hook.mjs` (argv handling — do NOT modify), `src/config-store.mjs` (marker regex — do NOT modify).

**Edit 1 — hooks/hooks.json L98.** The PostToolUse entry with matcher `Edit|Write|MultiEdit` currently has:

```json
"command": "node \"${MEMOREAL_HOME:-$HOME}/.memoreal/bin/memoreal-hook.mjs\" post-tool-use",
```

Change ONLY the command string to (marker appended as trailing argv; matcher, type, timeout untouched):

```json
"command": "node \"${MEMOREAL_HOME:-$HOME}/.memoreal/bin/memoreal-hook.mjs\" post-tool-use \"[memoreal-file-sync]\"",
```

**Edit 2 — install.sh L516-518 (jq merge).** Replace:

```
              [(.hooks[$entry.key] // [])[] | select(
                (.hooks | tostring | test("\\[(memoreal|memoria)[\\]-]")) | not
              )] + $entry.value
```

with:

```
              [(.hooks[$entry.key] // [])[] | select(
                (.hooks | tostring | test("\\[(memoreal|memoria)[\\]-]|post-tool-use")) | not
              )] + $entry.value
```

(The added `|post-tool-use` alternative is inside the same jq `test()` string; jq regex alternation binds at top level, so the marker alternative is unchanged. Keep the surrounding jq program byte-identical.)

**Edit 3 — install.sh L543 (node fallback).** Replace:

```js
        const existing = (settings.hooks[key] || []).filter(h => !/\[(memoreal|memoria)[\-]/.test(JSON.stringify(h)));
```

with:

```js
        const existing = (settings.hooks[key] || []).filter(h => !/\[(memoreal|memoria)[\-]|post-tool-use/.test(JSON.stringify(h)));
```

**Edit 4 — test/memoreal-file-edit-hook.test.mjs.** Inside the existing `describe("hooks/hooks.json PostToolUse wiring", ...)` (starts ~L440; it already locates the entry via `hooksJson.hooks.PostToolUse.find((e) => e.matcher === "Edit|Write|MultiEdit")`), add assertions to that test (or a sibling test in the same describe):

```js
assert.ok(entry.command.includes("[memoreal-file-sync]"), "PostToolUse file-sync entry must carry the self-replacement marker")
assert.ok(/\[(memoreal|memoria)-[^\]]+\]/.test(entry.command), "marker must match the config-store recognition regex")
```

Keep the existing `command.includes("post-tool-use")` assertion (L461) — it still passes.

**Edit 5 — test/install-hooks-selfheal.e2e.test.mjs (new).** Mirror the isolated-HOME install.sh harness from `test/readme-and-install.test.mjs` (read it: it runs install.sh with a temp HOME / XDG_CONFIG_HOME and asserts on generated files). Requirements:

1. Fixture seed: create `<home>/.claude/settings.json` containing:
   - `hooks.PostToolUse`: two entries `{"matcher":"Edit|Write|MultiEdit","hooks":[{"type":"command","command":"node \"${MEMOREAL_HOME:-$HOME}/.memoreal/bin/memoreal-hook.mjs\" post-tool-use","timeout":3}]}` (two SEPARATE groups with identical commands — the legacy accumulation shape)
   - `hooks.SessionStart`: one entry whose command contains `[memoreal-session-start]` (marked — must survive)
   - one non-memoreal sentinel entry (e.g., matcher "Bash" with command `echo hello`) — must survive untouched
2. Run install.sh from the worktree root twice: run #1 with default env (uses jq when available), run #2 with `MEMOREAL_NO_JQ=1` (forces the node fallback path — install.sh L43). Point the scripts at the isolated home via the same env vars the readme-and-install harness uses (HOME + XDG_CONFIG_HOME + MEMOREAL_HOME as that harness does). If install.sh requires a registered key path or spawns background jobs, reuse the harness's exact env setup — do not invent a new one.
3. After EACH run, parse `<home>/.claude/settings.json` and assert:
   - exactly ONE entry across `hooks.PostToolUse` groups has matcher `Edit|Write|MultiEdit`, and its command contains `[memoreal-file-sync]`
   - ZERO entries anywhere in `hooks.PostToolUse` contain `post-tool-use` without the marker (the two seeded legacy copies are gone after run #1 and stay gone after run #2 — idempotence)
   - the seeded `[memoreal-session-start]` SessionStart entry still present exactly once (marked entries are dropped-then-readded by the merge; the repo hooks.json SessionStart entry replaces it — assert the count is exactly the repo's SessionStart group count for that matcher, and that it carries its marker)
   - the non-memoreal sentinel entry survives byte-identical
4. Timeout: each install.sh run bounded (the harness pattern uses spawn with timeout); total test budget < 60s for both runs.
5. node:test + node:assert/strict, ESM. Clean up temp homes in `after`.

**Hard constraints:**
- Do NOT modify `bin/memoreal-hook.mjs` or `src/config-store.mjs` (read-only context).
- Do NOT touch any file outside your four owned files.
- No comments except non-obvious WHY; no attribution.
- Keep install.sh edits minimal — exactly the two predicate extensions above.

**Verification (your verifyCmd):** `node --test test/memoreal-file-edit-hook.test.mjs test/install-hooks-selfheal.e2e.test.mjs` — all green.

**Report back:** diff summary per file, test counts, verifyCmd output tail, any deviation with reason.

## Verification Criteria (PRD-level, orchestrator executes)

1. WS-0 `verifyCmd` green; re-run independently.
2. `integrationVerifyCmd` (`npm test`) fully green on the worktree.
3. Post-merge on the user's machine: one `./install.sh` run reduces `~/.claude/settings.json` to exactly ONE `[memoreal-file-sync]` PostToolUse entry and ZERO unmarked `post-tool-use` copies (currently 4); a second run keeps it at exactly one.
4. Package consumers: ships in the next npm release (publish = user's separate decision).

## Trade-offs

- The extended drop predicate keys on the literal lowercase `post-tool-use`; a third-party hook containing that exact string in its command would be dropped — judged impossible in practice (it is memoreal's own arg form; capitalized `PostToolUse` does not match).
- Existing duplicates heal on the next `./install.sh` run, not instantly.
- The marker rides the matcher-argv position (two-arg form) rather than config-store's canonical three-arg shape — deliberate: zero behavior/test churn, and all recognition regexes match the marker anywhere in the command.