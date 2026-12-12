Today: 2026-12-12

## Pre-Design Checkpoint

1. Fields queried: src/server.mjs#forwardCloudRpc (line 216), src/server.mjs#callTool (line 330), bin/memoreal-ns.mjs#deriveNamespaceCrossOs (line 8), bin/memoreal-ns.mjs#resolveClientVersion (line 47) — all verified existing via direct file read.
2. Functions referenced: forwardCloudRpc (src/server.mjs:216) performs HTTP POST with Bearer auth and exponential retry; callTool (src/server.mjs:330) dispatches MCP tool calls including encode_memory; deriveNamespaceCrossOs (bin/memoreal-ns.mjs:8) derives namespace from path; resolveClientVersion (bin/memoreal-ns.mjs:47) reads package.json version.
3. File references: src/server.mjs#forwardCloudRpc (lines 216-312), bin/memoreal-ns.mjs#deriveNamespaceCrossOs (line 8), install.sh (lines 394-441 installs binaries), skills/memoreal-sync-code/SKILL.md (line 24 references ~/.memoreal/bin/memoreal-sync).
4. Complete lifecycle traced: memoreal-sync-code command → memoreal-sync binary (bin/memoreal-sync.mjs) → scans directory → extracts symbols → encode_memory RPC via forwardCloudRpc pattern → Memoreal Cloud.
5. Callers checked: callTool (src/server.mjs:431,453) forwards CODE_INTEL_TOOLS to Cloud via forwardCloudRpc; install.sh (lines 394-417) copies binaries but omits memoreal-sync.mjs; SKILL.md (line 24) references missing binary.

## Questions & Answers

- Q: What language? A: Node.js (.mjs), matching existing bin/*.mjs files.
- Q: What version? A: 1.1.3, consistent with bin/memoreal-ns.mjs fallback (line 56).

### Problem Solver Decision Record

- Broken Assumption & Escape Altitude: /memoreal-sync-code references ~/.memoreal/bin/memoreal-sync binary which doesn't exist. Install.sh copies memoreal-ns.mjs and memoreal-connect-helper.mjs but omits memoreal-sync.mjs. Escape: create bin/memoreal-sync.mjs pure Node.js CLI, add to install.sh copy list, bump version to 1.1.3.
- Concept-Tree Occam Prune: Rejected Rust (needs toolchain, cross-compile), Python (not in codebase, needs interpreter), p-retry npm package (zero new deps rule). Chose pure Node.js .mjs with built-in fetch and setTimeout.
- Unified Concept Set (Speed & Reliability): Single memoreal-sync binary scanning directories, extracting symbols via regex (same pattern as bootstrap.mjs code intel), encoding to Memoreal Cloud via encode_memory RPC with exponential backoff retry (reuses forwardCloudRpc pattern from src/server.mjs:216). K→1 collapse: one binary, one command, one RPC method.
- Rejected Epicycle & Solution Occam Delta: Rejected multi-binary architecture (memoreal-sync + memoria-sync + separate install scripts). Δ = 1 new binary file (bin/memoreal-sync.mjs), 1 contract file (bin/memoreal-sync-contract.mjs), 1 edit (install.sh copy list), 1 version bump, 3 test files. No new npm dependencies, no DB migrations.
- Chosen Mechanism: Pure Node.js .mjs CLI with fs.walkDir, regex symbol extraction, fetch-based encode_memory RPC, exponential backoff retry (MAX_RETRIES=4, BACKOFF_BASE_MS=250 matching src/server.mjs lines 50-51).
- Codebase Consolidation: Reuses forwardCloudRpc retry pattern (src/server.mjs:216-312), deriveNamespaceCrossOs (bin/memoreal-ns.mjs:8), CODE_FILE_EXTENSIONS (bin/memoreal-ns.mjs:609), install.sh binary copy pattern (lines 394-417).
- Verification Proof Contract: `node bin/memoreal-sync.mjs code --path <dir> --api-url <mock> --api-key <key>` encodes files; `npm test` passes all tests including new unit and E2E tests.

## Workstream Manifest
```json
{
  "prdId": "017-memoreal-sync-binary",
  "worktreePath": ".worktrees/feat-memoreal-sync",
  "openQuestions": 0,
  "integrationVerifyCmd": "npm test",
  "workstreams": [
    {
      "id": "WS-0",
      "wave": 0,
      "layer": "architecture_base",
      "title": "Create memoreal-sync binary skeleton with CLI parsing, file walker, and symbol extractor",
      "description": "Create bin/memoreal-sync.mjs: CLI argument parsing (code, --path, --api-url, --api-key, --depth, --lang), directory walking with skip dirs, regex symbol extraction for functions/classes/interfaces/types/enums/methods, and unit tests.",
      "instructions": "1. In `bin/memoreal-sync.mjs` (L1-L200): create a pure Node.js .mjs CLI with shebang `#!/usr/bin/env node`. Implement `main()` that parses `process.argv`: subcommand `code`, flags `--path <dir>`, `--api-url <url>`, `--api-key <key>`, `--depth shallow|deep|full`, `--lang <comma-separated>`. Implement `walkDir(dir)` using `fs.readdirSync` with `{ withFileTypes: true }`, skipping `node_modules`, `.git`, `target`, `build`, `dist`, `out`, `.next`, `vendor`, `__pycache__`, `.venv`, `.idea`, `.vscode`, `.gradle`, `cmake-build`, `_build`, `deps`, `priv`, `ebin`, and dotfiles. Implement `isCodeFile(filePath)` checking extensions `.rs`, `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.go`, `.py`, `.java`, `.kt`, `.kts`, `.c`, `.h`, `.cc`, `.cpp`, `.hpp`, `.cxx`, `.hxx`, `.cs`, `.rb`, `.php`, `.swift`, `.scala`, `.sh`, `.bash`, `.zsh`, `.sql`, `.proto`, `.toml`, `.yaml`, `.yml`, `.json`, `.xml`, `.html`, `.css`, `.scss`, `.less`, `.md`, `.mdx`. Implement `extractSymbols(code)` using regex for `function`, `const/let/var ... =>`, `class`, `interface`, `type`, `enum`, and method declarations. Print progress: `Scanning <absPath> for source files...`, `Found N source files`, `Indexing complete: Files scanned: N, Files encoded: M, Failed: F, API URL: <url>`. Exit code 1 on missing --path or non-directory path.\\n2. In `test/memoreal-sync-unit.test.mjs` (L1-L100): import `node:test` and `node:assert/strict`. Test `walkDir` returns code files only and skips excluded dirs. Test `isCodeFile` returns true for `.ts`/`.rs`/`.py` and false for `.png`/`.jpg`/`.exe`. Test `extractSymbols` finds functions, classes, interfaces in sample code. Test CLI exits 1 with no --path. Test CLI prints `Found N source files` for a temp dir with code files.",
      "atomicChanges": [
        "bin/memoreal-sync.mjs: create pure Node.js .mjs CLI with shebang, `main()` parsing `code` subcommand and `--path`, `--api-url`, `--api-key`, `--depth`, `--lang` flags.",
        "bin/memoreal-sync.mjs: implement `walkDir(dir)` with `fs.readdirSync({ withFileTypes: true })`, skipping `node_modules`, `.git`, `target`, `build`, `dist`, `out`, `.next`, `vendor`, `__pycache__`, `.venv`, `.idea`, `.vscode`, `.gradle`, `cmake-build`, `_build`, `deps`, `priv`, `ebin`, and dotfile directories.",
        "bin/memoreal-sync.mjs: implement `isCodeFile(filePath)` matching code extensions `.rs`, `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.go`, `.py`, `.java`, `.kt`, `.kts`, `.c`, `.h`, `.cc`, `.cpp`, `.hpp`, `.cxx`, `.hxx`, `.cs`, `.rb`, `.php`, `.swift`, `.scala`, `.sh`, `.bash`, `.zsh`, `.sql`, `.proto`, `.toml`, `.yaml`, `.yml`, `.json`, `.xml`, `.html`, `.css`, `.scss`, `.less`, `.md`, `.mdx`.",
        "bin/memoreal-sync.mjs: implement `extractSymbols(code)` with regex for `function`, arrow `const/let/var ... =>`, `class`, `interface`, `type`, `enum`, and method declarations, returning `{ kind, name, line }` entries.",
        "test/memoreal-sync-unit.test.mjs: add unit tests for `walkDir`, `isCodeFile`, `extractSymbols`, and CLI argument validation using `node:test` and `node:assert/strict`."
      ],
      "ownedFiles": ["bin/memoreal-sync.mjs", "test/memoreal-sync-unit.test.mjs"],
      "readOnlyContext": ["bin/memoreal-ns.mjs#deriveNamespaceCrossOs (L8)", "bin/memoreal-ns.mjs#CODE_FILE_EXTENSIONS (L609)"],
      "verifyCmd": "node --test test/memoreal-sync-unit.test.mjs"
    },
    {
      "id": "WS-0b",
      "wave": 0,
      "layer": "interfaces_first",
      "title": "Define memory payload contract and CLI interface schema",
      "description": "Create bin/memoreal-sync-contract.mjs exporting the memory payload shape {content, type, salience, context} and CLI argument schema, with unit tests validating the contract.",
      "instructions": "1. In `bin/memoreal-sync-contract.mjs` (L1-L60): create a pure Node.js .mjs module exporting `MEMORY_PAYLOAD_SCHEMA` (object with required `content: string`, `type: string`, `salience: number`, `context: array`), `CLI_ARG_SCHEMA` (object defining `--path`, `--api-url`, `--api-key`, `--depth`, `--lang` with types and defaults), and `buildMemoryPayload(relPath, code, projectName)` function returning `{ content: 'File: <relPath>\\n<code>', type: 'semantic', salience: 0.6, context: [['file', relPath], ['category', 'code'], ['project', projectName]] }`.\\n2. In `test/memoreal-sync-contract.test.mjs` (L1-L60): import `node:test` and `node:assert/strict`. Test `buildMemoryPayload` returns correct shape with required fields. Test `MEMORY_PAYLOAD_SCHEMA` has required `content`, `type`, `salience`, `context`. Test `CLI_ARG_SCHEMA` has `--path` as required string. Test default `salience` is 0.6 and default `type` is 'semantic'.",
      "atomicChanges": [
        "bin/memoreal-sync-contract.mjs: create module exporting `MEMORY_PAYLOAD_SCHEMA`, `CLI_ARG_SCHEMA`, and `buildMemoryPayload(relPath, code, projectName)` function.",
        "test/memoreal-sync-contract.test.mjs: add unit tests validating memory payload shape, schema fields, and default values using `node:test` and `node:assert/strict`."
      ],
      "ownedFiles": ["bin/memoreal-sync-contract.mjs", "test/memoreal-sync-contract.test.mjs"],
      "readOnlyContext": ["prd/017-memoreal-sync-binary.md#Problem Solver Decision Record"],
      "verifyCmd": "node --test test/memoreal-sync-contract.test.mjs"
    },
    {
      "id": "WS-1",
      "wave": 1,
      "layer": "providers_parallel",
      "dependsOn": ["WS-0", "WS-0b"],
      "title": "Add Memoreal Cloud encode_memory RPC client with exponential backoff retry",
      "description": "Add `encodeMemory(memory)` function to bin/memoreal-sync.mjs that POSTs JSON-RPC 2.0 `tools/call` with `encode_memory` to MEMOREAL_API_URL/v1/mcp with Bearer auth, exponential backoff retry (MAX_RETRIES=4, BACKOFF_BASE_MS=250), and integrate into `main()` loop to encode each file's symbols.",
      "instructions": "1. In `bin/memoreal-sync.mjs` (L1-L200): add `encodeMemory(memory)` function that constructs JSON-RPC 2.0 body `{ jsonrpc: '2.0', id: 'mem_<Date.now()>', method: 'tools/call', params: { name: 'encode_memory', arguments: memory } }`, POSTs to `<apiUrl>/v1/mcp` with headers `content-type: application/json`, `accept: application/json`, and `authorization: Bearer <apiKey>` when key is present, uses `AbortSignal.timeout(15000)`, retries on transient errors (408, 429, 500, 502, 503, 504) with `sleepMs(BASE_MS * 2 ** attempt)`, returns `{ success, error }`.\\n2. In `bin/memoreal-sync.mjs` (L1-L200): integrate `encodeMemory` into the `main()` file loop — for each file with symbols, read file content, build memory object using `buildMemoryPayload(relPath, code, projectName)` from `./memoreal-sync-contract.mjs`, call `encodeMemory`, increment `encoded`/`failed` counters, log failures to stderr.\\n3. In `test/memoreal-sync-encode.test.mjs` (L1-L100): add unit tests using `node:http` mock server (like test/memoria-mcp.test.mjs lines 89-222) that verify `encodeMemory` sends correct JSON-RPC body, retries on 5xx, succeeds on 200, and handles 401 without retry.",
      "atomicChanges": [
        "bin/memoreal-sync.mjs: add `encodeMemory(memory)` function POSTing JSON-RPC 2.0 `tools/call` with `encode_memory` to `<apiUrl>/v1/mcp` with Bearer auth header and `AbortSignal.timeout(15000)`.",
        "bin/memoreal-sync.mjs: implement exponential backoff retry (MAX_RETRIES=4, BACKOFF_BASE_MS=250) on transient statuses 408/429/500/502/503/504 using `sleepMs(BASE_MS * 2 ** attempt)`.",
        "bin/memoreal-sync.mjs: integrate `encodeMemory` into `main()` file loop — build memory object with `content`, `type: 'semantic'`, `salience: 0.6`, `context: [['file', relPath], ['category', 'code'], ['project', basename]]`, increment encoded/failed counters.",
        "test/memoreal-sync-encode.test.mjs: add unit tests with `node:http` mock server verifying correct JSON-RPC body, retry on 5xx, success on 200, 401 not retried."
      ],
      "ownedFiles": ["bin/memoreal-sync.mjs", "test/memoreal-sync-encode.test.mjs"],
      "readOnlyContext": ["src/server.mjs#forwardCloudRpc (L216-L312)", "bin/memoreal-sync-contract.mjs#buildMemoryPayload"],
      "verifyCmd": "node --test test/memoreal-sync-encode.test.mjs"
    },
    {
      "id": "WS-2",
      "wave": 2,
      "layer": "consumers_after",
      "dependsOn": ["WS-0", "WS-0b", "WS-1"],
      "title": "End-to-end flow test and install.sh integration",
      "description": "Add test/e2e/memoreal-sync.e2e.test.mjs running full binary against mock cloud server, and update install.sh to copy bin/memoreal-sync.mjs to ~/.memoreal/bin and ~/.config/opencode/bin.",
      "instructions": "1. In `test/e2e/memoreal-sync.e2e.test.mjs` (L1-L100): create end-to-end test using `node:http` mock server (like test/memoria-mcp.test.mjs pattern), spawn `bin/memoreal-sync.mjs code --path <temp-dir-with-code> --api-url <mock-url> --api-key <key>`, assert stdout contains `Found N source files` and `Indexing complete`, assert mock server received `tools/call` with `encode_memory` for each file.\\n2. In `install.sh` (L394-L406): add copy of `bin/memoreal-sync.mjs` to `$BIN_DIR/memoreal-sync.mjs` following the existing pattern for `memoreal-ns.mjs` (lines 403-406), with `chmod +x`.\\n3. In `install.sh` (L434-L437): add copy of `bin/memoreal-sync.mjs` to `$OPENCODE_DIR/bin/memoreal-sync.mjs` following the existing pattern for `memoreal-ns.mjs` (lines 434-437), with `chmod +x`.",
      "atomicChanges": [
        "test/e2e/memoreal-sync.e2e.test.mjs: add end-to-end test spawning `bin/memoreal-sync.mjs code --path <dir> --api-url <mock> --api-key <key>` against `node:http` mock server, asserting `Found N source files` and `Indexing complete` in stdout and `encode_memory` RPC calls received.",
        "install.sh: add `cp \"$SCRIPT_DIR/bin/memoreal-sync.mjs\" \"$BIN_DIR/memoreal-sync.mjs\"` and `chmod +x` following the memoreal-ns.mjs copy pattern (lines 403-406).",
        "install.sh: add `cp \"$SCRIPT_DIR/bin/memoreal-sync.mjs\" \"$OPENCODE_DIR/bin/memoreal-sync.mjs\"` and `chmod +x` following the memoreal-ns.mjs copy pattern (lines 434-437)."
      ],
      "ownedFiles": ["test/e2e/memoreal-sync.e2e.test.mjs", "install.sh"],
      "readOnlyContext": ["bin/memoreal-sync.mjs", "install.sh#memoreal-ns.mjs copy pattern (L403-L406, L434-L437)"],
      "verifyCmd": "node --test test/e2e/memoreal-sync.e2e.test.mjs"
    },
    {
      "id": "WS-3",
      "wave": 3,
      "layer": "consumers_after",
      "dependsOn": ["WS-0", "WS-0b", "WS-1", "WS-2"],
      "title": "Fix null --api-url crash in encodeMemory default URL",
      "description": "Fix TypeError: null.endsWith when `--api-url` is omitted by defaulting `memorealApiUrl` to `https://memoreal.kolivri.com/v1/mcp` and only overriding in `configureMemorealCloud` when an explicit `--api-url` is provided. Add unit test covering no `--api-url` path and E2E flow test.",
      "instructions": "1. In `bin/memoreal-sync.mjs` (L35-L41): change `let memorealApiUrl = null` to `const DEFAULT_API_URL = 'https://memoreal.kolivri.com/v1/mcp'` followed by `let memorealApiUrl = DEFAULT_API_URL`. In `configureMemorealCloud(apiUrl, apiKey)` (L38-41), only override the URL when provided: `if (apiUrl) memorealApiUrl = apiUrl;`.\\n2. In `test/memoreal-sync-encode.test.mjs` (L101-L110): add a unit test that calls `encodeMemory` with no apiUrl and asserts it does not throw `TypeError` and uses `https://memoreal.kolivri.com/v1/mcp` as the endpoint.\\n3. In `test/e2e/memoreal-sync-no-api-url.e2e.test.mjs` (L1-L60): create end-to-end test spawning `bin/memoreal-sync.mjs code --path <temp-dir-with-code>` WITHOUT `--api-url` against a `node:http` mock server listening on the default cloud URL path, asserting stdout contains `Found N source files` and `Indexing complete`, and that the mock server received `tools/call` → `encode_memory` RPCs.",
      "atomicChanges": [
        "bin/memoreal-sync.mjs: default `memorealApiUrl` to `https://memoreal.kolivri.com/v1/mcp` instead of `null`, and only override in `configureMemorealCloud` when `apiUrl` is truthy.",
        "test/memoreal-sync-encode.test.mjs: add unit test asserting `encodeMemory` does not crash with `TypeError` when `--api-url` is omitted (uses default cloud URL).",
        "test/e2e/memoreal-sync-no-api-url.e2e.test.mjs: add end-to-end test spawning `bin/memoreal-sync.mjs code --path <dir>` without `--api-url`, asserting the binary runs against the default cloud URL and receives `encode_memory` RPC calls."
      ],
      "ownedFiles": ["bin/memoreal-sync.mjs", "test/memoreal-sync-encode.test.mjs", "test/e2e/memoreal-sync-no-api-url.e2e.test.mjs"],
      "readOnlyContext": ["bin/memoreal-sync.mjs#configureMemorealCloud (L38-L41)", "bin/memoreal-sync.mjs#encodeMemory (L142-L146)"],
      "verifyCmd": "node --test test/e2e/memoreal-sync-no-api-url.e2e.test.mjs"
    }
  ]
}
```

## Verification Criteria

- `memoreal-sync code --path <dir>` scans directory, encodes symbols to Memoreal Cloud.
- `npm test` passes all tests including new unit and E2E tests.
- `npm publish --access public` publishes v1.1.3 successfully.