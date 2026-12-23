import { describe, test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawn as realSpawn } from "node:child_process"
import { fileURLToPath } from "node:url"

import { spawnFileSyncForHook } from "../bin/memoreal-hook.mjs"
import { isValidHookPayload } from "../bin/memoreal-sync-contract.mjs"
import { MemorealHooksPlugin, spawnFileSyncAfterEdit, spawnFullSyncIfNoMarker } from "../opencode/memoreal-hooks.js"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const HOOK_SCRIPT = path.join(repoRoot, "bin", "memoreal-hook.mjs")
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const FAKE_SYNC_SCRIPT = [
  'import fs from "node:fs"',
  "const log = process.env.MEMOREAL_SYNC_LOG",
  "if (log) {",
  '  fs.appendFileSync(log, JSON.stringify(process.argv.slice(2)) + "\\n")',
  "}",
  "",
].join("\n")

function makeFakeSpawn(impl) {
  const calls = []
  const fakeSpawn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts })
    if (impl) return impl(cmd, args, opts)
    return { on: () => {}, unref: () => {} }
  }
  return { fakeSpawn, calls }
}

function makeRecordingChild() {
  const events = []
  let unrefCalled = false
  const child = {
    on: (ev) => {
      events.push(ev)
    },
    unref: () => {
      unrefCalled = true
    },
  }
  return { child, events, isUnrefCalled: () => unrefCalled }
}

function assertSyncSpawnCall(call, expectedFile, expectedBaseDir) {
  assert.equal(call.cmd, process.execPath)
  const script = String(call.args[0]).replace(/\\/g, "/")
  assert.ok(script.endsWith(".memoreal/bin/memoreal-sync.mjs"), `unexpected sync script path: ${call.args[0]}`)
  assert.equal(call.args[1], "file")
  assert.equal(call.args[2], expectedFile)
  assert.equal(call.args[3], "--path")
  assert.equal(call.args[4], expectedBaseDir)
  assert.equal(call.opts.detached, true)
  assert.equal(call.opts.stdio, "ignore")
}

function makeTmpHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-hook-home-"))
  fs.mkdirSync(path.join(home, ".memoreal", "bin"), { recursive: true })
  fs.writeFileSync(path.join(home, ".memoreal", "bin", "memoreal-sync.mjs"), FAKE_SYNC_SCRIPT)
  return home
}

function makeTmpProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-hook-proj-"))
}

function runHookSubprocess({ args, stdin, rawStdin, cwd, home }) {
  return new Promise((resolve, reject) => {
    const child = realSpawn(process.execPath, [HOOK_SCRIPT, ...args], {
      cwd,
      env: {
        ...process.env,
        MEMOREAL_HOME: home,
        MEMOREAL_SYNC_LOG: path.join(home, "sync-log.jsonl"),
        MEMOREAL_API_KEY: "memoreal-test-key-0001",
        MEMORIA_API_KEY: "memoreal-test-key-0001",
        MEMOREAL_FORCE_UNREGISTERED: "",
        MEMORIA_FORCE_UNREGISTERED: "",
      },
    })
    let stdout = ""
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk)
    })
    child.on("error", reject)
    child.on("close", (code) => resolve({ code, stdout }))
    if (rawStdin !== undefined) child.stdin.end(rawStdin)
    else if (stdin !== undefined) child.stdin.end(JSON.stringify(stdin))
    else child.stdin.end()
  })
}

async function readLogWhenReady(home, timeoutMs = 5000) {
  const logFile = path.join(home, "sync-log.jsonl")
  const start = Date.now()
  for (;;) {
    try {
      const lines = fs
        .readFileSync(logFile, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
      if (lines.length > 0) return lines
    } catch {}
    if (Date.now() - start > timeoutMs) throw new Error(`sync log never appeared: ${logFile}`)
    await sleep(50)
  }
}

describe("bin/memoreal-hook.mjs spawnFileSyncForHook", () => {
  test("spawns memoreal-sync.mjs file --path with the edited file for an Edit payload", () => {
    const { fakeSpawn, calls } = makeFakeSpawn()
    assert.equal(spawnFileSyncForHook("Edit", "/repo/src/edited.ts", "/repo", fakeSpawn), true)
    assert.equal(calls.length, 1)
    assertSyncSpawnCall(calls[0], "/repo/src/edited.ts", "/repo")
  })

  test("fires for Write and MultiEdit tools too", () => {
    const { fakeSpawn, calls } = makeFakeSpawn()
    assert.equal(spawnFileSyncForHook("Write", "/repo/a.ts", "/repo", fakeSpawn), true)
    assert.equal(spawnFileSyncForHook("MultiEdit", "/repo/b.ts", "/repo", fakeSpawn), true)
    assert.equal(calls.length, 2)
    assertSyncSpawnCall(calls[0], "/repo/a.ts", "/repo")
    assertSyncSpawnCall(calls[1], "/repo/b.ts", "/repo")
  })

  test("attaches a no-op error handler and unrefs the detached child", () => {
    const rec = makeRecordingChild()
    const { fakeSpawn, calls } = makeFakeSpawn(() => rec.child)
    assert.equal(spawnFileSyncForHook("Edit", "/repo/a.ts", "/repo", fakeSpawn), true)
    assert.equal(calls.length, 1)
    assert.ok(rec.events.includes("error"), "error handler must be attached")
    assert.equal(rec.isUnrefCalled(), true)
  })

  test("does not spawn for tools outside Edit/Write/MultiEdit", () => {
    const { fakeSpawn, calls } = makeFakeSpawn()
    for (const tool of ["Read", "Bash", "TaskCreate", "Grep", "", undefined]) {
      assert.equal(spawnFileSyncForHook(tool, "/repo/a.ts", "/repo", fakeSpawn), false)
    }
    assert.equal(calls.length, 0)
  })

  test("does not spawn when the file path is missing", () => {
    const { fakeSpawn, calls } = makeFakeSpawn()
    assert.equal(spawnFileSyncForHook("Edit", "", "/repo", fakeSpawn), false)
    assert.equal(spawnFileSyncForHook("Edit", undefined, "/repo", fakeSpawn), false)
    assert.equal(calls.length, 0)
  })

  test("defaults the base dir to process.cwd()", () => {
    const { fakeSpawn, calls } = makeFakeSpawn()
    assert.equal(spawnFileSyncForHook("Edit", "/repo/a.ts", "", fakeSpawn), true)
    assert.equal(calls[0].args[4], process.cwd())
  })

  test("swallows spawn failures and returns false", () => {
    const { fakeSpawn } = makeFakeSpawn(() => {
      throw new Error("spawn boom")
    })
    assert.doesNotThrow(() => spawnFileSyncForHook("Edit", "/repo/a.ts", "/repo", fakeSpawn))
    assert.equal(spawnFileSyncForHook("Edit", "/repo/a.ts", "/repo", fakeSpawn), false)
  })
})

describe("isValidHookPayload gating", () => {
  test("accepts Edit/Write/MultiEdit payloads with absolute file paths", () => {
    assert.equal(isValidHookPayload({ tool_name: "Edit", file_path: "/repo/a.ts" }), true)
    assert.equal(isValidHookPayload({ tool_name: "Write", file_path: "/repo/b.md" }), true)
    assert.equal(isValidHookPayload({ tool_name: "MultiEdit", file_path: "/repo/c.js" }), true)
  })

  test("rejects unknown tools, relative paths, and malformed payloads", () => {
    assert.equal(isValidHookPayload({ tool_name: "Bash", file_path: "/repo/a.sh" }), false)
    assert.equal(isValidHookPayload({ tool_name: "Read", file_path: "/repo/a.ts" }), false)
    assert.equal(isValidHookPayload({ tool_name: "Edit", file_path: "src/a.ts" }), false)
    assert.equal(isValidHookPayload({ tool_name: "Edit", file_path: "" }), false)
    assert.equal(isValidHookPayload({ tool_name: "Edit" }), false)
    assert.equal(isValidHookPayload(null), false)
    assert.equal(isValidHookPayload("Edit"), false)
  })

  test("gates the post-tool-use spawn on the payload contract", () => {
    const { fakeSpawn, calls } = makeFakeSpawn()
    const valid = { tool_name: "Edit", file_path: "/repo/a.ts" }
    if (isValidHookPayload(valid)) spawnFileSyncForHook(valid.tool_name, valid.file_path, "/repo", fakeSpawn)
    const invalid = { tool_name: "Edit", file_path: "relative/a.ts" }
    if (isValidHookPayload(invalid)) spawnFileSyncForHook(invalid.tool_name, invalid.file_path, "/repo", fakeSpawn)
    assert.equal(calls.length, 1)
  })
})

describe("opencode memoreal-hooks.js spawnFileSyncAfterEdit", () => {
  test("spawns sync for the edit tool with the path arg", () => {
    const { fakeSpawn, calls } = makeFakeSpawn()
    assert.equal(spawnFileSyncAfterEdit("edit", { path: "/repo/x.ts" }, "/repo", fakeSpawn), true)
    assert.equal(calls.length, 1)
    assertSyncSpawnCall(calls[0], "/repo/x.ts", "/repo")
  })

  test("resolves files from file_path and filePath keys for write and multiedit", () => {
    const { fakeSpawn, calls } = makeFakeSpawn()
    assert.equal(spawnFileSyncAfterEdit("write", { file_path: "/repo/a.ts" }, "/repo", fakeSpawn), true)
    assert.equal(spawnFileSyncAfterEdit("multiedit", { filePath: "/repo/b.ts" }, "/repo", fakeSpawn), true)
    assert.equal(calls.length, 2)
    assertSyncSpawnCall(calls[0], "/repo/a.ts", "/repo")
    assertSyncSpawnCall(calls[1], "/repo/b.ts", "/repo")
  })

  test("ignores non-edit tools", () => {
    const { fakeSpawn, calls } = makeFakeSpawn()
    for (const tool of ["read", "todowrite", "grep", "bash", "", undefined]) {
      assert.equal(spawnFileSyncAfterEdit(tool, { path: "/repo/x.ts" }, "/repo", fakeSpawn), false)
    }
    assert.equal(calls.length, 0)
  })

  test("ignores empty file paths", () => {
    const { fakeSpawn, calls } = makeFakeSpawn()
    assert.equal(spawnFileSyncAfterEdit("edit", {}, "/repo", fakeSpawn), false)
    assert.equal(calls.length, 0)
  })

  test("does not spawn sync for skip-list files such as .env and lockfiles", () => {
    const { fakeSpawn, calls } = makeFakeSpawn()
    assert.equal(spawnFileSyncAfterEdit("edit", { path: "/repo/.env" }, "/repo", fakeSpawn), false)
    assert.equal(spawnFileSyncAfterEdit("write", { path: "/repo/package-lock.json" }, "/repo", fakeSpawn), false)
    assert.equal(calls.length, 0)
  })

  test("falls back to process.cwd() when the project directory is missing", () => {
    const { fakeSpawn, calls } = makeFakeSpawn()
    assert.equal(spawnFileSyncAfterEdit("edit", { path: "/repo/x.ts" }, undefined, fakeSpawn), true)
    assert.equal(calls[0].args[4], process.cwd())
  })

  test("swallows spawn failures and returns false", () => {
    const { fakeSpawn } = makeFakeSpawn(() => {
      throw new Error("spawn boom")
    })
    assert.doesNotThrow(() => spawnFileSyncAfterEdit("edit", { path: "/repo/x.ts" }, "/repo", fakeSpawn))
    assert.equal(spawnFileSyncAfterEdit("edit", { path: "/repo/x.ts" }, "/repo", fakeSpawn), false)
  })
})

describe("opencode memoreal-hooks.js spawnFullSyncIfNoMarker", () => {
  const expectedHome = () => process.env.MEMOREAL_HOME || process.env.HOME || process.env.USERPROFILE || os.homedir()
  const expectedSyncScript = () => path.join(expectedHome(), ".memoreal", "bin", "memoreal-sync.mjs")

  test("spawns memoreal-sync.mjs code --path with the argv credentials when the marker is absent", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-fullsync-"))
    const { fakeSpawn, calls } = makeFakeSpawn()
    const existsFn = (p) => p.endsWith("memoreal-sync.mjs")
    const cfg = { apiKey: "k", localOnly: false, apiUrl: "https://example.test" }
    assert.equal(spawnFullSyncIfNoMarker(dir, cfg, fakeSpawn, existsFn), true)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].cmd, process.execPath)
    assert.deepEqual(
      calls[0].args,
      [expectedSyncScript(), "code", "--path", dir, "--api-url", "https://example.test", "--api-key", "k"],
      "the sync code path authenticates only from argv, so --api-url/--api-key must ride the spawn"
    )
    assert.deepEqual(calls[0].opts, { detached: true, stdio: "ignore" })
  })

  test("does not spawn when the sync-state marker already exists", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-fullsync-"))
    const { fakeSpawn, calls } = makeFakeSpawn()
    const existsFn = (p) => (p.endsWith("sync-state.json") ? true : p.endsWith("memoreal-sync.mjs"))
    const cfg = { apiKey: "k", localOnly: false, apiUrl: "https://example.test" }
    assert.equal(spawnFullSyncIfNoMarker(dir, cfg, fakeSpawn, existsFn), false)
    assert.equal(calls.length, 0)
  })

  test("does not spawn without credentials unless local-only", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-fullsync-"))
    const { fakeSpawn, calls } = makeFakeSpawn()
    const existsFn = (p) => p.endsWith("memoreal-sync.mjs")
    assert.equal(spawnFullSyncIfNoMarker(dir, { apiKey: "", localOnly: false }, fakeSpawn, existsFn), false)
    assert.equal(calls.length, 0)

    const localDir = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-fullsync-"))
    assert.equal(spawnFullSyncIfNoMarker(localDir, { apiKey: "", localOnly: true }, fakeSpawn, existsFn), true)
    assert.equal(calls.length, 1)
  })

  test("fires at most once per directory and a failed spawn does not poison the guard", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-fullsync-"))
    const { fakeSpawn, calls } = makeFakeSpawn()
    const existsFn = (p) => p.endsWith("memoreal-sync.mjs")
    const cfg = { apiKey: "k", localOnly: false, apiUrl: "https://example.test" }
    assert.equal(spawnFullSyncIfNoMarker(dir, cfg, fakeSpawn, existsFn), true)
    assert.equal(spawnFullSyncIfNoMarker(dir, cfg, fakeSpawn, existsFn), false)
    assert.equal(calls.length, 1)

    const flakyDir = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-fullsync-"))
    let firstAttempt = true
    const flakySpawn = () => {
      if (firstAttempt) {
        firstAttempt = false
        throw new Error("spawn boom")
      }
      return { on: () => {}, unref: () => {} }
    }
    assert.equal(spawnFullSyncIfNoMarker(flakyDir, cfg, flakySpawn, existsFn), false)
    assert.equal(spawnFullSyncIfNoMarker(flakyDir, cfg, flakySpawn, existsFn), true)
  })
})

describe("MemorealHooksPlugin tool.execute.after wiring", () => {
  test("fires the single-file sync spawn for edit calls without altering the reminder flow", async () => {
    const home = makeTmpHome()
    const project = makeTmpProject()
    const editedFile = path.join(project, "edited.ts")
    fs.writeFileSync(editedFile, "export const edited = true\n")
    const prev = {
      MEMOREAL_HOME: process.env.MEMOREAL_HOME,
      MEMOREAL_SYNC_LOG: process.env.MEMOREAL_SYNC_LOG,
      MEMOREAL_FORCE_UNREGISTERED: process.env.MEMOREAL_FORCE_UNREGISTERED,
      MEMORIA_FORCE_UNREGISTERED: process.env.MEMORIA_FORCE_UNREGISTERED,
    }
    process.env.MEMOREAL_HOME = home
    process.env.MEMOREAL_SYNC_LOG = path.join(home, "sync-log.jsonl")
    process.env.MEMOREAL_FORCE_UNREGISTERED = "1"
    process.env.MEMORIA_FORCE_UNREGISTERED = "1"
    try {
      const plugin = await MemorealHooksPlugin({ directory: project, client: {} })
      const output = { output: "tool result" }
      await plugin["tool.execute.after"](
        { tool: "edit", args: { path: editedFile }, sessionID: "sess-ws2" },
        output
      )
      const lines = await readLogWhenReady(home)
      assert.equal(lines.length, 1)
      const argv = JSON.parse(lines[0])
      assert.equal(argv[0], "file")
      assert.equal(argv[1], editedFile)
      assert.equal(argv[2], "--path")
      assert.equal(argv[3], project)
      assert.equal(output.output, "tool result")
    } finally {
      for (const [key, value] of Object.entries(prev)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})

describe("bin/memoreal-hook.mjs runHook PostToolUse subprocess", () => {
  test("post-tool-use event spawns sync with the correct file path for an Edit payload and exits 0", async () => {
    const home = makeTmpHome()
    const project = makeTmpProject()
    const editedFile = path.join(project, "edited.ts")
    fs.writeFileSync(editedFile, "export const edited = true\n")
    const res = await runHookSubprocess({
      args: ["post-tool-use"],
      stdin: { tool_name: "Edit", tool_input: { file_path: editedFile } },
      cwd: project,
      home,
    })
    assert.equal(res.code, 0)
    const lines = await readLogWhenReady(home)
    assert.equal(lines.length, 1)
    const argv = JSON.parse(lines[0])
    assert.equal(argv[0], "file")
    assert.equal(argv[1], editedFile)
    assert.equal(argv[2], "--path")
    assert.equal(argv[3], fs.realpathSync(project))
  })

  test("Write matcher reminder still prints and the sync spawn fires, exiting 0", async () => {
    const home = makeTmpHome()
    const project = makeTmpProject()
    const writtenFile = path.join(project, "written.ts")
    fs.writeFileSync(writtenFile, "export const written = true\n")
    const res = await runHookSubprocess({
      args: ["PostToolUse", "Write"],
      stdin: { tool_name: "Write", tool_input: { file_path: writtenFile } },
      cwd: project,
      home,
    })
    assert.equal(res.code, 0)
    assert.ok(res.stdout.includes("[memoreal-encode-code]"), `expected code reminder in stdout: ${res.stdout}`)
    const lines = await readLogWhenReady(home)
    assert.equal(JSON.parse(lines[0])[1], writtenFile)
  })

  test("exits 0 for unknown tools without spawning sync", async () => {
    const home = makeTmpHome()
    const project = makeTmpProject()
    const res = await runHookSubprocess({
      args: ["post-tool-use"],
      stdin: { tool_name: "Bash", tool_input: { file_path: "/tmp/whatever.sh" } },
      cwd: project,
      home,
    })
    assert.equal(res.code, 0)
    await sleep(1000)
    assert.equal(fs.existsSync(path.join(home, "sync-log.jsonl")), false)
  })

  test("exits 0 for skip-list files (.env) without spawning sync", async () => {
    const home = makeTmpHome()
    const project = makeTmpProject()
    const envFile = path.join(project, ".env")
    fs.writeFileSync(envFile, "SECRET=1\n")
    const res = await runHookSubprocess({
      args: ["post-tool-use"],
      stdin: { tool_name: "Edit", tool_input: { file_path: envFile } },
      cwd: project,
      home,
    })
    assert.equal(res.code, 0)
    await sleep(1000)
    assert.equal(fs.existsSync(path.join(home, "sync-log.jsonl")), false)
  })

  test("exits 0 when stdin is not valid JSON", async () => {
    const home = makeTmpHome()
    const project = makeTmpProject()
    const res = await runHookSubprocess({ args: ["post-tool-use"], rawStdin: "{not json", cwd: project, home })
    assert.equal(res.code, 0)
  })

  test("exits 0 with empty stdin", async () => {
    const home = makeTmpHome()
    const project = makeTmpProject()
    const res = await runHookSubprocess({ args: ["post-tool-use"], cwd: project, home })
    assert.equal(res.code, 0)
  })
})

describe("hooks/hooks.json PostToolUse wiring", () => {
  const hooksJson = JSON.parse(fs.readFileSync(path.join(repoRoot, "hooks", "hooks.json"), "utf8"))

  test("is valid JSON with a PostToolUse array", () => {
    assert.ok(Array.isArray(hooksJson.hooks.PostToolUse))
  })

  test("existing PostToolUse entries are preserved", () => {
    const matchers = hooksJson.hooks.PostToolUse.map((entry) => entry.matcher)
    for (const matcher of ["TaskCreate", "Write", "Edit", "Read"]) {
      assert.ok(matchers.includes(matcher), `missing existing matcher: ${matcher}`)
    }
  })

  test("adds Edit|Write|MultiEdit entry invoking memoreal-hook.mjs post-tool-use", () => {
    const entry = hooksJson.hooks.PostToolUse.find((e) => e.matcher === "Edit|Write|MultiEdit")
    assert.ok(entry, "missing Edit|Write|MultiEdit PostToolUse entry")
    assert.equal(entry.hooks.length, 1)
    assert.equal(entry.hooks[0].type, "command")
    const command = entry.hooks[0].command
    assert.ok(command.includes("memoreal-hook.mjs"), `command should invoke memoreal-hook.mjs: ${command}`)
    assert.ok(command.includes("post-tool-use"), `command should pass post-tool-use: ${command}`)
    assert.ok(command.includes("$HOME"), `command should reference $HOME: ${command}`)
    assert.ok(command.includes("[memoreal-file-sync]"), "PostToolUse file-sync entry must carry the self-replacement marker")
    assert.ok(/\[(memoreal|memoria)-[^\]]+\]/.test(command), "marker must match the config-store recognition regex")
  })
})
