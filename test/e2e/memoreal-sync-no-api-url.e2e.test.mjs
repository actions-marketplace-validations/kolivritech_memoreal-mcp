import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createServer } from "node:http"
import { mkdirSync, writeFileSync, rmSync } from "node:fs"
import { join } from "node:path"

const DEFAULT_API_URL = "https://memoreal.kolivri.com/v1/mcp"

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on("data", (chunk) => chunks.push(chunk))
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
    req.on("error", reject)
  })
}

function startMockServer(handleRequest) {
  const requests = []
  const server = createServer(async (req, res) => {
    requests.push({
      method: req.method,
      url: req.url,
      headers: req.headers,
      body: await readBody(req),
    })
    await handleRequest(req, res, requests)
  })
  return new Promise((resolve) =>
    server.listen(0, () => resolve({ server, port: server.address().port, requests })),
  )
}

function stopServer(server) {
  return new Promise((resolve) => server.close(resolve))
}

describe("memoreal-sync e2e (no --api-url)", () => {
  it("runs code subcommand against default cloud URL without crashing", async () => {
    const { server, port, requests } = await startMockServer(async (_req, res) => {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ jsonrpc: "2.0", id: "echo", result: { encoded: 1 } }))
    })
    const tmpDir = join(process.cwd(), "test", "e2e", ".tmp-no-api-url")
    rmSync(tmpDir, { recursive: true, force: true })
    mkdirSync(tmpDir, { recursive: true })
    writeFileSync(join(tmpDir, "foo.ts"), "export function foo() {}\n")
    writeFileSync(join(tmpDir, "bar.ts"), "export const bar = 1\n")

    try {
      const result = execFileSync("node", [
        join(process.cwd(), "bin", "memoreal-sync.mjs"),
        "code",
        "--path",
        tmpDir,
      ], { encoding: "utf8", timeout: 30000 })

      assert.ok(result.includes("Found 2 source files"), `expected "Found 2 source files" in output:\n${result}`)
      assert.ok(result.includes("Indexing complete"), `expected "Indexing complete" in output:\n${result}`)
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
      await stopServer(server)
    }
  })
})
