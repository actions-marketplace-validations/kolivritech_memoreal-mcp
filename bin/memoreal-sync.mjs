#!/usr/bin/env node
import { fileURLToPath } from "node:url"
import path from "node:path"
import fs from "node:fs"
import os from "node:os"
import crypto from "node:crypto"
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

export function sha256File(p) {
  return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex")
}

export function readSyncState(absPath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(absPath, ".memoreal", "sync-state.json"), "utf8"))
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function writeSyncState(absPath, state) {
  const dir = path.join(absPath, ".memoreal")
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "sync-state.json"), JSON.stringify(state, null, 2))
}

function readConfigEnvCredentials() {
  const out = { apiUrl: null, apiKey: null }
  let raw
  try {
    raw = fs.readFileSync(path.join(os.homedir(), ".memoreal", "config.env"), "utf8")
  } catch {
    return out
  }
  const urlMatch = raw.match(/^\s*(?:export\s+)?MEMOREAL_API_URL\s*=\s*"?([^"\r\n]*?)"?\s*$/m)
  if (urlMatch && urlMatch[1]) out.apiUrl = urlMatch[1]
  const keyMatch = raw.match(/^\s*(?:export\s+)?MEMOREAL_API_KEY\s*=\s*"?([^"\r\n]*?)"?\s*$/m)
  if (keyMatch && keyMatch[1]) out.apiKey = keyMatch[1]
  return out
}

function parseArgs(argv) {
  const args = { subcommand: null, path: null, apiUrl: null, apiKey: null, depth: null, lang: null, forceDeep: false, file: null }
  let i = 0
  while (i < argv.length) {
    const a = argv[i]
    if (a === "code") { args.subcommand = "code"; i++; continue }
    if (a === "file") { args.subcommand = "file"; i++; continue }
    if (a === "--path") { args.path = argv[++i]; i++; continue }
    if (a === "--api-url") { args.apiUrl = argv[++i]; i++; continue }
    if (a === "--api-key") { args.apiKey = argv[++i]; i++; continue }
    if (a === "--depth") { args.depth = argv[++i]; i++; continue }
    if (a === "--lang") { args.lang = argv[++i]; i++; continue }
    if (a === "--force-deep") { args.forceDeep = true; i++; continue }
    if (args.subcommand === "file" && args.file === null) { args.file = a; i++; continue }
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
  if (args.subcommand === "file") {
    if (!args.file) {
      console.error("Error: file path is required (usage: memoreal-sync.mjs file <path> [--path <base-dir>])")
      process.exit(1)
    }
    const baseDir = args.path ? path.resolve(args.path) : process.cwd()
    const absFile = path.resolve(baseDir, args.file)
    let fileStat
    try {
      fileStat = fs.statSync(absFile)
    } catch {
      console.error(`Error: file not found: ${absFile}`)
      process.exit(1)
    }
    if (!fileStat.isFile()) {
      console.error(`Error: not a file: ${absFile}`)
      process.exit(1)
    }
    let apiUrl = args.apiUrl || process.env.MEMOREAL_API_URL || null
    let apiKey = args.apiKey || process.env.MEMOREAL_API_KEY || null
    if (!apiUrl || !apiKey) {
      const configCreds = readConfigEnvCredentials()
      apiUrl = apiUrl || configCreds.apiUrl
      apiKey = apiKey || configCreds.apiKey
    }
    configureMemorealCloud(apiUrl, apiKey)
    const relPath = path.relative(baseDir, absFile)
    try {
      const code = fs.readFileSync(absFile, "utf8")
      const memory = buildMemoryPayload(relPath, code, path.basename(baseDir))
      const result = await encodeMemory(memory)
      if (!result.success) {
        console.error(`Failed to encode ${relPath}: ${result.error}`)
        process.exit(1)
      }
    } catch (err) {
      console.error(`Failed to encode ${relPath}: ${err.message}`)
      process.exit(1)
    }
    console.log(`Encoded ${relPath}`)
    return
  }
  if (args.subcommand !== "code") {
    console.error("Usage: memoreal-sync.mjs code --path <dir> [--api-url <url>] [--api-key <key>] [--depth shallow|deep|full] [--lang <comma-separated>] [--force-deep]")
    console.error("       memoreal-sync.mjs file <path> [--path <base-dir>] [--api-url <url>] [--api-key <key>]")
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
  const hashes = {}
  for (const file of files) {
    const rel = path.relative(absPath, file)
    try {
      hashes[rel] = sha256File(file)
    } catch {
      hashes[rel] = null
    }
  }
  const prevState = args.forceDeep ? null : readSyncState(absPath)
  const incremental = prevState !== null
  const prevHashes = incremental && prevState.files && typeof prevState.files === "object" ? prevState.files : {}
  const changedFiles = incremental
    ? files.filter((file) => {
        const rel = path.relative(absPath, file)
        return prevHashes[rel] !== hashes[rel]
      })
    : files
  if (incremental) {
    console.log(`Incremental: ${changedFiles.length} changed files`)
  } else {
    console.log(`Deep sync: ${files.length} files`)
  }
  let encoded = 0
  let failed = 0
  for (const file of files) {
    if (incremental && !changedFiles.includes(file)) continue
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
  if (failed === 0) {
    writeSyncState(absPath, { files: hashes })
  } else {
    console.error(`Marker NOT written — ${failed} encode failure(s); the next sync will retry`)
  }
  console.log(`Indexing complete: Files scanned: ${files.length}, Files encoded: ${encoded}, Failed: ${failed}, API URL: ${args.apiUrl ?? ""}`)
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
