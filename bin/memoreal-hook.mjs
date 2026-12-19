#!/usr/bin/env node
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import cp from "node:child_process"
import { fileURLToPath } from "node:url"
import { deriveNamespaceCrossOs, resolveProjectNamespaceInfo, MEMOREAL_CLIENT_VERSION } from "./memoreal-ns.mjs"
import { isValidHookPayload } from "./memoreal-sync-contract.mjs"

export function isPlaceholderApiKey(raw) {
  if (typeof raw !== "string") return true
  let str = raw.trim()
  while ((str.startsWith('"') && str.endsWith('"')) || (str.startsWith("'") && str.endsWith("'"))) {
    str = str.slice(1, -1).trim()
  }
  if (!str) return true
  if (str.includes("...")) return true
  if (str.startsWith("<") && str.endsWith(">")) return true
  if (str.startsWith("${") && str.endsWith("}")) return true
  const lower = str.toLowerCase()
  if (
    lower === "mem_dev_your_key_here" ||
    lower === "your_api_key" ||
    lower === "your-api-key" ||
    lower === "your-memoreal-api-key" ||
    lower === "your_memoreal_api_key" ||
    lower === "placeholder" ||
    lower.includes("your_key_here") ||
    lower.includes("your_api_key") ||
    lower.includes("your-api-key") ||
    lower.includes("your-memoreal-api-key")
  ) {
    return true
  }
  return false
}

export function resolveHomeDir() {
  return (
    process.env.MEMOREAL_HOME ||
    (process.platform === "win32"
      ? process.env.USERPROFILE || process.env.HOME
      : process.env.HOME || process.env.USERPROFILE) ||
    os.homedir()
  )
}

export function spawnFileSyncForHook(toolName, filePath, baseDir, spawnFn = cp.spawn) {
  if (!["Edit", "Write", "MultiEdit"].includes(toolName)) return false
  if (!filePath) return false
  try {
    const syncScript = path.join(resolveHomeDir(), ".memoreal", "bin", "memoreal-sync.mjs")
    const child = spawnFn(process.execPath, [syncScript, "file", filePath, "--path", baseDir || process.cwd()], {
      detached: true,
      stdio: "ignore",
    })
    child.on?.("error", () => {})
    child.unref?.()
    return true
  } catch {
    return false
  }
}

export function spawnFullSyncForSessionStart(baseDir, cfg, spawnFn = cp.spawn, existsFn = fs.existsSync) {
  if (!baseDir || !cfg) return false
  const syncScript = path.join(cfg.baseHome, ".memoreal", "bin", "memoreal-sync.mjs")
  if (existsFn(path.join(baseDir, ".memoreal", "sync-state.json"))) return false
  if (!existsFn(syncScript)) return false
  try {
    const child = spawnFn(process.execPath, [syncScript, "code", "--path", baseDir, "--api-url", cfg.apiUrl, "--api-key", cfg.apiKey], {
      detached: true,
      stdio: "ignore",
    })
    child.on?.("error", () => {})
    child.unref?.()
    return true
  } catch {
    return false
  }
}

export function resolveCloudConfig(customHome) {
  const isExplicitHome = Boolean(customHome)
  const baseHome = customHome || resolveHomeDir()

  const isExplicitEmptyAmbientKey =
    !isExplicitHome &&
    !process.env.MEMOREAL_HOME &&
    "MEMOREAL_API_KEY" in process.env &&
    process.env.MEMOREAL_API_KEY === ""

  const fileVars = {}
  if (!isExplicitEmptyAmbientKey) {
    for (const dirName of [".memoreal", ".memoria"]) {
      try {
        const cfgPath = path.join(baseHome, dirName, "config.env")
        if (fs.existsSync(cfgPath)) {
          const raw = fs.readFileSync(cfgPath, "utf8")
          for (const line of raw.split(/\r?\n/)) {
            const m = line.match(/^\s*(?:export\s+)?([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/)
            if (!m) continue
            let val = m[2].trim()
            while ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
              val = val.slice(1, -1).trim()
            }
            if (!(m[1] in fileVars)) {
              fileVars[m[1]] = val
            }
          }
        }
      } catch {}
    }
  }

  const isForceUnregistered = process.env.MEMOREAL_FORCE_UNREGISTERED === "1" || process.env.MEMORIA_FORCE_UNREGISTERED === "1"
  let localOnly = false
  if (!isForceUnregistered) {
    const rawEnvLo = process.env.MEMOREAL_LOCAL_ONLY ?? process.env.MEMORIA_LOCAL_ONLY
    if (rawEnvLo !== undefined && String(rawEnvLo).trim() !== "") {
      localOnly = /^(1|true)$/i.test(String(rawEnvLo).trim())
    } else if (!isExplicitEmptyAmbientKey) {
      const rawFileLo = fileVars.MEMOREAL_LOCAL_ONLY ?? fileVars.MEMORIA_LOCAL_ONLY
      localOnly = /^(1|true)$/i.test(String(rawFileLo || "").trim())
    }
  }

  const rawUrl =
    process.env.MEMOREAL_API_URL ||
    process.env.MEMORIA_API_URL ||
    (!isExplicitEmptyAmbientKey ? (fileVars.MEMOREAL_API_URL || fileVars.MEMORIA_API_URL) : "") ||
    process.env.MEMOREAL_URL ||
    process.env.MEMORIA_URL ||
    (!isExplicitEmptyAmbientKey ? (fileVars.MEMOREAL_URL || fileVars.MEMORIA_URL) : "") ||
    (localOnly ? "http://127.0.0.1:3000" : "https://memoreal.kolivri.com")

  const candidateUrl = rawUrl.replace(/\/(?:v1\/)?mcp(?:\/+)?$/i, "").replace(/\/+$/, "")
  const isSafeUrl =
    /^https:\/\/[A-Za-z0-9._:-]+(\/[A-Za-z0-9._/-]*)?$/.test(candidateUrl) ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:[0-9]+)?(\/[A-Za-z0-9._/-]*)?$/.test(candidateUrl)
  const apiUrl = isSafeUrl ? candidateUrl : (localOnly ? "http://127.0.0.1:3000" : "https://memoreal.kolivri.com")

  if (isForceUnregistered) {
    return { apiUrl, apiKey: "", localOnly: false, baseHome }
  }

  const envCandidates = [
    process.env.MEMOREAL_API_KEY,
    process.env.MEMORIA_API_KEY,
    process.env.MEMOREAL_KEY,
    process.env.MEMORIA_KEY,
  ]

  let rawKey = ""
  for (const candidate of envCandidates) {
    if (candidate && !isPlaceholderApiKey(candidate)) {
      rawKey = candidate
      break
    }
  }

  if (!rawKey && !isExplicitEmptyAmbientKey) {
    const fileCandidates = [
      fileVars.MEMOREAL_API_KEY,
      fileVars.MEMORIA_API_KEY,
      fileVars.MEMOREAL_KEY,
      fileVars.MEMORIA_KEY,
    ]
    for (const candidate of fileCandidates) {
      if (candidate && !isPlaceholderApiKey(candidate)) {
        rawKey = candidate
        break
      }
    }
  }

  let apiKey = (rawKey || "").trim()
  while ((apiKey.startsWith('"') && apiKey.endsWith('"')) || (apiKey.startsWith("'") && apiKey.endsWith("'"))) {
    apiKey = apiKey.slice(1, -1).trim()
  }
  if (isPlaceholderApiKey(apiKey) || !/^[A-Za-z0-9_.-]+$/.test(apiKey)) {
    apiKey = ""
  }

  return { apiUrl, apiKey, localOnly, baseHome }
}

const WIZARD_PROMPT =
  '[memoreal-session-start] Memoreal Cloud is not yet connected.\n' +
  '[memoreal-setup-wizard] Drive the 3-Click Interactive In-Chat Wizard using AskUserQuestion (Claude Code) or question (OpenCode & Cursor):\n' +
  '- Step 1: Present choice card "Connect in 1 Click via Google / Browser (Recommended)" vs "Skip for this session".\n' +
  '- Step 2: Call connect_account({ action: "start", tool: "claude-code", client_name: "Claude Code" }) and present clickable https://memoreal.kolivri.com/connect?tool=claude-code (https://memoreal.kolivri.com/connect?code=XXXX-YYYY) link with "I clicked Authorize — Verify" card (calling connect_account({ action: "status" })).\n' +
  '- Step 3: Once connected, present choice card "Yes — Index repo now (Recommended)" vs "Later".\n' +
  'Never ask the user to paste a raw API key into chat.'

function readStdinSync() {
  try {
    return fs.readFileSync(0, "utf8")
  } catch {
    return ""
  }
}

function getGitContext(cwd) {
  let branch = ""
  let recent = ""
  let changed = ""
  try {
    branch = cp
      .execFileSync("git", ["branch", "--show-current"], {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      })
      .trim()
  } catch {}
  try {
    recent = cp
      .execFileSync("git", ["log", "--oneline", "-3"], {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      })
      .replace(/\r?\n+/g, "; ")
      .trim()
  } catch {}
  try {
    changed = cp
      .execFileSync("git", ["diff", "--name-only", "HEAD"], {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      })
      .replace(/\r?\n+/g, ", ")
      .trim()
  } catch {}

  const parts = []
  if (branch) parts.push(`branch: ${branch}`)
  if (recent) parts.push(`recent commits: ${recent}`)
  if (changed) parts.push(`changed files: ${changed}`)
  return parts.join(", ")
}

async function runHook() {
  const arg1 = process.argv[2] || ""
  const arg2 = process.argv[3] || ""

  let eventName = arg1
  let matcher = arg2

  if (["TaskCreate", "Write", "Edit", "Read"].includes(arg1)) {
    eventName = "PostToolUse"
    matcher = arg1
  }
  if (arg1 === "post-tool-use") {
    eventName = "PostToolUse"
  }

  const { apiUrl, apiKey, localOnly, baseHome } = resolveCloudConfig()

  if (!apiKey && !localOnly) {
    if (eventName === "SessionStart") {
      console.log(WIZARD_PROMPT)
    }
    process.exit(0)
  }

  const nsInfo = resolveProjectNamespaceInfo(process.cwd())
  const ns = nsInfo.namespace
  const legacyNamespace = nsInfo.legacyNamespace
  const isCodeProject = nsInfo.isCodeProject

  if (eventName === "SessionStart") {
    spawnFullSyncForSessionStart(process.cwd(), { apiUrl, apiKey, baseHome })
    let query = "previous tasks, plans, pending work, key decisions, progress, corrections, lessons learned"
    const gitCtx = getGitContext(process.cwd())
    if (gitCtx) {
      query += `, context for ${gitCtx}`
    }

    const authHeaders = {
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      "X-Memoreal-Client-Version": MEMOREAL_CLIENT_VERSION,
      "User-Agent": `@kolivri/memoreal-mcp/${MEMOREAL_CLIENT_VERSION}`,
    }
    const extraHeaders = {}
    const contextBody = { namespace: ns, query, token_budget: 4096 }
    if (isCodeProject && legacyNamespace && legacyNamespace !== ns) {
      extraHeaders["X-Memoreal-Legacy-Namespace"] = legacyNamespace
      extraHeaders["X-Memoreal-Code-Project"] = "1"
      contextBody.legacy_namespace = legacyNamespace
    }
    try {
      const healthRes = await fetch(`${apiUrl}/v1/health`, {
        headers: authHeaders,
        signal: AbortSignal.timeout(2500),
      })
      if (healthRes.status === 401) {
        if (!localOnly) {
          console.log(WIZARD_PROMPT)
        } else {
          console.log(`[memoreal-session-start] namespace=${ns}. Health: 401.`)
        }
        process.exit(0)
      }
      if (!healthRes.ok) {
        throw new Error(`health status ${healthRes.status}`)
      }
      const healthText = await healthRes.text()

      try {
        const ctxRes = await fetch(`${apiUrl}/v1/memories/context`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders, ...extraHeaders },
          body: JSON.stringify(contextBody),
          signal: AbortSignal.timeout(2500),
        })
        if (ctxRes.status === 401) {
          if (!localOnly) {
            console.log(WIZARD_PROMPT)
          } else {
            console.log(`[memoreal-session-start] namespace=${ns}. Context: 401.`)
          }
          process.exit(0)
        }
        if (!ctxRes.ok) {
          console.log(
            `[memoreal-session-start] namespace=${ns}. Health: ${healthText}. Call build_context MCP tool with namespace "${ns}" and query "${query}" to load prior context.`
          )
          process.exit(0)
        }
        const ctxText = await ctxRes.text()
        console.log(healthText)
        console.log("---")
        console.log(ctxText)
      } catch {
        console.log(
          `[memoreal-session-start] namespace=${ns}. Health: ${healthText}. Call build_context MCP tool with namespace "${ns}" and query "${query}" to load prior context.`
        )
      }
    } catch {
      console.log(
        `[memoreal-session-start] namespace=${ns}. Call build_context MCP tool with namespace "${ns}" and query "${query}" and token_budget 4096 to load prior session context.`
      )
    }
    process.exit(0)
  }

  if (eventName === "PreCompact") {
    console.log(
      `[memoreal-pre-compact] Context is about to be compressed. BEFORE compression happens, encode the following into Memoreal (namespace: ${ns}) so nothing is lost:\n` +
      `1. (type: episodic) Current task state: what you were working on, what is done, what remains\n` +
      `2. (type: episodic) Key findings so far: bugs found, root causes identified, decisions made\n` +
      `3. (type: episodic) Open questions and blockers\n` +
      `4. (type: semantic) Any code patterns, architecture insights, or facts learned this session\n` +
      `This is critical — after compaction, detailed context is lost. Encode it NOW before responding.`
    )
    return
  }

  if (eventName === "PostCompact") {
    console.log(
      `[memoreal-post-compact] Context was just compressed. Call build_context with namespace "${ns}" and query "current task, recent progress, findings, decisions, open questions, what was I working on" and token_budget 2048 to restore critical context that may have been lost during compression.`
    )
    return
  }

  if (eventName === "UserPromptSubmit") {
    let prompt = ""
    const rawStdin = readStdinSync()
    if (rawStdin) {
      try {
        const json = JSON.parse(rawStdin)
        prompt = typeof json.prompt === "string" ? json.prompt : ""
      } catch {}
    }
    const lower = prompt.toLowerCase()
    const isCorrection = [
      "don't",
      "do not",
      "stop",
      "never",
      "wrong",
      "no,",
      "no ",
      "actually",
      "instead",
      "not like that",
      "that's wrong",
      "incorrect",
    ].some((pat) => lower.includes(pat))

    if (isCorrection) {
      console.log(
        `[memoreal-correction] The user appears to be correcting your approach. After addressing the correction, encode the lesson into Memoreal (namespace: ${ns}, type: semantic, salience: 0.9) as a rule: what was wrong, what the correct approach is, and why. This ensures the mistake is never repeated in future sessions.`
      )
    }
    return
  }

  if (eventName === "PostToolUse") {
    if (matcher === "TaskCreate") {
      console.log(
        `[memoreal-encode-task] A task was just created. Encode it into Memoreal via encode_memory with type "episodic" and namespace "${ns}". Include the task description, status, and which plan file it relates to (if any).`
      )
      return
    }

    let file = ""
    let stdinToolName = ""
    const rawStdin = readStdinSync()
    if (rawStdin) {
      try {
        const json = JSON.parse(rawStdin)
        file =
          json?.tool_input?.file_path ||
          json?.tool_input?.path ||
          json?.file_path ||
          json?.path ||
          ""
        stdinToolName = typeof json?.tool_name === "string" ? json.tool_name : ""
      } catch {}
    }

    const norm = file.replace(/\\/g, "/")
    const isPlan =
      /(?:^|\/)(?:\.claude\/plans\/|\.opencode\/plans\/|design-log\/|docs\/.*plan|docs\/.*roadmap|prd\/)/i.test(norm)
    const isMarkdown = /\.(md|markdown)$/i.test(norm)
    const isSkip =
      /\.(lock|sum|toml|cfg|ini)$/i.test(norm) ||
      /(?:^|\/)\.env(?:[.-].*)?$/i.test(norm)
    const isCode =
      /\.(rs|py|ts|tsx|js|jsx|mjs|cjs|go|java|kt|kts|c|h|cc|cpp|hpp|cxx|cs|rb|php|swift|scala|sh|bash|zsh|sql|proto)$/i.test(norm)

    const syncPayload = { tool_name: stdinToolName || matcher, file_path: file }
    if (!isSkip && isValidHookPayload(syncPayload)) {
      spawnFileSyncForHook(syncPayload.tool_name, syncPayload.file_path, process.cwd())
    }

    if (matcher === "Write") {
      if (isSkip) return
      if (isPlan) {
        console.log(
          `[memoreal-encode-plan] Plan file written: ${file}\n` +
          `Encode this plan into Memoreal (namespace: ${ns}). Create MULTIPLE memories:\n` +
          `1. (type: semantic) Plan overview: title, goals, phase structure, and current status\n` +
          `2. (type: semantic) Key decisions and their rationale from this plan\n` +
          `3. (type: episodic) Progress snapshot: what phases are done, what is next, what is blocked\n` +
          `4. (type: semantic) Relationships: other files, systems, or plans referenced in this document\n` +
          `5. (type: semantic) Knowledge: patterns, techniques, or lessons relevant to executing this plan\n` +
          `6. (type: episodic) Ideas and open questions found in the plan\n` +
          `7. (type: semantic) Reflection: what is working well, what is not, what should change in approach\n` +
          `8. (type: semantic) Dream: replay and consolidate — what patterns emerge across related memories, what connections between ideas were missed, what should be strengthened or let go\n` +
          `9. (type: semantic) Workflow: how we are working on this plan — tools, processes, patterns that help or hinder\n` +
          `Include the file path in context metadata for every memory.`
        )
      } else if (isMarkdown) {
        console.log(
          `[memoreal-encode-doc] Markdown document written: ${file}\n` +
          `Encode into Memoreal (namespace: ${ns}). Create memories for:\n` +
          `1. (type: semantic) Document purpose, structure, and key content\n` +
          `2. (type: semantic) Decisions, patterns, or knowledge worth remembering\n` +
          `3. (type: episodic) Relationships to other project work and plans\n` +
          `Include the file path in context metadata.`
        )
      } else if (isCode) {
        console.log(
          `[memoreal-encode-code] Code file written: ${file}. Re-encode this code into Memoreal (namespace: ${ns}) so search_code, explain_code, and find_references stay current: encode the key definitions (functions, types, classes) with their signatures, purpose, and notable logic as type semantic memories, salience 0.6, with the file path in context. Search before encoding so dedup can merge near-duplicates. For a full structural re-index of the project, run the memoreal-sync-code skill.`
        )
      } else {
        console.log(
          `[memoreal-encode-file] File written: ${file}. Apply write gate: only encode if this file contains a key definition, decision, or pattern worth remembering across sessions. Skip boilerplate. If encoding, use namespace ${ns}, type semantic, salience 0.5. Include file path in context.`
        )
      }
      return
    }

    if (matcher === "Edit") {
      if (isSkip) return
      if (isPlan) {
        console.log(
          `[memoreal-encode-plan] Plan file updated: ${file}\n` +
          `Encode this change into Memoreal (namespace: ${ns}). Create memories for:\n` +
          `1. (type: episodic) What specifically changed in the plan and why\n` +
          `2. (type: episodic) Progress update: mark completed items, note new items or phase transitions\n` +
          `3. (type: semantic) Any new decisions, ideas, or insights from this edit\n` +
          `4. (type: semantic) New relationships or dependencies added\n` +
          `5. (type: semantic) Reflection: does this change reveal something about the approach — what is working, what needs rethinking\n` +
          `6. (type: semantic) Workflow ideas: better ways to work on this plan based on what just happened\n` +
          `Include the file path in context metadata.`
        )
      } else if (isMarkdown) {
        console.log(
          `[memoreal-encode-doc] Markdown document edited: ${file}\n` +
          `Encode the change into Memoreal (namespace: ${ns}):\n` +
          `1. (type: episodic) What changed and why\n` +
          `2. (type: semantic) Any new knowledge, decisions, or patterns\n` +
          `Include the file path in context metadata.`
        )
      } else if (isCode) {
        console.log(
          `[memoreal-encode-code] Code file edited: ${file}. Re-encode the changed code into Memoreal (namespace: ${ns}): encode the updated definitions and logic (what changed and the new behavior) as type semantic, salience 0.6, with the file path in context, so search_code, explain_code, and find_references reflect the current code. Search before encoding to avoid duplicates. For a full structural re-index, run the memoreal-sync-code skill.`
        )
      } else {
        console.log(
          `[memoreal-encode-file] File edited: ${file}. Apply write gate: only encode if this edit represents a meaningful decision, pattern, or lesson. Skip routine changes. If encoding, use namespace ${ns}, type semantic, salience 0.5. Include file path and what changed.`
        )
      }
      return
    }

    if (matcher === "Read") {
      if (isPlan || isMarkdown) {
        console.log(
          `[memoreal-recall-doc] Reading: ${file}\n` +
          `Recall related memories from Memoreal (namespace: ${ns}) about this file: prior edits, progress updates, decisions, related plans, ideas, reflections, workflow patterns, consolidated patterns, and context from previous sessions. Show the user what Memoreal knows about this file before proceeding.`
        )
      }
      return
    }

    return
  }

  if (eventName === "TaskCompleted") {
    console.log(
      `[memoreal-update-task] A task was just completed. Encode into Memoreal (namespace: ${ns}). Create memories for:\n` +
      `1. (type: episodic) What was accomplished and which plan file it relates to\n` +
      `2. (type: semantic) Lessons learned and knowledge gained from this task\n` +
      `3. (type: semantic) Reflection: what went well, what was harder than expected, what to do differently next time\n` +
      `4. (type: semantic) Workflow ideas: any process improvements or tool usage patterns discovered while doing this task`
    )
    return
  }

  if (eventName === "Stop") {
    console.log(
      `[memoreal-session-end] Session is ending. Encode a session summary into Memoreal (namespace: ${ns}) with the following write gate — ONLY encode if the item would change future behavior, represents a commitment, or is a decision worth preserving. Skip transient details.\n` +
      `1. (type: episodic, salience: 0.7) Session summary: what was the goal, what was accomplished, what remains unfinished\n` +
      `2. (type: semantic, salience: 0.8) Key decisions made and their rationale — only decisions that affect future work\n` +
      `3. (type: semantic, salience: 0.8) Lessons learned: mistakes made, corrections received, patterns discovered\n` +
      `4. (type: semantic, salience: 0.6) Code patterns or architecture insights worth remembering\n` +
      `5. (type: episodic, salience: 0.5) Open questions and next steps for the next session\n` +
      `Include [["source", "session-end"]] in context metadata for each. Then run consolidate on namespace "${ns}".`
    )
    return
  }
}

const isDirectRun = (() => {
  if (!process.argv[1]) return false
  const selfPath = fileURLToPath(import.meta.url)
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(selfPath)
  } catch {
    return path.resolve(process.argv[1]) === selfPath
  }
})()
if (isDirectRun) {
  runHook().catch(() => process.exit(0))
}
