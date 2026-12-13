Today: 2026-12-13

## Pre-Design Checkpoint

1. Fields queried: bin/memoreal-sync.mjs#parseArgs (L30), #walkDir (L46), #isCodeFile (L69), #encodeMemory (L130), #main (L180-L233; file is 233 lines) — verified via direct read this turn in the worktree; bin/memoreal-sync-contract.mjs is L1-L23 (verified, matches prior merge stat).
2. States/enums: new CLI subcommand (`file`) and flag (`--force-deep`) extend parseArgs (L30) switch — plain strings, no enum constraint violated.
3. Functions referenced: encodeMemory (L130) POSTs encode_memory JSON-RPC with retry — reused unchanged by new `file` subcommand; buildMemoryPayload reused for per-file payloads. bin/memoreal-hook.mjs (515 lines) already contains a PostToolUse branch at L362 reading stdin JSON and extracting tool_input.file_path (L375-380) — extend, do not duplicate. opencode/memoreal-hooks.js (492 lines) already has a tool.execute.after handler at L386 — integrate the spawn there, do not register a second handler. hooks/hooks.json already has a PostToolUse array at L52 — add an entry.
4. Lifecycle traced: edit file → OpenCode tool.execute.after (L386) / Claude PostToolUse (hooks.json L52 → memoreal-hook.mjs L362) → memoreal-sync.mjs file --path <file> → encodeMemory (L130) → Cloud. Full sync: memoreal-sync.mjs code [--force-deep] → marker check (.memoreal/sync-state.json) → walk → hash compare → encode changed only → write marker.
5. Callers checked: skills/memoreal-sync-code/SKILL.md (config.env preamble L15-L35) invokes the memoreal-sync binary with code subcommand; install.sh copies binaries (L407-L445) and all skills/*/SKILL.md via its loop (L477-L484) — new skill dir auto-installs, no install.sh edit needed; hooks/hooks.json merged into ~/.claude/settings.json by install.sh (L491-L534). Note: `npm test` glob (./test/*.test.mjs) does not recurse into test/e2e/ — the flagship E2E runs via WS-4 verifyCmd.

## Questions & Answers

- Q: Where does the deep-scan marker live? A: `.memoreal/sync-state.json` at repo root (gitignored), storing {lastDeepSyncAt, files: {relPath: sha256}}.
- Q: Why did legacy memoria-sync miss FLOW_PLAN.md? A: Rust tool indexes code symbols only and pushes to local engine 127.0.0.1:3000; our memoreal-sync.mjs includes .md/.mdx and pushes to Cloud.

### Problem Solver Decision Record

- Broken Assumption & Escape Altitude: Deep sync re-encodes all 86 files every run (~7 min in the Rust twin; cloud rate limits). Escape L10: persistent per-repo state marker turns deep sync into incremental hash-diff sync; post-edit hook makes resync unnecessary for single-file changes.
- Concept-Tree Occam Prune: Rejected git-diff-based change detection (requires git context, breaks in non-git dirs) and fs.watch watchers (process lifetime). Chose content-hash diff stored in marker — deterministic, offline, K→1.
- Unified Concept Set (Speed & Reliability): sha256 content hashes in `.memoreal/sync-state.json` + `--force-deep` escape hatch + single-file `file` subcommand consumed by one hook. Three surface areas, one mechanism (hash compare).
- Rejected Epicycle & Solution Occam Delta: Rejected running full deep scan in background daemons. Δ = 1 new subcommand, 1 flag, 1 marker write, 1 hook entry, 1 skill dir, 1 html doc. No new npm deps (crypto.sha256 builtin).
- Chosen Mechanism: Rung 3 deterministic primitives — hash map diff, CLI flag, fire-and-forget spawn.
- Codebase Consolidation: Reuses encodeMemory (L142-L215), buildMemoryPayload, walkDir (L72), isCodeFile (L97), install.sh skill loop (L477-L484) and hook merge (L491-L534) unchanged.
- Verification Proof Contract: `node --test test/memoreal-sync-unit.test.mjs test/memoreal-sync-contract.test.mjs test/memoreal-file-edit-hook.test.mjs test/e2e/memoreal-sync-incremental.e2e.test.mjs`; repro: run code sync twice — second run must encode 0 files; `--force-deep` re-encodes all.

## Workstream Manifest
```json
{
  "prdId": "020-sync-deep-incremental",
  "worktreePath": ".worktrees/feat-sync-deep-ux",
  "openQuestions": 0,
  "integrationVerifyCmd": "npm test",
  "workstreams": [
    {
      "id": "WS-0",
      "wave": 0,
      "layer": "architecture_base",
      "title": "Incremental sync + file subcommand + force-deep flag in memoreal-sync.mjs",
      "description": "Add deep-scan marker (.memoreal/sync-state.json) with sha256 per-file hashes, incremental encode of changed files only, --force-deep flag, and new `file` subcommand encoding one file with config.env fallback credentials.",
      "instructions": "1. In `bin/memoreal-sync.mjs` (L1-L29): add `import crypto from 'node:crypto'`; add helpers `sha256File(p)` (hex digest of file bytes), `readSyncState(absPath)` (read `.memoreal/sync-state.json`, return null on missing/corrupt), `writeSyncState(absPath, state)` (fs.mkdirSync recursive + writeFileSync).\\n2. In `bin/memoreal-sync.mjs` `parseArgs` (L30): extend with `--force-deep` boolean flag and `file` subcommand storing `args.file` path; reuse existing --path/--api-url/--api-key.\\n3. In `bin/memoreal-sync.mjs` `main()` (L180-L233): when subcommand is `code` and state exists and `--force-deep` absent — walk dir, hash each file via sha256File, encode ONLY files whose hash differs from marker or are new, then writeSyncState with fresh hashes; when `--force-deep` or no marker — encode all files (current behavior) then writeSyncState. Print `Incremental: N changed files` or `Deep sync: N files`.\\n4. In `bin/memoreal-sync.mjs` `main()` (L180-L233): add `file` subcommand branch — resolve single file path (relative to --path or cwd), call configureMemorealCloud + encodeMemory(buildMemoryPayload(...)) for that one file, print `Encoded <relPath>`. Credentials: env MEMOREAL_API_URL/MEMOREAL_API_KEY, else parse `~/.memoreal/config.env` via fs.readFileSync + regex (never source it).\\n5. In `test/memoreal-sync-unit.test.mjs` (L1-L86): add tests — sha256File stable hex; readSyncState/writeSyncState round-trip; incremental run encodes 0 files when hashes match; `--force-deep` re-encodes all; `file` subcommand prints `Encoded`.",
      "atomicChanges": [
        "bin/memoreal-sync.mjs: add sha256File/readSyncState/writeSyncState helpers managing .memoreal/sync-state.json with node:crypto sha256 (L1-L29).",
        "bin/memoreal-sync.mjs: extend parseArgs (L30) with `--force-deep` flag and `file` subcommand reusing --path/--api-url/--api-key.",
        "bin/memoreal-sync.mjs: main() (L180-L233) incremental branch — encode only files whose sha256 differs from marker, write updated marker after run; deep branch writes marker.",
        "bin/memoreal-sync.mjs: `file` subcommand encodes one file via encodeMemory(buildMemoryPayload(...)) with env-then-config.env credential fallback.",
        "test/memoreal-sync-unit.test.mjs: add unit tests for sha256File, state round-trip, incremental-0, force-deep, and file subcommand."
      ],
      "ownedFiles": ["bin/memoreal-sync.mjs", "test/memoreal-sync-unit.test.mjs"],
      "readOnlyContext": ["bin/memoreal-sync-contract.mjs#buildMemoryPayload (L1-L23)"],
      "verifyCmd": "node --test test/memoreal-sync-unit.test.mjs"
    },
    {
      "id": "WS-1",
      "wave": 0,
      "layer": "interfaces_first",
      "title": "Sync-state marker and hook payload contracts",
      "description": "Extend bin/memoreal-sync-contract.mjs with SYNC_STATE_SCHEMA (lastDeepSyncAt string, files object of relPath->sha256 hex) and HOOK_PAYLOAD_SCHEMA (tool_name string, file_path string) plus builder and validator helpers, with unit tests.",
      "instructions": "1. In `bin/memoreal-sync-contract.mjs` (L1-L23): export `SYNC_STATE_SCHEMA` ({ lastDeepSyncAt: 'string ISO', files: 'object relPath->64-hex sha256' }), `HOOK_PAYLOAD_SCHEMA` ({ tool_name: 'string one of Edit|Write|MultiEdit', file_path: 'string absolute' }), `buildSyncState(files)` returning { lastDeepSyncAt: new Date().toISOString(), files }, and `isValidHookPayload(obj)` validator returning boolean.\\n2. In `test/memoreal-sync-contract.test.mjs` (L1-L60): add tests — SYNC_STATE_SCHEMA/HOOK_PAYLOAD_SCHEMA field shapes; buildSyncState sets lastDeepSyncAt ISO string and copies files; isValidHookPayload true for {tool_name:'Edit',file_path:'/abs/p.ts'} and false for missing fields or non-Edit tool names.",
      "atomicChanges": [
        "bin/memoreal-sync-contract.mjs: export SYNC_STATE_SCHEMA and HOOK_PAYLOAD_SCHEMA constants describing marker and hook payload shapes.",
        "bin/memoreal-sync-contract.mjs: add buildSyncState(files) and isValidHookPayload(obj) helpers.",
        "test/memoreal-sync-contract.test.mjs: add unit tests for schema shapes, buildSyncState, and isValidHookPayload."
      ],
      "ownedFiles": ["bin/memoreal-sync-contract.mjs", "test/memoreal-sync-contract.test.mjs"],
      "readOnlyContext": ["bin/memoreal-sync.mjs"],
      "verifyCmd": "node --test test/memoreal-sync-contract.test.mjs"
    },
    {
      "id": "WS-2",
      "wave": 1,
      "layer": "providers_parallel",
      "dependsOn": ["WS-0", "WS-1"],
      "title": "Post-edit file-sync hooks for OpenCode and Claude Code",
      "description": "Add OpenCode plugin tool.execute.after hook and Claude Code PostToolUse hook that spawn `memoreal-sync.mjs file --path <edited>` fire-and-forget after Edit/Write/MultiEdit, so single-file edits sync without resync.",
      "instructions": "1. In `opencode/memoreal-hooks.js` (492 lines): EXTEND the existing `tool.execute.after` handler at L386 — inside it, when the tool name is edit/write/multiedit, resolve the edited file path from the tool call args (file_path/path key) and fire-and-forget spawn `node <home>/.memoreal/bin/memoreal-sync.mjs file --path <file>` detached with stdio ignore, swallowing all errors so edits never fail because of sync. Do NOT register a second handler or duplicate the hook-map key (existing memoreal-encode-code reminder handler at L386 must keep working).\\n2. In `bin/memoreal-hook.mjs` (515 lines): EXTEND the existing PostToolUse branch at L362 — stdin JSON parsing and tool_input.file_path extraction already exist at L375-380; inside that branch, when tool_name is Edit/Write/MultiEdit, spawn `node <home>/.memoreal/bin/memoreal-sync.mjs file --path <file_path>` detached, and always exit 0.\\n3. In `hooks/hooks.json`: add an entry to the EXISTING PostToolUse array (L52) with matcher `Edit|Write|MultiEdit` running `node $HOME/.memoreal/bin/memoreal-hook.mjs post-tool-use` ($HOME form consistent with existing entries).\\n4. In `test/memoreal-file-edit-hook.test.mjs` (new, L1-L80): unit tests — post-tool-use path spawns sync with correct file path for an Edit payload (mock child_process.spawn), exit 0 for unknown tools, isValidHookPayload gates execution; hooks.json contains PostToolUse matcher Edit|Write|MultiEdit.",
      "atomicChanges": [
        "opencode/memoreal-hooks.js: extend tool.execute.after handler (L386) to spawn `memoreal-sync.mjs file --path <file>` detached for edit/write/multiedit without duplicating the hook-map key.",
        "bin/memoreal-hook.mjs: extend PostToolUse branch (L362, stdin/file_path already at L375-380) to spawn sync for Edit/Write/MultiEdit, always exit 0.",
        "hooks/hooks.json: add PostToolUse entry to the existing PostToolUse array (L52) with matcher `Edit|Write|MultiEdit` invoking memoreal-hook.mjs post-tool-use.",
        "test/memoreal-file-edit-hook.test.mjs: add unit tests for spawn wiring, payload gating, exit-0, and hooks.json PostToolUse presence."
      ],
      "ownedFiles": ["opencode/memoreal-hooks.js", "bin/memoreal-hook.mjs", "hooks/hooks.json", "test/memoreal-file-edit-hook.test.mjs"],
      "readOnlyContext": ["bin/memoreal-sync-contract.mjs#isValidHookPayload", "bin/memoreal-sync.mjs#file subcommand"],
      "verifyCmd": "node --test test/memoreal-file-edit-hook.test.mjs"
    },
    {
      "id": "WS-3",
      "wave": 1,
      "layer": "providers_parallel",
      "dependsOn": ["WS-0"],
      "title": "Force-deep slash command and incremental default docs",
      "description": "Create skills/memoreal-sync-code-full/SKILL.md forcing --force-deep resync, and update skills/memoreal-sync-code/SKILL.md to document incremental-by-default with marker, so /memoreal-sync-code-full rescans everything.",
      "instructions": "1. Create `skills/memoreal-sync-code-full/SKILL.md` (L1-L40): frontmatter name memoreal-sync-code-full, description 'Force a full deep code resync, re-encoding every file', argument-hint '[--lang rust,ts]', allowed-tools Bash, context fork. Body: same config.env credential-read bash preamble as memoreal-sync-code (L15-L35) but invoke `$SYNC_BIN code --path \"$CWD\" --api-url \"$API_URL\" ${API_KEY:+--api-key \"$API_KEY\"} --force-deep $ARGUMENTS`; note it writes a fresh .memoreal/sync-state.json.\\n2. In `skills/memoreal-sync-code/SKILL.md` (L1-L40): keep existing flow, add one line after the invocation: 'Subsequent runs are incremental — only files whose content changed since the last sync (tracked in .memoreal/sync-state.json) are re-encoded; use /memoreal-sync-code-full to force a full resync.'",
      "atomicChanges": [
        "skills/memoreal-sync-code-full/SKILL.md: create slash command invoking memoreal-sync.mjs code --force-deep with config.env credentials.",
        "skills/memoreal-sync-code/SKILL.md: document incremental default via .memoreal/sync-state.json and reference /memoreal-sync-code-full."
      ],
      "ownedFiles": ["skills/memoreal-sync-code-full/SKILL.md", "skills/memoreal-sync-code/SKILL.md"],
      "readOnlyContext": ["skills/memoreal-sync-code/SKILL.md", "install.sh#skill copy loop (L477-L484)"],
      "verifyCmd": "bash -n install.sh && grep -q -- '--force-deep' skills/memoreal-sync-code-full/SKILL.md && grep -q 'memoreal-sync-state' skills/memoreal-sync-code/SKILL.md && test -f skills/memoreal-sync-code-full/SKILL.md"
    },
    {
      "id": "WS-4",
      "wave": 2,
      "layer": "consumers_after",
      "dependsOn": ["WS-0", "WS-1", "WS-2", "WS-3"],
      "title": "Incremental E2E flow test and FLOW_PLAN.html presentation",
      "description": "Add end-to-end test proving deep-then-incremental-then-force-deep flow and file subcommand against a mock cloud, and create FLOW_PLAN.html slide deck rendered from FLOW_PLAN.md.",
      "instructions": "1. In `test/e2e/memoreal-sync-incremental.e2e.test.mjs` (new, L1-L120): node:http mock server counting encode_memory calls; temp project with 2 code files. (a) run `memoreal-sync.mjs code --path <proj> --api-url <mock> --api-key k` -> assert 2 RPC calls and `.memoreal/sync-state.json` exists; (b) run again unchanged -> assert 0 new RPC calls and stdout `Incremental: 0 changed files`; (c) touch/modify one file -> assert 1 RPC call; (d) run `code --force-deep` -> assert 2 RPC calls; (e) run `file --path <one-file>` -> assert 1 RPC call.\\n2. Create `FLOW_PLAN.html` (L1-L450): standalone 16:9 slide deck (dark background, no external deps beyond optional Google Fonts) with keyboard/click navigation and progress bar, following the template structure: slide 1 title 'Memoreal MCP — Full-Value Flow Plan'; slide 2 Flow-at-a-Glance table (Phase/Cadence/Outcome from FLOW_PLAN.md L9-L19); slides 3-8 one per Phase 0-6 (L23-L195) with key steps and values; slide 9 Feature -> Value highlights (L198-L226); slide 10 Minimal Path code block (L230-L241). Read `FLOW_PLAN.md` (in readOnlyContext) for exact wording; keep each slide under ~8 lines of content, use accent color sparingly, flat design, no gradients/emojis/shadows.",
      "atomicChanges": [
        "test/e2e/memoreal-sync-incremental.e2e.test.mjs: add E2E covering deep->incremental(0)->modified(1)->force-deep(2)->file(1) against mock server.",
        "FLOW_PLAN.html: create 10-slide standalone HTML deck rendered from FLOW_PLAN.md phases and quick reference."
      ],
      "ownedFiles": ["test/e2e/memoreal-sync-incremental.e2e.test.mjs", "FLOW_PLAN.html"],
      "readOnlyContext": ["FLOW_PLAN.md", "bin/memoreal-sync.mjs"],
      "verifyCmd": "node --test test/e2e/memoreal-sync-incremental.e2e.test.mjs && test -f FLOW_PLAN.html"
    },
    {
      "id": "WS-5",
      "wave": 2,
      "layer": "consumers_after",
      "dependsOn": ["WS-2"],
      "title": "Fix WS-2 integration regressions: wizard staging, hooks line budget, skills set",
      "description": "Stage memoreal-sync-contract.mjs in provisionMemorealAgentAssets (wizard-installed homes), compact opencode/memoreal-hooks.js back under 500 lines keeping WS-2 behavior, and update the marketplace skills-set test from 5 to 6 skills.",
      "instructions": "1. In `src/config-store.mjs` `provisionMemorealAgentAssets` (binary staging near L1294, memoriaBinTarget block): add `memoreal-sync-contract.mjs` alongside memoreal-hook.mjs in every staged binary list (and `memoreal-sync.mjs` if absent) so wizard-installed homes match install.sh (PRD 018) — bin/memoreal-hook.mjs imports ./memoreal-sync-contract.mjs at L8 and crashes ERR_MODULE_NOT_FOUND without it.\\n2. In `opencode/memoreal-hooks.js` (515 lines): compact to strictly under 500 lines WITHOUT removing the WS-2 spawnFileSyncAfterEdit behavior or its export — merge the helper's guard clauses, shorten the new comments, collapse the tool-name check into one condition; run `node --test test/memoreal-file-edit-hook.test.mjs` and `node --test test/hooks-onboarding.test.mjs` to prove both the 27 WS-2 tests and the <500-line assertions pass.\\n3. In `test/marketplace-assets.test.mjs` (L155-L173): extend `expectedSkills` with 'memoreal-sync-code-full' and update the assertion message to '6 expected skills'.\\n4. Verify: `node --test test/marketplace-assets.test.mjs test/memoreal-file-edit-hook.test.mjs` and `node --test test/cross-os-harnesses.e2e.test.mjs` (Windows/Linux simulated flows must pass with the contract staged).",
      "atomicChanges": [
        "src/config-store.mjs: provisionMemorealAgentAssets stages memoreal-sync-contract.mjs (and memoreal-sync.mjs if absent) wherever memoreal-hook.mjs is staged.",
        "opencode/memoreal-hooks.js: compact to <500 lines preserving spawnFileSyncAfterEdit export and tool.execute.after integration.",
        "test/marketplace-assets.test.mjs: expectedSkills gains 'memoreal-sync-code-full'; message updated to 6 expected skills."
      ],
      "ownedFiles": ["src/config-store.mjs", "opencode/memoreal-hooks.js", "test/marketplace-assets.test.mjs"],
      "readOnlyContext": ["bin/memoreal-hook.mjs (L8 contract import)", "install.sh#PRD018 contract copies", "test/memoreal-file-edit-hook.test.mjs"],
      "verifyCmd": "node --test test/marketplace-assets.test.mjs test/memoreal-file-edit-hook.test.mjs"
    }
  ]
}
```

## Verification Criteria

- Second consecutive `memoreal-sync.mjs code` run encodes 0 files; `--force-deep` re-encodes all; marker written at `.memoreal/sync-state.json`.
- Editing one file and running sync encodes exactly that file; `file` subcommand encodes a single file.
- Edit/Write/MultiEdit in Claude Code or OpenCode triggers the post-edit hook spawning the file sync, always exit 0.
- `/memoreal-sync-code-full` slash command exists and forces deep resync.
- FLOW_PLAN.html renders a 10-slide deck; E2E suite passes.