import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { encodeMemory, configureMemorealCloud } from "../bin/memoreal-sync.mjs"

const MEMORY = {
  content: "File: src/foo.ts\nexport function foo() {}\n",
  type: "semantic",
  salience: 0.6,
  context: [["file", "src/foo.ts"], ["category", "code"], ["project", "proj"]],
}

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

describe("encodeMemory", () => {

  it("POSTs JSON-RPC 2.0 tools/call with Bearer auth and returns success on 200", async () => {
    const { server, port, requests } = await startMockServer(async (_req, res) => {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ jsonrpc: "2.0", id: "echo", result: { encoded: 1 } }))
    })
    try {
      configureMemorealCloud(`http://localhost:${port}`, "test-api-key")
      const result = await encodeMemory(MEMORY)
      assert.deepStrictEqual(result, { success: true, error: null })
      assert.strictEqual(requests.length, 1)
      const req = requests[0]
      assert.strictEqual(req.method, "POST")
      assert.strictEqual(req.url, "/v1/mcp")
      assert.strictEqual(req.headers["content-type"], "application/json")
      assert.strictEqual(req.headers.authorization, "Bearer test-api-key")
      const parsed = JSON.parse(req.body)
      assert.strictEqual(parsed.jsonrpc, "2.0")
      assert.strictEqual(parsed.method, "tools/call")
      assert.deepStrictEqual(parsed.params, { name: "encode_memory", arguments: MEMORY })
      assert.ok(/^mem_\d+$/.test(parsed.id))
    } finally {
      await stopServer(server)
    }
  })

  it("omits authorization header when no API key is configured", async () => {
    const { server, port, requests } = await startMockServer(async (_req, res) => {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ jsonrpc: "2.0", result: {} }))
    })
    try {
      configureMemorealCloud(`http://localhost:${port}`, null)
      await encodeMemory(MEMORY)
      assert.strictEqual(requests.length, 1)
      assert.ok(!requests[0].headers.authorization)
    } finally {
      await stopServer(server)
    }
  })

  it("retries on 5xx then succeeds", async () => {
    const { server, port, requests } = await startMockServer(async (_req, res, all) => {
      all.push(_req)
      if (all.length < 2) {
        res.writeHead(500, { "content-type": "application/json" })
        res.end(JSON.stringify({ error: { message: "transient" } }))
        return
      }
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ jsonrpc: "2.0", result: {} }))
    })
    try {
      configureMemorealCloud(`http://localhost:${port}`, null)
      const result = await encodeMemory(MEMORY)
      assert.deepStrictEqual(result, { success: true, error: null })
      assert.strictEqual(requests.length, 2)
    } finally {
      await stopServer(server)
    }
  })

  it("does not retry on 401", async () => {
    const { server, port, requests } = await startMockServer(async (_req, res) => {
      res.writeHead(401, { "content-type": "application/json" })
      res.end(JSON.stringify({ error: { message: "invalid key" } }))
    })
    try {
      configureMemorealCloud(`http://localhost:${port}`, "wrong-key")
      await assert.rejects(encodeMemory(MEMORY), /401/)
      assert.strictEqual(requests.length, 1)
    } finally {
      await stopServer(server)
    }
  })

  it("throws after retries exhausted on persistent 5xx", async () => {
    const { server, port, requests } = await startMockServer(async (_req, res) => {
      res.writeHead(503, { "content-type": "application/json" })
      res.end(JSON.stringify({ error: { message: "unavailable" } }))
    })
    try {
      configureMemorealCloud(`http://localhost:${port}`, null)
      await assert.rejects(encodeMemory(MEMORY), /503/)
      assert.strictEqual(requests.length, 5)
    } finally {
      await stopServer(server)
    }
  })

  it("retries on ECONNREFUSED connection error then throws after retries exhausted", async () => {
    const { server, port } = await startMockServer(async (_req, res) => {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ jsonrpc: "2.0", result: {} }))
    })
    await stopServer(server)
    try {
      configureMemorealCloud(`http://localhost:${port}`, null)
      const start = Date.now()
      await assert.rejects(encodeMemory(MEMORY), /fetch failed/)
      const elapsed = Date.now() - start
      assert.ok(elapsed >= 250, "expected exponential backoff delay between retries")
    } finally {
      // server already stopped above
    }
  })

  it("does not throw TypeError when --api-url is omitted; defaults to cloud URL", async () => {
    configureMemorealCloud(null, null)
    await assert.rejects(encodeMemory(MEMORY), (err) => {
      assert.ok(!(err instanceof TypeError), `expected not TypeError, got: ${err}`)
      assert.ok(!/null\.endsWith/.test(err.message), `expected not null.endsWith, got: ${err.message}`)
      return true
    })
  })
})
