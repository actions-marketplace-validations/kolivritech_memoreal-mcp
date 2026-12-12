import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createServer } from "node:http"
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

test("memoreal-sync e2e indexes source files against mock cloud server", async () => {
  const received = []
  const server = createServer((req, res) => {
    let body = ""
    req.on("data", (chunk) => {
      body += chunk
    })
    req.on("end", () => {
      try {
        received.push(JSON.parse(body))
      } catch {}
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ok: true } }))
    })
  })

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  const port = server.address().port
  const apiUrl = `http://127.0.0.1:${port}`

  const dir = mkdtempSync(join(tmpdir(), "memoreal-sync-e2e-"))
  mkdirSync(join(dir, "src"), { recursive: true })
  writeFileSync(join(dir, "src", "a.ts"), "export function a() { return 1 }\n")
  writeFileSync(join(dir, "src", "b.ts"), "export const b = 2\n")

  const bin = join(process.cwd(), "bin", "memoreal-sync.mjs")
  const stdout = execFileSync(
    "node",
    [bin, "code", "--path", dir, "--api-url", apiUrl, "--api-key", "test-key"],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }
  )

  server.close()

  assert.ok(
    stdout.includes("Found 2 source files"),
    `expected "Found 2 source files" in stdout:\n${stdout}`
  )
  assert.ok(
    stdout.includes("Indexing complete"),
    `expected "Indexing complete" in stdout:\n${stdout}`
  )

  const encodeCalls = received.filter(
    (m) => m.method === "tools/call" && m.params && m.params.name === "encode_memory"
  )
  assert.ok(
    encodeCalls.length >= 2,
    `expected at least 2 encode_memory RPC calls, got ${encodeCalls.length}`
  )

  rmSync(dir, { recursive: true, force: true })
})
