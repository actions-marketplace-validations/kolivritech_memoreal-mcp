import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import os from "node:os"
import crypto from "node:crypto"
import http from "node:http"

const root = path.resolve(process.cwd())
const cli = path.join(root, "bin", "memoreal-sync.mjs")

let mod
test("load module", async () => {
  mod = await import(pathToFileURL(cli).href)
})

test("walkDir returns code files and skips excluded dirs", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-test-"))
  try {
    fs.mkdirSync(path.join(tmp, "src"), { recursive: true })
    fs.mkdirSync(path.join(tmp, "node_modules"), { recursive: true })
    fs.writeFileSync(path.join(tmp, "src", "a.ts"), "export function a() {}\n")
    fs.writeFileSync(path.join(tmp, "node_modules", "b.js"), "export function b() {}\n")
    fs.writeFileSync(path.join(tmp, "src", "c.png"), "not code\n")
    const files = mod.walkDir(tmp).map((f) => path.basename(f))
    assert.ok(files.includes("a.ts"))
    assert.ok(!files.includes("b.js"))
    assert.ok(!files.includes("c.png"))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test("isCodeFile matches known extensions", () => {
  assert.ok(mod.isCodeFile("a.ts"))
  assert.ok(mod.isCodeFile("b.rs"))
  assert.ok(mod.isCodeFile("c.py"))
  assert.ok(!mod.isCodeFile("d.png"))
  assert.ok(!mod.isCodeFile("e.jpg"))
  assert.ok(!mod.isCodeFile("f.exe"))
})

test("extractSymbols finds declarations", () => {
  const code = [
    "export function foo() {}",
    "const bar = () => {}",
    "class Baz {}",
    "interface Qux {}",
    "type Quux = string",
    "enum Corge { A, B }",
    "methodGrault() {}",
  ].join("\n")
  const syms = mod.extractSymbols(code)
  const names = syms.map((s) => s.name)
  assert.ok(names.includes("foo"))
  assert.ok(names.includes("bar"))
  assert.ok(names.includes("Baz"))
  assert.ok(names.includes("Qux"))
  assert.ok(names.includes("Quux"))
  assert.ok(names.includes("Corge"))
  assert.ok(syms.some((s) => s.kind === "declaration"))
  assert.ok(syms.every((s) => typeof s.line === "number" && s.line >= 1))
})

test("CLI exits 1 with no --path", async () => {
  const { spawn } = await import("node:child_process")
  const child = spawn(process.execPath, [cli, "code"], { stdio: "pipe" })
  const code = await new Promise((res) => child.on("close", res))
  assert.strictEqual(code, 1)
})

test("CLI prints Found N source files for temp dir with code files", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-test-"))
  try {
    fs.writeFileSync(path.join(tmp, "a.ts"), "export function a() {}\n")
    const { spawn } = await import("node:child_process")
    const child = spawn(process.execPath, [cli, "code", "--path", tmp], { stdio: "pipe" })
    let out = ""
    child.stdout.on("data", (d) => (out += d.toString()))
    const code = await new Promise((res) => child.on("close", res))
    assert.strictEqual(code, 0)
    assert.ok(out.includes("Scanning"), "expected scanning log")
    assert.ok(out.includes("Found"), "expected found count log")
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

async function runCli(args, env) {
  const { spawn } = await import("node:child_process")
  const child = spawn(process.execPath, [cli, ...args], { stdio: "pipe", env: env ?? process.env })
  let out = ""
  let errOut = ""
  child.stdout.on("data", (d) => (out += d.toString()))
  child.stderr.on("data", (d) => (errOut += d.toString()))
  const code = await new Promise((res) => child.on("close", res))
  return { code, out, errOut }
}

async function startMockServer(counter) {
  const server = http.createServer((req, res) => {
    if (req.method === "POST") counter.count += 1
    req.resume()
    res.writeHead(200, { "content-type": "application/json", connection: "close" })
    res.end(JSON.stringify({ jsonrpc: "2.0", id: "mock", result: { ok: true } }))
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  return server
}

async function stopMockServer(server) {
  if (typeof server.closeAllConnections === "function") server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
}

test("sha256File returns stable 64-char hex digest of file bytes", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-test-"))
  try {
    const p = path.join(tmp, "a.ts")
    fs.writeFileSync(p, "export function a() {}\n")
    const h1 = mod.sha256File(p)
    const h2 = mod.sha256File(p)
    assert.strictEqual(h1, h2)
    assert.match(h1, /^[0-9a-f]{64}$/)
    assert.strictEqual(h1, crypto.createHash("sha256").update("export function a() {}\n").digest("hex"))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test("readSyncState/writeSyncState round-trip and return null on missing or corrupt state", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-test-"))
  try {
    assert.strictEqual(mod.readSyncState(tmp), null)
    const state = { files: { "a.ts": "abc123" } }
    mod.writeSyncState(tmp, state)
    assert.deepStrictEqual(mod.readSyncState(tmp), state)
    fs.writeFileSync(path.join(tmp, ".memoreal", "sync-state.json"), "{not json")
    assert.strictEqual(mod.readSyncState(tmp), null)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test("incremental run encodes 0 files when hashes match and --force-deep re-encodes all", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-test-"))
  const counter = { count: 0 }
  const server = await startMockServer(counter)
  try {
    const url = `http://127.0.0.1:${server.address().port}`
    fs.writeFileSync(path.join(tmp, "a.ts"), "export function a() {}\n")
    const cliArgs = ["code", "--path", tmp, "--api-url", url, "--api-key", "test-key"]
    const run1 = await runCli(cliArgs)
    assert.strictEqual(run1.code, 0, run1.errOut)
    assert.ok(run1.out.includes("Deep sync: 1 files"), run1.out)
    const state = mod.readSyncState(tmp)
    assert.ok(state && state.files && /^[0-9a-f]{64}$/.test(state.files["a.ts"]))
    assert.strictEqual(counter.count, 1)
    const run2 = await runCli(cliArgs)
    assert.strictEqual(run2.code, 0, run2.errOut)
    assert.ok(run2.out.includes("Incremental: 0 changed files"), run2.out)
    assert.strictEqual(counter.count, 1)
    const run3 = await runCli([...cliArgs, "--force-deep"])
    assert.strictEqual(run3.code, 0, run3.errOut)
    assert.ok(run3.out.includes("Deep sync: 1 files"), run3.out)
    assert.strictEqual(counter.count, 2)
  } finally {
    await stopMockServer(server)
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test("file subcommand encodes one file and prints Encoded", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-test-"))
  const counter = { count: 0 }
  const server = await startMockServer(counter)
  try {
    const url = `http://127.0.0.1:${server.address().port}`
    fs.writeFileSync(path.join(tmp, "a.ts"), "export function a() {}\n")
    const run = await runCli(["file", "a.ts", "--path", tmp, "--api-url", url, "--api-key", "test-key"])
    assert.strictEqual(run.code, 0, run.errOut)
    assert.ok(run.out.includes("Encoded a.ts"), run.out)
    assert.strictEqual(counter.count, 1)
  } finally {
    await stopMockServer(server)
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

async function startFailingMockServer(failWhen) {
  const server = http.createServer((req, res) => {
    let body = ""
    req.on("data", (c) => (body += c))
    req.on("end", () => {
      const fail = failWhen ? failWhen(body) : true
      if (fail) {
        res.writeHead(400, { "content-type": "application/json", connection: "close" })
        res.end(JSON.stringify({ error: "forced failure" }))
      } else {
        res.writeHead(200, { "content-type": "application/json", connection: "close" })
        res.end(JSON.stringify({ jsonrpc: "2.0", id: "mock", result: { ok: true } }))
      }
    })
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  return server
}

test("total encode failure leaves no marker, exits 0, prints retry message", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-test-"))
  const server = await startFailingMockServer()
  try {
    fs.writeFileSync(path.join(tmp, "a.ts"), "export function a() {}\n")
    const run = await runCli(["code", "--path", tmp, "--api-url", `http://127.0.0.1:${server.address().port}`, "--api-key", "test-key"])
    assert.strictEqual(run.code, 0, run.errOut)
    assert.strictEqual(mod.readSyncState(tmp), null, "marker must not be written when every encode failed")
    assert.ok(run.errOut.includes("Marker NOT written"), run.errOut)
    assert.ok(run.errOut.includes("the next sync will retry"), run.errOut)
  } finally {
    await stopMockServer(server)
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test("partial encode failure leaves no marker", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-test-"))
  const server = await startFailingMockServer((body) => body.includes("b.ts"))
  try {
    fs.writeFileSync(path.join(tmp, "a.ts"), "export function a() {}\n")
    fs.writeFileSync(path.join(tmp, "b.ts"), "export function b() {}\n")
    const run = await runCli(["code", "--path", tmp, "--api-url", `http://127.0.0.1:${server.address().port}`, "--api-key", "test-key"])
    assert.strictEqual(run.code, 0, run.errOut)
    assert.ok(run.out.includes("Failed: 1"), run.out)
    assert.strictEqual(mod.readSyncState(tmp), null, "marker must not be written when any encode failed")
    assert.ok(run.errOut.includes("Marker NOT written"), run.errOut)
  } finally {
    await stopMockServer(server)
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test("clean run writes marker, retry after failure deep-syncs again, empty project writes marker", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-test-"))
  const counter = { count: 0 }
  const failing = await startFailingMockServer()
  try {
    const failUrl = `http://127.0.0.1:${failing.address().port}`
    fs.writeFileSync(path.join(tmp, "a.ts"), "export function a() {}\n")
    const failRun = await runCli(["code", "--path", tmp, "--api-url", failUrl, "--api-key", "test-key"])
    assert.strictEqual(failRun.code, 0, failRun.errOut)
    assert.strictEqual(mod.readSyncState(tmp), null)
  } finally {
    await stopMockServer(failing)
  }
  const server = await startMockServer(counter)
  try {
    const url = `http://127.0.0.1:${server.address().port}`
    const retryRun = await runCli(["code", "--path", tmp, "--api-url", url, "--api-key", "test-key"])
    assert.strictEqual(retryRun.code, 0, retryRun.errOut)
    assert.ok(retryRun.out.includes("Deep sync: 1 files"), retryRun.out)
    assert.strictEqual(counter.count, 1)
    const state = mod.readSyncState(tmp)
    assert.ok(state && state.files && /^[0-9a-f]{64}$/.test(state.files["a.ts"]))
    const incrRun = await runCli(["code", "--path", tmp, "--api-url", url, "--api-key", "test-key"])
    assert.strictEqual(incrRun.code, 0, incrRun.errOut)
    assert.ok(incrRun.out.includes("Incremental: 0 changed files"), incrRun.out)
    assert.strictEqual(counter.count, 1)
  } finally {
    await stopMockServer(server)
  }
  const emptyTmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-test-"))
  const emptyServer = await startMockServer({ count: 0 })
  try {
    const run = await runCli(["code", "--path", emptyTmp, "--api-url", `http://127.0.0.1:${emptyServer.address().port}`, "--api-key", "test-key"])
    assert.strictEqual(run.code, 0, run.errOut)
    const state = mod.readSyncState(emptyTmp)
    assert.ok(state && state.files && Object.keys(state.files).length === 0, "empty project must still write the marker")
  } finally {
    await stopMockServer(emptyServer)
    fs.rmSync(tmp, { recursive: true, force: true })
    fs.rmSync(emptyTmp, { recursive: true, force: true })
  }
})

test("file subcommand falls back to MEMOREAL_API_URL/MEMOREAL_API_KEY env credentials", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-test-"))
  const counter = { count: 0 }
  const server = await startMockServer(counter)
  try {
    const url = `http://127.0.0.1:${server.address().port}`
    fs.writeFileSync(path.join(tmp, "b.ts"), "export function b() {}\n")
    const env = { ...process.env, MEMOREAL_API_URL: url, MEMOREAL_API_KEY: "env-key" }
    const run = await runCli(["file", "b.ts", "--path", tmp], env)
    assert.strictEqual(run.code, 0, run.errOut)
    assert.ok(run.out.includes("Encoded b.ts"), run.out)
    assert.strictEqual(counter.count, 1)
  } finally {
    await stopMockServer(server)
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
