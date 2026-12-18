# PRD 024 part-1 — turnkey workstream instructions

Base: worktree `/Users/stasarshanski/Projects/Kolivri/memoria-mcp/.worktrees/feat-release-113-hardening` (branch from main@3cebf20). All line anchors refer to files as they are on main BEFORE your edits; apply changes in the listed order within each file. Do not renumber or reformat untouched regions. No comments explaining what code does; no AI attribution.

### [WS-0] Plugin injection hygiene: shared cache, sniff dedupe, dead-state removal, no-marker spawn

Owned files: `opencode/memoreal-hooks.js`, `test/append-only-injection.e2e.test.mjs`, `test/hooks-onboarding.test.mjs`, `test/memoreal-file-edit-hook.test.mjs`, `test/connect-wizard.test.mjs`.
Verify: `node --test test/hooks-onboarding.test.mjs test/append-only-injection.e2e.test.mjs test/memoreal-file-edit-hook.test.mjs test/connect-wizard.test.mjs`

**Source file: `opencode/memoreal-hooks.js` (480 lines).**

1. Module state — after L44 (`export const wizardKeyBySession = new Map()`) add:

```js
const sharedSessionStartCache = new Map()
const fullSyncSpawnedByDir = new Set()
const SESSION_START_MARK = "[memoreal-session-start]"

function systemHasSessionStart(entries) {
  return (entries || []).some((s) => (typeof s === "string" ? s : s?.text || "").includes(SESSION_START_MARK))
}
```

2. New exported helper — place directly after `spawnFileSyncAfterEdit` (ends L344):

```js
export function spawnFullSyncIfNoMarker(directory, cfg, spawnFn = spawn, existsFn = existsSync) {
  if (!directory || !cfg || (!cfg.apiKey && !cfg.localOnly)) return false
  if (fullSyncSpawnedByDir.has(directory)) return false
  if (existsFn(join(directory, ".memoreal", "sync-state.json"))) return false
  const home = process.env.MEMOREAL_HOME || process.env.HOME || process.env.USERPROFILE || homedir()
  const syncScript = join(home, ".memoreal", "bin", "memoreal-sync.mjs")
  if (!existsFn(syncScript)) return false
  try {
    const child = spawnFn(process.execPath, [syncScript, "code", "--path", directory, "--api-url", cfg.apiUrl, "--api-key", cfg.apiKey], { detached: true, stdio: "ignore" })
    fullSyncSpawnedByDir.add(directory)
    child.on?.("error", () => {})
    child.unref?.()
    return true
  } catch {
    return false
  }
}
```

   Two non-obvious requirements baked into this skeleton: (a) `--api-url`/`--api-key` MUST ride the argv — the sync `code` path authenticates ONLY from argv (`configureMemorealCloud(args.apiUrl, args.apiKey)` at bin/memoreal-sync.mjs L284 has no env/config.env fallback, unlike the `file` path L239-245), so a credential-less spawn would fail every encode AND (pre-WS-0b) write the marker unconditionally, permanently skipping the project; (b) `fullSyncSpawnedByDir.add` runs only AFTER `spawnFn` succeeds, so a transient spawn failure does not suppress retries for the process lifetime.

3. V1 factory (`MemorealHooksPlugin`, L346-403) rewrite:
   - Delete L347 (`const sessionStartContextCache = new Map()`) and L348 (`const pendingCorrectionBySession = new Map()`). Keep L349-351.
   - `chat.message` (L354-368) becomes — prefetch BEFORE the silence gate, wizard tail delivery ABOVE the gate (wizard prompts only ever occur in silenced states, so a gated delivery would never fire; the wizard is the onboarding channel, not a secondary hook), stop/correction delivery stays gated exactly as before:

```js
    "chat.message": async (input, output) => {
      const sessionID = input?.sessionID
      if (await checkChild(sessionID) || !sessionID) return
      const cfg = resolveCloudConfig()
      const currentKey = cfg.apiKey || ""
      const cacheKey = `${sessionID}:${currentKey}:${cfg.localOnly ? 1 : 0}`

      if (!sharedSessionStartCache.has(cacheKey)) {
        spawnFullSyncIfNoMarker(directory, cfg)
        sharedSessionStartCache.set(cacheKey, await fetchSessionStartContext(directory))
        wizardKeyBySession.set(sessionID, currentKey)
      }
      const msg = (output?.parts || []).filter((p) => p?.type === "text" && typeof p.text === "string").map((p) => p.text).join(" ").toLowerCase()
      const isCorrection = Boolean(msg && CORRECTION_PATTERNS.some((pat) => msg.includes(pat)))
      const startCtx = sharedSessionStartCache.get(cacheKey)
      if (startCtx && (startCtx === ONBOARDING_WIZARD_PROMPT || startCtx.includes("[memoreal-setup-wizard]")) && Array.isArray(output?.parts)) {
        output.parts.push({ type: "text", text: startCtx })
        sharedSessionStartCache.set(cacheKey, "")
      }
      if (isSecondaryHookSilenced()) return
      const stopKey = `${sessionID}:stop`
      const stopCtx = sharedSessionStartCache.get(stopKey)
      if (stopCtx && Array.isArray(output?.parts)) {
        output.parts.push({ type: "text", text: stopCtx })
        sharedSessionStartCache.delete(stopKey)
      }
      if (isCorrection && Array.isArray(output?.parts)) output.parts.push({ type: "text", text: CORRECTION_PROMPT(deriveNamespace(directory)) })
    },
```

   - Notes: the prefetch makes the transform/context hooks cache-hit on turn 1 (no duplicate fetch). The wizard consumption (cache entry set to `""`) makes delivery exactly-once and leaves the system block wizard-free from turn 1 — eliminating the one-time message-0 mutation. A 401-during-fetch blacklists the key into `invalid401Keys` inside `fetchSessionStartContext`; that does NOT block the wizard tail (delivery happens above the gate). Child sessions return at the top — they never prefetch, never receive the wizard.
   - `experimental.chat.system.transform` (L369-385) becomes:

```js
    "experimental.chat.system.transform": async (input, output) => {
      const sessionID = input?.sessionID || "default"
      if (await checkChild(input?.sessionID)) return
      const cfg = resolveCloudConfig()
      const currentKey = cfg.apiKey || ""
      const cacheKey = `${sessionID}:${currentKey}:${cfg.localOnly ? 1 : 0}`

      if (!sharedSessionStartCache.has(cacheKey)) {
        spawnFullSyncIfNoMarker(directory, cfg)
        sharedSessionStartCache.set(cacheKey, await fetchSessionStartContext(directory))
        wizardKeyBySession.set(sessionID, currentKey)
      }
      const startCtx = sharedSessionStartCache.get(cacheKey)
      if (startCtx && Array.isArray(output?.system) && !systemHasSessionStart(output?.system)) {
        output.system.push(startCtx)
        if (startCtx === ONBOARDING_WIZARD_PROMPT || startCtx.includes("[memoreal-setup-wizard]")) sharedSessionStartCache.set(cacheKey, "")
      }
    },
```

   - `event` hook (L395-401): L399 stashes into `sharedSessionStartCache` (same key format `${rawSid || "default"}:stop`). Unchanged otherwise.
   - The wizard-clear lines in the transform skeleton above (`sessionStartContextCache.set(cacheKey, "")` → now `sharedSessionStartCache`) STAY: they are the fallback for transform-first edge flows (session resume without a preceding chat.message). Same for the V2 context hook's clear line.

4. V2 `setup()` (L413-470) rewrite:
   - Delete L415 (`const sessionStartContextCache = new Map()`) and L416 (`const pendingCorrectionBySession = new Map()`). Keep L417-419.
   - Delete the entire `ctx.session.hook("prompt", ...)` block (L421-426).
   - `ctx.session.hook("context", ...)` (L428-444) becomes:

```js
  await ctx.session.hook("context", async (event) => {
    const sessionID = event?.sessionID || "default"
    if (await checkChild(event?.sessionID)) return
    const cfg = resolveCloudConfig()
    const currentKey = cfg.apiKey || ""
    const cacheKey = `${sessionID}:${currentKey}:${cfg.localOnly ? 1 : 0}`

    if (!sharedSessionStartCache.has(cacheKey)) {
      spawnFullSyncIfNoMarker(directory, cfg)
      sharedSessionStartCache.set(cacheKey, await fetchSessionStartContext(directory))
      wizardKeyBySession.set(sessionID, currentKey)
    }
    const startCtx = sharedSessionStartCache.get(cacheKey)
    if (startCtx && Array.isArray(event?.system) && !systemHasSessionStart(event?.system)) {
      event.system.push({ type: "text", text: startCtx })
      if (startCtx === ONBOARDING_WIZARD_PROMPT || startCtx.includes("[memoreal-setup-wizard]")) sharedSessionStartCache.set(cacheKey, "")
    }
  })
```

   - `ctx.tool.hook("execute.after", ...)` (L446-449) and `ctx.session.hook("compaction", ...)` (L451-454): unchanged.
   - Delete the AbortController + `ctx.event.subscribe` IIFE block (L456-467) and the `return () => controller.abort()` (L469). `setup` ends after the compaction hook registration (implicit undefined return).

5. Default export object (L472-480): add `spawnFullSyncIfNoMarker` to the list (next to `spawnFileSyncAfterEdit`).

Do NOT touch: `wizardKeyBySession` (exported surface), `appendResultText`, tool-result suffix builders, `fetchSessionStartContext` internals.

**Test: `test/append-only-injection.e2e.test.mjs` — Scenario C (L104-146) contract change:**
   - Child-session assertions (L114-117) are unchanged — child sessions return at the top of `chat.message` before the prefetch, so they still append nothing.
   - Unregistered-home adaptation (L119-126): with the wizard tail above the silence gate, the unregistered `chat.message` now appends exactly one wizard part. Change `assert.equal(unregParts.length, 1, ...)` to `assert.equal(unregParts.length, 2, ...)` with the message updated to explain the wizard rides the tail, and add `assert.match(unregParts[1].text, /\[memoreal-setup-wizard\]/)`. Then add an exactly-once follow-up: a second `chat.message` on the same `unregPlugin` with fresh parts `{ type: "text", text: "again" }` must append nothing (length stays 1). The fixture is deterministic without network mocks: empty home → no key → `fetchSessionStartContext` returns `ONBOARDING_WIZARD_PROMPT` at L210 without any fetch.
   - System-block assertions (L128-140): keep both existing assertions (no session-end, no correction) and ADD `assert.equal(/\[memoreal-session-start\]/.test(unregSysText), false, "wizard must never enter the system block once consumed from the tail")` — the transform runs after `chat.message` consumed the wizard (cache entry `""`), so the system block is empty.
   - Retitle the test to reflect: child sessions append nothing; unregistered homes receive exactly one wizard tail part and no system-block prompts.

**Test: `test/append-only-injection.e2e.test.mjs` — Scenario D (L148-208) adaptation:**
   - L179 `const dispose = await setup(mockCtx)` → `await setup(mockCtx)` (setup returns nothing now).
   - Delete L181 (`const promptHook = hooksRegistered.get("session.prompt")`), the `eventQueue.push({...execution.succeeded...})` block L184-188, and L190 (`await promptHook({...})`).
   - Remove the try/finally around `dispose()` (L180, L205-207); keep the `contextHook` retrieval (L182), the `contextHook(ev)` drive (L192-193), and all assertions (L194-204) verbatim.
   - Retitle the test: "Scenario D: V2 context hook stays frozen after the append-only cleanup (no dead-state channels)".
   - The mockCtx `event.subscribe` generator and `eventQueue` array may remain in the mock (harmless) or be removed; keep `hooksRegistered`.

**Test: `test/hooks-onboarding.test.mjs` — dedupe unit tests (add a new `test(...)` block inside the existing top-level describe; the file imports `MemorealHooksPlugin` and `setup` already, L21-22):**
   - Module-level state persists within the file's process — use fresh unique sessionIDs and the per-test `tempHome` (beforeEach L44-67 mkdtemp) for every case.
   - Set `process.env.MEMOREAL_API_KEY = "mem_dev_valid123"` in the test (beforeEach deletes keys; L47-50). `globalThis.fetch` is NOT mocked in this file — point resolution at an unreachable URL instead: set `process.env.MEMOREAL_API_URL = "http://127.0.0.1:9"` so `fetchSessionStartContext` fails fast and returns its fallback string, which still starts with `[memoreal-session-start]` (memoreal-hooks.js L264).
   - Test 1 (V2 then V1, same array): build root client mock `{ session: { get: async ({ sessionID }) => ({ id: sessionID, parentID: null, agent: "default" }) } }`; `const plugin = await MemorealHooksPlugin({ directory: tempHome, client })`; capture V2 handler via mockCtx `{ location: { directory: tempHome }, session: { get: <same>, hook: async (n, h) => reg.set("session."+n, h) }, tool: { hook: async (n, h) => reg.set("tool."+n, h) }, event: { subscribe: async function* () {} } }`; `await setup(mockCtx)`; `const arr = []`; `await reg.get("session.context")({ sessionID: "ses_dedupe_v2v1", system: arr })`; `await plugin["experimental.chat.system.transform"]({ sessionID: "ses_dedupe_v2v1" }, { system: arr })`; count occurrences of `"[memoreal-session-start]"` across `arr` (map entries: `typeof s === "string" ? s : s?.text || ""`) → assert exactly 1.
   - Test 2 (V1 then V2, same array): sessionID `"ses_dedupe_v1v2"`, same double-drive in reverse order → exactly 1.
   - Sanity: a fresh array for a third sessionID `"ses_dedupe_fresh"` driven through V1 alone → exactly 1 (proves the guard is per-array, not per-session; message-0 freeze depends on this).
   - Grep the file for `session.prompt`, `promptHook`, `execution.succeeded` retrieval/assertions tied to V2 setup registrations; remove dead retrievals only — keep every freeze/silence assertion that still applies (e.g. L956-965 and L1002-1010 push events into `eventQueue` and assert the context hook stays frozen; with the subscription gone nothing stashes, assertions still hold — leave them unless they reference a removed handler).
   - Fix the two setup-disposal sites explicitly (do not leave them to grep luck): L909 `const cleanup = await setup(mockCtx)` becomes a bare `await setup(mockCtx)`, and the L1039 `cleanup()` call is deleted — `setup` returns undefined after the dead-state removal, so `cleanup()` would throw TypeError. L2463 is already typeof-guarded; leave it.
   - Unregistered-via-missing-key adaptation (explicit anchors): the test block at L237-274 runs with NO API key — with the wizard tail above the silence gate it now receives exactly one wizard part. Update the L268 parts-length assertion (1 → 2, message honest about the wizard riding the tail) and the L272-273 system-block expectations (wizard no longer enters the system block because `chat.message` consumed it first — expect 0 occurrences of the marker).
   - New wizard exactly-once test (deterministic, no network, no fetch mocks): beforeEach already deletes all API-key envs and points `MEMOREAL_HOME` at the fresh `tempHome` (no config.env) → `fetchSessionStartContext` returns `ONBOARDING_WIZARD_PROMPT` at L210. Build a root client mock, `const plugin = await MemorealHooksPlugin({ directory: tempHome, client })`; drive `plugin["chat.message"]({ sessionID: "ses_wizard_once" }, { parts: [{ type: "text", text: "hello" }] })` → assert parts length 2 and `parts[1].text` matches `/\[memoreal-setup-wizard\]/`; drive a second `chat.message` on the same sessionID with fresh parts → length stays 1 (exactly-once); drive `plugin["experimental.chat.system.transform"]({ sessionID: "ses_wizard_once" }, { system: [] })` → assert the system array is empty (wizard never enters message 0).
   - Force-unregistered adaptation: grep the file for tests that set `MEMOREAL_FORCE_UNREGISTERED`/`MEMORIA_FORCE_UNREGISTERED` and drive V1 `chat.message` asserting zero appended parts — with the wizard tail above the gate, such sessions now receive exactly one wizard part. Update those length assertions to expect the wizard part (keep the assertion messages honest: wizard is the onboarding channel, not a silenced secondary hook); every session-end/correction/tool-suffix suppression assertion stays verbatim. Tests that drive `chat.message` under force-unreg but only assert silence of session-end/correction content remain valid if they filter parts accordingly.

**Test: `test/memoreal-file-edit-hook.test.mjs` — `spawnFullSyncIfNoMarker` unit tests:**
   - Add `spawnFullSyncIfNoMarker` to the existing import from `../opencode/memoreal-hooks.js`.
   - `fullSyncSpawnedByDir` persists across tests in the process → use a unique temp directory per test (`fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-fullsync-"))`).
   - Test A (spawns): `cfg = { apiKey: "k", localOnly: false, apiUrl: "https://example.test" }`; injected `existsFn = (p) => p.endsWith("memoreal-sync.mjs")` (marker path returns false); injected `spawnFn` records args and returns `{ on() {}, unref() {} }` → returns `true`; recorded argv deep-equals `[process.execPath, <syncScript>, "code", "--path", dir, "--api-url", "https://example.test", "--api-key", "k"]` and options `{ detached: true, stdio: "ignore" }` (the credentials must ride the spawn — the sync code path authenticates only from argv, memoreal-sync.mjs L284).
   - Test B (marker present → no spawn): `existsFn` returns true for the marker path → `false`, spawnFn not called.
   - Test C (no credentials): `cfg = { apiKey: "", localOnly: false }` → `false`, spawnFn not called. Variant: `{ apiKey: "", localOnly: true }` + script exists → `true` (local-only passes the gate).
   - Test D (once guard): call twice with same dir and favorable injections → first `true`, second `false`, spawnFn called exactly once. Test D2 (spawn failure does not poison the guard): first call with a `spawnFn` that throws → returns `false`; second call with a working `spawnFn` → returns `true` (the once-guard is added only after a successful spawn).

**Test: `test/connect-wizard.test.mjs` — setup-disposal removal (WS-0 breaks it):**
   - L909 `const cleanup = await setup(mockCtx)` becomes a bare `await setup(mockCtx)`; delete the L910 `assert.equal(typeof cleanup, 'function')` and the L916 `cleanup()` call. The L912-915 context-handler assertions pass unchanged (the wizard push is untouched by WS-0).
   - Do NOT adapt the L816-821 hooks.json wizard-content assertions in this workstream — those belong to WS-3 (hooks.json still carries the bash during wave 0, so they pass as-is now).

### [WS-0b] Sync marker integrity: never write the marker when encodes failed

Owned files: `bin/memoreal-sync.mjs`, `test/memoreal-sync-unit.test.mjs`.
Verify: `node --test test/memoreal-sync-unit.test.mjs`

1. `bin/memoreal-sync.mjs` — in the `code` path, L331 writes the marker unconditionally: `writeSyncState(absPath, { files: hashes })` runs even when every encode failed, so an offline session-start spawn would poison `.memoreal/sync-state.json` and every later sync would go incremental-noop — the project stays permanently unindexed, silently. Replace L331 with:

```js
  if (failed === 0) {
    writeSyncState(absPath, { files: hashes })
  } else {
    console.error(`Marker NOT written — ${failed} encode failure(s); the next sync will retry`)
  }
```

Keep the existing `Indexing complete` line (L332) unchanged. The `file` subcommand path (L239-261) is untouched.

2. `test/memoreal-sync-unit.test.mjs` — add unit tests following the file's existing fixture style (temp dirs + the same encode-transport stubbing the existing tests already use):
   - Total failure: a run where every encode fails leaves NO marker (`readSyncState(dir)` returns null), exits 0, and prints the retry message.
   - Partial failure: any `failed > 0` → no marker written.
   - Clean run: `failed === 0` → marker written with the file hashes; a second run with unchanged files is incremental (0 changed).
   - Empty project: zero files → marker written (failed === 0).

### [WS-1] Dynamic version assertions (part 1) + .gitignore

Owned files: `test/memoria-mcp.test.mjs`, `test/bootstrap.test.mjs`, `test/namespace-manifests.test.mjs`, `test/readme-and-install.test.mjs`, `.gitignore`.
Verify: `node --test test/memoria-mcp.test.mjs test/bootstrap.test.mjs test/namespace-manifests.test.mjs test/readme-and-install.test.mjs`

Common pattern — near the top of each test file (after existing imports; add `import fs from "node:fs"` only if the file lacks it):

```js
const pkgVersion = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version
```

Then in each file replace ONLY client-version literals (run `grep -n "1\.1\.[123]" <file>` first and convert every hit that asserts the client/package version; leave unrelated strings untouched):

1. `test/memoria-mcp.test.mjs` — L536 (`assert.equal(versionRes, '1.1.3')` → `pkgVersion`), L673 (`x-memoreal-client-version` → `pkgVersion`), L674 (user-agent → `` `@kolivri/memoreal-mcp/${pkgVersion}` ``), L711, L755, L816 (→ `pkgVersion`).
2. `test/bootstrap.test.mjs` — L442 (header → `pkgVersion`), L443 (user-agent template), L473 (→ `pkgVersion`).
3. `test/namespace-manifests.test.mjs` — L637 (→ `pkgVersion`), L638 (user-agent template).
4. `test/readme-and-install.test.mjs` — read the block around L200-230 first. Convert L212 (`content.version`) and L221-224 so every manifest equality asserts against the parsed package.json version: keep the existing `pkg` parse, replace `assert.equal(pkg.version, '1.1.3', ...)` with `assert.match(pkg.version, /^\d+\.\d+\.\d+$/, 'package.json version must be semver')`, and change the server/manifest/content assertions to `assert.equal(server.version, pkg.version)`, `assert.equal(server.packages?.[0]?.version, pkg.version)`, `assert.equal(manifest.version, pkg.version)`, `assert.equal(content.version, pkg.version)` (keep existing failure-message strings, updating only the embedded literal text).
5. `.gitignore` — add a `.memoreal/` line immediately after the `.worktrees/` line.

All four test files must pass with zero failures; the assertions must remain strict-equality (no loosening to truthy checks).

### [WS-2] Dynamic version assertions (part 2)

Owned files: `test/opencode-win-linux.test.mjs`, `test/e2e-npx-32-tools.e2e.test.mjs`, `test/manifest-namespace-migration.e2e.test.mjs`, `test/npx-auto-connect.e2e.test.mjs`.
Verify: `node --test test/opencode-win-linux.test.mjs test/e2e-npx-32-tools.e2e.test.mjs test/manifest-namespace-migration.e2e.test.mjs test/npx-auto-connect.e2e.test.mjs` (slow — the two e2e files spawn servers; allow several minutes)

Same `pkgVersion` pattern as WS-1, with one per-file check on the node:fs import style: `test/opencode-win-linux.test.mjs` (L3) imports named functions with no default `fs` binding — there use `readFileSync` (extend the named import if missing) and write `JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version`; only add `import fs from "node:fs"` in files that would otherwise lack any fs access.

1. `test/opencode-win-linux.test.mjs` — L638 test title (use a template literal with `pkgVersion` or drop the version from the title), L695, L700, L770 → `pkgVersion`.
2. `test/e2e-npx-32-tools.e2e.test.mjs` — L697 title, L723 `assert.equal(initRes.result.serverInfo.version, '1.1.3')` → `pkgVersion`. Before converting, confirm from the file's server-launch code that the suite runs the repo-local server (it asserts 1.1.3 while npm latest is 1.1.2, so it must); if — and only if — it launches the published npm package instead, leave L723 unchanged and note it in your report.
3. `test/manifest-namespace-migration.e2e.test.mjs` — L890 header assertion → `pkgVersion`. DO NOT touch the `1.1.0` literals at L101, L119, L774, L810 — those are migration-gate protocol boundaries and mock-cloud fixtures, not client-version drift.
4. `test/npx-auto-connect.e2e.test.mjs` — L178 (mock cloud health response version — arbitrary fixture value; use `pkgVersion` to eliminate the static literal), L452 (`serverInfo.version` → `pkgVersion`), L556 comment, L568-569 header assertion + message → `pkgVersion`.

### [WS-3] Wire SessionStart to node memoreal-hook.mjs (marker token) + credentialed no-marker sync spawn

Owned files: `hooks/hooks.json`, `bin/memoreal-hook.mjs`, `test/hooks-onboarding.test.mjs`, `test/unified-plugin-parity.e2e.test.mjs`, `test/connect-wizard.test.mjs`.
Depends on WS-0 (hooks-onboarding + connect-wizard leases). Verify: `node --test test/hooks-onboarding.test.mjs test/unified-plugin-parity.e2e.test.mjs test/connect-wizard.test.mjs`

1. `hooks/hooks.json` — replace the ENTIRE `SessionStart[0].hooks[0].command` string (the ~6KB `WIZARD_MSG=...` bash one-liner, file line 9) with exactly:

```
node "${MEMOREAL_HOME:-$HOME}/.memoreal/bin/memoreal-hook.mjs" SessionStart all "[memoreal-session-start]"
```

   The trailing marker-token argv is LOAD-BEARING, not decoration: src/config-store.mjs extracts a `[memoreal-X]` marker per command (L1422-1424) and only rewrites/upgrades marker-bearing commands (marker-less commands pass through verbatim at L1428; the in-place legacy upgrade L1440-1447 requires a truthy marker) — without the token, an existing install whose settings carry the old bash would KEEP it and APPEND the new node entry (L1453-1455 → L1465), firing SessionStart twice with the stale bash still defaulting to legacy memoria.kolivri.com. The install.sh drop filters (jq L516-518, node L543) likewise only drop marker-bearing entries, so a marker-less command accumulates on every re-install. The marker-bearing node form is exactly what config-store generates today, so the cross-os upgrade assertions (L714-730: single hook, contains `[memoreal-session-start]`, contains the home path) pass UNCHANGED. The mjs routes on arg1 only (L231-240) and ignores the extra argv. Keep `matcher: ""`, `timeout: 15`, `statusMessage` unchanged — this mirrors the PostToolUse `Edit|Write|MultiEdit` node entry (L94-101). After editing, validate: `node -e "JSON.parse(require('fs').readFileSync('hooks/hooks.json','utf8')); console.log('valid')"`. Do not touch any other hook event (PreCompact/PostCompact/UserPromptSubmit/PostToolUse/TaskCompleted/Stop keep their bash).

2. `bin/memoreal-hook.mjs` — add exported helper directly after `spawnFileSyncForHook` (ends L63):

```js
export function spawnFullSyncForSessionStart(baseDir, cfg, spawnFn = cp.spawn, existsFn = fs.existsSync) {
  if (!baseDir || !cfg) return false
  const syncScript = path.join(cfg.baseHome, ".memoreal", "bin", "memoreal-sync.mjs")
  if (existsFn(path.join(baseDir, ".memoreal", "sync-state.json"))) return false
  if (!existsFn(syncScript)) return false
  try {
    const child = spawnFn(process.execPath, [syncScript, "code", "--path", baseDir, "--api-url", cfg.apiUrl, "--api-key", cfg.apiKey], { detached: true, stdio: "ignore" })
    child.on?.("error", () => {})
    child.unref?.()
    return true
  } catch {
    return false
  }
}
```

   No once-guard Set here (unlike the plugin's `spawnFullSyncIfNoMarker`): each SessionStart hook invocation is a fresh short-lived process, so the marker-absence check is the only guard needed. The `--api-url`/`--api-key` argv are mandatory — the sync `code` path authenticates ONLY from argv (bin/memoreal-sync.mjs L284, no env/config.env fallback).

   Call it as the FIRST statement inside the `if (eventName === "SessionStart") {` branch (L256), before the `query` construction:

```js
    spawnFullSyncForSessionStart(process.cwd(), { apiUrl, apiKey, baseHome })
```

   (`apiUrl`, `apiKey`, `baseHome` are already destructured from `resolveCloudConfig()` at L242. The credential gate at L244-249 exits before this branch when no key is present, so unregistered/force-unregistered sessions never spawn.)

3. `test/hooks-onboarding.test.mjs`:
   - beforeEach (L44-67): after the existing `memoreal-ns.mjs` copy, add the same conditional copies for `bin/memoreal-hook.mjs` and `bin/memoreal-sync-contract.mjs` into `tempHome/.memoreal/bin` (the mjs imports `./memoreal-ns.mjs` at L7 and `./memoreal-sync-contract.mjs` at L8 — both must sit next to it).
   - Empty-home staging (L597-708, the "ALL 10 hooks: fallback NS" block): this test runs SessionStart with `MEMOREAL_HOME: emptyHome` (fresh mkdtemp, nothing staged). The self-contained bash tolerated zero artifacts; the node command hard-crashes because the mjs statically imports `./memoreal-ns.mjs` (L7) and `./memoreal-sync-contract.mjs` (L8). Stage the trio (memoreal-hook.mjs, memoreal-ns.mjs, memoreal-sync-contract.mjs) into that test's empty home before executing. Note the semantic shift: with memoreal-ns.mjs staged, namespace resolution goes through the script instead of the path fallback — re-read the block's assertions and adapt them to the node path's actual behavior AT EQUAL STRENGTH (never weaken); report the semantic delta in your report.
   - Add `const pkgVersion = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version` near the top (file already imports fs, L3).
   - L1749 title → `"hooks.json SessionStart: sends X-Memoreal-Client-Version header matching package.json"`; L1795 assertion → `assert.equal(recordedHeaders["x-memoreal-client-version"], pkgVersion)`. The command now resolves `${MEMOREAL_HOME:-$HOME}` → `tempHome` (set at L1785), which the beforeEach additions make complete.
   - New spawn tests (both inside the same describe):
     - Fake sync script — ESM ONLY (a `.mjs` fixture has no `require()`; the require form crashes the child and the sentinel never appears): `fs.writeFileSync(path.join(tempHome, ".memoreal", "bin", "memoreal-sync.mjs"), "import fs from 'node:fs';\nfs.writeFileSync(process.env.MEMOREAL_TEST_SENTINEL, 'spawned ' + process.argv.slice(2).join(' '));\n")` — recording argv lets Test A assert the credentials ride the spawn.
     - Test A (marker absent → spawn): fresh project dir `proj = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-proj-"))`; `sentinel = path.join(proj, "sentinel.txt")`; run `cp.spawnSync(process.execPath, [path.join(tempHome, ".memoreal", "bin", "memoreal-hook.mjs"), "SessionStart"], { env: { ...process.env, MEMOREAL_HOME: tempHome, MEMOREAL_API_KEY: "mem_dev_valid123", MEMOREAL_API_URL: "http://127.0.0.1:9", MEMOREAL_TEST_SENTINEL: sentinel }, cwd: proj, encoding: "utf8" })`; poll up to 3s (`fs.existsSync(sentinel)`, 100ms sleep) → assert sentinel exists; assert `res.stdout` contains `"[memoreal-session-start]"` (health fetch to port 9 fails fast → fallback message from L324-326); assert the sentinel content contains `--api-url` and `http://127.0.0.1:9` (the fake script records argv — proves the credentials ride the spawn).
     - Test B (marker present → no spawn): same setup but pre-write `path.join(proj, ".memoreal", "sync-state.json")` with `{"files":{}}` (mkdir recursive first); wait 1.5s; assert sentinel does NOT exist.
   - Grep the file for other assertions on the SessionStart command content (e.g. bash fragments like `WIZARD_MSG` or `curl`) and adapt them to the node command; do not weaken behavior assertions.

4. `test/unified-plugin-parity.e2e.test.mjs`:
   - Add a file-scope helper that creates a temp home and copies the repo's `bin/memoreal-hook.mjs`, `bin/memoreal-ns.mjs`, `bin/memoreal-sync-contract.mjs` into `<tmp>/.memoreal/bin/` (mkdtemp + copyFileSync; reuse in both tests below; clean up in the existing finally blocks if the file has them).
   - The 401-context test (command executed at L302-306 via `execFileAsync("bash", ["-c", sessionStartCmd], { env: testEnv, ... })`): add `MEMOREAL_HOME: <tempHome>` to `testEnv`.
   - The force-unregistered test (e) (L320-357): add `MEMOREAL_HOME: <tempHome>` to `forceUnregEnv` (L324-329). Under force-unregistered the mjs exits at the credential gate with `WIZARD_PROMPT` before any spawn — assertions L337-344 (wizard emitted, no `Call build_context`) hold unchanged. The direct mjs invocation at L346-357 is untouched.
   - Grep the file for any assertion matching bash-specific SessionStart content and adapt to node form.

5. `test/connect-wizard.test.mjs` — L816-821: the wizard-content assertions ('3-Click Interactive In-Chat Wizard' and 'AskUserQuestion' found in hooks.json) break when the bash is deleted — those strings now live in `bin/memoreal-hook.mjs`'s `WIZARD_PROMPT` (L170+). Adapt at equal strength: assert the hooks.json SessionStart command references `memoreal-hook.mjs` AND the `[memoreal-session-start]` marker token, and assert the `WIZARD_PROMPT` source in `bin/memoreal-hook.mjs` contains both wizard strings (read the file source or import the constant if exported). Do NOT redo the L909-916 cleanup adaptation — WS-0 already fixed it (wave 0 runs first; if you find `cleanup` references there, they are already gone).

   `test/cross-os-harnesses.e2e.test.mjs` is intentionally NOT leased here: the marker-token command form is exactly what config-store generates today, so its upgrade assertions (L714-730: single hook, contains `[memoreal-session-start]`, contains the home path) pass unchanged. The spawn side-effect scrub for it (and `test/local-mode-and-connect.e2e.test.mjs`) is WS-3b (wave 2).

### [WS-3b] Spawn side-effect scrub for provisioned-home e2e tests

Owned files: `test/cross-os-harnesses.e2e.test.mjs`, `test/local-mode-and-connect.e2e.test.mjs`.
Depends on WS-3 (the mjs spawn must exist for the leak to be real). Verify: `node --test test/cross-os-harnesses.e2e.test.mjs test/local-mode-and-connect.e2e.test.mjs`

The leak mechanism — read this first: `spawnFullSyncForSessionStart(process.cwd(), ...)` keys on the hook process's `process.cwd()`, NOT on the fixture project dirs. In `test/cross-os-harnesses.e2e.test.mjs` no execution passes a `cwd` option (the file contains zero `cwd`/`chdir` occurrences) — every SessionStart hook execution inherits the worktree/repo root as cwd. In `test/local-mode-and-connect.e2e.test.mjs` both flagged executions set `cwd: PKG_ROOT` explicitly (L326, L352) — the repo root. Pre-seeding marker files inside the fixture mkdtemp project dirs (cross-os L118/L510) is therefore a NO-OP. The spawn is detached + stdio-ignore, so verifyCmd cannot catch a missed fix — the mechanism below is the complete fix.

1. `test/cross-os-harnesses.e2e.test.mjs`:
   - Leak reachability (machine-conditional): the direct mjs SessionStart invocations (L443-455) and the upgrade-scenario executions (L730-738) spread `...process.env` and run against provisioned homes where src/config-store.mjs L1289 staged a REAL `memoreal-sync.mjs`. On any machine exporting `MEMOREAL_API_KEY`/`MEMORIA_API_KEY` (or `*_LOCAL_ONLY`), the credential gate passes, cwd (= worktree root) has no marker, and a real detached full sync fires against production.
   - Fix: before the first flagged execution, create `<repoRoot>/.memoreal/sync-state.json` (mkdir recursive + writeFileSync a minimal empty-files marker) if it does not already exist; track whether THIS test created it; delete the marker in the existing cleanup/finally if created (and remove the `.memoreal` dir only if this test created it and it is now empty). Use `process.cwd()` (the executions inherit it) or the repo-root constant the file already uses for its fixtures. The guard then deterministically returns false regardless of machine env.
   - The marker-token command form should keep the all-node-form (L415-432) and upgrade assertions (L714-730) passing UNCHANGED — run the file first; adapt only if a run proves otherwise.

2. `test/local-mode-and-connect.e2e.test.mjs`:
   - Leak reachability (UNCONDITIONAL): both flagged SessionStart executions (L322-341, L350-376) set `cwd: PKG_ROOT` (L326, L352), and the tempHome's config.env carries `MEMOREAL_LOCAL_ONLY="1"` (written at L209-217) → localOnly=true → the credential gate at bin/memoreal-hook.mjs L244 passes on EVERY machine → after WS-3, every test run spawns a full-repo encode against the local test cloud.
   - Fix: the same repo-root marker pre-seed + restore mechanism around both executions (PKG_ROOT IS the guard's target there). Keep every assertion's strength.

### [WS-4] Final E2E gate: dual-stack lifecycle + bump-version inventory alignment

Owned files: `test/append-only-injection.e2e.test.mjs`, `bin/bump-version.mjs`, `test/bump-version.test.mjs`.
Depends on WS-0, WS-0b, WS-1, WS-2, WS-3, WS-3b (wave 3 — runs last). Verify: `node --test test/append-only-injection.e2e.test.mjs test/bump-version.test.mjs`

1. `test/append-only-injection.e2e.test.mjs` — add Scenario E at the end of the describe (the file mocks `globalThis.fetch` in beforeEach L21-26 and has the `systemEntriesText` helper L9-12):

```js
  test("Scenario E: dual-stack single delivery — one session-start block per assembly, byte-frozen across turns", async () => {
    process.env.MEMOREAL_API_KEY = "mem_dev_valid123"
    const client = {
      session: {
        get: async ({ sessionID }) => ({ id: sessionID, parentID: null, agent: "default" }),
      },
    }
    const plugin = await MemorealHooksPlugin({ directory: tempHome, client })
    const reg = new Map()
    await setup({
      location: { directory: tempHome },
      session: { get: client.session.get, hook: async (name, handler) => reg.set(`session.${name}`, handler) },
      tool: { hook: async (name, handler) => reg.set(`tool.${name}`, handler) },
      event: { subscribe: async function* () {} },
    })
    const contextHook = reg.get("session.context")
    const count = (entries) => systemEntriesText(entries).split("[memoreal-session-start]").length - 1

    const arr1 = []
    await contextHook({ sessionID: "ses_dual_stack", system: arr1 })
    await plugin["experimental.chat.system.transform"]({ sessionID: "ses_dual_stack" }, { system: arr1 })
    assert.equal(count(arr1), 1, "exactly one session-start block per assembly")

    const arr2 = []
    await contextHook({ sessionID: "ses_dual_stack", system: arr2 })
    await plugin["experimental.chat.system.transform"]({ sessionID: "ses_dual_stack" }, { system: arr2 })
    assert.equal(count(arr2), 1)
    assert.deepEqual(arr2, arr1, "message 0 must be byte-identical across turns")

    const arr3 = []
    await plugin["experimental.chat.system.transform"]({ sessionID: "ses_dual_stack_rev" }, { system: arr3 })
    await contextHook({ sessionID: "ses_dual_stack_rev", system: arr3 })
    assert.equal(count(arr3), 1, "reverse stack order also delivers exactly once")
  })
```

2. Bump-version inventory alignment: run `node bin/bump-version.mjs --check` in the worktree. Read `bin/bump-version.mjs` to understand the curated inventory shape. WS-1/2/3 removed the static `1.1.3` literals from 9 test files and 3 spots in hooks.json — if `--check` (or `--dry-run`) now fails or would rewrite files based on stale expectations (e.g. inventory entries expecting `hooks.json` headers or test-file literals that no longer exist), update the inventory in `bin/bump-version.mjs` minimally so it reflects the dynamic-assertion reality, and update `test/bump-version.test.mjs` fixtures ONLY where they assert counts/paths for the removed entries. If `--check` already exits 0 with no stale expectations, change nothing and report that. Re-run `node --test test/bump-version.test.mjs` → green, and `node bin/bump-version.mjs --check` → exit 0.

3. Release gate (run last, record tallies in your report): `npm test` (full suite, expect 544+ tests / 0 failures) and `node --test test/append-only-injection.e2e.test.mjs test/e2e-npx-32-tools.e2e.test.mjs`.