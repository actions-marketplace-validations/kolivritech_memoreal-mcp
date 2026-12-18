# PRD 022 — Append-only injection stopgap (message-0 byte-freeze)

Today: 2026-12-18
Status: **APPROVED FOR IMPLEMENTATION** — user decision 2026-12-18: "Both" (upstream report + local stopgap) with the stopgap routed via "PRD + flash-worker". Companion report: `prd/021-append-only-session-injection.md`.
Component: `opencode/memoreal-hooks.js` v1.1.2 (repo twin; byte-identical to the installed `~/.config/opencode/plugins/memoreal-hooks.js`, verified via `diff -q` 2026-12-18).

## Background

The qwen4-file-kv-cache engine reuses KV prefixes only when the request prefix is pure-append. The Memoreal plugin rewrites message 0 (the system block) mid-session via `stopCtx` and `CORRECTION_PROMPT` pushes in both hook stacks, forcing a full ~28K-token re-prefill per affected turn (~4-min turns). Full root cause and evidence: `prd/021-append-only-session-injection.md` (qwen4 design-log 024 part-1 L346-357 divergence at byte 72540; part-3 L5-13 WS-4b verdict; engine log L5940-L5949 pure-append proof: warm prompt-eval 53 tokens / 738.65 ms, `f_keep = 1.000`).

## Problem

Four write sites push turn-varying text into the cached system prefix:

1. V1 `experimental.chat.system.transform` L380-383 (`output.system.push(stopCtx)`) and L384 (`output.system.push(CORRECTION_PROMPT(ns))`), inside the `if (!isSecondaryHookSilenced())` block L377-385.
2. V2 `setup`'s `ctx.session.hook("context")` L449-452 (`event.system.push({type:"text",text:stopCtx})`) and L453 (`event.system.push({type:"text",text:CORRECTION_PROMPT(ns)})`), inside the `if (!isSecondaryHookSilenced())` block L446-454.

User-corrected approach (2026-12-18): stay inside the existing hooks; do not relocate the mutators to the `appendResultText` tool-result path. The fix freezes message 0 and delivers both prompts as trailing text parts of the outgoing user message in the existing V1 `chat.message` hook (L354-359).

## Pre-Design Checkpoint

1. Mutation targets verified in source: `output.system` (V1 L373, L380-384), `event.system` (V2 L442, L449-453), `output.parts` (V1 `chat.message` L357 read).
2. Part shape `{ type: "text", text }` is the file-wide convention (L357 filter, L443 push).
3. Functions behave as claimed (read, not guessed): `chat.message` computes correction detection from the user message's text parts (L357-358); V1 `event` hook stashes `SESSION_END_PROMPT` under `` `${sessionID}:stop` `` on `session.idle` (L396-401); `isSecondaryHookSilenced` (L46-51) gates secondary injections (L377).
4. Every claim carries file:line anchors (above and in the WS slices). No handwaving.
5. Lifecycle traced end-to-end: idle → stash → next `chat.message` delivers + deletes (stopCtx); user prompt → detect → same-turn tail delivery (correction). Delivery timing is preserved; only the carrier changes.
6. Callers checked: hooks are invoked only by the OpenCode plugin runtime; `pendingCorrectionBySession`, `CORRECTION_PROMPT`, `stopKey` references are file-local (grep: 17 matches, all inside memoreal-hooks.js). Test assertions on the old channel: `test/hooks-onboarding.test.mjs` L960-963 (V2) and L1089-1092 (V1); `test/unified-plugin-parity.e2e.test.mjs` does not assert the changed channels (verified by grep: no `session-end`/`chat.message`/`system.transform` matches).

### Problem Solver Decision Record

- **Broken Assumption & Escape Altitude L\*:** The assumption "prompt injection requires the system block, and fixing the mutation requires relocating the mutators to a different mechanism" is shattered. Escape altitude: L15 Steady-State Data Flow (channel separation: the system block is a per-turn REPLAYED constant; the message tail is an append-only stream) with L30 minimal root-cause projection to L1 (retarget two push statements). Alien-domain isomorphism: database WAL/MVCC — the log only appends; the snapshot is immutable.
- **Concept-Tree Occam Prune:** Pruned branches — (A) `appendResultText` tool-result channel: requires a tool call as carrier, adds a causal hop, was the pre-correction hypothesis; (B) V2 `event.messages` splice: works (OpenCode goal-plugin precedent) but duplicates detection state across two stacks and is dominated by (C); (D) disabling the plugin or dropping the prompts: loses functionality, violates the contradiction's actual scope (channel placement, not prompt existence); (E) full dead-state cleanup inside the stopgap: speculative scope beyond the contradiction, deferred to the release to keep the stopgap diff minimal and re-applicable.
- **Unified Concept Set (Speed & Reliability):** (1) Channel separation — frozen system plane vs append-only tail plane (Lens 23 Separation in Space/Time); (2) consume-once stash idempotency — existing `get`+`delete` on `` `${sessionID}:stop` `` (Lens 9). K→1 collapse: 4 write sites (2 mutators × 2 stacks) → 1 delivery channel (`chat.message` tail parts).
- **Rejected Epicycle & Solution Occam Delta:** Rejected Rung 5/6 candidates (none were on the table: no locks, no LLM retries). Entity delta: Δfiles=0 new production files, Δtypes=0, Δflags=0 (reuses the existing stash key; correction becomes a local `isCorrection`), Δknobs=0. Production surface shrinks: two silenced blocks deleted, one delivery added (~20 net-changed lines in one file).
- **Chosen Mechanism:** Rung 0/3 — deleting the system-block writes makes the invalid state (mid-session message-0 divergence) unrepresentable; delivery is a deterministic O(1) Map lookup + array push on an existing hook output.
- **Codebase Consolidation:** Reuses the existing `chat.message` hook (L354), the existing `` `${sessionID}:stop` `` stash, the existing `isSecondaryHookSilenced()` gate, the existing `{type:"text"}` part shape, and the existing `SESSION_END_PROMPT`/`CORRECTION_PROMPT` builders. Zero new helpers.
- **Verification Proof Contract (for QA):**
  - Repro Command: `QWEN4_E2E=1 cargo test --release --test e2e_opencode_session_test -- --ignored` in `~/Projects/qwen4-file-kv-cache` — red before the fix (warm ≥ cold/4 due to the message-0 divergence at byte 72540).
  - Invariant Assertion: message-0 byte-freeze (`experimental.chat.system.transform` output identical across turns, `JSON.stringify` equality) + `[memoreal-session-end]` delivered as the final text part of `chat.message` exactly once + `[memoreal-correction]` delivered on the correcting turn + silence/child suppression preserved.
  - Regression Suite: `node --test test/hooks-onboarding.test.mjs && node --test test/append-only-injection.e2e.test.mjs`, then `npm test` (full suite), then the gated E2E after install.

## Questions & Answers

- **Q: Why does the worker patch the repo twin instead of the installed plugin?** A: `isPathCoveredByLease` (opencode-prd-flash `src/file-lease.js` L291-293) rejects any lease target outside the worktree, so no flash-worker can lease `~/.config/opencode/plugins/memoreal-hooks.js`. The installed file and the repo twin are byte-identical (v1.1.2), so the worker patches `opencode/memoreal-hooks.js` + tests, and the install step copies the patched file into place.
- **Q: Is dead-state cleanup included?** A: No — deferred to the release (PRD 021 Design step 4). The stopgap keeps the diff minimal: the V1 `pendingCorrectionBySession` map stays write-only, the V2 `prompt` hook (L422-427) stays, and the V2 `session.execution.succeeded` subscription (L467-478) keeps stashing into a cache nothing reads. All three are inert (Maps dying with the process; one unused flag per prompt).
- **Q: How is the install step gated?** A: prd-gate's `isSafeRedirectTarget` (contracts.js L272-273 `SAFE_SHELL_REDIRECT_REGEX`) only allows `/tmp`, `/var/folders`, `$TMPDIR` shell-write targets, so `cp` into `~/.config` is blocked for root and workers alike; `install.sh` overwrites the plugin WITHOUT a timestamped backup (L588-590) and resyncs unrelated config. The install therefore requires a quick-escape turn ("quick fix") or a user-run command — recorded in the Stopgap Install Plan below.
- **Q: Does the fix change delivery timing?** A: No. stopCtx still lands on the first turn after idle (the stash is consumed by the first `chat.message`); the correction prompt still lands on the same turn as the corrected message (delivered immediately after detection in `chat.message`).

## Workstream Manifest

```json
{
  "prdId": "022-append-only-injection-stopgap",
  "worktreePath": ".worktrees/feat-append-only-session-injection",
  "openQuestions": 0,
  "integrationVerifyCmd": "npm test",
  "workstreams": [
    {
      "id": "WS-0",
      "wave": 0,
      "layer": "architecture_base",
      "title": "Freeze message 0 and deliver memoreal prompts as append-only chat.message tail parts",
      "description": "Patch opencode/memoreal-hooks.js so stopCtx and CORRECTION_PROMPT are no longer pushed into the system block in either hook stack; deliver both as trailing text parts of the outgoing user message in the existing chat.message hook; update test/hooks-onboarding.test.mjs assertions to the new channel and add unit tests for delivery, exactly-once consumption, correction delivery, and child suppression.",
      "atomicChanges": [
        "opencode/memoreal-hooks.js: replace the V1 `chat.message` hook body (L354-359) with the exact snippet in the [WS-0] slice — compute `isCorrection` from the original text parts, keep `pendingCorrectionBySession.set`, then `if (isSecondaryHookSilenced()) return`, consume the `${sessionID}:stop` stash via get+delete and `output.parts.push({ type: \"text\", text: stopCtx })`, then push `CORRECTION_PROMPT(deriveNamespace(directory))` when `isCorrection`.",
        "opencode/memoreal-hooks.js: delete the entire `if (!isSecondaryHookSilenced()) { ... }` block (L377-385) from `experimental.chat.system.transform` — both the `output.system.push(stopCtx)` mutation (L380-383) and `output.system.push(CORRECTION_PROMPT(ns))` (L384) — and delete the now-unused `const ns = deriveNamespace(directory)` line (L363) in that hook.",
        "opencode/memoreal-hooks.js: delete the entire `if (!isSecondaryHookSilenced()) { ... }` block (L446-454) from the V2 `setup` `ctx.session.hook(\"context\")` handler — `event.system.push({ type: \"text\", text: stopCtx })` (L449-452) and `event.system.push({ type: \"text\", text: CORRECTION_PROMPT(ns) })` (L453) — and delete the now-unused `const ns = deriveNamespace(directory)` line (L432) in that hook.",
        "test/hooks-onboarding.test.mjs: update the V2 root-session assertion (L960-963) to require `[memoreal-session-end]` ABSENT from `rootContextEvent.system` after `session.execution.succeeded`, update the V1 root-session assertion (L1089-1092) to require session-end ABSENT from `rootTransform.system` and delivered by `chat.message` as exactly one trailing text part with exactly-once consumption, and extend the unregistered test (L265-266) to assert `chat.message` appends no parts when silenced.",
        "test/hooks-onboarding.test.mjs: add two unit tests per the [WS-0] slice skeletons — `V1 chat.message delivers CORRECTION_PROMPT as a trailing part and never into the system block` and `V1 chat.message suppresses delivery in child sessions` — placed inside the same describe as the updated L1040 test, reusing its tempHome/client/env pattern."
      ],
      "ownedFiles": [
        "opencode/memoreal-hooks.js",
        "test/hooks-onboarding.test.mjs"
      ],
      "readOnlyContext": [
        "prd/021-append-only-session-injection.md",
        "prd/022-append-only-injection-stopgap.md"
      ],
      "verifyCmd": "node --check opencode/memoreal-hooks.js && node --test test/hooks-onboarding.test.mjs"
    },
    {
      "id": "WS-1",
      "wave": 1,
      "layer": "consumers_after",
      "dependsOn": ["WS-0"],
      "title": "End-to-end append-only injection flow test",
      "description": "Add test/append-only-injection.e2e.test.mjs driving the real plugin modules end-to-end: message-0 byte-freeze across turns, session-end delivery as chat.message tail part with exactly-once consumption, correction delivery on the correcting turn, child-session and unregistered suppression, and V2 context-hook freeze after session.execution.succeeded plus a correction prompt.",
      "atomicChanges": [
        "test/append-only-injection.e2e.test.mjs: create the end-to-end flow test per the [WS-1] slice blueprint — import the real `MemorealHooksPlugin` and `setup` from `../opencode/memoreal-hooks.js` with a temp HOME and mock client; assert (a) `experimental.chat.system.transform` output is byte-identical (`JSON.stringify` equality) across turns including after `session.idle`, (b) `chat.message` appends `[memoreal-session-end]` as the last text part exactly once, (c) a CORRECTION_PATTERNS-matching message appends `[memoreal-correction]` on the same turn while the system block stays frozen, (d) child sessions and unregistered homes append nothing.",
        "test/append-only-injection.e2e.test.mjs: drive the V2 `setup` context hook (mock harness mirroring test/hooks-onboarding.test.mjs L849+ pattern) after `session.execution.succeeded` and a correction-matching prompt event, and assert `event.system` contains neither `[memoreal-session-end]` nor `[memoreal-correction]`."
      ],
      "ownedFiles": [
        "test/append-only-injection.e2e.test.mjs"
      ],
      "readOnlyContext": [
        "prd/022-append-only-injection-stopgap.md",
        "opencode/memoreal-hooks.js",
        "test/hooks-onboarding.test.mjs"
      ],
      "verifyCmd": "node --test test/append-only-injection.e2e.test.mjs"
    }
  ]
}
```

### [WS-0]

Turnkey blueprint. You cannot research — everything you need is here. The two files you own are `opencode/memoreal-hooks.js` (492 lines, v1.1.2) and `test/hooks-onboarding.test.mjs`. Read them with `limit: 2000` batches to confirm anchors; apply the edits below EXACTLY (content-anchored; line numbers are v1.1.2 references and may shift as you edit — match on content, not line numbers).

**Hard constraints:**
- Do NOT touch: `startCtx` pushes (V1 L372-376, V2 L441-445), the V1 `event` hook session.idle stasher (L396-401), the V2 `prompt` hook (L422-427), the V2 `session.execution.succeeded` subscription (L467-478), `pendingCorrectionBySession` declarations (L348, L417), `appendResultText` (L408-412), `tool.execute.after` hooks, compaction hooks, exports, or any other file.
- Do NOT add comments, attribution, or new helper functions.
- Do NOT modify `test/unified-plugin-parity.e2e.test.mjs` or any other test file.

**Edit 1 — V1 `chat.message` (current L354-359).** Replace this exact text:

```js
    "chat.message": async (input, output) => {
      const sessionID = input?.sessionID
      if (await checkChild(sessionID) || !sessionID) return
      const msg = (output?.parts || []).filter((p) => p?.type === "text" && typeof p.text === "string").map((p) => p.text).join(" ").toLowerCase()
      pendingCorrectionBySession.set(sessionID, Boolean(msg && CORRECTION_PATTERNS.some((pat) => msg.includes(pat))))
    },
```

with:

```js
    "chat.message": async (input, output) => {
      const sessionID = input?.sessionID
      if (await checkChild(sessionID) || !sessionID) return
      const msg = (output?.parts || []).filter((p) => p?.type === "text" && typeof p.text === "string").map((p) => p.text).join(" ").toLowerCase()
      const isCorrection = Boolean(msg && CORRECTION_PATTERNS.some((pat) => msg.includes(pat)))
      pendingCorrectionBySession.set(sessionID, isCorrection)
      if (isSecondaryHookSilenced()) return
      const stopKey = `${sessionID}:stop`
      const stopCtx = sessionStartContextCache.get(stopKey)
      if (stopCtx && Array.isArray(output?.parts)) {
        output.parts.push({ type: "text", text: stopCtx })
        sessionStartContextCache.delete(stopKey)
      }
      if (isCorrection && Array.isArray(output?.parts)) output.parts.push({ type: "text", text: CORRECTION_PROMPT(deriveNamespace(directory)) })
    },
```

Notes: `directory` is the `MemorealHooksPlugin({ directory, client })` closure parameter (L346); `isSecondaryHookSilenced`, `CORRECTION_PROMPT`, `CORRECTION_PATTERNS`, `sessionStartContextCache` are all in scope. The correction match is computed from the ORIGINAL parts BEFORE any push, so delivered text can never pollute pattern matching.

**Edit 2 — V1 `experimental.chat.system.transform` (current L360-386).** 2a: remove the unused `ns` line. Replace:

```js
      const sessionID = input?.sessionID || "default"
      if (await checkChild(input?.sessionID)) return
      const ns = deriveNamespace(directory)
      const cfg = resolveCloudConfig()
```

with:

```js
      const sessionID = input?.sessionID || "default"
      if (await checkChild(input?.sessionID)) return
      const cfg = resolveCloudConfig()
```

2b: delete the silenced block. Replace:

```js
      if (!isSecondaryHookSilenced()) {
        const stopKey = `${sessionID}:stop`
        const stopCtx = sessionStartContextCache.get(stopKey)
        if (stopCtx && Array.isArray(output?.system)) {
          output.system.push(stopCtx)
          sessionStartContextCache.delete(stopKey)
        }
        if (pendingCorrectionBySession.get(sessionID) && Array.isArray(output?.system)) output.system.push(CORRECTION_PROMPT(ns))
      }
    },
```

with:

```js
    },
```

(The hook then ends after the `startCtx` push block — `startCtx` handling stays exactly as-is.)

**Edit 3 — V2 `setup` `context` hook (current L429-455).** 3a: remove the unused `ns` line. Replace:

```js
    const sessionID = event?.sessionID || "default"
    if (await checkChild(event?.sessionID)) return
    const ns = deriveNamespace(directory)
    const cfg = resolveCloudConfig()
```

with:

```js
    const sessionID = event?.sessionID || "default"
    if (await checkChild(event?.sessionID)) return
    const cfg = resolveCloudConfig()
```

3b: delete the silenced block. Replace:

```js
    if (!isSecondaryHookSilenced()) {
      const stopKey = `${sessionID}:stop`
      const stopCtx = sessionStartContextCache.get(stopKey)
      if (stopCtx && Array.isArray(event?.system)) {
        event.system.push({ type: "text", text: stopCtx })
        sessionStartContextCache.delete(stopKey)
      }
      if (pendingCorrectionBySession.get(sessionID) && Array.isArray(event?.system)) event.system.push({ type: "text", text: CORRECTION_PROMPT(ns) })
    }
  })
```

with:

```js
  })
```

**Edit 4 — test/hooks-onboarding.test.mjs updates.**

4a: V2 root-session assertion (current L960-963). Replace:

```js
      const rootContextEvent = { sessionID: "ses_root", system: [] }
      await contextHook(rootContextEvent)
      const stopText = rootContextEvent.system.find((s) => s.text?.includes("[memoreal-session-end]"))
      assert.ok(stopText, "session.execution.succeeded must cache stop summary for root session")
```

with:

```js
      const rootContextEvent = { sessionID: "ses_root", system: [] }
      await contextHook(rootContextEvent)
      const stopText = rootContextEvent.system.find((s) => s.text?.includes("[memoreal-session-end]"))
      assert.equal(stopText, undefined, "message 0 must stay frozen: session-end summary must NOT be pushed into the context system block")
```

4b: V1 root-session assertion (current L1089-1092, inside the test `v1 MemorealHooksPlugin executes in root session without ReferenceError and suppresses in child sessions`). Replace:

```js
      await plugin.event({ event: { type: "session.idle", sessionID: "ses_root" } })
      const rootTransform = { system: [] }
      await plugin["experimental.chat.system.transform"]({ sessionID: "ses_root" }, rootTransform)
      assert.ok(rootTransform.system.some((s) => typeof s === "string" && s.includes("[memoreal-session-end]")))
```

with:

```js
      await plugin.event({ event: { type: "session.idle", sessionID: "ses_root" } })
      const rootTransform = { system: [] }
      await plugin["experimental.chat.system.transform"]({ sessionID: "ses_root" }, rootTransform)
      assert.ok(!rootTransform.system.some((s) => typeof s === "string" && s.includes("[memoreal-session-end]")), "message 0 must stay frozen: session-end summary must NOT be pushed into the system block")
      const rootMsgParts = [{ type: "text", text: "continue" }]
      await plugin["chat.message"]({ sessionID: "ses_root" }, { parts: rootMsgParts })
      assert.equal(rootMsgParts.length, 2, "chat.message must append exactly one trailing session-end part")
      assert.match(rootMsgParts[1].text, /\[memoreal-session-end\]/)
      const secondMsgParts = [{ type: "text", text: "continue" }]
      await plugin["chat.message"]({ sessionID: "ses_root" }, { parts: secondMsgParts })
      assert.equal(secondMsgParts.length, 1, "session-end stash must be consumed exactly once")
```

IMPORTANT — the first line of that replacement must read exactly:
`      await plugin.event({ event: { type: "session.idle", sessionID: "ses_root" } })`
(do not alter the event object; only the assertions and the new chat.message calls change).

4c: unregistered test (current L265-266, inside `MemorealHooksPlugin stays silent on tool execution, compaction, and stop when unregistered`). Replace:

```js
      // chat.message with correction does not produce correction output when unregistered
      await plugin["chat.message"]({ sessionID: "s1" }, { parts: [{ type: "text", text: "no, that is wrong" }] })
```

with:

```js
      // chat.message with correction does not produce correction output when unregistered
      const unregisteredParts = [{ type: "text", text: "no, that is wrong" }]
      await plugin["chat.message"]({ sessionID: "s1" }, { parts: unregisteredParts })
      assert.equal(unregisteredParts.length, 1, "Unregistered sessions must receive no appended delivery parts")
```

**Edit 5 — new unit tests.** Insert these two tests immediately AFTER the closing `})` of the test `v1 MemorealHooksPlugin executes in root session without ReferenceError and suppresses in child sessions` (the test ends after its child-session agent/leaf-worker sections; locate its end by reading the file). They live inside the same `describe` block and reuse its `tempHome`, `MEMOREAL_API_KEY = "mem_dev_valid123"` env, and client-mock pattern:

```js
    test("V1 chat.message delivers CORRECTION_PROMPT as a trailing part and never into the system block", async () => {
      process.env.MEMOREAL_API_KEY = "mem_dev_valid123"
      const client = {
        session: {
          get: async ({ sessionID }) => ({ id: sessionID, parentID: null, agent: "default" }),
        },
      }
      const plugin = await MemorealHooksPlugin({ directory: tempHome, client })
      const parts = [{ type: "text", text: "actually, that's wrong" }]
      await plugin["chat.message"]({ sessionID: "ses_corr" }, { parts })
      assert.equal(parts.length, 2, "correction message must append exactly one trailing part")
      assert.match(parts[1].text, /\[memoreal-correction\]/)
      const systemOut = { system: [] }
      await plugin["experimental.chat.system.transform"]({ sessionID: "ses_corr" }, systemOut)
      assert.ok(!systemOut.system.some((s) => typeof s === "string" && s.includes("[memoreal-correction]")), "correction prompt must never enter the system block")
    })

    test("V1 chat.message suppresses delivery in child sessions", async () => {
      process.env.MEMOREAL_API_KEY = "mem_dev_valid123"
      const client = {
        session: {
          get: async ({ sessionID }) =>
            sessionID === "ses_child_parent"
              ? { id: sessionID, parentID: "ses_root", agent: "default" }
              : { id: sessionID, parentID: null, agent: "default" },
        },
      }
      const plugin = await MemorealHooksPlugin({ directory: tempHome, client })
      const parts = [{ type: "text", text: "continue" }]
      await plugin["chat.message"]({ sessionID: "ses_child_parent" }, { parts })
      assert.equal(parts.length, 1, "child sessions must receive no delivery parts")
    })
```

If `tempHome` is not in scope at that describe's nesting level, use the same directory variable the surrounding tests pass to `MemorealHooksPlugin({ directory: ... })` (read the file to confirm; the L1060 test uses `tempHome`).

**Verification (your verifyCmd):** `node --check opencode/memoreal-hooks.js && node --test test/hooks-onboarding.test.mjs` — must exit 0 with all tests passing. If any PRE-EXISTING test in that file fails for reasons unrelated to your edits (compare against `git stash`-free baseline: the suite was 100% green before your change), fix your edits; do not weaken assertions.

**Report back:** the diff summary (files changed, hunks), verifyCmd output tail (pass/fail counts), and any deviation from this blueprint with its reason.

### [WS-1]

Turnkey blueprint. You own exactly one new file: `test/append-only-injection.e2e.test.mjs`. You may READ (read-only): `opencode/memoreal-hooks.js` (post-WS-0 patched version), `test/hooks-onboarding.test.mjs` (harness patterns), and this PRD. You must NOT modify any file other than your owned one.

**Framework:** Node's built-in test runner (`node:test` + `node:assert/strict`), ESM (`"type": "module"` in package.json). Pattern source: `test/hooks-onboarding.test.mjs` — read its imports (top ~40 lines), its V1 plugin instantiation with mock `client.session.get`, and its V2 `setup` mock harness (`mockCtx` with `session.hook` registration into a Map, `tool.hook`, `event.subscribe` over a pushable `eventQueue`, `location.directory`; see the `describe("Atomic Change 5...")` block starting ~L849 and the unregistered-setup harness ~L274). Mirror those harness shapes; do not invent new mocking strategies.

**File skeleton (adapt names/paths as the harness patterns require):**

```js
import { test, describe, before, after } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { MemorealHooksPlugin, setup } from "../opencode/memoreal-hooks.js"
```

**Scenario A — message-0 byte-freeze + session-end tail delivery (V1):**
1. Set `process.env.MEMOREAL_API_KEY = "mem_dev_valid123"` (save/restore all env you touch, like the existing suites do). Use a `mkdtempSync(join(tmpdir(), "memoreal-e2e-"))` temp home; restore `process.env.MEMOREAL_HOME`/`MEMOREAL_API_URL` in `after`.
2. `const plugin = await MemorealHooksPlugin({ directory: tempHome, client })` with `client.session.get` returning `{ id: sessionID, parentID: null, agent: "default" }`.
3. Turn 1: `const t1 = { system: [] }`; `await plugin["experimental.chat.system.transform"]({ sessionID: "ses_e2e" }, t1)`.
4. `await plugin.event({ event: { type: "session.idle", sessionID: "ses_e2e" } })`.
5. Turn 2: `const t2 = { system: [] }`; `await plugin["experimental.chat.system.transform"]({ sessionID: "ses_e2e" }, t2)`; assert `assert.equal(JSON.stringify(t2.system), JSON.stringify(t1.system), "message 0 must be byte-identical across turns")`.
6. Delivery: `const parts = [{ type: "text", text: "continue" }]`; `await plugin["chat.message"]({ sessionID: "ses_e2e" }, { parts })`; assert `parts.length === 2` and `parts[1].text` matches `/\[memoreal-session-end\]/`.
7. Exactly-once: fresh `parts2 = [{ type: "text", text: "again" }]`; second `chat.message`; assert `parts2.length === 1`.

**Scenario B — correction tail delivery with frozen system (V1):**
1. Fresh plugin instance (or fresh sessionID) on the same temp home.
2. `const parts = [{ type: "text", text: "actually, that's wrong" }]`; `await plugin["chat.message"]({ sessionID: "ses_corr2" }, { parts })`; assert `parts.length === 2` and `parts[1].text` matches `/\[memoreal-correction\]/`.
3. `const sys = { system: [] }`; `await plugin["experimental.chat.system.transform"]({ sessionID: "ses_corr2" }, sys)`; assert no entry matches `/\[memoreal-correction\]/` (check both string entries and `{type:"text"}` object entries).

**Scenario C — suppression (child session + unregistered home):**
1. Child: client mock returning `parentID: "ses_root"` for the test sessionID; `chat.message` with a correction-matching text; assert parts length unchanged (1).
2. Unregistered: delete `MEMOREAL_API_KEY` (and set `MEMOREAL_HOME` to an empty temp dir with no config.env); fresh plugin; `chat.message` with correction text; assert parts length unchanged (1) and no `[memoreal-session-end]`/`[memoreal-correction]` in any later `experimental.chat.system.transform` output.

**Scenario D — V2 setup context-hook freeze:**
1. Build the V2 `setup` mock harness mirroring `test/hooks-onboarding.test.mjs` (registered handlers Map via `ctx.session.hook(name, handler)`; `ctx.tool.hook`; `ctx.event.subscribe` yielding from a pushable queue with an AbortController-respecting async iterator; `ctx.location.directory = tempHome`).
2. `const dispose = await setup(mockCtx)` (call it and capture the dispose; mirror how the existing suites invoke `setup`).
3. Push `{ type: "session.execution.succeeded", data: { sessionID: "ses_v2" } }` into the event queue; await a short tick (`await new Promise((r) => setTimeout(r, 30))` — the existing suites do exactly this).
4. Drive the registered `prompt` handler with `{ sessionID: "ses_v2", prompt: { text: "actually, that's wrong" } }`.
5. `const ev = { sessionID: "ses_v2", system: [] }`; `await contextHandler(ev)`; assert `ev.system` contains neither `/\[memoreal-session-end\]/` nor `/\[memoreal-correction\]/` (scan both string and object entries).
6. Call `dispose()` in cleanup.

**Edge cases:** `fetchSessionStartContext` may return a fallback string offline — your assertions must not depend on its content, only on byte-identity across turns and absence of the two prompt markers. Do not assert on `[memoreal-session-start]` presence (that is startCtx behavior, unchanged, and env-dependent).

**Verification (your verifyCmd):** `node --test test/append-only-injection.e2e.test.mjs` — must exit 0, all scenarios passing.

**Report back:** scenario list with pass/fail, verifyCmd output tail, and any deviation from this blueprint with its reason.

## Verification Criteria (PRD-level, executed at closeout by the orchestrator)

1. WS-0 `verifyCmd` green; WS-1 `verifyCmd` green; `integrationVerifyCmd` (`npm test`) green on the worktree.
2. Critic gate passes on the branch diff.
3. Install (requires a quick-escape turn or user-run commands — see Stopgap Install Plan): timestamped backup `cp ~/.config/opencode/plugins/memoreal-hooks.js ~/.config/opencode/plugins/memoreal-hooks.js.bak-<YYYYMMDD-HHMMSS>` then copy the patched worktree file over the installed path.
4. Gated E2E after install: `QWEN4_E2E=1 cargo test --release --test e2e_opencode_session_test -- --ignored` in `~/Projects/qwen4-file-kv-cache` — green (`warm < cold / 4`); satisfies qwen4 PRD-024 WS-4a via environment fix, zero assertion weakening.
5. Functional parity spot-check: a fresh two-turn `opencode run` session transcript shows `[memoreal-session-end]` as a user-message trailing part and never inside the system block.

## Stopgap Install Plan

The install step cannot run inside the worker or root-session gates: prd-gate's `isSafeRedirectTarget` allows shell-write targets only under `/tmp`, `/var/folders`, `$TMPDIR` (contracts.js L272-273), and `install.sh` overwrites the plugin without a timestamped backup while resyncing unrelated config. At closeout, the orchestrator will ask the user for a quick-escape turn ("quick fix") to perform backup + copy, or hand the user the two commands to run manually. After install, opencode processes started afterwards load the patched plugin (already-running sessions keep the old copy until restart).

## Trade-offs

- Prompts appear as user-message content instead of system text — accepted per PRD 021 (tail-append is the pure-append direction the engine reuses; both prompts are instructions to the model either way).
- Stopgap state left inert on the branch (write-only map, unused V2 prompt hook, unread V2 stash) — intentionally minimal for re-applicability; the release (PRD 021 Design step 4) performs the cleanup.
- The branch diff doubles as the release fix because the installed plugin and repo source were byte-identical at v1.1.2.