#!/usr/bin/env node
import { fileURLToPath } from "node:url"
import path from "node:path"
import fs from "node:fs"
import { buildMemoryPayload } from "./memoreal-sync-contract.mjs"

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "target",
  "build",
  "dist",
  "out",
  ".next",
  "vendor",
  "__pycache__",
  ".venv",
  ".idea",
  ".vscode",
  ".gradle",
  "cmake-build",
  "_build",
  "deps",
  "priv",
  "ebin",
])

const CODE_EXT = /\.(rs|ts|tsx|js|jsx|mjs|cjs|go|py|java|kt|kts|c|h|cc|cpp|hpp|cxx|hxx|cs|rb|php|swift|scala|sh|bash|zsh|sql|proto|toml|yaml|yml|json|xml|html|css|scss|less|md|mdx)$/i

function parseArgs(argv) {
  const args = { subcommand: null, path: null, apiUrl: null, apiKey: null, depth: null, lang: null }
  let i = 0
  while (i < argv.length) {
    const a = argv[i]
    if (a === "code") { args.subcommand = "code"; i++; continue }
    if (a === "--path") { args.path = argv[++i]; i++; continue }
    if (a === "--api-url") { args.apiUrl = argv[++i]; i++; continue }
    if (a === "--api-key") { args.apiKey = argv[++i]; i++; continue }
    if (a === "--depth") { args.depth = argv[++i]; i++; continue }
    if (a === "--lang") { args.lang = argv[++i]; i++; continue }
    i++
  }
  return args
}

export function walkDir(dir) {
  const results = []
  function recurse(current) {
    let entries
    try {
      entries = fs.readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".")) continue
        recurse(full)
      } else if (entry.isFile() && isCodeFile(full)) {
        results.push(full)
      }
    }
  }
  recurse(dir)
  return results
}

export function isCodeFile(filePath) {
  return CODE_EXT.test(filePath)
}

export function extractSymbols(code) {
  const symbols = []
  const lines = code.split("\n")
  const fnRe = /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/
  const arrowRe = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(?[^)]*\)?\s*=>/
  const classRe = /^\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/
  const interfaceRe = /^\s*(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/
  const typeRe = /^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)/
  const enumRe = /^\s*(?:export\s+)?enum\s+([A-Za-z_$][\w$]*)/
  const methodRe = /^\s*(?:async\s*)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\s*\{/
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    let m = line.match(fnRe) || line.match(arrowRe) || line.match(classRe) ||
      line.match(interfaceRe) || line.match(typeRe) || line.match(enumRe)
    if (m) {
      symbols.push({ kind: "declaration", name: m[1], line: i + 1 })
      continue
    }
    m = line.match(methodRe)
    if (m) {
      symbols.push({ kind: "method", name: m[1], line: i + 1 })
    }
  }
  return symbols
}

const MAX_RETRIES = 4
const BACKOFF_BASE_MS = 250

const DEFAULT_API_URL = "https://memoreal.kolivri.com/v1/mcp"

let cloudApiUrl = DEFAULT_API_URL
let cloudApiKey = null

export function configureMemorealCloud(apiUrl, apiKey) {
  if (apiUrl) cloudApiUrl = apiUrl
  cloudApiKey = apiKey
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

const TRANSIENT_STATUSES = new Set([408, 429, 500, 502, 503, 504])

function isTransientNetworkError(err) {
  if (!err) return false
  if (err.name === "AbortError") return true
  const code = err.code ?? err.errno
  if (code === "ECONNREFUSED") return true
  if (err.cause) {
    const causeCode = err.cause.code ?? err.cause.errno
    if (causeCode === "ECONNREFUSED") return true
  }
  return false
}

export async function encodeMemory(memory) {
  if (!cloudApiUrl) {
    throw new Error("Memoreal Cloud not configured: call configureMemorealCloud(apiUrl, apiKey)")
  }
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: `mem_${Date.now()}`,
    method: "tools/call",
    params: { name: "encode_memory", arguments: memory },
  })
  const headers = {
    "content-type": "application/json",
    accept: "application/json",
  }
  if (cloudApiKey) {
    headers.authorization = `Bearer ${cloudApiKey}`
  }
  let lastError = null
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    let res
    try {
      res = await fetch(`${cloudApiUrl}/v1/mcp`, {
        method: "POST",
        headers,
        body,
      })
    } catch (err) {
      if (attempt < MAX_RETRIES && isTransientNetworkError(err)) {
        lastError = err
        await sleepMs(BACKOFF_BASE_MS * 2 ** attempt)
        continue
      }
      if (err.name === "AbortError") throw err
      throw new Error(`fetch failed: ${err.message}`)
    }
    if (res.ok) {
      return { success: true, error: null }
    }
    lastError = new Error(`HTTP ${res.status}`)
    if (!TRANSIENT_STATUSES.has(res.status)) {
      throw lastError
    }
    if (attempt === MAX_RETRIES) {
      throw lastError
    }
    await sleepMs(BACKOFF_BASE_MS * 2 ** attempt)
  }
  throw lastError
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.subcommand !== "code") {
    console.error("Usage: memoreal-sync.mjs code --path <dir> [--api-url <url>] [--api-key <key>] [--depth shallow|deep|full] [--lang <comma-separated>]")
    process.exit(1)
  }
  if (!args.path) {
    console.error("Error: --path is required")
    process.exit(1)
  }
  const absPath = path.resolve(args.path)
  let stat
  try {
    stat = fs.statSync(absPath)
  } catch {
    console.error(`Error: path not found: ${absPath}`)
    process.exit(1)
  }
  if (!stat.isDirectory()) {
    console.error(`Error: --path is not a directory: ${absPath}`)
    process.exit(1)
  }
  configureMemorealCloud(args.apiUrl, args.apiKey)
  console.log(`Scanning ${absPath} for source files...`)
  const files = walkDir(absPath)
  console.log(`Found ${files.length} source files`)
  let encoded = 0
  let failed = 0
  for (const file of files) {
    try {
      const relPath = path.relative(absPath, file)
      const code = fs.readFileSync(file, "utf8")
      const memory = buildMemoryPayload(relPath, code, path.basename(absPath))
      const result = await encodeMemory(memory)
      if (result.success) {
        encoded++
      } else {
        failed++
        console.error(`Failed to encode ${relPath}: ${result.error}`)
      }
    } catch (err) {
      failed++
      console.error(`Failed to encode ${path.relative(absPath, file)}: ${err.message}`)
    }
  }
  console.log(`Indexing complete: Files scanned: ${files.length}, Files encoded: ${encoded}, Failed: ${failed}, API URL: ${args.apiUrl ?? ""}`)
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
