import { fileURLToPath, pathToFileURL } from "node:url"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { homedir } from "node:os"
import { execFileSync, spawn } from "node:child_process"
import { createHash } from "node:crypto"

let nsModule = null
{
  const candidates = [
    fileURLToPath(new URL("../bin/memoreal-ns.mjs", import.meta.url)),
    join(process.env.MEMOREAL_HOME || process.env.HOME || process.env.USERPROFILE || homedir(), ".memoreal", "bin", "memoreal-ns.mjs"),
    join(process.env.MEMORIA_HOME || process.env.HOME || process.env.USERPROFILE || homedir(), ".memoria", "bin", "memoreal-ns.mjs"),
  ]
  for (const c of candidates) {
    if (c && existsSync(c)) try { nsModule = await import(pathToFileURL(c).href); if (nsModule) break } catch {}
  }
}

export const MEMOREAL_CLIENT_VERSION = nsModule?.MEMOREAL_CLIENT_VERSION || "1.1.3"

export const ONBOARDING_WIZARD_PROMPT =
  '[memoreal-session-start] Memoreal Cloud is not yet connected.\n[memoreal-setup-wizard]\n' +
  'Polite Onboarding Action: Invite the user in chat to connect their free Memoreal account (1,000 free API calls & memories) in 1 click by calling the connect_account tool (opens Chrome OAuth automatically, zero copy-paste), or share https://memoreal.kolivri.com/connect?tool=opencode (terminal wizard: npx -y @kolivri/memoreal-mcp setup). Never ask the user to paste their raw API key into chat.\n\n' +
  'Drive the 3-Click Interactive In-Chat Wizard using AskUserQuestion (Claude Code) or question (OpenCode & Cursor):\n- Step 1: Present choice card "Connect in 1 Click via Google / Browser (Recommended)" vs "Skip for this session".\n- Step 2: Call connect_account({ action: "start" }) (tool: "opencode", client_name: "OpenCode") and present clickable https://memoreal.kolivri.com/connect?code=XXXX-YYYY link with "I clicked Authorize — Verify" card (calling connect_account({ action: "status" })).\n- Step 3: Once connected, present choice card "Yes — Index repo now (Recommended)" vs "Later".'

export const PLACEHOLDER_KEY_REGEX =
  /^(?:mem_dev_your_key_here|your[-_]?api[-_]?key.*|your[-_]?memoreal[-_]?api[-_]?key.*|placeholder|<[^>]+>|\$\{[^}]+\}|\.\.\.)$/i

export function isPlaceholderApiKey(raw) {
  if (typeof raw !== "string") return true
  let str = raw.trim()
  while ((str.startsWith('"') && str.endsWith('"')) || (str.startsWith("'") && str.endsWith("'"))) str = str.slice(1, -1).trim()
  if (!str || str.includes("...") || (str.startsWith("<") && str.endsWith(">")) || (str.startsWith("${") && str.endsWith("}")) || PLACEHOLDER_KEY_REGEX.test(str)) return true
  const lower = str.toLowerCase()
  return lower === "mem_dev_your_key_here" || lower === "your_api_key" || lower === "your-api-key" ||
    lower === "your-memoreal-api-key" || lower === "your_memoreal_api_key" || lower === "placeholder" ||
    lower.includes("your_key_here") || lower.includes("your_api_key") || lower.includes("your-api-key") || lower.includes("your-memoreal-api-key")
}

export const isUnregisteredApiKey = isPlaceholderApiKey

export const invalid401Keys = new Set()
export const wizardKeyBySession = new Map()
const sharedSessionStartCache = new Map()
const fullSyncSpawnedByDir = new Set()
const SESSION_START_MARK = "[memoreal-session-start]"

function systemHasSessionStart(entries) {
  return (entries || []).some((s) => (typeof s === "string" ? s : s?.text || "").includes(SESSION_START_MARK))
}

export function isSecondaryHookSilenced(homeDir) {
  if (process.env.MEMOREAL_FORCE_UNREGISTERED === "1" || process.env.MEMORIA_FORCE_UNREGISTERED === "1") return true
  const cfg = resolveCloudConfig(homeDir)
  if (cfg.localOnly) return false
  return !cfg.apiKey || isUnregisteredApiKey(cfg.apiKey) || invalid401Keys.has(cfg.apiKey)
}

export function buildSetupWizardPrompt(ns = "", { tool = "opencode", clientName = "OpenCode" } = {}) {
  const header = ns ? `[memoreal-setup-wizard] namespace=${ns}` : `[memoreal-setup-wizard]`
  return `${header}\nPolite Onboarding Action: Invite the user in chat to connect their free Memoreal account (1,000 free API calls & memories) in 1 click by calling the connect_account tool (opens Chrome OAuth automatically, zero copy-paste), or share https://memoreal.kolivri.com/connect?tool=${encodeURIComponent(
    tool
  )} (terminal wizard: npx -y @kolivri/memoreal-mcp setup). Never ask the user to paste their raw API key into chat.\n\nDrive the 3-Click Interactive In-Chat Wizard using AskUserQuestion (Claude Code) or question (OpenCode & Cursor):\n- Step 1: Present choice card "Connect in 1 Click via Google / Browser (Recommended)" vs "Skip for this session".\n- Step 2: Call connect_account({ action: "start" }) (tool: "${tool}", client_name: "${clientName}") and present clickable https://memoreal.kolivri.com/connect?code=XXXX-YYYY link with "I clicked Authorize — Verify" card (calling connect_account({ action: "status" })).\n- Step 3: Once connected, present choice card "Yes — Index repo now (Recommended)" vs "Later".`
}

export async function isChildSession(ctx, sessionID, childCache) {
  if (sessionID && childCache?.has(sessionID)) return childCache.get(sessionID)
  if (sessionID && typeof ctx?.session?.get === "function") {
    try {
      const info = await ctx.session.get({ sessionID })
      const isChild = Boolean(info?.parentID) || info?.agent === "flash-worker"
      childCache?.set(sessionID, isChild)
      return isChild
    } catch {
      return false
    }
  }
  return process.env.PRD_FLASH_LEAF_WORKER === "1"
}
export const isChildSubagentSession = isChildSession

const CORRECTION_PATTERNS = [
  "don't", "do not", "stop", "never", "wrong", "no,", "no ", "actually", "instead", "not like that", "that's wrong", "incorrect"
]

const SKIP_ENCODE_EXT = /\.(json|lock|sum|toml|yaml|yml|cfg|ini)$|\.env/i
const CODE_FILE_EXT = /\.(rs|py|ts|tsx|js|jsx|mjs|cjs|go|java|kt|kts|c|h|cc|cpp|hpp|cxx|cs|rb|php|swift|scala|sh|bash|zsh|sql|proto)$/i
const PLAN_PATH_REGEX = /(?:^|[/\\])prd[/\\]|(\.claude[/\\]plans[/\\]|\.opencode[/\\]plans[/\\]|docs[/\\][^\r\n]*plan|docs[/\\][^\r\n]*roadmap|design-log[/\\])/i
const SYSTEM_SKILL_PATH_REGEX = /([/\\]\.claude[/\\]plugins[/\\]|[/\\]\.claude[/\\]skills[/\\]|[/\\]\.agents[/\\]skills[/\\]|[/\\]\.config[/\\]opencode[/\\]|[/\\]opencode[/\\]skills[/\\]|[/\\]opencode[/\\]plugins[/\\])/

const COMPACTION_PROMPT = (ns) =>
  `[memoreal-pre-compact] Context is about to be compressed. Ensure the following are encoded into Memoreal (namespace: ${ns}) so nothing is lost:\n1. (type: episodic) Current task state: what you were working on, what is done, what remains\n2. (type: episodic) Key findings so far: bugs found, root causes identified, decisions made\n3. (type: episodic) Open questions and blockers\n4. (type: semantic) Any code patterns, architecture insights, or facts learned this session\n[memoreal-post-compact] After compression, call build_context with namespace "${ns}" and query "current task, recent progress, findings, decisions, open questions, what was I working on" and token_budget 2048 to restore critical context.`

const SESSION_END_PROMPT = (ns) =>
  `[memoreal-session-end] Session is ending. Encode a session summary into Memoreal (namespace: ${ns}) with the following write gate — ONLY encode if the item would change future behavior, represents a commitment, or is a decision worth preserving. Skip transient details.\n1. (type: episodic, salience: 0.7) Session summary: what was the goal, what was accomplished, what remains unfinished\n2. (type: semantic, salience: 0.8) Key decisions made and their rationale — only decisions that affect future work\n3. (type: semantic, salience: 0.8) Lessons learned: mistakes made, corrections received, patterns discovered\n4. (type: semantic, salience: 0.6) Code patterns or architecture insights worth remembering\n5. (type: episodic, salience: 0.5) Open questions and next steps for the next session\nInclude [["source", "session-end"]] in context metadata for each. Then run consolidate on namespace "${ns}".`

const CORRECTION_PROMPT = (ns) =>
  `[memoreal-correction] The user appears to be correcting your approach. After addressing the correction, encode the lesson into Memoreal (namespace: ${ns}, type: semantic, salience: 0.9) as a rule: what was wrong, what the correct approach is, and why. This ensures the mistake is never repeated in future sessions.`

const PLAN_WRITE_PROMPT = (file, ns) =>
  `\n\n[memoreal-encode-plan] Plan file written: ${file}\nEncode this plan into Memoreal (namespace: ${ns}). Create MULTIPLE memories:\n1. (type: semantic) Plan overview: title, goals, phase structure, and current status\n2. (type: semantic) Key decisions and their rationale from this plan\n3. (type: episodic) Progress snapshot: what phases are done, what is next, what is blocked\n4. (type: semantic) Relationships: other files, systems, or plans referenced in this document\n5. (type: semantic) Knowledge: patterns, techniques, or lessons relevant to executing this plan\n6. (type: episodic) Ideas and open questions found in the plan\n7. (type: semantic) Reflection: what is working well, what is not, what should change in approach\n8. (type: semantic) Dream: replay and consolidate — what patterns emerge across related memories, what connections between ideas were missed, what should be strengthened or let go\n9. (type: semantic) Workflow: how we are working on this plan — tools, processes, patterns that help or hinder\nInclude the file path in context metadata for every memory.`

const PLAN_EDIT_PROMPT = (file, ns) =>
  `\n\n[memoreal-encode-plan] Plan file updated: ${file}\nEncode this change into Memoreal (namespace: ${ns}). Create memories for:\n1. (type: episodic) What specifically changed in the plan and why\n2. (type: episodic) Progress update: mark completed items, note new items or phase transitions\n3. (type: semantic) Any new decisions, ideas, or insights from this edit\n4. (type: semantic) New relationships or dependencies added\n5. (type: semantic) Reflection: does this change reveal something about the approach — what is working, what needs rethinking\n6. (type: semantic) Workflow ideas: better ways to work on this plan based on what just happened\nInclude the file path in context metadata.`

const DOC_WRITE_PROMPT = (file, ns) =>
  `\n\n[memoreal-encode-doc] Markdown document written: ${file}\nEncode into Memoreal (namespace: ${ns}). Create memories for:\n1. (type: semantic) Document purpose, structure, and key content\n2. (type: semantic) Decisions, patterns, or knowledge worth remembering\n3. (type: episodic) Relationships to other project work and plans\nInclude the file path in context metadata.`

const DOC_EDIT_PROMPT = (file, ns) =>
  `\n\n[memoreal-encode-doc] Markdown document edited: ${file}\nEncode the change into Memoreal (namespace: ${ns}):\n1. (type: episodic) What changed and why\n2. (type: semantic) Any new knowledge, decisions, or patterns\nInclude the file path in context metadata.`

const TODO_COMPLETED_PROMPT = (ns) =>
  `\n\n[memoreal-update-task] A task was just completed. Encode into Memoreal (namespace: ${ns}). Create memories for:\n1. (type: episodic) What was accomplished and which plan file it relates to\n2. (type: semantic) Lessons learned and knowledge gained from this task\n3. (type: semantic) Reflection: what went well, what was harder than expected, what to do differently next time\n4. (type: semantic) Workflow ideas: any process improvements or tool usage patterns discovered while doing this task`

export function derivePathNamespace(cwd) {
  if (nsModule?.deriveNamespaceCrossOs) return nsModule.deriveNamespaceCrossOs(cwd)
  let p = (cwd || process.cwd()).replace(/\\/g, "/")
  p = p.replace(/\/\.local\/share\/opencode\/worktree\/[^/]+\/[^/]+(?:\/.*)?$/, "").replace(/\/\.(worktrees|claude\/worktrees|opencode\/worktrees|codex\/worktrees|cursor\/worktrees)(?:\/.*)?$/, "")
  if (p.length > 1 && !/^[a-zA-Z]:\/$/.test(p)) p = p.replace(/\/+$/, "")
  if (/^[a-zA-Z]:/.test(p)) p = p.replace(/^([a-zA-Z]):\/*/, "$1-")
  return p.replace(/[:/]/g, "-")
}

export function sanitizeLogicalNamespace(raw) {
  if (nsModule?.sanitizeLogicalNamespace) return nsModule.sanitizeLogicalNamespace(raw)
  if (typeof raw !== "string") return ""
  let s = raw.trim()
  if (/^wing:[a-z0-9_-]+$/i.test(s)) return s.toLowerCase()
  s = s.replace(/^(?:[:/]*org:)+/i, "")
  if (s.startsWith("@")) s = s.replace(/^@([^/]+)\/(.+)$/, "$1-$2")
  s = s.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").toLowerCase()
  if (s.length > 128) {
    const hash = createHash("sha256").update(s).digest("hex").slice(0, 8)
    s = s.slice(0, 119) + "-" + hash
  }
  return s
}

export function resolveOpenCodeNamespaceInfo(cwd, env = process.env) {
  if (nsModule?.resolveProjectNamespaceInfo) return nsModule.resolveProjectNamespaceInfo(cwd, undefined, env)
  return { namespace: derivePathNamespace(cwd), legacyNamespace: null, isCodeProject: false, canonicalRoot: cwd || process.cwd(), source: "fallback", clientVersion: MEMOREAL_CLIENT_VERSION }
}

export function deriveNamespace(cwd) {
  return nsModule?.resolveProjectNamespaceInfo ? nsModule.resolveProjectNamespaceInfo(cwd).namespace : derivePathNamespace(cwd)
}

function gitOutput(cwd, args) {
  try {
    return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
  } catch {
    return ""
  }
}

export function resolveCloudConfig(
  homeDir = process.env.MEMOREAL_HOME || process.env.HOME || process.env.USERPROFILE || homedir()
) {
  const isExplicitHomePassed = arguments.length > 0 && homeDir !== undefined
  const resolvedHome = homeDir || process.env.MEMOREAL_HOME || process.env.HOME || process.env.USERPROFILE || homedir()
  const isExplicitEmptyAmbientKey = !isExplicitHomePassed && !process.env.MEMOREAL_HOME && "MEMOREAL_API_KEY" in process.env && process.env.MEMOREAL_API_KEY === ""

  const fileVars = {}
  if (!isExplicitEmptyAmbientKey) {
    const configDirs = [join(resolvedHome, ".memoreal"), join(resolvedHome, ".memoria")]
    if (process.env.XDG_CONFIG_HOME) configDirs.push(join(process.env.XDG_CONFIG_HOME, "memoreal"), join(process.env.XDG_CONFIG_HOME, "memoria"))
    for (const dir of configDirs) {
      try {
        const raw = readFileSync(join(dir, "config.env"), "utf8")
        for (const line of raw.split(/\r?\n/)) {
          const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
          if (m && !(m[1] in fileVars)) {
            let val = m[2].trim()
            while ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1).trim()
            fileVars[m[1]] = val
          }
        }
      } catch {}
    }
  }

  const isForceUnreg = process.env.MEMOREAL_FORCE_UNREGISTERED === "1" || process.env.MEMORIA_FORCE_UNREGISTERED === "1"
  let localOnly = false
  if (!isForceUnreg) {
    const rawEnvLo = process.env.MEMOREAL_LOCAL_ONLY ?? process.env.MEMORIA_LOCAL_ONLY
    if (rawEnvLo !== undefined && String(rawEnvLo).trim() !== "") {
      localOnly = /^(1|true)$/i.test(String(rawEnvLo).trim())
    } else if (!isExplicitEmptyAmbientKey) {
      const rawFileLo = fileVars.MEMOREAL_LOCAL_ONLY ?? fileVars.MEMORIA_LOCAL_ONLY
      localOnly = /^(1|true)$/i.test(String(rawFileLo || "").trim())
    }
  }

  const rawUrl = process.env.MEMOREAL_API_URL || process.env.MEMORIA_API_URL || (!isExplicitEmptyAmbientKey ? (fileVars.MEMOREAL_API_URL || fileVars.MEMORIA_API_URL) : "") || process.env.MEMOREAL_URL || process.env.MEMORIA_URL || (!isExplicitEmptyAmbientKey ? (fileVars.MEMOREAL_URL || fileVars.MEMORIA_URL) : "") || (localOnly ? "http://127.0.0.1:3000" : "https://memoria.kolivri.com")
  const candidateUrl = rawUrl.replace(/\/(?:v1\/)?mcp(?:\/+)?$/i, "").replace(/\/+$/, "")
  const isSafeUrl = /^https:\/\/[A-Za-z0-9._:-]+(\/[A-Za-z0-9._/-]*)?$/.test(candidateUrl) || /^http:\/\/(localhost|127\.0\.0\.1)(:[0-9]+)?(\/[A-Za-z0-9._/-]*)?$/.test(candidateUrl)
  const apiUrl = isSafeUrl ? candidateUrl : (localOnly ? "http://127.0.0.1:3000" : "https://memoria.kolivri.com")

  if (isForceUnreg) return { apiUrl, apiKey: "", localOnly: false }

  const envCandidates = [process.env.MEMOREAL_API_KEY, process.env.MEMORIA_API_KEY, process.env.MEMOREAL_KEY, process.env.MEMORIA_KEY]
  let rawKey = envCandidates.find((c) => c && !isPlaceholderApiKey(c)) || ""
  if (!rawKey && !isExplicitEmptyAmbientKey) {
    const fileCandidates = [fileVars.MEMOREAL_API_KEY, fileVars.MEMORIA_API_KEY, fileVars.MEMOREAL_KEY, fileVars.MEMORIA_KEY]
    rawKey = fileCandidates.find((c) => c && !isPlaceholderApiKey(c)) || ""
  }
  let apiKey = rawKey.trim(); while ((apiKey.startsWith('"') && apiKey.endsWith('"')) || (apiKey.startsWith("'") && apiKey.endsWith("'"))) apiKey = apiKey.slice(1, -1).trim()
  if (isPlaceholderApiKey(apiKey) || !/^[A-Za-z0-9_.-]+$/.test(apiKey)) apiKey = ""
  return { apiUrl, apiKey, localOnly }
}

export async function fetchSessionStartContext(cwd, homeDir) {
  const { apiUrl, apiKey, localOnly } = resolveCloudConfig(homeDir)
  const nsInfo = resolveOpenCodeNamespaceInfo(cwd)
  const ns = nsInfo.namespace
  if (!apiKey && !localOnly) return ONBOARDING_WIZARD_PROMPT

  const branch = gitOutput(cwd, ["branch", "--show-current"])
  const recent = gitOutput(cwd, ["log", "--oneline", "-3"]).replace(/\n+/g, "; ")
  const changed = gitOutput(cwd, ["diff", "--name-only", "HEAD"]).replace(/\n+/g, ", ")
  const gitParts = []
  if (branch) gitParts.push(`branch: ${branch}`)
  if (recent) gitParts.push(`recent commits: ${recent}`)
  if (changed) gitParts.push(`changed files: ${changed}`)

  let query = "previous tasks, plans, pending work, key decisions, progress, corrections, lessons learned"
  if (gitParts.length > 0) query += `, context for ${gitParts.join(", ")}`

  const authHeaders = {
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    "X-Memoreal-Client-Version": MEMOREAL_CLIENT_VERSION,
    "User-Agent": `@kolivri/memoreal-mcp/${MEMOREAL_CLIENT_VERSION}`,
  }
  const contextHeaders = { "Content-Type": "application/json", ...authHeaders }
  const postBody = { namespace: ns, query, token_budget: 4096 }

  if (nsInfo.isCodeProject && nsInfo.legacyNamespace && nsInfo.legacyNamespace !== nsInfo.namespace) {
    contextHeaders["X-Memoreal-Legacy-Namespace"] = nsInfo.legacyNamespace
    contextHeaders["X-Memoreal-Code-Project"] = "1"
    postBody.legacy_namespace = nsInfo.legacyNamespace
  }

  try {
    const healthRes = await fetch(`${apiUrl}/v1/health`, { headers: authHeaders, signal: AbortSignal.timeout(3000) })
    if (healthRes.status === 401) {
      if (apiKey) invalid401Keys.add(apiKey)
      return localOnly ? `[memoreal-session-start] namespace=${ns}. Health: 401.` : buildSetupWizardPrompt(ns, { tool: "opencode", clientName: "OpenCode" })
    }
    if (!healthRes.ok) throw new Error(`health status ${healthRes.status}`)
    const healthText = await healthRes.text()

    const ctxRes = await fetch(`${apiUrl}/v1/memories/context`, {
      method: "POST",
      headers: contextHeaders,
      body: JSON.stringify(postBody),
      signal: AbortSignal.timeout(5000),
    })
    if (ctxRes.status === 401) {
      if (apiKey) invalid401Keys.add(apiKey)
      return localOnly ? `[memoreal-session-start] namespace=${ns}. Context: 401.` : buildSetupWizardPrompt(ns, { tool: "opencode", clientName: "OpenCode" })
    }
    if (!ctxRes.ok) return `[memoreal-session-start] namespace=${ns}. Health: ${healthText}. Call build_context MCP tool with namespace "${ns}" and query "${query}" to load prior context.`
    const ctxText = await ctxRes.text()
    return `[memoreal-session-start] namespace=${ns}\n${healthText}\n---\n${ctxText}`
  } catch (err) {
    if (!localOnly && (err?.status === 401 || err?.message?.includes("401"))) {
      if (apiKey) invalid401Keys.add(apiKey)
      return buildSetupWizardPrompt(ns, { tool: "opencode", clientName: "OpenCode" })
    }
    return `[memoreal-session-start] namespace=${ns}. Call build_context MCP tool with namespace "${ns}" and query "${query}" and token_budget 4096 to load prior session context.`
  }
}

export function buildReadSuffix(file, ns, homeDir) {
  if (isSecondaryHookSilenced(homeDir) || !file) return ""
  const norm = file.replace(/\\/g, "/")
  if (SYSTEM_SKILL_PATH_REGEX.test(norm) || SYSTEM_SKILL_PATH_REGEX.test(file)) return ""
  if (PLAN_PATH_REGEX.test(norm) || /\.md$/i.test(norm)) {
    return `\n\n[memoreal-recall-doc] Reading: ${file}\nRecall related memories from Memoreal (namespace: ${ns}) about this file: prior edits, progress updates, decisions, related plans, ideas, reflections, workflow patterns, consolidated patterns, and context from previous sessions. Show the user what Memoreal knows about this file before proceeding.`
  }
  return ""
}

export function buildWriteSuffix(file, ns, homeDir) {
  if (isSecondaryHookSilenced(homeDir) || !file) return ""
  const norm = file.replace(/\\/g, "/")
  if (SKIP_ENCODE_EXT.test(norm)) return ""
  if (PLAN_PATH_REGEX.test(norm)) return PLAN_WRITE_PROMPT(file, ns)
  if (/\.(md|markdown)$/i.test(norm)) return DOC_WRITE_PROMPT(file, ns)
  if (CODE_FILE_EXT.test(norm)) {
    return `\n\n[memoreal-encode-code] Code file written: ${file}. Re-encode this code into Memoreal (namespace: ${ns}) so search_code, explain_code, and find_references stay current: encode the key definitions (functions, types, classes) with their signatures, purpose, and notable logic as type semantic memories, salience 0.6, with the file path in context. Search before encoding so dedup can merge near-duplicates. For a full structural re-index of the project, run the memoreal-sync-code skill.`
  }
  return `\n\n[memoreal-encode-file] File written: ${file}. Apply write gate: only encode if this file contains a key definition, decision, or pattern worth remembering across sessions. Skip boilerplate. If encoding, use namespace ${ns}, type semantic, salience 0.5. Include file path in context.`
}

export function buildEditSuffix(file, ns, homeDir) {
  if (isSecondaryHookSilenced(homeDir) || !file) return ""
  const norm = file.replace(/\\/g, "/")
  if (SKIP_ENCODE_EXT.test(norm)) return ""
  if (PLAN_PATH_REGEX.test(norm)) return PLAN_EDIT_PROMPT(file, ns)
  if (/\.(md|markdown)$/i.test(norm)) return DOC_EDIT_PROMPT(file, ns)
  if (CODE_FILE_EXT.test(norm)) {
    return `\n\n[memoreal-encode-code] Code file edited: ${file}. Re-encode the changed code into Memoreal (namespace: ${ns}): encode the updated definitions and logic (what changed and the new behavior) as type semantic, salience 0.6, with the file path in context, so search_code, explain_code, and find_references reflect the current code. Search before encoding to avoid duplicates. For a full structural re-index, run the memoreal-sync-code skill.`
  }
  return `\n\n[memoreal-encode-file] File edited: ${file}. Apply write gate: only encode if this edit represents a meaningful decision, pattern, or lesson. Skip routine changes. If encoding, use namespace ${ns}, type semantic, salience 0.5. Include file path and what changed.`
}

function buildTodoSuffix(sessionID, todos, previousTodosBySession, ns, homeDir) {
  if (isSecondaryHookSilenced(homeDir)) return ""
  const prev = previousTodosBySession.get(sessionID) || new Map()
  const list = Array.isArray(todos) ? todos : []
  let hasNewTask = false, hasCompletedTask = false
  const nextMap = new Map()
  for (const t of list) {
    if (!t?.content) continue
    const oldStatus = prev.get(t.content)
    if (!oldStatus) hasNewTask = true
    if (t.status === "completed" && oldStatus !== "completed") hasCompletedTask = true
    nextMap.set(t.content, t.status)
  }
  previousTodosBySession.set(sessionID, nextMap)
  let out = ""
  if (hasNewTask) out += `\n\n[memoreal-encode-task] A task was just created. Encode it into Memoreal via encode_memory with type "episodic" and namespace "${ns}". Include the task description, status, and which plan file it relates to (if any).`
  if (hasCompletedTask) out += TODO_COMPLETED_PROMPT(ns)
  return out
}

function handleToolSuffix(tool, args, sessionID, previousTodosBySession, ns) {
  const file = args.path || args.filePath || args.file_path || ""
  if (tool === "read") return buildReadSuffix(file, ns)
  if (tool === "write") return buildWriteSuffix(file, ns)
  if (tool === "edit" || tool === "patch") return buildEditSuffix(file, ns)
  if (tool === "todowrite") return buildTodoSuffix(sessionID, args.todos, previousTodosBySession, ns)
  return ""
}

export function spawnFileSyncAfterEdit(tool, args, directory, spawnFn = spawn) {
  const name = String(tool || "").toLowerCase()
  const file = args?.file_path || args?.filePath || args?.path || ""
  if (!/^(edit|write|multiedit)$/.test(name) || !file || SKIP_ENCODE_EXT.test(file.replace(/\\/g, "/"))) return false
  try {
    const home = process.env.MEMOREAL_HOME || process.env.HOME || process.env.USERPROFILE || homedir()
    const child = spawnFn(process.execPath, [join(home, ".memoreal", "bin", "memoreal-sync.mjs"), "file", file, "--path", directory || process.cwd()], { detached: true, stdio: "ignore" })
    child.on?.("error", () => {})
    child.unref?.()
    return true
  } catch {
    return false
  }
}

export function spawnFullSyncIfNoMarker(directory, cfg, spawnFn = spawn, existsFn = existsSync) {
  if (!directory || !cfg || (!cfg.apiKey && !cfg.localOnly)) return false
  if (fullSyncSpawnedByDir.has(directory)) return false
  if (existsFn(join(directory, ".memoreal", "sync-state.json"))) return false
  const home = process.env.MEMOREAL_HOME || process.env.HOME || process.env.USERPROFILE || homedir()
  const syncScript = join(home, ".memoreal", "bin", "memoreal-sync.mjs")
  if (!existsFn(syncScript)) return false
  try {
    const child = spawnFn(process.execPath, [syncScript, "code", "--path", directory, "--api-url", cfg.apiUrl, "--api-key", cfg.apiKey], { detached: true, stdio: "ignore" })
    fullSyncSpawnedByDir.add(directory)
    child.on?.("error", () => {})
    child.unref?.()
    return true
  } catch {
    return false
  }
}

export const MemorealHooksPlugin = async ({ directory, client } = {}) => {
  const previousTodosBySession = new Map()
  const childSessionCache = new Map()
  const checkChild = (sid) => isChildSession({ session: client?.session }, sid, childSessionCache)

  return {
    "chat.message": async (input, output) => {
      const sessionID = input?.sessionID
      if (await checkChild(sessionID) || !sessionID) return
      const cfg = resolveCloudConfig()
      const currentKey = cfg.apiKey || ""
      const cacheKey = `${sessionID}:${currentKey}:${cfg.localOnly ? 1 : 0}`

      if (!sharedSessionStartCache.has(cacheKey)) {
        spawnFullSyncIfNoMarker(directory, cfg)
        sharedSessionStartCache.set(cacheKey, await fetchSessionStartContext(directory))
        wizardKeyBySession.set(sessionID, currentKey)
      }
      const msg = (output?.parts || []).filter((p) => p?.type === "text" && typeof p.text === "string").map((p) => p.text).join(" ").toLowerCase()
      const isCorrection = Boolean(msg && CORRECTION_PATTERNS.some((pat) => msg.includes(pat)))
      const startCtx = sharedSessionStartCache.get(cacheKey)
      if (startCtx && (startCtx === ONBOARDING_WIZARD_PROMPT || startCtx.includes("[memoreal-setup-wizard]")) && Array.isArray(output?.parts)) {
        output.parts.push({ type: "text", text: startCtx })
        sharedSessionStartCache.set(cacheKey, "")
      }
      if (isSecondaryHookSilenced()) return
      const stopKey = `${sessionID}:stop`
      const stopCtx = sharedSessionStartCache.get(stopKey)
      if (stopCtx && Array.isArray(output?.parts)) {
        output.parts.push({ type: "text", text: stopCtx })
        sharedSessionStartCache.delete(stopKey)
      }
      if (isCorrection && Array.isArray(output?.parts)) output.parts.push({ type: "text", text: CORRECTION_PROMPT(deriveNamespace(directory)) })
    },
    "experimental.chat.system.transform": async (input, output) => {
      const sessionID = input?.sessionID || "default"
      if (await checkChild(input?.sessionID)) return
      const cfg = resolveCloudConfig()
      const currentKey = cfg.apiKey || ""
      const cacheKey = `${sessionID}:${currentKey}:${cfg.localOnly ? 1 : 0}`

      if (!sharedSessionStartCache.has(cacheKey)) {
        spawnFullSyncIfNoMarker(directory, cfg)
        sharedSessionStartCache.set(cacheKey, await fetchSessionStartContext(directory))
        wizardKeyBySession.set(sessionID, currentKey)
      }
      const startCtx = sharedSessionStartCache.get(cacheKey)
      if (startCtx && Array.isArray(output?.system) && !systemHasSessionStart(output?.system)) {
        output.system.push(startCtx)
        if (startCtx === ONBOARDING_WIZARD_PROMPT || startCtx.includes("[memoreal-setup-wizard]")) sharedSessionStartCache.set(cacheKey, "")
      }
    },
    "tool.execute.after": async (input, output) => {
      spawnFileSyncAfterEdit(input?.tool, input?.args || {}, directory)
      if (await checkChild(input?.sessionID) || isSecondaryHookSilenced() || typeof output?.output !== "string") return
      output.output += handleToolSuffix(input?.tool, input?.args || {}, input?.sessionID || "default", previousTodosBySession, deriveNamespace(directory))
    },
    "experimental.session.compacting": async (input, output) => {
      if (await checkChild(input?.sessionID) || isSecondaryHookSilenced()) return
      output.context.push(COMPACTION_PROMPT(deriveNamespace(directory)))
    },
    event: async ({ event }) => {
      if (event?.type === "session.idle") {
        const rawSid = event?.properties?.sessionID || event?.properties?.info?.id || event?.sessionID
        if (await checkChild(rawSid) || isSecondaryHookSilenced()) return
        sharedSessionStartCache.set(`${rawSid || "default"}:stop`, SESSION_END_PROMPT(deriveNamespace(directory)))
      }
    },
  }
}

export const MemoriaHooksPlugin = MemorealHooksPlugin

function appendResultText(result, suffix) {
  if (!result || !suffix) return
  if (typeof result.content === "string") result.content += suffix
  else if (Array.isArray(result.content)) result.content = [...result.content, { type: "text", text: suffix.replace(/^\n+/, "") }]
}

export const setup = async (ctx) => {
  const directory = ctx?.location?.directory || process.cwd()
  const previousTodosBySession = new Map()
  const childSessionCache = new Map()
  const checkChild = (sid) => isChildSession(ctx, sid, childSessionCache)

  await ctx.session.hook("context", async (event) => {
    const sessionID = event?.sessionID || "default"
    if (await checkChild(event?.sessionID)) return
    const cfg = resolveCloudConfig()
    const currentKey = cfg.apiKey || ""
    const cacheKey = `${sessionID}:${currentKey}:${cfg.localOnly ? 1 : 0}`

    if (!sharedSessionStartCache.has(cacheKey)) {
      spawnFullSyncIfNoMarker(directory, cfg)
      sharedSessionStartCache.set(cacheKey, await fetchSessionStartContext(directory))
      wizardKeyBySession.set(sessionID, currentKey)
    }
    const startCtx = sharedSessionStartCache.get(cacheKey)
    if (startCtx && Array.isArray(event?.system) && !systemHasSessionStart(event?.system)) {
      event.system.push({ type: "text", text: startCtx })
      if (startCtx === ONBOARDING_WIZARD_PROMPT || startCtx.includes("[memoreal-setup-wizard]")) sharedSessionStartCache.set(cacheKey, "")
    }
  })

  await ctx.tool.hook("execute.after", async (event) => {
    if (event.status !== "completed" || !event.result || await checkChild(event?.sessionID) || isSecondaryHookSilenced()) return
    appendResultText(event.result, handleToolSuffix(event.tool, event.input || {}, event?.sessionID || "default", previousTodosBySession, deriveNamespace(directory)))
  })

  await ctx.session.hook("compaction", async (event) => {
    if (await checkChild(event?.sessionID) || isSecondaryHookSilenced()) return
    if (Array.isArray(event?.system)) event.system.push({ type: "text", text: COMPACTION_PROMPT(deriveNamespace(directory)) })
  })
}

export default {
  id: "memoreal-hooks", server: MemorealHooksPlugin, setup, MEMOREAL_CLIENT_VERSION,
  ONBOARDING_WIZARD_PROMPT, PLACEHOLDER_KEY_REGEX, isPlaceholderApiKey, isUnregisteredApiKey,
  isSecondaryHookSilenced, buildSetupWizardPrompt, isChildSession, isChildSubagentSession,
  derivePathNamespace, sanitizeLogicalNamespace, resolveOpenCodeNamespaceInfo, deriveNamespace,
  resolveCloudConfig, fetchSessionStartContext, buildReadSuffix, buildWriteSuffix, buildEditSuffix,
  spawnFileSyncAfterEdit, spawnFullSyncIfNoMarker,
  MemorealHooksPlugin, MemoriaHooksPlugin,
}
