---
name: memoreal-sync-code-full
description: Force a full deep code resync, re-encoding every file.
argument-hint: "[--lang rust,ts]"
allowed-tools: Bash
context: fork
---

Force a full deep code resync of the current working directory's project into Memoreal, re-encoding every file regardless of whether it changed since the last sync.

This is the deep/force counterpart to `/memoreal-sync-code`: instead of incrementally re-encoding only files whose content changed since the last sync, it rescans and re-encodes the whole project, then writes a fresh `.memoreal/sync-state.json` marker reflecting this run.

Determine the project path from the current working directory. Read `MEMOREAL_API_URL` / `MEMORIA_API_URL` and `MEMOREAL_API_KEY` / `MEMORIA_API_KEY` from `$HOME/.memoreal/config.env` or `$HOME/.memoria/config.env` (without sourcing) and run against the Memoreal Cloud API (`https://memoreal.kolivri.com`):

```bash
CFG_FILE=""
for f in "$HOME/.memoreal/config.env" "$HOME/.memoria/config.env"; do
  if [ -f "$f" ]; then CFG_FILE="$f"; break; fi
done
API_URL=$(grep -E '^(MEMOREAL_API_URL|MEMORIA_API_URL)=' "$CFG_FILE" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '"'\'' ')
API_KEY=$(grep -E '^(MEMOREAL_API_KEY|MEMORIA_API_KEY|MEMOREAL_KEY|MEMORIA_KEY)=' "$CFG_FILE" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '"'\'' ')
API_URL="${MEMOREAL_API_URL:-${MEMORIA_API_URL:-${API_URL:-https://memoria.kolivri.com}}}"
API_KEY="${MEMOREAL_API_KEY:-${MEMORIA_API_KEY:-${MEMOREAL_KEY:-${MEMORIA_KEY:-$API_KEY}}}}"
SYNC_BIN="$HOME/.memoreal/bin/memoreal-sync"
if [ ! -x "$SYNC_BIN" ]; then
  SYNC_BIN="${MEMOREAL_SYNC_BIN:-${MEMORIA_SYNC_BIN:-$HOME/.memoria/bin/memoria-sync}}"
fi
if [ -x "$SYNC_BIN" ]; then
  "$SYNC_BIN" code \
    --path "$CWD" \
    --api-url "$API_URL" \
    ${API_KEY:+--api-key "$API_KEY"} \
    --force-deep \
    $ARGUMENTS
fi
```

If `~/.memoreal/bin/memoreal-sync` (or `~/.memoria/bin/memoria-sync`) is not installed locally, index the current repository directly into Memoreal Cloud using the `batch_encode` MCP tool under namespace `$($HOME/.memoreal/bin/memoreal-ns 2>/dev/null || $HOME/.memoria/bin/memoria-ns)` (encoding key modules, exported functions/types/classes, and architecture summaries with `[["file", "<relative_path>"], ["category", "code"]]`).

After the resync, report: files indexed, memories created, project name, namespace.
