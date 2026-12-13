# Memoreal MCP — Full-Value Flow Plan

**Product:** Memoreal Cloud — deterministic long-term memory and code intelligence exposed as 32 MCP tools, a sync CLI, and five specialist agent wings.

**Audience:** developers onboarding a project to Memoreal, and teams standardizing memory-backed workflows across IDEs.

**How to use this plan:** follow Phase 0 → Phase 6 in order — Phase 0–1 once per machine, Phase 2 once per project (Turn-1), Phase 3 every session, Phase 4–5 as needed, Phase 6 at every session wrap-up.

## Flow at a Glance

| Phase | Name | Cadence | Outcome |
|---|---|---|---|
| 0 | Prerequisites | once per machine | API key, Node.js >= 18, target project |
| 1 | Install & Connect | once per machine | binaries installed, key paired, MCP registered in 14 IDEs |
| 2 | Turn-1 Bootstrap | once per project | namespace derived, rules + symbols indexed |
| 3 | Daily Use | every session | grounded context + safe, informed code changes |
| 4 | Advanced Automation | optional | hooks, prompts, agent wings, auto-pairing |
| 5 | Team & Organization | team setup | namespaces and observability |
| 6 | Maintenance & Wrap-up | every session end | durable learnings, clean memory graph |

---

## Phase 0 — Prerequisites

- [ ] **Memoreal Cloud API key** — exposed to tooling as `MEMOREAL_API_KEY` (stored later in `~/.memoreal/config.env`).
- [ ] **Node.js >= 18** — required by the sync binaries and the MCP server.
- [ ] **Target project directory** — the repo you want memory-enabled; a canonical project manifest (`package.json`, `Cargo.toml`, `pyproject.toml`, `go.mod`, `pom.xml`, …) or a git remote is recommended for reliable namespace derivation.
- [ ] **Browser** — only needed for the one-click device-pairing step in Phase 1.

---

## Phase 1 — Install & Connect

**Step 1 — Run the installer** from the repository root:

```bash
./install.sh
```

The installer:

1. installs binaries into `~/.memoreal/bin` and `~/.config/opencode/bin`;
2. saves credentials (`MEMOREAL_API_KEY`) to `~/.memoreal/config.env` with mode `0600` (owner-only);
3. registers the Memoreal Cloud MCP server across 14 IDEs (Claude Code, OpenCode, Codex CLI, Cursor, VS Code Copilot, and others).

**Step 2 — One-click device pairing** (RFC 8628 device flow):

1. a device code + verification URL is presented;
2. open the URL in a browser and confirm the code;
3. the API key auto-saves to `~/.memoreal/config.env` — no manual copy-paste.

**Step 3 — Verify the installation:**

```bash
test -x ~/.memoreal/bin/memoreal-sync.mjs && echo "memoreal-sync.mjs OK"
test -x ~/.memoreal/bin/memoreal-sync-contract.mjs && echo "memoreal-sync-contract.mjs OK"
```

Both files must exist and be executable.

**Step 4 — Legacy cleanup:** stale `/memoria-*` commands and tools from earlier installs are removed, while an existing **local `mcp.memoria` loopback** entry is preserved (it powers the local engine fallback — do not delete it).

**Value:** one command turns any machine into a fully wired Memoreal client — secrets stored owner-only, every IDE pointing at the same Cloud service.

---

## Phase 2 — Turn-1 Bootstrap (once per project)

**Step 1 — Derive the canonical namespace:**

```bash
~/.memoreal/bin/memoreal-ns .
```

Resolution order: canonical project manifest (32 ecosystems supported) → `.memoreal-namespace` → git remote → git worktree → project root name. Namespaces are never `org:`-prefixed, and worktrees resolve to the canonical repository namespace so all worktrees share one persistent memory space.

**Step 2 — Call the `bootstrap_project` MCP tool** (Turn 1, unindexed repositories):

- imports guidance docs: `CLAUDE.md`, `AGENTS.md`, `.cursorrules`, `README.md`;
- extracts up to **150 code symbols** in a single batch, with call relations;
- optionally writes `.cursor/rules/memoreal.mdc`.

**Step 3 — Full codebase index via `/memoreal-sync-code`:**

- walks the repository, skipping `node_modules`, `.git`, `dist`;
- extracts symbols via regex per file;
- persists one `encode_memory` call per file with `type: "semantic"`, `salience: 0.6`, and context `[["file", relPath], ["category", "code"], ["project", name]]` — making later `delete_by_context` cleanups file-addressable.

**Value:** every later session starts with project rules, the symbol map, and per-file code memories already in Cloud — zero re-discovery.

---

## Phase 3 — Daily Use: The 32 MCP Tools, Step by Step

### Step A — Open a session grounded

| Tool | What it does | Value |
|---|---|---|
| `build_context` | assembles a token-budgeted `<memory_context>` block for a namespace + query | one call replaces hours of re-explaining prior decisions |
| `health` | Cloud status, total organization memory count, rolling 30-day quota usage | verify connectivity and quota headroom before long sessions |

### Step B — Discover structure before reading files

| Tool | What it does | Value |
|---|---|---|
| `search_code` | keyword search over indexed symbol definitions, file paths, and references | find where functions, classes, and routes live |
| `find_file` | glob/substring file lookup | locate files by pattern before reading |
| `navigate` | stateless cursor walk (zoom / peek) over the containment map | explore the repo coarse-to-fine without bulk reads |
| `get_hierarchy` | ancestors + node + full descendant subtree in one shot | see an item's complete place in the system |
| `dead_code` | indexed symbols with zero callers outside their own definition | orphaned functions and cleanup candidates |

### Step C — Inspect a symbol before editing it

| Tool | What it does | Value |
|---|---|---|
| `explain_code` | definitions, callers, callees, related tests, architectural notes | invariants and blast radius for one symbol |
| `find_references` | every definition, caller, and reference for a symbol | prerequisite for any signature change |
| `impact` | upstream caller chain, affected files, related tests, risk level | know what breaks before editing shared code |
| `call_tree` | upstream caller and downstream callee trees | visualize hierarchical execution flows |
| `downstream_effects` | transitive callees and dependent modules | catch cascading side effects of low-level edits |
| `implementors` | classes, structs, or components implementing an interface or base class | find every polymorphic implementation |
| `rename` | full rename impact plan, optionally applied to stored memory tags | safe renames across definitions and call-sites |

### Step D — Review changes and tests

| Tool | What it does | Value |
|---|---|---|
| `diff_risk` | blast radius, sensitive paths, and test gaps for a unified diff or file list | pre-PR risk scoring |
| `explain_diff` | summarizes modified files/symbols and matches team architectural rules | rule-compliant code review |
| `test_gaps` | source files and symbols lacking test suites or references | prioritized unit-test backlog |

### Step E — Diagnose failures

| Tool | What it does | Value |
|---|---|---|
| `explain_error` | connects exception class and stack frames to indexed symbols and documented bug patterns | faster triage |
| `root_cause` | stack traces and keywords matched against symbols and high-salience memories | isolates the real bug, not the symptom |
| `trace_provenance` | chronological evolution, origin agent, and context tags of a symbol or memory | understand why code and history look the way they do |

### Step F — Write, read, and prune memory

| Tool | What it does | Value |
|---|---|---|
| `encode_memory` | persist one decision, bug root cause, or rule (tier + salience) | durable knowledge with tier boosts (semantic 1.25x, core 1.5x) |
| `batch_encode` | atomic multi-memory write in one request (free) | checkpoint 2+ facts with no partial writes |
| `recall_memories` | up to 20 deterministically ranked raw records with IDs and scores | inspect, tune, or delete specific memories |
| `feedback` | boost/dampen a memory's salience from recall utility | ranking quality improves with use |
| `delete_by_context` | bulk-delete by exact `[key, value]` context tag | purge everything tied to a deleted file, PR, or feature |
| `forget_memory` | delete one memory and its graph edges by UUID | precise single-record removal |

### Step G — Orchestrate agents and check quotas

| Tool | What it does | Value |
|---|---|---|
| `handoff_to_agent` | high-salience (0.9) semantic handoff into a `wing:<target>` namespace | structured architect ↔ reviewer ↔ qa ↔ security ↔ ops collaboration |
| `list_agent_wings` | lists the 5 built-in wings and their memory counts | see queued handoff volume before delegating |
| `stats` | memory count for one namespace + quota metrics | per-project observability |
| `bootstrap_project` | seeds rules, docs, and symbols for a fresh namespace | Turn-1 cold start (Phase 2) |
| `consolidate` | deduplicates, links superseded state, promotes recurring episodic memories to Semantic | keeps the graph clean and durable facts surfaced |
| `connect_account` | in-chat 3-click authentication setup | re-authenticate without leaving the IDE |

**Repository audit & PR guard:** beyond the 32 MCP tools, `audit` (repo-wide review: dead code, test gaps, risk hotspots) and `pr-guard` (pre-merge guard combining `diff_risk`, `test_gaps`, and team rules) are exposed as repository features via the memoreal-sync surface and slash commands — run them before opening or approving PRs.

---

## Phase 4 — Advanced Automation

1. **Hooks** — merge `hooks/hooks.json` into `~/.claude/settings.json` (Claude Code) and install the OpenCode plugin; hooks trigger automatic context injection at session start and wrap-up at session end, hands-free.
2. **Prompts** — `memoreal-session-start` (call `build_context` + `health`, load prior tasks, plans, decisions) and `memoreal-wrap-up` (encode outcomes, run `consolidate`) keep the memory loop automatic.
3. **Agent wings** — `handoff_to_agent` routes findings to `architect`, `reviewer`, `qa`, `security`, or `ops`; each wing owns an isolated `wing:<id>` namespace, so cross-agent context stays structured and searchable.
4. **`connect_account` `start` / `wait`** — RFC 8628 auto-pairing: `start` initiates the device flow, `wait` polls until the browser approval completes; `opencode.json` hot-reload picks up the newly saved key without restarting the IDE.
5. **`shouldAutoLaunchCliWizard`** — when running in an interactive TTY without credentials, the CLI wizard auto-launches to walk through pairing.

---

## Phase 5 — Team & Organization

- **Per-project namespaces** — every project gets its own logical namespace (auto-derived via `memoreal-ns`, or forced via `MEMOREAL_NAMESPACE`); no cross-project leakage, no `org:` prefixes.
- **`wing:` namespaces** — the five specialist wings (`architect`, `reviewer`, `qa`, `security`, `ops`) keep their own memory spaces, separate from project namespaces.
- **`health`** — organization-wide connectivity, total memory count, and rolling 30-day quota usage (`api_call_limit` is `null` on Unlimited plans).
- **`stats`** — memory count for one specific project or wing namespace.
- **`list_agent_wings`** — inventory of all five wings and their memory counts, for capacity planning before delegation.

**Value:** teams share one durable, namespace-isolated knowledge base while per-agent context stays cleanly separated.

---

## Phase 6 — Maintenance & Wrap-up

1. **Encode durable learnings** — decisions, bug root causes, and user rules go to `encode_memory` with `type: "semantic"` and `salience >= 0.9` (semantic tier receives a 1.25x recall boost; core receives 1.5x).
2. **Consolidate** — run `consolidate` at session wrap-up: merges duplicates, links superseded state, and promotes recurring high-salience episodic memories to Semantic — non-destructive to unique facts.
3. **Re-index after major changes** — re-run `/memoreal-sync-code` so per-file symbol memories match the refactored tree.
4. **Prune** — `feedback` with `useful: false` dampens stale or noisy records; `delete_by_context` / `forget_memory` remove obsolete entries outright.
5. **Health check** — periodic `health` (organization) and `stats` (namespace) to watch quota headroom and memory growth.

---

## Complete Feature → Value Map

| # | Feature | Phase / Step | Value |
|---|---|---|---|
| 1 | `install.sh` | 1 | one-command install: binaries, 0600 config, MCP registration in 14 IDEs |
| 2 | device pairing (RFC 8628) | 1, 4 | 1-click browser auth; key auto-saves to `config.env` |
| 3 | `memoreal-ns` binary | 2 | canonical, worktree-safe namespace derivation |
| 4 | `bootstrap_project` | 2, 3-G | Turn-1 seeding: docs + up to 150 symbols + optional rules file |
| 5 | `memoreal-sync` binary (`memoreal-sync.mjs`, `memoreal-sync-contract.mjs`) | 2 | full-repo semantic code index, one memory per file |
| 6 | slash commands (`/memoreal-sync-code`, `memoreal-session-start`, `memoreal-wrap-up`) | 2, 4, 6 | repeatable indexing and session bookends |
| 7 | `build_context` / `recall_memories` | 3-A, 3-F | one-call grounding / raw ranked records with IDs |
| 8 | `navigate` / `get_hierarchy` | 3-B | structural map before bulk file reads |
| 9 | `search_code` / `find_file` | 3-B | fast symbol and file discovery |
| 10 | `explain_code` / `find_references` / `impact` / `call_tree` / `downstream_effects` | 3-C | blast radius and invariants before edits |
| 11 | `implementors` | 3-C | locate every interface implementation |
| 12 | `rename` | 3-C | safe rename plans across definitions and call-sites |
| 13 | `dead_code` / `test_gaps` | 3-B, 3-D | cleanup candidates and coverage backlog |
| 14 | `diff_risk` / `explain_diff` | 3-D | pre-PR risk scoring and team-rule review |
| 15 | `explain_error` / `root_cause` / `trace_provenance` | 3-E | faster, evidence-based debugging |
| 16 | `encode_memory` / `batch_encode` | 3-F, 6 | durable, tiered, salience-weighted knowledge |
| 17 | `feedback` / `consolidate` | 3-F, 6 | self-tuning ranking and a clean, deduplicated graph |
| 18 | `delete_by_context` / `forget_memory` | 3-F, 6 | targeted pruning by tag or UUID |
| 19 | hooks + OpenCode plugin | 4 | automatic session-start context and wrap-up |
| 20 | agent wings + `handoff_to_agent` | 4, 5 | structured cross-specialist delegation |
| 21 | `connect_account` (`start`/`wait`) + `shouldAutoLaunchCliWizard` | 4 | frictionless re-auth and TTY auto-wizard |
| 22 | `health` / `stats` / `list_agent_wings` | 5 | organization- and namespace-level observability |
| 23 | per-project namespaces (`MEMOREAL_NAMESPACE`) | 5 | isolation across projects and teams |
| 24 | `audit` / `pr-guard` | 3, 6 | repo-wide audits and pre-merge guard |
| 25 | local engine fallback (local `mcp.memoria` loopback) | 1, 5 | memory keeps serving when Cloud is unreachable |

---

## Quick Reference: Minimal Path to Value

```bash
1. ./install.sh
2. memoreal-ns .
3. bootstrap_project             # MCP tool — Turn-1 rules + symbol seeding
4. /memoreal-sync-code           # full codebase index (semantic, salience 0.6)
5. build_context + health        # MCP tools — every session start
6. explain_code / find_references  # before any edit
7. encode_memory                 # type: semantic, salience: 0.9
8. consolidate                   # every session wrap-up
```
