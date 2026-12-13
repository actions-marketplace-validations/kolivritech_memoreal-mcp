Today: 2026-12-13

## Pre-Design Checkpoint

1. Fields queried: None — this is documentation creation, no schema or model fields queried.
2. Functions referenced: None — no code functions referenced.
3. File references: README.md (existing project README), skills/memoreal-*/SKILL.md (existing slash command skills), src/schemas.mjs#MCP_TOOLS (32 MCP tools list).
4. Complete lifecycle traced: Developer/AI agent user discovers Memoreal → installs via install.sh → authenticates → derives namespace → bootstraps project → indexes code → uses code-intelligence tools daily → wraps up session → maintains memory.
5. Callers checked: No code callers; this is a user-facing documentation file consumed by developers and AI agents.

## Questions & Answers

- Q: What format? A: Markdown document at FLOW_PLAN.md in repo root.
- Q: What scope? A: All features and all value — end-to-end flow from install to daily use to maintenance.

### Problem Solver Decision Record

- Broken Assumption & Escape Altitude: Users don't know the full sequence of steps to get value from Memoreal MCP. Escape: create a comprehensive flow plan document mapping every feature to its step and value.
- Concept-Tree Occam Prune: Rejected creating an interactive wizard or video tutorial. Chose a single markdown document — minimal, searchable, version-controlled.
- Unified Concept Set (Speed & Reliability): One document with 6 phases (Prerequisites, Install & Connect, Turn-1 Bootstrap, Daily Use, Advanced Automation, Team Collaboration) + feature-value map + minimal quick-reference loop. K→1 collapse: one doc replaces scattered README fragments.
- Rejected Epicycle & Solution Occam Delta: Rejected multi-part docs or a separate website. Δ = 1 file (FLOW_PLAN.md). No new npm deps, no DB migrations, no code changes.
- Chosen Mechanism: Pure markdown documentation with tables mapping step→action→value.
- Codebase Consolidation: Reuses existing feature names from src/schemas.mjs#MCP_TOOLS, skills/*/SKILL.md, install.sh copy patterns.
- Verification Proof Contract: Document exists at repo root FLOW_PLAN.md; contains all 6 phases, feature→value map, minimal quick-reference loop; no code to test (documentation-only workstream).

## Workstream Manifest
```json
{
  "prdId": "019-flow-plan-documentation",
  "worktreePath": ".worktrees/feat-flow-plan",
  "openQuestions": 0,
  "integrationVerifyCmd": "test -f FLOW_PLAN.md",
  "workstreams": [
    {
      "id": "WS-0",
      "wave": 0,
      "layer": "architecture_base",
      "title": "Create FLOW_PLAN.md — end-to-end user flow plan",
      "description": "Create FLOW_PLAN.md in repo root: 6-phase flow plan (Prerequisites, Install & Connect, Turn-1 Bootstrap, Daily Use, Advanced Automation, Team Collaboration, Maintenance), feature→value map, and minimal quick-reference loop covering all Memoreal MCP features and value.",
      "instructions": "1. In `FLOW_PLAN.md` (L1-L400): create a markdown document titled 'Memoreal MCP — Full-Value Flow Plan'. Include Phase 0 (Prerequisites), Phase 1 (Install & Connect with ./install.sh, authentication, binary verification), Phase 2 (Turn-1 Bootstrap: namespace derivation, bootstrap_project, /memoreal-sync-code), Phase 3 (Daily Use: all 32 MCP tools mapped to steps), Phase 4 (Advanced Automation: hooks, wrap-up, agent wings, device pairing), Phase 5 (Team & Organization: namespaces, wings, health, stats), Phase 6 (Maintenance & Wrap-up). Include a 'Complete Feature → Value Map' table and a 'Quick Reference: Minimal Path to Value' code block. Ensure every feature (encode_memory, search_code, explain_code, find_references, find_file, bootstrap_project, connect_account, navigate, get_hierarchy, impact, call_tree, dead_code, test_gaps, diff_risk, downstream_effects, root_cause, trace_provenance, explain_diff, explain_error, feedback, consolidate, batch_encode, recall_memories, implementors, audit, pr-guard, health, memoreal-ns binary, install.sh, slash commands, device pairing, hooks, agent wings) is mapped to a step and value.\\n2. No test file needed — documentation-only workstream (pure .md file, exempt from unit-test requirement per prd-flash rules).",
      "atomicChanges": [
        "FLOW_PLAN.md: create markdown document with 6-phase flow plan, feature→value map, and minimal quick-reference loop covering all Memoreal MCP features and value."
      ],
      "ownedFiles": ["FLOW_PLAN.md"],
      "readOnlyContext": ["src/schemas.mjs#MCP_TOOLS", "skills/memoreal-*/SKILL.md", "install.sh"],
      "verifyCmd": "test -f FLOW_PLAN.md"
    }
  ]
}
```

## Verification Criteria

- `FLOW_PLAN.md` exists at repo root.
- Document covers all 6 phases and all Memoreal MCP features.
- Feature→value map is complete.
- Minimal quick-reference loop is present.