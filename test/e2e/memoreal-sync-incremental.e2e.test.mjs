import test from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const CLI = path.join(REPO_ROOT, "bin", "memoreal-sync.mjs")

function startMockServer() {
  let rpcCalls = 0
  const server = http.createServer((req, res) => {
    let body = ""
    req.on("data", (chunk) => { body += chunk })
    req.on("end", () => {
      try {
        const parsed = JSON.parse(body)
        if (parsed?.params?.name === "encode_memory") rpcCalls++
      } catch {}
      res.writeHead(200, { "content-type": "application/json", connection: "close" })
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ok: true } }))
    })
  })
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({
      server,
      url: `http://127.0.0.1:${server.address().port}`,
      calls: () => rpcCalls,
      close: () => new Promise((done) => server.close(done)),
    }))
  })
}

function makeTempProject() {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-sync-e2e-"))
  fs.writeFileSync(path.join(proj, "alpha.js"), "export function alpha() {\n  return 1\n}\n")
  fs.writeFileSync(path.join(proj, "beta.ts"), "export function beta() {\n  return 2\n}\n")
  return proj
}

function runCli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { stdio: ["ignore", "pipe", "pipe"] })
    let stdout = ""
    let stderr = ""
    const timer = setTimeout(() => {
      child.kill("SIGKILL")
      reject(new Error(`CLI timed out after 60s: memoreal-sync.mjs ${args.join(" ")}`))
    }, 60000)
    child.stdout.on("data", (chunk) => { stdout += chunk })
    child.stderr.on("data", (chunk) => { stderr += chunk })
    child.on("error", (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.on("close", (code, signal) => {
      clearTimeout(timer)
      resolve({ status: code, signal, stdout, stderr })
    })
  })
}

test("memoreal-sync incremental flow: deep -> incremental(0) -> modified(1) -> force-deep(2) -> file(1)", async () => {
  const mock = await startMockServer()
  const proj = makeTempProject()
  try {
    // (a) deep sync indexes both files and writes sync state
    let run = await runCli(["code", "--path", proj, "--api-url", mock.url, "--api-key", "k"])
    assert.equal(run.status, 0, `deep sync exited nonzero: ${run.stderr}`)
    assert.equal(mock.calls(), 2, "deep sync issues one encode_memory RPC per file")
    assert.match(run.stdout, /Deep sync: 2 files/)
    assert.match(run.stdout, /Files encoded: 2/)
    assert.ok(fs.existsSync(path.join(proj, ".memoreal", "sync-state.json")), "sync-state.json written")

    // (b) rerun with no changes is fully incremental: zero RPCs
    const beforeUnchanged = mock.calls()
    run = await runCli(["code", "--path", proj, "--api-url", mock.url, "--api-key", "k"])
    assert.equal(run.status, 0, `unchanged rerun exited nonzero: ${run.stderr}`)
    assert.equal(mock.calls() - beforeUnchanged, 0, "unchanged rerun must not call encode_memory")
    assert.match(run.stdout, /Incremental: 0 changed files/)
    assert.match(run.stdout, /Files encoded: 0/)

    // (c) modifying one file re-encodes exactly one file
    fs.writeFileSync(path.join(proj, "alpha.js"), "export function alpha() {\n  return 11\n}\n")
    const beforeModified = mock.calls()
    run = await runCli(["code", "--path", proj, "--api-url", mock.url, "--api-key", "k"])
    assert.equal(run.status, 0, `modified rerun exited nonzero: ${run.stderr}`)
    assert.equal(mock.calls() - beforeModified, 1, "exactly one changed file re-encoded")
    assert.match(run.stdout, /Incremental: 1 changed files/)

    // (d) --force-deep re-encodes every file regardless of sync state
    const beforeDeep = mock.calls()
    run = await runCli(["code", "--path", proj, "--force-deep", "--api-url", mock.url, "--api-key", "k"])
    assert.equal(run.status, 0, `force-deep exited nonzero: ${run.stderr}`)
    assert.equal(mock.calls() - beforeDeep, 2, "force-deep re-encodes all files")
    assert.match(run.stdout, /Deep sync: 2 files/)

    // (e) file subcommand encodes a single file in one RPC
    const beforeFile = mock.calls()
    run = await runCli(["file", "alpha.js", "--path", proj, "--api-url", mock.url, "--api-key", "k"])
    assert.equal(run.status, 0, `file subcommand exited nonzero: ${run.stderr}`)
    assert.equal(mock.calls() - beforeFile, 1, "file subcommand issues exactly one RPC")
    assert.match(run.stdout, /Encoded alpha\.js/)
  } finally {
    if (typeof mock.server.closeAllConnections === "function") mock.server.closeAllConnections()
    await mock.close()
    fs.rmSync(proj, { recursive: true, force: true })
  }
})
