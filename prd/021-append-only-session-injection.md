# PRD 021 — Append-only session-end injection (message-0 byte-freeze)

Today: 2026-12-18
Status: **LANDED** (2026-12-22) — the requested fix shipped as `@kolivri/memoreal-mcp@1.1.3` (npm publish 2026-12-22T13:47:41Z; tarball shasum-identical to clean main @ `8406974`; tag `v1.1.3` pushed). Trail: stopgap via PRD 022 (`b728a63`) → merge `3cebf20` → version sync PRD 023 (`34bbf8d`, `645cc29`) → release hardening PRD 024 (`722fdfd`..`8406974`) implementing this document's Design step 4 + Adjacent findings #1/#2 (#3 verified no-code-change). Original request text preserved below.
Component: `opencode/memoreal-hooks.js` v1.1.2 — the installed copy at `~/.config/opencode/plugins/memoreal-hooks.js` is byte-identical to this repo's source (verified via `diff -q`, 2026-12-18).

## Background

The qwen4-file-kv-cache engine (PRD-024, `~/Projects/qwen4-file-kv-cache`) reuses KV prefixes across turns and sessions only when the request prefix is pure-append. Its gated real-model E2E (`tests/e2e_opencode_session_test.rs`, assertion `warm < cold / 4`) went red because the Memoreal plugin rewrites the system block (message 0) mid-session.

Evidence (qwen4 design-log 024):

- `design-log/024-cache-reuse-under-opencode/part-1.md` L346-357: divergence at message 0, byte offset 72540 of 72851/74937 — between turn 1 and turn 2 of the SAME session the `[memoreal-session-start]` tail was REPLACED by `[memoreal-session-end]`.
- `design-log/024-cache-reuse-under-opencode/part-3.md` L5-13: WS-4b verdict — the divergence is plugin-authored; the only elimination lever is user-side (this request).
- `design-log/024-cache-reuse-under-opencode.md` L360: engine log L5940/L5942/L5949 — with pure-append message 0, warm prompt-eval = 53 tokens / 738.65 ms, `f_keep = 1.000`. Full prefix reuse.
- Cost when message 0 mutates: full re-prefill of opencode's ~28K-token system prompt on every affected turn (~4-min turns at the observed ~26 tok/s; sub-second when cached).

## Problem

`memoreal-hooks.js` v1.1.2 pushes two mid-session-varying blocks into the system prompt (message 0), in BOTH active hook stacks:

1. **`stopCtx`** — `SESSION_END_PROMPT` (defined L88-89), stashed under `` `${sessionID}:stop` `` by the session-end detectors (V1 `event` hook L396-401 on `session.idle`; V2 `ctx.event.subscribe` L467-478 on `session.execution.succeeded`), then pushed and deleted:
   - V1 `experimental.chat.system.transform` L380-383: `output.system.push(stopCtx)`.
   - V2 `context` hook L449-452: `event.system.push({ type: "text", text: stopCtx })`.
2. **`CORRECTION_PROMPT`** (defined L91-92), triggered when the user message matches `CORRECTION_PATTERNS` (L76-78):
   - V1 `experimental.chat.system.transform` L384: `output.system.push(CORRECTION_PROMPT(ns))`.
   - V2 `context` hook L453: `event.system.push({ type: "text", text: CORRECTION_PROMPT(ns) })`.

Both stacks are active under OpenCode 2.5.1: a live session on 2026-12-18 showed the `[memoreal-session-start]` block duplicated in its system prompt (one push per stack).

`startCtx` pushes (V1 L373-376, V2 L441-445) are content-frozen per session (cached once per `sessionID:apiKey:localOnly` key) and stay. Tool-result reminders (`appendResultText`, L408-412, used at L390/L459) are already append-only and stay.

## Pre-Design Checkpoint

1. Mutation targets verified in source: `output.system` (V1 L373, L380-384), `event.system` (V2 L442, L449-453), `output.parts` (V1 `chat.message` L357 read).
2. Part shape `{ type: "text", text }` is the file-wide convention (L357 filter, L443 push).
3. Functions behave as claimed (read, not guessed): `chat.message` computes correction detection from the user message's text parts (L357-358); `session.idle` stashes `SESSION_END_PROMPT` (L400); `isSecondaryHookSilenced` (L46-51) gates secondary injections (L377).
4. Every claim carries file:line anchors (above). No "should be fine".
5. Lifecycle traced end-to-end: idle → stash → next assembly push → delete (stopCtx); user prompt → detect → same-turn push (correction). The fix preserves delivery timing (see Design).
6. Callers checked: hooks are invoked only by the OpenCode plugin runtime; `pendingCorrectionBySession`, `CORRECTION_PROMPT`, `stopKey` references are file-local (grep: 17 matches, all inside memoreal-hooks.js). No external consumers.

## Questions & Answers

- **Q: Move the mutators into the `appendResultText` tool-result path?**
  A: No (user correction, 2026-12-18). Stay inside the existing hooks; the fix is a channel change, not a relocation.
- **Q: Can the V2 `context` hook inject a separate trailing message?**
  A: Yes — `event.messages` is mutable (OpenCode's own goal plugin splices user messages into it inside the same hook). Not needed: the V1 `chat.message` tail-parts channel is simpler and fires once regardless of which stack assembles the context.
- **Q: Does delivery timing change?**
  A: No. stopCtx still lands on the first turn after idle; the correction prompt still lands on the same turn as the corrected message. Only the carrier changes (system block → outgoing user-message tail).

## Design (requested)

1. **Freeze message 0**: delete the `stopCtx` and `CORRECTION_PROMPT` pushes from V1 `experimental.chat.system.transform` (the L377-385 block) and V2 `context` (the L446-454 block). `startCtx` pushes stay.
2. **Append-only delivery**: in the existing V1 `chat.message` hook (L354-359), after computing correction detection from the ORIGINAL parts (so appended text cannot pollute pattern matching), push both prompts as trailing parts of the outgoing user message:
   - `output.parts.push({ type: "text", text: stopCtx })` — consume + delete the `${sessionID}:stop` stash (exactly-once semantics preserved).
   - On correction: `output.parts.push({ type: "text", text: CORRECTION_PROMPT(ns) })`.
3. **Preserve gating**: delivery stays behind `isSecondaryHookSilenced()` (same function, same inputs; checked at delivery time instead of assembly time — equivalent within a turn).
4. **Dead-state cleanup** (state created by step 1): V1 `pendingCorrectionBySession` becomes write-only; the V2 `prompt` hook (L422-427) + V2 `pendingCorrectionBySession` become unread; the V2 `session.execution.succeeded` subscription (L467-478) stashes into a cache nothing reads (the V1 stasher covers delivery). Remove each, or justify retention.

### Exact patch (v1.1.2 anchors)

V1 `chat.message` becomes:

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

Plus removal of the two silenced blocks (V1 L377-385, V2 L446-454) and their now-unused `const ns = deriveNamespace(directory)` lines (V1 L363, V2 L432).

## Adjacent findings (same release, separate decisions)

1. **Duplicate session-start injection**: both stacks push `startCtx`, so `[memoreal-session-start]` appears twice in every session's system prompt (observed 2026-12-18). Deduplicate to a single delivery.
2. **Wizard one-shot mutation**: the onboarding-wizard `startCtx` is cleared from cache after the first push (V1 L375, V2 L444), so unconnected sessions get a one-time message-0 change (turn 1 carries the wizard block, turn 2 does not). Same cache-breaking class, one-time cost. Consider delivering the wizard prompt via the append-only channel too.
3. **Compaction prompt**: V1 `experimental.session.compacting` (L392-395) and V2 `compaction` (L462-465) push `COMPACTION_PROMPT` into the compaction request's system block. Compaction already rebuilds context, so this is lower priority — but it is the same class; consider the tail channel for consistency.
4. **User-side sibling plugin (not this package)**: `kolivri-guards.js` also pushes a task-sync reminder into `event.system` (L785-787). Byte-stable in E2E scenarios (no task churn), but the same risk class whenever task state changes between turns.

## Verification Criteria

1. **Gated E2E green** (satisfies qwen4 PRD-024 WS-4a via environment fix, zero assertion weakening): restart opencode so fresh processes load the patched plugin, then in `~/Projects/qwen4-file-kv-cache`:
   `QWEN4_E2E=1 cargo test --release --test e2e_opencode_session_test -- --ignored`
   Expect `warm < cold / 4` across three real opencode sessions.
2. **Message 0 byte-freeze**: a WS-1-style request capture shows identical message 0 across turns within a session (no byte-offset divergence).
3. **Functional parity**: `[memoreal-session-end]` appears as a trailing user-message part on the first turn after idle; `[memoreal-correction]` appears on the same turn as the corrected message; neither appears in the system block.
4. **Gating parity**: with an unregistered/placeholder API key (`isSecondaryHookSilenced()` true), neither prompt is delivered.

## Trade-offs

- Prompts appear as user-message content instead of system text — slightly different model-facing framing. Accepted: tail-append is the pure-append direction the engine reuses (design-log 024 part-3 L53), and both prompts are instructions to the model either way.
- The stopgap on the installed plugin is overwritten by any memoreal update → re-apply needed; the release is the durable fix.

## Stopgap (local, 2026-12-18)

- Route: **PRD 022 + flash-worker** (user decision 2026-12-18). Adaptation forced by the lease system: `isPathCoveredByLease` (opencode-prd-flash `src/file-lease.js` L291-293) rejects any target outside the worktree, so a worker cannot lease `~/.config/opencode/plugins/memoreal-hooks.js` directly.
- Therefore the worker patches the repo twin `opencode/memoreal-hooks.js` (byte-identical to the installed v1.1.2 file) plus a unit test, on branch `feat-append-only-session-injection`; the stopgap install is a timestamped backup of `~/.config/opencode/plugins/memoreal-hooks.js` followed by copying the patched file into `~/.config/opencode/plugins/`.
- Consequence: the fix code lives on the feature branch (not main, not released). Because the installed plugin and the repo source were identical, the branch diff doubles as the release fix.
- Re-apply note: after any `@kolivri/memoreal-mcp` update, re-apply the stopgap or rely on the released fix (preferred).