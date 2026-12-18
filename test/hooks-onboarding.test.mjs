import { test, describe, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import cp from "node:child_process"
import http from "node:http"

import {
  isPlaceholderApiKey as isPlaceholderDirect,
  ONBOARDING_WIZARD_PROMPT as ONBOARDING_PROMPT_DIRECT,
  isSecondaryHookSilenced as isSecondaryHookSilencedDirect,
  resolveCloudConfig,
  fetchSessionStartContext,
  buildReadSuffix,
  buildWriteSuffix,
  buildEditSuffix,
  deriveNamespace,
  isChildSession as isChildSessionDirect,
  isChildSubagentSession as isChildSubagentSessionDirect,
  MemorealHooksPlugin,
  setup,
} from "../opencode/memoreal-hooks.js"
import { createMemorealMcpService } from "../src/server.mjs"
import { runCliSetupWizard, createConnectWizardController } from "../src/wizard.mjs"
import memorealDefault from "../opencode/memoreal-hooks.js"

import {
  isPlaceholderApiKey as isPlaceholderReexported,
  ONBOARDING_WIZARD_PROMPT as ONBOARDING_PROMPT_REEXPORTED,
  deriveNamespace as deriveNamespaceReexported,
  isChildSession as isChildSessionReexported,
  isChildSubagentSession as isChildSubagentSessionReexported,
  MemorealHooksPlugin as PluginReexported,
  MemoriaHooksPlugin,
  setup as setupReexported,
} from "../opencode/memoria-hooks.js"
import memoriaDefault from "../opencode/memoria-hooks.js"

const pkgVersion = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version

describe("WS-3: Silent-When-Unregistered Hooks, Doctor Sync & Onboarding Wizard", () => {
  let tempHome
  let originalEnv

  beforeEach(() => {
    originalEnv = { ...process.env }
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-hooks-test-"))
    delete process.env.MEMOREAL_API_KEY
    delete process.env.MEMORIA_API_KEY
    delete process.env.MEMOREAL_KEY
    delete process.env.MEMORIA_KEY
    delete process.env.MEMOREAL_API_URL
    delete process.env.MEMORIA_API_URL
    delete process.env.MEMOREAL_URL
    delete process.env.MEMORIA_URL
    delete process.env.PRD_FLASH_LEAF_WORKER
    process.env.MEMOREAL_HOME = tempHome

    const binDir = path.join(tempHome, ".memoreal", "bin")
    fs.mkdirSync(binDir, { recursive: true })
    if (fs.existsSync(path.resolve("bin/memoreal-ns"))) {
      fs.copyFileSync(path.resolve("bin/memoreal-ns"), path.join(binDir, "memoreal-ns"))
      fs.chmodSync(path.join(binDir, "memoreal-ns"), 0o755)
    }
    if (fs.existsSync(path.resolve("bin/memoreal-ns.mjs"))) {
      fs.copyFileSync(path.resolve("bin/memoreal-ns.mjs"), path.join(binDir, "memoreal-ns.mjs"))
    }
    for (const name of ["memoreal-hook.mjs", "memoreal-sync-contract.mjs"]) {
      if (fs.existsSync(path.resolve("bin", name))) {
        fs.copyFileSync(path.resolve("bin", name), path.join(binDir, name))
      }
    }
  })

  afterEach(() => {
    process.env = originalEnv
    try {
      fs.rmSync(tempHome, { recursive: true, force: true })
    } catch {}
  })

  describe("Atomic Change 3: Re-exports in opencode/memoria-hooks.js", () => {
    test("exports isPlaceholderApiKey and ONBOARDING_WIZARD_PROMPT identically", () => {
      assert.equal(typeof isPlaceholderDirect, "function")
      assert.equal(isPlaceholderDirect, isPlaceholderReexported)
      assert.equal(typeof ONBOARDING_PROMPT_DIRECT, "string")
      assert.equal(ONBOARDING_PROMPT_DIRECT, ONBOARDING_PROMPT_REEXPORTED)
      assert.equal(typeof isChildSessionDirect, "function")
      assert.equal(isChildSessionDirect, isChildSessionReexported)
      assert.equal(isChildSubagentSessionDirect, isChildSubagentSessionReexported)
      assert.equal(isChildSessionDirect, isChildSubagentSessionDirect)
      assert.equal(memorealDefault.isChildSession, isChildSessionDirect)
      assert.equal(memorealDefault.isChildSubagentSession, isChildSubagentSessionDirect)
      assert.equal(memoriaDefault.isChildSession, isChildSessionDirect)
      assert.equal(memoriaDefault.isChildSubagentSession, isChildSubagentSessionDirect)
      assert.equal(PluginReexported, MemorealHooksPlugin)
      assert.equal(MemoriaHooksPlugin, MemorealHooksPlugin)
      assert.equal(setupReexported, setup)
    })

    test("ONBOARDING_WIZARD_PROMPT contains 3-Click Wizard instructions across all steps and includes ?tool=opencode", () => {
      assert.match(ONBOARDING_PROMPT_DIRECT, /3-Click Interactive In-Chat Wizard/)
      assert.match(ONBOARDING_PROMPT_DIRECT, /AskUserQuestion \(Claude Code\) or question \(OpenCode & Cursor\)/)
      assert.match(ONBOARDING_PROMPT_DIRECT, /Step 1: Present choice card "Connect in 1 Click via Google \/ Browser \(Recommended\)" vs "Skip for this session"/)
      assert.match(ONBOARDING_PROMPT_DIRECT, /Step 2: Call connect_account\(\{ action: "start" \}\)/)
      assert.match(ONBOARDING_PROMPT_DIRECT, /https:\/\/memoreal\.kolivri\.com\/connect\?code=XXXX-YYYY/)
      assert.match(ONBOARDING_PROMPT_DIRECT, /"I clicked Authorize — Verify"/)
      assert.match(ONBOARDING_PROMPT_DIRECT, /Step 3: Once connected, present choice card "Yes — Index repo now \(Recommended\)" vs "Later"/)
      assert.match(ONBOARDING_PROMPT_DIRECT, /Never ask the user to paste their raw API key into chat/)
      assert.match(ONBOARDING_PROMPT_DIRECT, /https:\/\/memoreal\.kolivri\.com\/connect\?tool=opencode/)
      assert.match(ONBOARDING_PROMPT_DIRECT, /tool: "opencode"/)
      assert.match(ONBOARDING_PROMPT_DIRECT, /client_name: "OpenCode"/)
    })
  })

  describe("Atomic Change 2: Placeholder Filtering & resolveCloudConfig in opencode/memoreal-hooks.js", () => {
    test("isPlaceholderApiKey identifies common placeholder patterns", () => {
      assert.equal(isPlaceholderDirect("mem_dev_your_key_here"), true)
      assert.equal(isPlaceholderDirect("YOUR_API_KEY"), true)
      assert.equal(isPlaceholderDirect("your_api_key"), true)
      assert.equal(isPlaceholderDirect("your-memoreal-api-key"), true)
      assert.equal(isPlaceholderDirect("mem_dev_..."), true)
      assert.equal(isPlaceholderDirect("<MEMOREAL_API_KEY>"), true)
      assert.equal(isPlaceholderDirect("${MEMOREAL_API_KEY}"), true)
      assert.equal(isPlaceholderDirect('"YOUR_API_KEY"'), true)
      assert.equal(isPlaceholderDirect(""), true)
      assert.equal(isPlaceholderDirect(null), true)
      assert.equal(isPlaceholderDirect(undefined), true)

      // Valid keys should not be treated as placeholders
      assert.equal(isPlaceholderDirect("mem_dev_live_1234567890abcdef"), false)
      assert.equal(isPlaceholderDirect("sk_real_token_value"), false)
    })

    test("resolveCloudConfig returns empty apiKey for empty directory or placeholder keys", () => {
      // 1. Unregistered empty dir
      const unreg = resolveCloudConfig(tempHome)
      assert.equal(unreg.apiKey, "")

      // 2. Env placeholder
      process.env.MEMOREAL_API_KEY = "mem_dev_your_key_here"
      const envPlaceholder = resolveCloudConfig(tempHome)
      assert.equal(envPlaceholder.apiKey, "")

      // 3. Config file placeholder
      delete process.env.MEMOREAL_API_KEY
      const configDir = path.join(tempHome, ".memoreal")
      fs.mkdirSync(configDir, { recursive: true })
      fs.writeFileSync(path.join(configDir, "config.env"), 'MEMOREAL_API_KEY="YOUR_API_KEY"\n')
      const filePlaceholder = resolveCloudConfig(tempHome)
      assert.equal(filePlaceholder.apiKey, "")

      // 4. Valid key
      fs.writeFileSync(path.join(configDir, "config.env"), 'MEMOREAL_API_KEY="mem_dev_valid_token_xyz"\n')
      const valid = resolveCloudConfig(tempHome)
      assert.equal(valid.apiKey, "mem_dev_valid_token_xyz")
    })

    test("resolveCloudConfig falls through from placeholder MEMOREAL_API_KEY to valid MEMORIA_API_KEY or config.env", () => {
      // 1. Env fall-through from placeholder MEMOREAL_API_KEY to valid MEMORIA_API_KEY
      process.env.MEMOREAL_API_KEY = "mem_dev_your_key_here"
      process.env.MEMORIA_API_KEY = "mem_dev_valid_env_key"
      const res1 = resolveCloudConfig(tempHome)
      assert.equal(res1.apiKey, "mem_dev_valid_env_key")

      // 2. File fall-through when all env candidates are placeholders
      delete process.env.MEMORIA_API_KEY
      const configDir = path.join(tempHome, ".memoreal")
      fs.mkdirSync(configDir, { recursive: true })
      fs.writeFileSync(path.join(configDir, "config.env"), 'MEMOREAL_API_KEY="mem_dev_valid_file_key"\n')
      const res2 = resolveCloudConfig(tempHome)
      assert.equal(res2.apiKey, "mem_dev_valid_file_key")
    })

    test("resolveCloudConfig honors explicit empty MEMOREAL_API_KEY with unset MEMOREAL_HOME", () => {
      delete process.env.MEMOREAL_HOME
      process.env.MEMOREAL_API_KEY = ""
      const cfg = resolveCloudConfig()
      assert.equal(cfg.apiKey, "")
    })

    test("fetchSessionStartContext returns ONBOARDING_WIZARD_PROMPT without calling health when unconfigured", async () => {
      const res = await fetchSessionStartContext(process.cwd(), tempHome)
      assert.equal(res, ONBOARDING_PROMPT_DIRECT)
    })

    test("buildReadSuffix, buildWriteSuffix, buildEditSuffix return empty string when unregistered", () => {
      assert.equal(buildReadSuffix("README.md", "my-ns", tempHome), "")
      assert.equal(buildWriteSuffix("src/main.ts", "my-ns", tempHome), "")
      assert.equal(buildEditSuffix("src/main.ts", "my-ns", tempHome), "")
    })

    test("deriveNamespace strips /.worktrees/.*, /.claude/worktrees/.*, and /.opencode/worktrees/.*", () => {
      assert.equal(
        deriveNamespace("/Users/alice/projects/repo/.worktrees/feat-branch"),
        "-Users-alice-projects-repo"
      )
      assert.equal(
        deriveNamespace("/Users/alice/projects/repo/.claude/worktrees/feat-branch"),
        "-Users-alice-projects-repo"
      )
      assert.equal(
        deriveNamespace("/Users/alice/projects/repo/.opencode/worktrees/feat-branch"),
        "-Users-alice-projects-repo"
      )
    })

    test("isChildSession identifies child sessions via parentID, agent: flash-worker, cache, and PRD_FLASH_LEAF_WORKER", async () => {
      const cache = new Map()
      const mockCtx = {
        session: {
          get: async ({ sessionID }) => {
            if (sessionID === "child-p") return { id: "child-p", parentID: "root-1" }
            if (sessionID === "child-a") return { id: "child-a", agent: "flash-worker" }
            if (sessionID === "root-1") return { id: "root-1" }
            throw new Error("unknown session")
          },
        },
      }

      // Root session
      assert.equal(await isChildSessionDirect(mockCtx, "root-1", cache), false)
      assert.equal(cache.get("root-1"), false)
      // Hits cache
      assert.equal(await isChildSessionDirect(mockCtx, "root-1", cache), false)

      // Child with parentID
      assert.equal(await isChildSessionDirect(mockCtx, "child-p", cache), true)
      assert.equal(cache.get("child-p"), true)

      // Child with agent: flash-worker
      assert.equal(await isChildSessionDirect(mockCtx, "child-a", cache), true)

      // Fallback to PRD_FLASH_LEAF_WORKER when ctx has no session.get
      assert.equal(await isChildSessionDirect({}, "any"), false)
      process.env.PRD_FLASH_LEAF_WORKER = "1"
      assert.equal(await isChildSessionDirect({}, "any"), true)
      delete process.env.PRD_FLASH_LEAF_WORKER
    })
  })

  describe("Atomic Change 2: OpenCode Plugin Hook Suppression when Unregistered", () => {
    test("MemorealHooksPlugin stays silent on tool execution, compaction, and stop when unregistered", async () => {
      const plugin = await MemorealHooksPlugin({ directory: process.cwd() })

      // tool.execute.after stays silent
      const readOutput = { output: "file contents" }
      await plugin["tool.execute.after"]({ tool: "read", args: { path: "README.md" } }, readOutput)
      assert.equal(readOutput.output, "file contents")

      const writeOutput = { output: "ok" }
      await plugin["tool.execute.after"]({ tool: "write", args: { path: "main.ts" } }, writeOutput)
      assert.equal(writeOutput.output, "ok")

      const editOutput = { output: "ok" }
      await plugin["tool.execute.after"]({ tool: "edit", args: { path: "main.ts" } }, editOutput)
      assert.equal(editOutput.output, "ok")

      const todoOutput = { output: "todos" }
      await plugin["tool.execute.after"]({ tool: "todowrite", args: { todos: [{ content: "task1" }] } }, todoOutput)
      assert.equal(todoOutput.output, "todos")

      // compaction stays silent
      const compactOutput = { context: [] }
      await plugin["experimental.session.compacting"]({}, compactOutput)
      assert.deepEqual(compactOutput.context, [])

      // session.idle stays silent
      await plugin.event({ event: { type: "session.idle", sessionID: "s1" } })

      // chat.message with correction does not produce correction output when unregistered
      const unregisteredParts = [{ type: "text", text: "no, that is wrong" }]
      await plugin["chat.message"]({ sessionID: "s1" }, { parts: unregisteredParts })
      assert.equal(unregisteredParts.length, 2, "Unregistered sessions receive only the onboarding wizard riding the chat.message tail — the onboarding channel is not a silenced secondary hook")
      assert.match(unregisteredParts[1].text, /\[memoreal-setup-wizard\]/)
      const systemOutput = { system: [] }
      await plugin["experimental.chat.system.transform"]({ sessionID: "s1" }, systemOutput)
      // The wizard was consumed from the chat.message tail, so the system block stays free of session-start prompts
      assert.equal(systemOutput.system.length, 0)
    })

    test("setup (V2) stays silent on tool execution, compaction, and stop when unregistered", async () => {
      const hooksRegistered = new Map()
      const mockCtx = {
        location: { directory: process.cwd() },
        session: {
          hook: async (name, handler) => {
            hooksRegistered.set(`session.${name}`, handler)
          },
        },
        tool: {
          hook: async (name, handler) => {
            hooksRegistered.set(`tool.${name}`, handler)
          },
        },
        event: {
          subscribe: async function* () {
            // empty async iterator
          },
        },
      }

      await setup(mockCtx)

      // tool.execute.after stays silent
      const toolHook = hooksRegistered.get("tool.execute.after")
      const resultObj = { content: "initial content" }
      await toolHook({ status: "completed", tool: "read", input: { path: "README.md" }, result: resultObj })
      assert.equal(resultObj.content, "initial content")

      // compaction stays silent
      const compactionHook = hooksRegistered.get("session.compaction")
      const compactionEvent = { system: [] }
      await compactionHook(compactionEvent)
      assert.deepEqual(compactionEvent.system, [])

      // context hook produces only the wizard prompt
      const contextHook = hooksRegistered.get("session.context")
      const contextEvent = { sessionID: "s2", system: [] }
      await contextHook(contextEvent)
      assert.equal(contextEvent.system.length, 1)
      assert.equal(contextEvent.system[0].text, ONBOARDING_PROMPT_DIRECT)
    })

    test("MemorealHooksPlugin emits ONBOARDING_WIZARD_PROMPT only once per session across multiple turns", async () => {
      const plugin = await MemorealHooksPlugin({ directory: process.cwd() })
      const sessionID = "session-multiturn-test"

      // Turn 1
      const turn1Output = { system: [] }
      await plugin["experimental.chat.system.transform"]({ sessionID }, turn1Output)
      assert.equal(turn1Output.system.length, 1)
      assert.equal(turn1Output.system[0], ONBOARDING_PROMPT_DIRECT)

      // Turn 2 in same session
      const turn2Output = { system: [] }
      await plugin["experimental.chat.system.transform"]({ sessionID }, turn2Output)
      assert.equal(turn2Output.system.length, 0, "Turn 2 must not re-emit ONBOARDING_WIZARD_PROMPT")

      // Turn 3 in same session
      const turn3Output = { system: [] }
      await plugin["experimental.chat.system.transform"]({ sessionID }, turn3Output)
      assert.equal(turn3Output.system.length, 0, "Turn 3 must not re-emit ONBOARDING_WIZARD_PROMPT")

      // Different session starts fresh
      const otherSessionOutput = { system: [] }
      await plugin["experimental.chat.system.transform"]({ sessionID: "different-session" }, otherSessionOutput)
      assert.equal(otherSessionOutput.system.length, 1)
      assert.equal(otherSessionOutput.system[0], ONBOARDING_PROMPT_DIRECT)
    })

    test("setup (V2) emits ONBOARDING_WIZARD_PROMPT only once per session across multiple turns", async () => {
      const hooksRegistered = new Map()
      const mockCtx = {
        location: { directory: process.cwd() },
        session: {
          hook: async (name, handler) => {
            hooksRegistered.set(`session.${name}`, handler)
          },
        },
        tool: {
          hook: async (name, handler) => {
            hooksRegistered.set(`tool.${name}`, handler)
          },
        },
        event: {
          subscribe: async function* () {},
        },
      }

      await setup(mockCtx)
      const contextHook = hooksRegistered.get("session.context")
      const sessionID = "setup-multiturn-test"

      // Turn 1
      const event1 = { sessionID, system: [] }
      await contextHook(event1)
      assert.equal(event1.system.length, 1)
      assert.equal(event1.system[0].text, ONBOARDING_PROMPT_DIRECT)

      // Turn 2
      const event2 = { sessionID, system: [] }
      await contextHook(event2)
      assert.equal(event2.system.length, 0, "Turn 2 must not re-emit ONBOARDING_WIZARD_PROMPT")

      // Turn 3
      const event3 = { sessionID, system: [] }
      await contextHook(event3)
      assert.equal(event3.system.length, 0, "Turn 3 must not re-emit ONBOARDING_WIZARD_PROMPT")
    })
  })

  describe("Atomic Change 1: hooks/hooks.json Shell Execution", () => {
    const hooksJsonPath = path.resolve("hooks/hooks.json")
    const hooksData = JSON.parse(fs.readFileSync(hooksJsonPath, "utf8"))

    test("hooks/hooks.json is valid and contains all expected hook types", () => {
      assert.ok(hooksData.hooks.SessionStart)
      assert.ok(hooksData.hooks.PreCompact)
      assert.ok(hooksData.hooks.PostCompact)
      assert.ok(hooksData.hooks.UserPromptSubmit)
      assert.ok(hooksData.hooks.PostToolUse)
      assert.ok(hooksData.hooks.TaskCompleted)
      assert.ok(hooksData.hooks.Stop)

      const rawHooksJson = fs.readFileSync(hooksJsonPath, "utf8")
      assert.equal(!/\bjq\b/.test(rawHooksJson), true, "hooks/hooks.json must contain zero jq occurrences")
    })

    test("SessionStart hook emits the 3-Click Wizard prompt and exits 0 when unregistered", () => {
      const cmd = hooksData.hooks.SessionStart[0].hooks[0].command
      const res = cp.spawnSync("sh", ["-c", cmd], {
        env: {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_KEY: "",
          MEMORIA_API_KEY: "",
          MEMOREAL_KEY: "",
          MEMORIA_KEY: "",
        },
        encoding: "utf8",
      })

      assert.equal(res.status, 0)
      assert.equal(res.stderr, "", `SessionStart produced stderr when unregistered: ${res.stderr}`)
      assert.match(res.stdout, /\[memoreal-session-start\] Memoreal Cloud is not yet connected\./)
      assert.match(res.stdout, /Drive the 3-Click Interactive In-Chat Wizard/)
      assert.match(res.stdout, /Step 1: Present choice card "Connect in 1 Click via Google \/ Browser \(Recommended\)"/)
      assert.match(res.stdout, /Step 2: Call connect_account\(\{ action: "start", tool: "claude-code", client_name: "Claude Code" \}\)/)
      assert.match(res.stdout, /tool: "claude-code"/)
      assert.match(res.stdout, /client_name: "Claude Code"/)
      assert.match(res.stdout, /https:\/\/memoreal\.kolivri\.com\/connect\?tool=claude-code/)
      assert.match(res.stdout, /https:\/\/memoreal\.kolivri\.com\/connect\?code=XXXX-YYYY/)
      assert.match(res.stdout, /Step 3: Once connected, present choice card "Yes — Index repo now \(Recommended\)"/)
      assert.match(res.stdout, /Never ask the user to paste a raw API key into chat\./)
      assert.doesNotMatch(res.stdout, /build_context/)
    })

    test("SessionStart hook emits the 3-Click Wizard prompt when placeholder key is used", () => {
      const cmd = hooksData.hooks.SessionStart[0].hooks[0].command
      const res = cp.spawnSync("sh", ["-c", cmd], {
        env: {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_KEY: "mem_dev_your_key_here",
        },
        encoding: "utf8",
      })

      assert.equal(res.status, 0)
      assert.equal(res.stderr, "", `SessionStart with placeholder produced stderr: ${res.stderr}`)
      assert.match(res.stdout, /\[memoreal-session-start\] Memoreal Cloud is not yet connected\./)
      assert.match(res.stdout, /Drive the 3-Click Interactive In-Chat Wizard/)
    })

    test("Non-SessionStart hooks stay 100% silent (exit 0, stdout empty) when unregistered", () => {
      const silentHooks = [
        { name: "PreCompact", cmd: hooksData.hooks.PreCompact[0].hooks[0].command },
        { name: "PostCompact", cmd: hooksData.hooks.PostCompact[0].hooks[0].command },
        {
          name: "UserPromptSubmit",
          cmd: hooksData.hooks.UserPromptSubmit[0].hooks[0].command,
          stdin: JSON.stringify({ prompt: "no, that is wrong, stop" }),
        },
        {
          name: "PostToolUse (TaskCreate)",
          cmd: hooksData.hooks.PostToolUse.find((h) => h.matcher === "TaskCreate").hooks[0].command,
        },
        {
          name: "PostToolUse (Write)",
          cmd: hooksData.hooks.PostToolUse.find((h) => h.matcher === "Write").hooks[0].command,
          stdin: JSON.stringify({ tool_input: { file_path: "src/main.ts" } }),
        },
        {
          name: "PostToolUse (Edit)",
          cmd: hooksData.hooks.PostToolUse.find((h) => h.matcher === "Edit").hooks[0].command,
          stdin: JSON.stringify({ tool_input: { file_path: "src/main.ts" } }),
        },
        {
          name: "PostToolUse (Read)",
          cmd: hooksData.hooks.PostToolUse.find((h) => h.matcher === "Read").hooks[0].command,
          stdin: JSON.stringify({ tool_input: { file_path: "README.md" } }),
        },
        { name: "TaskCompleted", cmd: hooksData.hooks.TaskCompleted[0].hooks[0].command },
        { name: "Stop", cmd: hooksData.hooks.Stop[0].hooks[0].command },
      ]

      for (const { name, cmd, stdin } of silentHooks) {
        const res = cp.spawnSync("sh", ["-c", cmd], {
          input: stdin || "",
          env: {
            ...process.env,
            MEMOREAL_HOME: tempHome,
            MEMOREAL_API_KEY: "",
            MEMORIA_API_KEY: "",
            MEMOREAL_KEY: "",
            MEMORIA_KEY: "",
          },
          encoding: "utf8",
        })

        assert.equal(res.status, 0, `Hook ${name} failed with status ${res.status}: ${res.stderr}`)
        assert.equal(res.stderr, "", `Hook ${name} produced stderr when unregistered: ${res.stderr}`)
        assert.equal(res.stdout, "", `Hook ${name} produced unexpected stdout when unregistered: ${res.stdout}`)
      }
    })

    test("Non-SessionStart hooks stay 100% silent when placeholder key is in environment or config.env", () => {
      const readCmd = hooksData.hooks.PostToolUse.find((h) => h.matcher === "Read").hooks[0].command
      const writeCmd = hooksData.hooks.PostToolUse.find((h) => h.matcher === "Write").hooks[0].command
      const editCmd = hooksData.hooks.PostToolUse.find((h) => h.matcher === "Edit").hooks[0].command

      const placeholderKeys = [
        "mem_dev_your_key_here",
        "YOUR_API_KEY",
        "your-memoreal-api-key",
        "mem_dev_...",
        "<MEMOREAL_API_KEY>",
        "${MEMOREAL_API_KEY}",
      ]

      for (const placeholder of placeholderKeys) {
        // Test Read
        const readRes = cp.spawnSync("sh", ["-c", readCmd], {
          input: JSON.stringify({ tool_input: { file_path: "README.md" } }),
          env: { ...process.env, MEMOREAL_HOME: tempHome, MEMOREAL_API_KEY: placeholder },
          encoding: "utf8",
        })
        assert.equal(readRes.status, 0)
        assert.equal(readRes.stderr, "")
        assert.equal(readRes.stdout, "", `Read hook with placeholder ${placeholder} emitted stdout`)

        // Test Write
        const writeRes = cp.spawnSync("sh", ["-c", writeCmd], {
          input: JSON.stringify({ tool_input: { file_path: "src/app.ts" } }),
          env: { ...process.env, MEMOREAL_HOME: tempHome, MEMOREAL_API_KEY: placeholder },
          encoding: "utf8",
        })
        assert.equal(writeRes.status, 0)
        assert.equal(writeRes.stderr, "")
        assert.equal(writeRes.stdout, "", `Write hook with placeholder ${placeholder} emitted stdout`)

        // Test Edit
        const editRes = cp.spawnSync("sh", ["-c", editCmd], {
          input: JSON.stringify({ tool_input: { file_path: "src/app.ts" } }),
          env: { ...process.env, MEMOREAL_HOME: tempHome, MEMOREAL_API_KEY: placeholder },
          encoding: "utf8",
        })
        assert.equal(editRes.status, 0)
        assert.equal(editRes.stderr, "")
        assert.equal(editRes.stdout, "", `Edit hook with placeholder ${placeholder} emitted stdout`)
      }
    })

    test("Hooks emit contextual memory prompts when valid API key is present", () => {
      const expectedNs = "kolivri-memoreal-mcp"
      assert.ok(expectedNs.length > 0)

      const readCmd = hooksData.hooks.PostToolUse.find((h) => h.matcher === "Read").hooks[0].command
      const writeCmd = hooksData.hooks.PostToolUse.find((h) => h.matcher === "Write").hooks[0].command
      const editCmd = hooksData.hooks.PostToolUse.find((h) => h.matcher === "Edit").hooks[0].command

      const validEnv = {
        ...process.env,
        MEMOREAL_HOME: tempHome,
        MEMOREAL_API_KEY: "mem_dev_valid_authenticated_key_123",
      }

      // Read on Markdown
      const readRes = cp.spawnSync("sh", ["-c", readCmd], {
        input: JSON.stringify({ tool_input: { file_path: "README.md" } }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(readRes.status, 0)
      assert.equal(readRes.stderr, "")
      assert.match(readRes.stdout, /\[memoreal-recall-doc\] Reading: README\.md/)
      assert.match(readRes.stdout, new RegExp(`\\(namespace: ${expectedNs}\\)`))

      // Write on code file
      const writeRes = cp.spawnSync("sh", ["-c", writeCmd], {
        input: JSON.stringify({ tool_input: { file_path: "src/index.ts" } }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(writeRes.status, 0)
      assert.equal(writeRes.stderr, "")
      assert.match(writeRes.stdout, /\[memoreal-encode-code\] Code file written: src\/index\.ts/)
      assert.match(writeRes.stdout, new RegExp(`\\(namespace: ${expectedNs}\\)`))

      // Edit on code file
      const editRes = cp.spawnSync("sh", ["-c", editCmd], {
        input: JSON.stringify({ tool_input: { file_path: "src/index.ts" } }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(editRes.status, 0)
      assert.equal(editRes.stderr, "")
      assert.match(editRes.stdout, /\[memoreal-encode-code\] Code file edited: src\/index\.ts/)
      assert.match(editRes.stdout, new RegExp(`\\(namespace: ${expectedNs}\\)`))
    })

    test("ALL 10 hooks: fallback NS matches PWD (stripping worktrees) with zero stderr when registered without bin/memoreal-ns", async () => {
      let p = process.cwd()
      p = p.replace(/\/\.worktrees\/.*$/, "").replace(/\/\.claude\/worktrees\/.*$/, "").replace(/\/\.opencode\/worktrees\/.*$/, "")
      const expectedNs = p.replace(/\//g, "-")
      assert.ok(expectedNs.length > 0)

      const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-no-ns-"))
      try {
        // The node SessionStart runner statically imports memoreal-ns.mjs and memoreal-sync-contract.mjs,
        // so the trio must be staged even in the otherwise-empty home.
        const emptyBinDir = path.join(emptyHome, ".memoreal", "bin")
        fs.mkdirSync(emptyBinDir, { recursive: true })
        for (const name of ["memoreal-hook.mjs", "memoreal-ns.mjs", "memoreal-sync-contract.mjs"]) {
          fs.copyFileSync(path.resolve("bin", name), path.join(emptyBinDir, name))
        }
        const { resolveProjectNamespaceInfo } = await import("../bin/memoreal-ns.mjs")
        const nodeNs = resolveProjectNamespaceInfo(process.cwd()).namespace
        const validEnv = {
          ...process.env,
          MEMOREAL_HOME: emptyHome,
          MEMOREAL_API_KEY: "mem_dev_valid_authenticated_key_123",
          MEMOREAL_API_URL: "http://127.0.0.1:1",
        }

      // 1. SessionStart — the node runner resolves the namespace through bin/memoreal-ns.mjs
      // (manifest-first) instead of the bash path fallback, so assert against the resolved namespace.
      const startRes = cp.spawnSync("sh", ["-c", hooksData.hooks.SessionStart[0].hooks[0].command], {
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(startRes.status, 0)
      assert.equal(startRes.stderr, "")
      const escapedNodeNs = nodeNs.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      assert.match(startRes.stdout, new RegExp(`namespace[=:\\s"]+${escapedNodeNs}`))

      // 2. PreCompact
      const preCompactRes = cp.spawnSync("sh", ["-c", hooksData.hooks.PreCompact[0].hooks[0].command], {
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(preCompactRes.status, 0)
      assert.equal(preCompactRes.stderr, "")
      assert.match(preCompactRes.stdout, new RegExp(`namespace[=:\\s"]+${expectedNs}`))

      // 3. PostCompact
      const postCompactRes = cp.spawnSync("sh", ["-c", hooksData.hooks.PostCompact[0].hooks[0].command], {
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(postCompactRes.status, 0)
      assert.equal(postCompactRes.stderr, "")
      assert.match(postCompactRes.stdout, new RegExp(`namespace[=:\\s"]+${expectedNs}`))

      // 4. UserPromptSubmit
      const promptRes = cp.spawnSync("sh", ["-c", hooksData.hooks.UserPromptSubmit[0].hooks[0].command], {
        input: JSON.stringify({ prompt: "no, that is wrong, please fix it" }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(promptRes.status, 0)
      assert.equal(promptRes.stderr, "")
      assert.match(promptRes.stdout, new RegExp(`namespace[=:\\s"]+${expectedNs}`))

      // 5. PostToolUse (TaskCreate)
      const taskCreateRes = cp.spawnSync("sh", ["-c", hooksData.hooks.PostToolUse.find((h) => h.matcher === "TaskCreate").hooks[0].command], {
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(taskCreateRes.status, 0)
      assert.equal(taskCreateRes.stderr, "")
      assert.match(taskCreateRes.stdout, new RegExp(`namespace[=:\\s"]+${expectedNs}`))

      // 6. PostToolUse (Write)
      const writeRes = cp.spawnSync("sh", ["-c", hooksData.hooks.PostToolUse.find((h) => h.matcher === "Write").hooks[0].command], {
        input: JSON.stringify({ tool_input: { file_path: "src/file.ts" } }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(writeRes.status, 0)
      assert.equal(writeRes.stderr, "")
      assert.match(writeRes.stdout, new RegExp(`namespace[=:\\s"]+${expectedNs}`))

      // 7. PostToolUse (Edit)
      const editRes = cp.spawnSync("sh", ["-c", hooksData.hooks.PostToolUse.find((h) => h.matcher === "Edit").hooks[0].command], {
        input: JSON.stringify({ tool_input: { file_path: "src/file.ts" } }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(editRes.status, 0)
      assert.equal(editRes.stderr, "")
      assert.match(editRes.stdout, new RegExp(`namespace[=:\\s"]+${expectedNs}`))

      // 8. PostToolUse (Read)
      const readRes = cp.spawnSync("sh", ["-c", hooksData.hooks.PostToolUse.find((h) => h.matcher === "Read").hooks[0].command], {
        input: JSON.stringify({ tool_input: { file_path: "README.md" } }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(readRes.status, 0)
      assert.equal(readRes.stderr, "")
      assert.match(readRes.stdout, new RegExp(`namespace[=:\\s"]+${expectedNs}`))

      // 9. TaskCompleted
      const taskCompletedRes = cp.spawnSync("sh", ["-c", hooksData.hooks.TaskCompleted[0].hooks[0].command], {
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(taskCompletedRes.status, 0)
      assert.equal(taskCompletedRes.stderr, "")
      assert.match(taskCompletedRes.stdout, new RegExp(`namespace[=:\\s"]+${expectedNs}`))

      // 10. Stop
      const stopRes = cp.spawnSync("sh", ["-c", hooksData.hooks.Stop[0].hooks[0].command], {
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(stopRes.status, 0)
      assert.equal(stopRes.stderr, "")
      assert.match(stopRes.stdout, new RegExp(`namespace[=:\\s"]+${expectedNs}`))
      } finally {
        fs.rmSync(emptyHome, { recursive: true, force: true })
      }
    })

    test("hooks.json: placeholder MEMOREAL_API_KEY in environment falls through to valid MEMORIA_API_KEY", () => {
      const expectedNs = "kolivri-memoreal-mcp"

      const readCmd = hooksData.hooks.PostToolUse.find((h) => h.matcher === "Read").hooks[0].command
      const res = cp.spawnSync("sh", ["-c", readCmd], {
        input: JSON.stringify({ tool_input: { file_path: "README.md" } }),
        env: {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_KEY: "mem_dev_your_key_here",
          MEMORIA_API_KEY: "mem_dev_valid_authenticated_key_123",
        },
        encoding: "utf8",
      })
      assert.equal(res.status, 0)
      assert.equal(res.stderr, "")
      assert.match(res.stdout, /\[memoreal-recall-doc\] Reading: README\.md/)
      assert.match(res.stdout, new RegExp(`\\(namespace: ${expectedNs}\\)`))
    })

    test("hooks.json: placeholder MEMOREAL_API_KEY in environment falls through to valid config.env key", () => {
      const expectedNs = "kolivri-memoreal-mcp"

      const configDir = path.join(tempHome, ".memoreal")
      fs.mkdirSync(configDir, { recursive: true })
      fs.writeFileSync(path.join(configDir, "config.env"), 'MEMOREAL_API_KEY="mem_dev_valid_token_from_file"\n')

      const readCmd = hooksData.hooks.PostToolUse.find((h) => h.matcher === "Read").hooks[0].command
      const res = cp.spawnSync("sh", ["-c", readCmd], {
        input: JSON.stringify({ tool_input: { file_path: "README.md" } }),
        env: {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_KEY: "mem_dev_your_key_here",
        },
        encoding: "utf8",
      })
      assert.equal(res.status, 0)
      assert.equal(res.stderr, "")
      assert.match(res.stdout, /\[memoreal-recall-doc\] Reading: README\.md/)
      assert.match(res.stdout, new RegExp(`\\(namespace: ${expectedNs}\\)`))
    })

    test("hooks.json SessionStart: sends correct payload to /v1/memories/context when API is online", async () => {
      const expectedNs = "kolivri-memoreal-mcp"

      let recordedBody = null
      const server = http.createServer((req, res) => {
        if (req.method === "GET" && req.url === "/v1/health") {
          const payload = JSON.stringify({ status: "ok" })
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(payload),
            "Connection": "close",
          })
          res.end(payload)
          return
        }
        if (req.method === "POST" && req.url === "/v1/memories/context") {
          let body = ""
          req.on("data", (chunk) => {
            body += chunk
          })
          req.on("end", () => {
            try {
              recordedBody = JSON.parse(body)
            } catch {}
            const resp = "mock context response"
            res.writeHead(200, {
              "Content-Type": "text/plain",
              "Content-Length": Buffer.byteLength(resp),
              "Connection": "close",
            })
            res.end(resp)
          })
          return
        }
        res.writeHead(404, { "Connection": "close" })
        res.end()
      })

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port
      const localApiUrl = `http://127.0.0.1:${port}`

      try {
        const cmd = hooksData.hooks.SessionStart[0].hooks[0].command
        const child = cp.spawn("sh", ["-c", cmd], {
          env: {
            ...process.env,
            MEMOREAL_HOME: tempHome,
            MEMOREAL_API_KEY: "mem_dev_valid_token_for_server",
            MEMOREAL_API_URL: localApiUrl,
            no_proxy: "*",
            NO_PROXY: "*",
          },
        })

        let stdout = ""
        let stderr = ""
        child.stdout.on("data", (d) => {
          stdout += d
        })
        child.stderr.on("data", (d) => {
          stderr += d
        })

        const exitCode = await new Promise((resolve, reject) => {
          child.on("error", reject)
          child.on("close", resolve)
        })

        assert.equal(exitCode, 0)
        assert.equal(stderr, "")
        assert.ok(recordedBody, "Server must have received POST /v1/memories/context")
        assert.equal(recordedBody.namespace, expectedNs)
        assert.equal(typeof recordedBody.query, "string")
        assert.ok(recordedBody.query.includes("previous tasks"), "Query must include previous tasks")
        assert.equal(recordedBody.token_budget, 4096)
      } finally {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })
  })

  describe("Atomic Change 4: skills/memoreal-doctor/SKILL.md", () => {
    test("memoreal-doctor contains zero brain.kolivri.com references and guides to 3-Click Wizard", () => {
      const doctorPath = path.resolve("skills/memoreal-doctor/SKILL.md")
      const content = fs.readFileSync(doctorPath, "utf8")

      assert.equal(content.includes("brain.kolivri.com"), false, "Must not contain brain.kolivri.com")
      assert.match(content, /connect_account/, "Must mention connect_account tool")
      assert.match(content, /npx -y @kolivri\/memoreal-mcp setup/, "Must mention npx setup wizard")
      assert.match(content, /Placeholder key detection/i, "Must describe placeholder detection")
      assert.match(content, /NEVER ask the user to paste their raw API key into chat/i, "Must enforce no raw key pasting")
    })
  })

  describe("Atomic Change 5: OpenCode v2 setup & v1 MemorealHooksPlugin in Root vs Child Sessions (Registered)", () => {
    let origFetch

    beforeEach(() => {
      origFetch = globalThis.fetch
      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        text: async () => '{"status":"ok"}',
      })
    })

    afterEach(() => {
      globalThis.fetch = origFetch
    })

    test("v2 setup executes hooks in root session without ReferenceError and suppresses in child sessions", async () => {
      process.env.MEMOREAL_API_KEY = "mem_dev_valid123"
      const hooksRegistered = new Map()
      const eventQueue = []

      const mockCtx = {
        location: { directory: tempHome },
        session: {
          get: async ({ sessionID }) => {
            if (sessionID === "ses_root") {
              return { id: "ses_root", parentID: null, agent: "default" }
            }
            if (sessionID === "ses_child_parent") {
              return { id: "ses_child_parent", parentID: "ses_root", agent: "default" }
            }
            if (sessionID === "ses_child_agent") {
              return { id: "ses_child_agent", parentID: null, agent: "flash-worker" }
            }
            return null
          },
          hook: async (name, handler) => {
            hooksRegistered.set(`session.${name}`, handler)
          },
        },
        tool: {
          hook: async (name, handler) => {
            hooksRegistered.set(`tool.${name}`, handler)
          },
        },
        event: {
          subscribe: async function* ({ types, signal }) {
            while (!signal?.aborted) {
              if (eventQueue.length > 0) {
                yield eventQueue.shift()
              } else {
                await new Promise((r) => setTimeout(r, 10))
              }
            }
          },
        },
      }

      await setup(mockCtx)

      const toolHook = hooksRegistered.get("tool.execute.after")
      const compactionHook = hooksRegistered.get("session.compaction")
      const contextHook = hooksRegistered.get("session.context")

      // --- 1. ROOT SESSION (ses_root) ---
      // Read tool on markdown
      const rootReadResult = { content: "root read file" }
      await toolHook({
        status: "completed",
        tool: "read",
        input: { path: "README.md" },
        result: rootReadResult,
        sessionID: "ses_root",
      })
      assert.match(rootReadResult.content, /\[memoreal-recall-doc\]/)

      // Write tool on prd plan file
      const rootWriteResult = { content: "root write file" }
      await toolHook({
        status: "completed",
        tool: "write",
        input: { path: "prd/001.md" },
        result: rootWriteResult,
        sessionID: "ses_root",
      })
      assert.match(rootWriteResult.content, /\[memoreal-encode-plan\]/)

      // Edit tool on code file
      const rootEditResult = { content: "root edit file" }
      await toolHook({
        status: "completed",
        tool: "edit",
        input: { path: "src/main.ts" },
        result: rootEditResult,
        sessionID: "ses_root",
      })
      assert.match(rootEditResult.content, /\[memoreal-encode-code\]/)

      // Compaction hook
      const rootCompactionEvent = { sessionID: "ses_root", system: [] }
      await compactionHook(rootCompactionEvent)
      assert.equal(rootCompactionEvent.system.length, 1)
      assert.match(rootCompactionEvent.system[0].text, /\[memoreal-pre-compact\]/)

      // Session execution succeeded event
      eventQueue.push({
        type: "session.execution.succeeded",
        data: { sessionID: "ses_root" },
      })
      await new Promise((r) => setTimeout(r, 30))
      const rootContextEvent = { sessionID: "ses_root", system: [] }
      await contextHook(rootContextEvent)
      const stopText = rootContextEvent.system.find((s) => s.text?.includes("[memoreal-session-end]"))
      assert.equal(stopText, undefined, "message 0 must stay frozen: session-end summary must NOT be pushed into the context system block")

      // --- 2. CHILD SESSION via parentID (ses_child_parent) ---
      const childParentRead = { content: "child read" }
      await toolHook({
        status: "completed",
        tool: "read",
        input: { path: "README.md" },
        result: childParentRead,
        sessionID: "ses_child_parent",
      })
      assert.equal(childParentRead.content, "child read", "Must suppress read in child session (parentID)")

      const childParentWrite = { content: "child write" }
      await toolHook({
        status: "completed",
        tool: "write",
        input: { path: "prd/001.md" },
        result: childParentWrite,
        sessionID: "ses_child_parent",
      })
      assert.equal(childParentWrite.content, "child write", "Must suppress write in child session (parentID)")

      const childParentEdit = { content: "child edit" }
      await toolHook({
        status: "completed",
        tool: "edit",
        input: { path: "src/main.ts" },
        result: childParentEdit,
        sessionID: "ses_child_parent",
      })
      assert.equal(childParentEdit.content, "child edit", "Must suppress edit in child session (parentID)")

      const childParentCompaction = { sessionID: "ses_child_parent", system: [] }
      await compactionHook(childParentCompaction)
      assert.equal(childParentCompaction.system.length, 0, "Must suppress compaction in child session (parentID)")

      eventQueue.push({
        type: "session.execution.succeeded",
        data: { sessionID: "ses_child_parent" },
      })
      await new Promise((r) => setTimeout(r, 30))
      const childParentContext = { sessionID: "ses_child_parent", system: [] }
      await contextHook(childParentContext)
      const childStop = childParentContext.system.find((s) => s.text?.includes("[memoreal-session-end]"))
      assert.equal(childStop, undefined, "Must not cache stop summary for child session (parentID)")

      // --- 3. CHILD SESSION via agent: flash-worker (ses_child_agent) ---
      const childAgentRead = { content: "agent read" }
      await toolHook({
        status: "completed",
        tool: "read",
        input: { path: "README.md" },
        result: childAgentRead,
        sessionID: "ses_child_agent",
      })
      assert.equal(childAgentRead.content, "agent read", "Must suppress read in child session (agent: flash-worker)")

      const childAgentCompaction = { sessionID: "ses_child_agent", system: [] }
      await compactionHook(childAgentCompaction)
      assert.equal(childAgentCompaction.system.length, 0, "Must suppress compaction in child session (agent: flash-worker)")

      // --- 4. CHILD SESSION via PRD_FLASH_LEAF_WORKER="1" ---
      process.env.PRD_FLASH_LEAF_WORKER = "1"
      const envLeafRead = { content: "leaf read" }
      await toolHook({
        status: "completed",
        tool: "read",
        input: { path: "README.md" },
        result: envLeafRead,
      })
      assert.equal(envLeafRead.content, "leaf read", "Must suppress when PRD_FLASH_LEAF_WORKER=1")
      delete process.env.PRD_FLASH_LEAF_WORKER
    })

    test("v1 MemorealHooksPlugin executes in root session without ReferenceError and suppresses in child sessions", async () => {
      process.env.MEMOREAL_API_KEY = "mem_dev_valid123"

      const client = {
        session: {
          get: async ({ sessionID }) => {
            if (sessionID === "ses_root") {
              return { id: "ses_root", parentID: null, agent: "default" }
            }
            if (sessionID === "ses_child_parent") {
              return { id: "ses_child_parent", parentID: "ses_root", agent: "default" }
            }
            if (sessionID === "ses_child_agent") {
              return { id: "ses_child_agent", parentID: null, agent: "flash-worker" }
            }
            return null
          },
        },
      }

      const plugin = await MemorealHooksPlugin({ directory: tempHome, client })

      // --- 1. ROOT SESSION ---
      const rootReadOutput = { output: "root output" }
      await plugin["tool.execute.after"](
        { tool: "read", args: { path: "README.md" }, sessionID: "ses_root" },
        rootReadOutput
      )
      assert.match(rootReadOutput.output, /\[memoreal-recall-doc\]/)

      const rootWriteOutput = { output: "root write" }
      await plugin["tool.execute.after"](
        { tool: "write", args: { path: "prd/001.md" }, sessionID: "ses_root" },
        rootWriteOutput
      )
      assert.match(rootWriteOutput.output, /\[memoreal-encode-plan\]/)

      const rootEditOutput = { output: "root edit" }
      await plugin["tool.execute.after"](
        { tool: "edit", args: { path: "src/main.ts" }, sessionID: "ses_root" },
        rootEditOutput
      )
      assert.match(rootEditOutput.output, /\[memoreal-encode-code\]/)

      const rootCompact = { context: [] }
      await plugin["experimental.session.compacting"]({ sessionID: "ses_root" }, rootCompact)
      assert.equal(rootCompact.context.length, 1)
      assert.match(rootCompact.context[0], /\[memoreal-pre-compact\]/)

      await plugin.event({ event: { type: "session.idle", sessionID: "ses_root" } })
      const rootTransform = { system: [] }
      await plugin["experimental.chat.system.transform"]({ sessionID: "ses_root" }, rootTransform)
      assert.ok(!rootTransform.system.some((s) => typeof s === "string" && s.includes("[memoreal-session-end]")), "message 0 must stay frozen: session-end summary must NOT be pushed into the system block")
      const rootMsgParts = [{ type: "text", text: "continue" }]
      await plugin["chat.message"]({ sessionID: "ses_root" }, { parts: rootMsgParts })
      assert.equal(rootMsgParts.length, 2, "chat.message must append exactly one trailing session-end part")
      assert.match(rootMsgParts[1].text, /\[memoreal-session-end\]/)
      const secondMsgParts = [{ type: "text", text: "continue" }]
      await plugin["chat.message"]({ sessionID: "ses_root" }, { parts: secondMsgParts })
      assert.equal(secondMsgParts.length, 1, "session-end stash must be consumed exactly once")

      // --- 2. CHILD SESSION (parentID) ---
      const childReadOutput = { output: "child output" }
      await plugin["tool.execute.after"](
        { tool: "read", args: { path: "README.md" }, sessionID: "ses_child_parent" },
        childReadOutput
      )
      assert.equal(childReadOutput.output, "child output")

      const childWriteOutput = { output: "child write" }
      await plugin["tool.execute.after"](
        { tool: "write", args: { path: "prd/001.md" }, sessionID: "ses_child_parent" },
        childWriteOutput
      )
      assert.equal(childWriteOutput.output, "child write")

      const childEditOutput = { output: "child edit" }
      await plugin["tool.execute.after"](
        { tool: "edit", args: { path: "src/main.ts" }, sessionID: "ses_child_parent" },
        childEditOutput
      )
      assert.equal(childEditOutput.output, "child edit")

      const childCompact = { context: [] }
      await plugin["experimental.session.compacting"]({ sessionID: "ses_child_parent" }, childCompact)
      assert.equal(childCompact.context.length, 0)

      await plugin.event({ event: { type: "session.idle", sessionID: "ses_child_parent" } })
      const childTransform = { system: [] }
      await plugin["experimental.chat.system.transform"]({ sessionID: "ses_child_parent" }, childTransform)
      assert.equal(childTransform.system.length, 0)

      // --- 3. CHILD SESSION (agent: flash-worker) ---
      const agentReadOutput = { output: "agent output" }
      await plugin["tool.execute.after"](
        { tool: "read", args: { path: "README.md" }, sessionID: "ses_child_agent" },
        agentReadOutput
      )
      assert.equal(agentReadOutput.output, "agent output")

      // --- 4. CHILD SESSION (PRD_FLASH_LEAF_WORKER="1") ---
      process.env.PRD_FLASH_LEAF_WORKER = "1"
      const leafReadOutput = { output: "leaf output" }
      await plugin["tool.execute.after"](
        { tool: "read", args: { path: "README.md" } },
        leafReadOutput
      )
      assert.equal(leafReadOutput.output, "leaf output")
      delete process.env.PRD_FLASH_LEAF_WORKER
    })

    test("V1 chat.message delivers CORRECTION_PROMPT as a trailing part and never into the system block", async () => {
      process.env.MEMOREAL_API_KEY = "mem_dev_valid123"
      const client = {
        session: {
          get: async ({ sessionID }) => ({ id: sessionID, parentID: null, agent: "default" }),
        },
      }
      const plugin = await MemorealHooksPlugin({ directory: tempHome, client })
      const parts = [{ type: "text", text: "actually, that's wrong" }]
      await plugin["chat.message"]({ sessionID: "ses_corr" }, { parts })
      assert.equal(parts.length, 2, "correction message must append exactly one trailing part")
      assert.match(parts[1].text, /\[memoreal-correction\]/)
      const systemOut = { system: [] }
      await plugin["experimental.chat.system.transform"]({ sessionID: "ses_corr" }, systemOut)
      assert.ok(!systemOut.system.some((s) => typeof s === "string" && s.includes("[memoreal-correction]")), "correction prompt must never enter the system block")
    })

    test("V1 chat.message suppresses delivery in child sessions", async () => {
      process.env.MEMOREAL_API_KEY = "mem_dev_valid123"
      const client = {
        session: {
          get: async ({ sessionID }) =>
            sessionID === "ses_child_parent"
              ? { id: sessionID, parentID: "ses_root", agent: "default" }
              : { id: sessionID, parentID: null, agent: "default" },
        },
      }
      const plugin = await MemorealHooksPlugin({ directory: tempHome, client })
      const parts = [{ type: "text", text: "continue" }]
      await plugin["chat.message"]({ sessionID: "ses_child_parent" }, { parts })
      assert.equal(parts.length, 1, "child sessions must receive no delivery parts")
    })
  })

  describe("WS-0: Pure-Node Cross-Platform Hook & Namespace Runners (bin/memoreal-hook.mjs & bin/memoreal-ns.mjs)", () => {
    const hookScriptPath = path.resolve("bin/memoreal-hook.mjs")
    const nsScriptPath = path.resolve("bin/memoreal-ns.mjs")
    const nsCmdPath = path.resolve("bin/memoreal-ns.cmd")

    test("bin/memoreal-ns.cmd exists and contains proper Windows delegation", () => {
      assert.ok(fs.existsSync(nsCmdPath), "bin/memoreal-ns.cmd must exist")
      const content = fs.readFileSync(nsCmdPath, "utf8")
      assert.match(content, /@echo off/i)
      assert.match(content, /node "%~dp0memoreal-ns\.mjs" %\*/)
    })

    test("bin/memoreal-ns.mjs exports deriveNamespaceCrossOs and handles Windows and POSIX paths", async () => {
      const { deriveNamespaceCrossOs } = await import("../bin/memoreal-ns.mjs")
      assert.equal(typeof deriveNamespaceCrossOs, "function")

      // Windows paths with various worktree conventions
      assert.equal(
        deriveNamespaceCrossOs("C:\\Users\\alice\\repo\\.worktrees\\feat-1"),
        "C-Users-alice-repo"
      )
      assert.equal(
        deriveNamespaceCrossOs("C:\\Users\\alice\\repo\\.claude\\worktrees\\feat-1"),
        "C-Users-alice-repo"
      )
      assert.equal(
        deriveNamespaceCrossOs("C:\\Users\\alice\\repo\\.opencode\\worktrees\\feat-1"),
        "C-Users-alice-repo"
      )
      assert.equal(
        deriveNamespaceCrossOs("C:\\Users\\alice\\repo\\.codex\\worktrees\\feat-1"),
        "C-Users-alice-repo"
      )
      assert.equal(
        deriveNamespaceCrossOs("C:\\Users\\alice\\repo"),
        "C-Users-alice-repo"
      )
      assert.equal(
        deriveNamespaceCrossOs("C:\\Users\\alice\\repo\\"),
        "C-Users-alice-repo"
      )

      // POSIX paths
      assert.equal(
        deriveNamespaceCrossOs("/Users/alice/repo/.worktrees/feat-1"),
        "-Users-alice-repo"
      )
      assert.equal(
        deriveNamespaceCrossOs("/home/alice/repo/.codex/worktrees/feat-1"),
        "-home-alice-repo"
      )
      assert.equal(
        deriveNamespaceCrossOs("/Users/alice/repo"),
        "-Users-alice-repo"
      )
      assert.equal(
        deriveNamespaceCrossOs("/Users/alice/repo/"),
        "-Users-alice-repo"
      )

      // CLI execution via process.execPath (zero sh)
      const cliRes = cp.spawnSync(process.execPath, [nsScriptPath, "C:\\Users\\alice\\repo\\.codex\\worktrees\\feat-x"], {
        encoding: "utf8",
      })
      assert.equal(cliRes.status, 0)
      assert.equal(cliRes.stderr, "")
      assert.equal(cliRes.stdout, "C-Users-alice-repo")
    })

    test("bin/memoreal-hook.mjs: SessionStart emits 3-Click Wizard prompt when unregistered or placeholder", () => {
      // 1. Unregistered empty
      const unregRes = cp.spawnSync(process.execPath, [hookScriptPath, "SessionStart"], {
        env: {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_KEY: "",
          MEMORIA_API_KEY: "",
        },
        encoding: "utf8",
      })
      assert.equal(unregRes.status, 0)
      assert.equal(unregRes.stderr, "")
      assert.match(unregRes.stdout, /\[memoreal-session-start\] Memoreal Cloud is not yet connected\./)
      assert.match(unregRes.stdout, /Drive the 3-Click Interactive In-Chat Wizard/)
      assert.match(unregRes.stdout, /Step 1: Present choice card/)
      assert.match(unregRes.stdout, /Step 2: Call connect_account/)
      assert.match(unregRes.stdout, /tool: "claude-code"/)
      assert.match(unregRes.stdout, /client_name: "Claude Code"/)
      assert.match(unregRes.stdout, /https:\/\/memoreal\.kolivri\.com\/connect\?tool=claude-code/)
      assert.match(unregRes.stdout, /https:\/\/memoreal\.kolivri\.com\/connect\?code=XXXX-YYYY/)
      assert.match(unregRes.stdout, /Step 3: Once connected/)
      assert.doesNotMatch(unregRes.stdout, /build_context/)

      // 2. Env placeholder
      const placeholderRes = cp.spawnSync(process.execPath, [hookScriptPath, "SessionStart"], {
        env: {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_KEY: "mem_dev_your_key_here",
        },
        encoding: "utf8",
      })
      assert.equal(placeholderRes.status, 0)
      assert.equal(placeholderRes.stderr, "")
      assert.match(placeholderRes.stdout, /\[memoreal-session-start\] Memoreal Cloud is not yet connected\./)
    })

    test("bin/memoreal-hook.mjs: Non-SessionStart hooks stay 100% silent when unregistered or placeholder", () => {
      const eventsToTest = [
        { args: ["PreCompact"] },
        { args: ["PostCompact"] },
        { args: ["UserPromptSubmit"], stdin: JSON.stringify({ prompt: "no, that is wrong, stop" }) },
        { args: ["PostToolUse", "TaskCreate"] },
        { args: ["PostToolUse", "Write"], stdin: JSON.stringify({ tool_input: { file_path: "C:\\Users\\alice\\repo\\design-log\\001.md" } }) },
        { args: ["PostToolUse", "Edit"], stdin: JSON.stringify({ tool_input: { file_path: "C:\\Users\\alice\\repo\\design-log\\001.md" } }) },
        { args: ["PostToolUse", "Read"], stdin: JSON.stringify({ tool_input: { file_path: "C:\\Users\\alice\\repo\\README.md" } }) },
        { args: ["TaskCompleted"] },
        { args: ["Stop"] },
      ]

      for (const { args, stdin } of eventsToTest) {
        // Unregistered
        const unregRes = cp.spawnSync(process.execPath, [hookScriptPath, ...args], {
          input: stdin || "",
          env: {
            ...process.env,
            MEMOREAL_HOME: tempHome,
            MEMOREAL_API_KEY: "",
            MEMORIA_API_KEY: "",
          },
          encoding: "utf8",
        })
        assert.equal(unregRes.status, 0)
        assert.equal(unregRes.stderr, "")
        assert.equal(unregRes.stdout, "", `Hook ${args.join(" ")} emitted stdout when unregistered`)

        // Placeholder
        const phRes = cp.spawnSync(process.execPath, [hookScriptPath, ...args], {
          input: stdin || "",
          env: {
            ...process.env,
            MEMOREAL_HOME: tempHome,
            MEMOREAL_API_KEY: "YOUR_API_KEY",
          },
          encoding: "utf8",
        })
        assert.equal(phRes.status, 0)
        assert.equal(phRes.stderr, "")
        assert.equal(phRes.stdout, "", `Hook ${args.join(" ")} emitted stdout with placeholder`)
      }
    })

    test("bin/memoreal-hook.mjs: Emits matching [memoreal-*] prompts across all 8 hook events when registered", () => {
      const expectedNs = "kolivri-memoreal-mcp"

      const validEnv = {
        ...process.env,
        MEMOREAL_HOME: tempHome,
        MEMOREAL_API_KEY: "mem_dev_real_authenticated_key_456",
        MEMOREAL_API_URL: "http://127.0.0.1:1",
      }

      // 1. SessionStart
      const startRes = cp.spawnSync(process.execPath, [hookScriptPath, "SessionStart"], {
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(startRes.status, 0)
      assert.equal(startRes.stderr, "")
      assert.match(startRes.stdout, /\[memoreal-session-start\]/)
      assert.match(startRes.stdout, new RegExp(`namespace=${expectedNs}`))
      assert.match(startRes.stdout, /Call build_context MCP tool/)

      // 2. PreCompact
      const preRes = cp.spawnSync(process.execPath, [hookScriptPath, "PreCompact"], {
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(preRes.status, 0)
      assert.equal(preRes.stderr, "")
      assert.match(preRes.stdout, /\[memoreal-pre-compact\]/)
      assert.match(preRes.stdout, new RegExp(`namespace: ${expectedNs}`))

      // 3. PostCompact
      const postRes = cp.spawnSync(process.execPath, [hookScriptPath, "PostCompact"], {
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(postRes.status, 0)
      assert.equal(postRes.stderr, "")
      assert.match(postRes.stdout, /\[memoreal-post-compact\]/)
      assert.match(postRes.stdout, new RegExp(`namespace "${expectedNs}"`))

      // 4. UserPromptSubmit (correction vs normal)
      const promptCorrectionRes = cp.spawnSync(process.execPath, [hookScriptPath, "UserPromptSubmit"], {
        input: JSON.stringify({ prompt: "no, stop that is completely wrong, do not do that" }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(promptCorrectionRes.status, 0)
      assert.equal(promptCorrectionRes.stderr, "")
      assert.match(promptCorrectionRes.stdout, /\[memoreal-correction\]/)
      assert.match(promptCorrectionRes.stdout, new RegExp(`namespace: ${expectedNs}`))

      const promptNormalRes = cp.spawnSync(process.execPath, [hookScriptPath, "UserPromptSubmit"], {
        input: JSON.stringify({ prompt: "tell me more about this codebase" }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(promptNormalRes.status, 0)
      assert.equal(promptNormalRes.stderr, "")
      assert.equal(promptNormalRes.stdout, "", "Normal non-correction prompt must produce no output")

      // 5. PostToolUse (TaskCreate)
      const taskCreateRes = cp.spawnSync(process.execPath, [hookScriptPath, "PostToolUse", "TaskCreate"], {
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(taskCreateRes.status, 0)
      assert.equal(taskCreateRes.stderr, "")
      assert.match(taskCreateRes.stdout, /\[memoreal-encode-task\]/)
      assert.match(taskCreateRes.stdout, new RegExp(`namespace "${expectedNs}"`))

      // 6. PostToolUse (Write) with Windows and POSIX paths
      const winWritePlanRes = cp.spawnSync(process.execPath, [hookScriptPath, "PostToolUse", "Write"], {
        input: JSON.stringify({ tool_input: { file_path: "C:\\Users\\alice\\repo\\design-log\\001.md" } }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(winWritePlanRes.status, 0)
      assert.equal(winWritePlanRes.stderr, "")
      assert.match(winWritePlanRes.stdout, /\[memoreal-encode-plan\] Plan file written: C:\\Users\\alice\\repo\\design-log\\001\.md/)
      assert.match(winWritePlanRes.stdout, new RegExp(`namespace: ${expectedNs}`))

      const posixWriteDocRes = cp.spawnSync(process.execPath, [hookScriptPath, "PostToolUse", "Write"], {
        input: JSON.stringify({ tool_input: { file_path: "docs/readme.markdown" } }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(posixWriteDocRes.status, 0)
      assert.equal(posixWriteDocRes.stderr, "")
      assert.match(posixWriteDocRes.stdout, /\[memoreal-encode-doc\] Markdown document written: docs\/readme\.markdown/)

      const writeCodeRes = cp.spawnSync(process.execPath, [hookScriptPath, "PostToolUse", "Write"], {
        input: JSON.stringify({ tool_input: { file_path: "src/server.ts" } }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(writeCodeRes.status, 0)
      assert.equal(writeCodeRes.stderr, "")
      assert.match(writeCodeRes.stdout, /\[memoreal-encode-code\] Code file written: src\/server\.ts/)

      const writeSkipRes = cp.spawnSync(process.execPath, [hookScriptPath, "PostToolUse", "Write"], {
        input: JSON.stringify({ tool_input: { file_path: "config.toml" } }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(writeSkipRes.status, 0)
      assert.equal(writeSkipRes.stderr, "")
      assert.equal(writeSkipRes.stdout, "")

      // 7. PostToolUse (Edit) with Windows path
      const winEditPlanRes = cp.spawnSync(process.execPath, [hookScriptPath, "PostToolUse", "Edit"], {
        input: JSON.stringify({ tool_input: { file_path: "C:\\Users\\alice\\repo\\design-log\\001.md" } }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(winEditPlanRes.status, 0)
      assert.equal(winEditPlanRes.stderr, "")
      assert.match(winEditPlanRes.stdout, /\[memoreal-encode-plan\] Plan file updated: C:\\Users\\alice\\repo\\design-log\\001\.md/)

      // 8. PostToolUse (Read) with Markdown and code
      const readDocRes = cp.spawnSync(process.execPath, [hookScriptPath, "PostToolUse", "Read"], {
        input: JSON.stringify({ tool_input: { file_path: "C:\\Users\\alice\\repo\\README.md" } }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(readDocRes.status, 0)
      assert.equal(readDocRes.stderr, "")
      assert.match(readDocRes.stdout, /\[memoreal-recall-doc\] Reading: C:\\Users\\alice\\repo\\README\.md/)
      assert.match(readDocRes.stdout, new RegExp(`namespace: ${expectedNs}`))

      const readCodeRes = cp.spawnSync(process.execPath, [hookScriptPath, "PostToolUse", "Read"], {
        input: JSON.stringify({ tool_input: { file_path: "src/server.ts" } }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(readCodeRes.status, 0)
      assert.equal(readCodeRes.stderr, "")
      assert.equal(readCodeRes.stdout, "", "Reading code files must not trigger recall doc prompt")

      // 9. TaskCompleted
      const compRes = cp.spawnSync(process.execPath, [hookScriptPath, "TaskCompleted"], {
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(compRes.status, 0)
      assert.equal(compRes.stderr, "")
      assert.match(compRes.stdout, /\[memoreal-update-task\]/)
      assert.match(compRes.stdout, new RegExp(`namespace: ${expectedNs}`))

      // 10. Stop
      const stopRes = cp.spawnSync(process.execPath, [hookScriptPath, "Stop"], {
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(stopRes.status, 0)
      assert.equal(stopRes.stderr, "")
      assert.match(stopRes.stdout, /\[memoreal-session-end\]/)
      assert.match(stopRes.stdout, new RegExp(`namespace: ${expectedNs}`))
    })

    test("bin/memoreal-hook.mjs: parses export prefix in config.env", () => {
      const configDir = path.join(tempHome, ".memoreal")
      fs.mkdirSync(configDir, { recursive: true })
      fs.writeFileSync(path.join(configDir, "config.env"), 'export MEMOREAL_API_KEY="mem_dev_valid_export"\n')

      const res = cp.spawnSync(process.execPath, [hookScriptPath, "PreCompact"], {
        env: {
          ...process.env,
          MEMOREAL_HOME: tempHome,
        },
        encoding: "utf8",
      })
      assert.equal(res.status, 0)
      assert.equal(res.stderr, "")
      assert.match(res.stdout, /\[memoreal-pre-compact\]/)
    })

    test("hooks.json and bin/memoreal-hook.mjs: match prd/*.md as plan files", () => {
      const hooksJsonPath = path.resolve("hooks/hooks.json")
      const hooksData = JSON.parse(fs.readFileSync(hooksJsonPath, "utf8"))
      const writeCmd = hooksData.hooks.PostToolUse.find((h) => h.matcher === "Write").hooks[0].command

      const validEnv = {
        ...process.env,
        MEMOREAL_HOME: tempHome,
        MEMOREAL_API_KEY: "mem_dev_valid_key_prd",
      }

      // hooks.json Write on prd/001.md
      const shRes = cp.spawnSync("sh", ["-c", writeCmd], {
        input: JSON.stringify({ tool_input: { file_path: "prd/001.md" } }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(shRes.status, 0)
      assert.equal(shRes.stderr, "")
      assert.match(shRes.stdout, /\[memoreal-encode-plan\] Plan file written: prd\/001\.md/)

      // bin/memoreal-hook.mjs Write on prd/001.md
      const nodeRes = cp.spawnSync(process.execPath, [hookScriptPath, "PostToolUse", "Write"], {
        input: JSON.stringify({ tool_input: { file_path: "prd/001.md" } }),
        env: validEnv,
        encoding: "utf8",
      })
      assert.equal(nodeRes.status, 0)
      assert.equal(nodeRes.stderr, "")
      assert.match(nodeRes.stdout, /\[memoreal-encode-plan\] Plan file written: prd\/001\.md/)
    })
  })

  describe("WS-2: HTTP 401 Recovery, MEMOREAL_FORCE_UNREGISTERED & Migration Headers", () => {
    const hookScriptPath = path.resolve("bin/memoreal-hook.mjs")
    const hooksJsonPath = path.resolve("hooks/hooks.json")
    const hooksData = JSON.parse(fs.readFileSync(hooksJsonPath, "utf8"))

    function spawnAsync(file, args, env) {
      return new Promise((resolve, reject) => {
        const child = cp.spawn(file, args, {
          env,
          stdio: ["ignore", "pipe", "pipe"],
        })
        let stdout = ""
        let stderr = ""
        child.stdout.on("data", (d) => {
          stdout += d
        })
        child.stderr.on("data", (d) => {
          stderr += d
        })
        child.on("error", reject)
        child.on("close", (code) => {
          resolve({ status: code, stdout, stderr })
        })
      })
    }

    test("bin/memoreal-hook.mjs SessionStart: HTTP 401 on /v1/health emits [memoreal-setup-wizard]", async () => {
      const server = http.createServer((req, res) => {
        if (req.url === "/v1/health") {
          res.writeHead(401, { "Content-Type": "application/json", Connection: "close" })
          res.end(JSON.stringify({ error: "Unauthorized" }))
          return
        }
        res.writeHead(404, { Connection: "close" })
        res.end()
      })

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port
      const localApiUrl = `http://127.0.0.1:${port}`

      try {
        const res = await spawnAsync(process.execPath, [hookScriptPath, "SessionStart"], {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_KEY: "mem_dev_auth_test_key",
          MEMOREAL_API_URL: localApiUrl,
          no_proxy: "*",
          NO_PROXY: "*",
        })

        assert.equal(res.status, 0)
        assert.equal(res.stderr, "")
        assert.match(res.stdout, /\[memoreal-setup-wizard\]/)
        assert.match(res.stdout, /\[memoreal-session-start\] Memoreal Cloud is not yet connected\./)
        assert.doesNotMatch(res.stdout, /build_context/)
      } finally {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })

    test("bin/memoreal-hook.mjs SessionStart: HTTP 401 on /v1/memories/context emits [memoreal-setup-wizard]", async () => {
      const server = http.createServer((req, res) => {
        if (req.url === "/v1/health") {
          const payload = JSON.stringify({ status: "ok" })
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(payload),
            Connection: "close",
          })
          res.end(payload)
          return
        }
        if (req.url === "/v1/memories/context") {
          res.writeHead(401, { "Content-Type": "application/json", Connection: "close" })
          res.end(JSON.stringify({ error: "Unauthorized" }))
          return
        }
        res.writeHead(404, { Connection: "close" })
        res.end()
      })

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port
      const localApiUrl = `http://127.0.0.1:${port}`

      try {
        const res = await spawnAsync(process.execPath, [hookScriptPath, "SessionStart"], {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_KEY: "mem_dev_auth_test_key",
          MEMOREAL_API_URL: localApiUrl,
          no_proxy: "*",
          NO_PROXY: "*",
        })

        assert.equal(res.status, 0)
        assert.equal(res.stderr, "")
        assert.match(res.stdout, /\[memoreal-setup-wizard\]/)
        assert.match(res.stdout, /\[memoreal-session-start\] Memoreal Cloud is not yet connected\./)
        assert.doesNotMatch(res.stdout, /build_context/)
      } finally {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })

    test("hooks.json SessionStart: HTTP 401 on /v1/health emits [memoreal-setup-wizard]", async () => {
      const server = http.createServer((req, res) => {
        if (req.url === "/v1/health") {
          res.writeHead(401, { "Content-Type": "application/json", Connection: "close" })
          res.end(JSON.stringify({ error: "Unauthorized" }))
          return
        }
        res.writeHead(404, { Connection: "close" })
        res.end()
      })

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port
      const localApiUrl = `http://127.0.0.1:${port}`

      try {
        const cmd = hooksData.hooks.SessionStart[0].hooks[0].command
        const res = await spawnAsync("sh", ["-c", cmd], {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_KEY: "mem_dev_auth_test_key",
          MEMOREAL_API_URL: localApiUrl,
          no_proxy: "*",
          NO_PROXY: "*",
        })

        assert.equal(res.status, 0)
        assert.equal(res.stderr, "")
        assert.match(res.stdout, /\[memoreal-setup-wizard\]/)
        assert.match(res.stdout, /\[memoreal-session-start\] Memoreal Cloud is not yet connected\./)
        assert.doesNotMatch(res.stdout, /build_context/)
      } finally {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })

    test("hooks.json SessionStart: HTTP 401 on /v1/memories/context emits [memoreal-setup-wizard]", async () => {
      const server = http.createServer((req, res) => {
        if (req.url === "/v1/health") {
          const payload = JSON.stringify({ status: "ok" })
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(payload),
            Connection: "close",
          })
          res.end(payload)
          return
        }
        if (req.url === "/v1/memories/context") {
          res.writeHead(401, { "Content-Type": "application/json", Connection: "close" })
          res.end(JSON.stringify({ error: "Unauthorized" }))
          return
        }
        res.writeHead(404, { Connection: "close" })
        res.end()
      })

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port
      const localApiUrl = `http://127.0.0.1:${port}`

      try {
        const cmd = hooksData.hooks.SessionStart[0].hooks[0].command
        const res = await spawnAsync("sh", ["-c", cmd], {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_KEY: "mem_dev_auth_test_key",
          MEMOREAL_API_URL: localApiUrl,
          no_proxy: "*",
          NO_PROXY: "*",
        })

        assert.equal(res.status, 0)
        assert.equal(res.stderr, "")
        assert.match(res.stdout, /\[memoreal-setup-wizard\]/)
        assert.match(res.stdout, /\[memoreal-session-start\] Memoreal Cloud is not yet connected\./)
        assert.doesNotMatch(res.stdout, /build_context/)
      } finally {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })

    test("hooks.json SessionStart: sends X-Memoreal-Client-Version header matching package.json", async () => {
      let recordedHeaders = null
      const server = http.createServer((req, res) => {
        if (req.url === "/v1/health") {
          const payload = JSON.stringify({ status: "ok" })
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(payload),
            Connection: "close",
          })
          res.end(payload)
          return
        }
        if (req.url === "/v1/memories/context") {
          recordedHeaders = req.headers
          const resp = "mock context"
          res.writeHead(200, {
            "Content-Type": "text/plain",
            "Content-Length": Buffer.byteLength(resp),
            Connection: "close",
          })
          res.end(resp)
          return
        }
        res.writeHead(404, { Connection: "close" })
        res.end()
      })

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port
      const localApiUrl = `http://127.0.0.1:${port}`

      try {
        const cmd = hooksData.hooks.SessionStart[0].hooks[0].command
        const res = await spawnAsync("sh", ["-c", cmd], {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_KEY: "mem_dev_auth_test_key",
          MEMOREAL_API_URL: localApiUrl,
          no_proxy: "*",
          NO_PROXY: "*",
        })

        assert.equal(res.status, 0)
        assert.equal(res.stderr, "")
        assert.ok(recordedHeaders, "Server should have received POST /v1/memories/context")
        assert.equal(recordedHeaders["x-memoreal-client-version"], pkgVersion)
      } finally {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

    function writeFakeSyncScript() {
      fs.writeFileSync(
        path.join(tempHome, ".memoreal", "bin", "memoreal-sync.mjs"),
        "import fs from 'node:fs';\nfs.writeFileSync(process.env.MEMOREAL_TEST_SENTINEL, 'spawned ' + process.argv.slice(2).join(' '));\n"
      )
    }

    test("SessionStart spawns a credentialed full sync when the sync-state marker is absent", async () => {
      writeFakeSyncScript()
      const proj = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-proj-"))
      const sentinel = path.join(proj, "sentinel.txt")
      try {
        const res = cp.spawnSync(process.execPath, [path.join(tempHome, ".memoreal", "bin", "memoreal-hook.mjs"), "SessionStart"], {
          env: {
            ...process.env,
            MEMOREAL_HOME: tempHome,
            MEMOREAL_API_KEY: "mem_dev_valid123",
            MEMOREAL_API_URL: "http://127.0.0.1:9",
            MEMOREAL_TEST_SENTINEL: sentinel,
          },
          cwd: proj,
          encoding: "utf8",
        })
        assert.equal(res.status, 0)
        assert.equal(res.stderr, "")
        assert.match(res.stdout, /\[memoreal-session-start\]/)

        const deadline = Date.now() + 3000
        while (!fs.existsSync(sentinel) && Date.now() < deadline) {
          await sleep(100)
        }
        assert.ok(fs.existsSync(sentinel), "the detached full sync must spawn when .memoreal/sync-state.json is absent")
        const recorded = fs.readFileSync(sentinel, "utf8")
        assert.match(recorded, /--api-url/)
        assert.ok(recorded.includes("http://127.0.0.1:9"), `the spawned argv must carry the resolved --api-url, got: ${recorded}`)
        assert.match(recorded, /--api-key/)
      } finally {
        fs.rmSync(proj, { recursive: true, force: true })
      }
    })

    test("SessionStart does not spawn a full sync when the sync-state marker is present", async () => {
      writeFakeSyncScript()
      const proj = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-proj-"))
      const sentinel = path.join(proj, "sentinel.txt")
      try {
        fs.mkdirSync(path.join(proj, ".memoreal"), { recursive: true })
        fs.writeFileSync(path.join(proj, ".memoreal", "sync-state.json"), '{"files":{}}')
        const res = cp.spawnSync(process.execPath, [path.join(tempHome, ".memoreal", "bin", "memoreal-hook.mjs"), "SessionStart"], {
          env: {
            ...process.env,
            MEMOREAL_HOME: tempHome,
            MEMOREAL_API_KEY: "mem_dev_valid123",
            MEMOREAL_API_URL: "http://127.0.0.1:9",
            MEMOREAL_TEST_SENTINEL: sentinel,
          },
          cwd: proj,
          encoding: "utf8",
        })
        assert.equal(res.status, 0)
        await sleep(1500)
        assert.equal(fs.existsSync(sentinel), false, "a present sync-state.json marker must suppress the full-sync spawn")
      } finally {
        fs.rmSync(proj, { recursive: true, force: true })
      }
    })

    test("MEMOREAL_FORCE_UNREGISTERED=1: bin/memoreal-hook.mjs emits wizard on SessionStart and silences all secondary hooks", () => {
      for (const envFlag of ["MEMOREAL_FORCE_UNREGISTERED", "MEMORIA_FORCE_UNREGISTERED"]) {
        const forceEnv = {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_KEY: "mem_dev_valid_key_should_be_ignored",
          [envFlag]: "1",
        }

        // SessionStart
        const startRes = cp.spawnSync(process.execPath, [hookScriptPath, "SessionStart"], {
          env: forceEnv,
          encoding: "utf8",
        })
        assert.equal(startRes.status, 0)
        assert.equal(startRes.stderr, "")
        assert.match(startRes.stdout, /\[memoreal-setup-wizard\]/)
        assert.match(startRes.stdout, /\[memoreal-session-start\] Memoreal Cloud is not yet connected\./)
        assert.doesNotMatch(startRes.stdout, /build_context/)

        // Secondary hooks
        const secondary = [
          { args: ["PreCompact"] },
          { args: ["PostCompact"] },
          { args: ["UserPromptSubmit"], stdin: JSON.stringify({ prompt: "no, stop that is completely wrong" }) },
          { args: ["PostToolUse", "TaskCreate"] },
          { args: ["PostToolUse", "Write"], stdin: JSON.stringify({ tool_input: { file_path: "src/file.ts" } }) },
          { args: ["PostToolUse", "Edit"], stdin: JSON.stringify({ tool_input: { file_path: "src/file.ts" } }) },
          { args: ["PostToolUse", "Read"], stdin: JSON.stringify({ tool_input: { file_path: "README.md" } }) },
          { args: ["TaskCompleted"] },
          { args: ["Stop"] },
        ]

        for (const { args, stdin } of secondary) {
          const res = cp.spawnSync(process.execPath, [hookScriptPath, ...args], {
            input: stdin || "",
            env: forceEnv,
            encoding: "utf8",
          })
          assert.equal(res.status, 0)
          assert.equal(res.stderr, "")
          assert.equal(res.stdout, "", `bin/memoreal-hook.mjs ${args.join(" ")} must be silent when ${envFlag}=1`)
        }
      }
    })

    test("MEMOREAL_FORCE_UNREGISTERED=1: hooks/hooks.json emits wizard on SessionStart and silences all secondary hooks", () => {
      for (const envFlag of ["MEMOREAL_FORCE_UNREGISTERED", "MEMORIA_FORCE_UNREGISTERED"]) {
        const forceEnv = {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_KEY: "mem_dev_valid_key_should_be_ignored",
          [envFlag]: "1",
        }

        // SessionStart
        const startCmd = hooksData.hooks.SessionStart[0].hooks[0].command
        const startRes = cp.spawnSync("sh", ["-c", startCmd], {
          env: forceEnv,
          encoding: "utf8",
        })
        assert.equal(startRes.status, 0)
        assert.equal(startRes.stderr, "")
        assert.match(startRes.stdout, /\[memoreal-setup-wizard\]/)
        assert.match(startRes.stdout, /\[memoreal-session-start\] Memoreal Cloud is not yet connected\./)
        assert.doesNotMatch(startRes.stdout, /build_context/)

        // Secondary hooks
        const secondary = [
          { name: "PreCompact", cmd: hooksData.hooks.PreCompact[0].hooks[0].command },
          { name: "PostCompact", cmd: hooksData.hooks.PostCompact[0].hooks[0].command },
          {
            name: "UserPromptSubmit",
            cmd: hooksData.hooks.UserPromptSubmit[0].hooks[0].command,
            stdin: JSON.stringify({ prompt: "no, stop that is completely wrong" }),
          },
          {
            name: "PostToolUse TaskCreate",
            cmd: hooksData.hooks.PostToolUse.find((h) => h.matcher === "TaskCreate").hooks[0].command,
          },
          {
            name: "PostToolUse Write",
            cmd: hooksData.hooks.PostToolUse.find((h) => h.matcher === "Write").hooks[0].command,
            stdin: JSON.stringify({ tool_input: { file_path: "src/file.ts" } }),
          },
          {
            name: "PostToolUse Edit",
            cmd: hooksData.hooks.PostToolUse.find((h) => h.matcher === "Edit").hooks[0].command,
            stdin: JSON.stringify({ tool_input: { file_path: "src/file.ts" } }),
          },
          {
            name: "PostToolUse Read",
            cmd: hooksData.hooks.PostToolUse.find((h) => h.matcher === "Read").hooks[0].command,
            stdin: JSON.stringify({ tool_input: { file_path: "README.md" } }),
          },
          { name: "TaskCompleted", cmd: hooksData.hooks.TaskCompleted[0].hooks[0].command },
          { name: "Stop", cmd: hooksData.hooks.Stop[0].hooks[0].command },
        ]

        for (const { name, cmd, stdin } of secondary) {
          const res = cp.spawnSync("sh", ["-c", cmd], {
            input: stdin || "",
            env: forceEnv,
            encoding: "utf8",
          })
          assert.equal(res.status, 0)
          assert.equal(res.stderr, "")
          assert.equal(res.stdout, "", `hooks.json ${name} must be silent when ${envFlag}=1`)
        }
      }
    })

    test("Critic item 3: SessionStart wizard prompt contains tool: claude-code, client_name: Claude Code, and https://memoreal.kolivri.com/connect?tool=claude-code in both runners", () => {
      // 1. bin/memoreal-hook.mjs
      const nodeRes = cp.spawnSync(process.execPath, [hookScriptPath, "SessionStart"], {
        env: {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_KEY: "",
          MEMORIA_API_KEY: "",
        },
        encoding: "utf8",
      })
      assert.equal(nodeRes.status, 0)
      assert.equal(nodeRes.stderr, "")
      assert.match(nodeRes.stdout, /tool: "claude-code"/)
      assert.match(nodeRes.stdout, /client_name: "Claude Code"/)
      assert.match(nodeRes.stdout, /https:\/\/memoreal\.kolivri\.com\/connect\?tool=claude-code/)
      assert.match(nodeRes.stdout, /https:\/\/memoreal\.kolivri\.com\/connect\?code=XXXX-YYYY/)

      // 2. hooks/hooks.json
      const shRes = cp.spawnSync("sh", ["-c", hooksData.hooks.SessionStart[0].hooks[0].command], {
        env: {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_KEY: "",
          MEMORIA_API_KEY: "",
        },
        encoding: "utf8",
      })
      assert.equal(shRes.status, 0)
      assert.equal(shRes.stderr, "")
      assert.match(shRes.stdout, /tool: "claude-code"/)
      assert.match(shRes.stdout, /client_name: "Claude Code"/)
      assert.match(shRes.stdout, /https:\/\/memoreal\.kolivri\.com\/connect\?tool=claude-code/)
      assert.match(shRes.stdout, /https:\/\/memoreal\.kolivri\.com\/connect\?code=XXXX-YYYY/)
    })
  })

  describe("WS-1: Keyless Local-Only Execution (MEMOREAL_LOCAL_ONLY=1)", () => {
    const hookScriptPath = path.resolve("bin/memoreal-hook.mjs")

    function spawnAsync(file, args, env) {
      return new Promise((resolve, reject) => {
        const child = cp.spawn(file, args, {
          env,
          stdio: ["ignore", "pipe", "pipe"],
        })
        let stdout = ""
        let stderr = ""
        child.stdout.on("data", (d) => {
          stdout += d
        })
        child.stderr.on("data", (d) => {
          stderr += d
        })
        child.on("error", reject)
        child.on("close", (code) => {
          resolve({ status: code, stdout, stderr })
        })
      })
    }

    test("opencode/memoreal-hooks.js line count is strictly < 500 lines", () => {
      const hooksFile = path.resolve("opencode/memoreal-hooks.js")
      const lines = fs.readFileSync(hooksFile, "utf8").split(/\r?\n/)
      assert.ok(lines.length < 500, `Expected < 500 lines, got ${lines.length}`)
    })

    test("resolveCloudConfig returns localOnly: true, apiUrl: 127.0.0.1:3000, and apiKey: '' with env or config.env", () => {
      // 1. Env flag
      process.env.MEMOREAL_LOCAL_ONLY = "1"
      const cfg1 = resolveCloudConfig(tempHome)
      assert.equal(cfg1.localOnly, true)
      assert.equal(cfg1.apiKey, "")
      assert.equal(cfg1.apiUrl, "http://127.0.0.1:3000")

      // 2. Config.env file
      delete process.env.MEMOREAL_LOCAL_ONLY
      const cfgDir = path.join(tempHome, ".memoreal")
      fs.mkdirSync(cfgDir, { recursive: true })
      fs.writeFileSync(path.join(cfgDir, "config.env"), 'MEMOREAL_LOCAL_ONLY="1"\n')

      const cfg2 = resolveCloudConfig(tempHome)
      assert.equal(cfg2.localOnly, true)
      assert.equal(cfg2.apiKey, "")
      assert.equal(cfg2.apiUrl, "http://127.0.0.1:3000")

      // 3. Custom local URL preserved
      fs.writeFileSync(path.join(cfgDir, "config.env"), 'MEMOREAL_LOCAL_ONLY="1"\nMEMOREAL_API_URL="http://127.0.0.1:8080"\n')
      const cfg3 = resolveCloudConfig(tempHome)
      assert.equal(cfg3.localOnly, true)
      assert.equal(cfg3.apiUrl, "http://127.0.0.1:8080")
    })

    test("isSecondaryHookSilenced returns false when localOnly is true even with empty API key", () => {
      process.env.MEMOREAL_LOCAL_ONLY = "1"
      assert.equal(isSecondaryHookSilencedDirect(tempHome), false)
      assert.notEqual(buildReadSuffix("README.md", "my-ns", tempHome), "")
      assert.notEqual(buildWriteSuffix("src/main.ts", "my-ns", tempHome), "")
      assert.notEqual(buildEditSuffix("src/main.ts", "my-ns", tempHome), "")
    })

    test("fetchSessionStartContext queries local /v1/health + /v1/memories/context without Authorization header and never emits wizard prompt", async () => {
      const receivedHeaders = []
      const server = http.createServer((req, res) => {
        receivedHeaders.push({ url: req.url, headers: req.headers })
        if (req.url === "/v1/health") {
          res.writeHead(200, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ status: "ok", engine: "local-rust" }))
          return
        }
        if (req.url === "/v1/memories/context") {
          res.writeHead(200, { "Content-Type": "text/plain" })
          res.end("Local memories context retrieved successfully")
          return
        }
        res.writeHead(404)
        res.end()
      })

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port
      const localApiUrl = `http://127.0.0.1:${port}`

      try {
        process.env.MEMOREAL_LOCAL_ONLY = "1"
        process.env.MEMOREAL_API_URL = localApiUrl
        delete process.env.MEMOREAL_API_KEY

        const ctx = await fetchSessionStartContext(process.cwd(), tempHome)
        assert.ok(ctx.includes("[memoreal-session-start]"))
        assert.ok(ctx.includes("local-rust"))
        assert.ok(ctx.includes("Local memories context retrieved successfully"))
        assert.doesNotMatch(ctx, /\[memoreal-setup-wizard\]/)
        assert.doesNotMatch(ctx, /Memoreal Cloud is not yet connected/)

        // Verify headers omitted Authorization
        assert.ok(receivedHeaders.length >= 2)
        for (const req of receivedHeaders) {
          assert.equal(req.headers.authorization, undefined, `Authorization header should be omitted, found: ${req.headers.authorization}`)
        }
      } finally {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })

    test("bin/memoreal-hook.mjs SessionStart queries local engine without Authorization header and never emits wizard prompt", async () => {
      const receivedHeaders = []
      const server = http.createServer((req, res) => {
        receivedHeaders.push({ url: req.url, headers: req.headers })
        req.resume()
        if (req.url === "/v1/health") {
          const payload = JSON.stringify({ status: "ok", engine: "local-rust" })
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(payload),
            Connection: "close",
          })
          res.end(payload)
          return
        }
        if (req.url === "/v1/memories/context") {
          const payload = "Local context payload"
          res.writeHead(200, {
            "Content-Type": "text/plain",
            "Content-Length": Buffer.byteLength(payload),
            Connection: "close",
          })
          res.end(payload)
          return
        }
        res.writeHead(404, { Connection: "close" })
        res.end()
      })

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port
      const localApiUrl = `http://127.0.0.1:${port}`

      try {
        const res = await spawnAsync(process.execPath, [hookScriptPath, "SessionStart"], {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_LOCAL_ONLY: "1",
          MEMOREAL_API_URL: localApiUrl,
          MEMOREAL_API_KEY: "",
          MEMORIA_API_KEY: "",
          no_proxy: "*",
          NO_PROXY: "*",
        })

        assert.equal(res.status, 0)
        assert.equal(res.stderr, "")
        assert.ok(res.stdout.includes("local-rust"))
        assert.ok(res.stdout.includes("Local context payload"))
        assert.doesNotMatch(res.stdout, /\[memoreal-setup-wizard\]/)
        assert.doesNotMatch(res.stdout, /Memoreal Cloud is not yet connected/)

        assert.ok(receivedHeaders.length >= 2)
        for (const req of receivedHeaders) {
          assert.equal(req.headers.authorization, undefined, "bin/memoreal-hook.mjs must omit Authorization header")
        }
      } finally {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })

    test("src/server.mjs: keyless local-mode forwards RPC without Authorization header and connect_account returns already_connected", async () => {
      let rpcHeaders = null
      let rpcBody = null
      const server = http.createServer((req, res) => {
        rpcHeaders = req.headers
        let body = ""
        req.on("data", (c) => { body += c })
        req.on("end", () => {
          try { rpcBody = JSON.parse(body) } catch {}
          res.writeHead(200, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ jsonrpc: "2.0", id: rpcBody?.id || 1, result: { status: "local-ok" } }))
        })
      })

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port
      const localApiUrl = `http://127.0.0.1:${port}`

      try {
        const service = createMemorealMcpService({
          apiUrl: localApiUrl,
          apiKey: "",
          homeDir: tempHome,
          env: {
            ...process.env,
            MEMOREAL_LOCAL_ONLY: "1",
            MEMOREAL_API_KEY: "",
          },
        })

        // 1. connect_account tool
        const connectRes = await service.callTool("connect_account", { action: "status" })
        assert.equal(connectRes.status, "already_connected")
        assert.equal(connectRes.local_only, true)
        assert.match(connectRes.message, /MEMOREAL_LOCAL_ONLY=1/)

        // 2. RPC call without API key forwards to local server without Authorization header
        const healthRes = await service.callTool("health", {})
        assert.equal(healthRes.status, "local-ok")
        assert.equal(rpcHeaders.authorization, undefined, "Local RPC must omit authorization header")

        // 3. resources/templates/list returns empty templates
        const tmplRes = await service.handleJsonRpcMessage({ jsonrpc: "2.0", id: 42, method: "resources/templates/list" })
        assert.deepEqual(tmplRes.result, { resourceTemplates: [] })

        service.close()
      } finally {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })

    test("hooks/hooks.json: SessionStart and all 9 secondary hooks work keylessly when MEMOREAL_LOCAL_ONLY=1 without emitting WIZARD_MSG", async () => {
      const hooksJsonPath = path.resolve("hooks/hooks.json")
      const hooksData = JSON.parse(fs.readFileSync(hooksJsonPath, "utf8"))

      const server = http.createServer((req, res) => {
        req.resume()
        if (req.url === "/v1/health") {
          const payload = JSON.stringify({ status: "ok", engine: "local-rust" })
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(payload),
            Connection: "close",
          })
          res.end(payload)
          return
        }
        if (req.url === "/v1/memories/context") {
          const payload = "Local memory context from hooks.json"
          res.writeHead(200, {
            "Content-Type": "text/plain",
            "Content-Length": Buffer.byteLength(payload),
            Connection: "close",
          })
          res.end(payload)
          return
        }
        res.writeHead(404, { Connection: "close" })
        res.end()
      })

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port
      const localApiUrl = `http://127.0.0.1:${port}`

      try {
        const localEnv = {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_LOCAL_ONLY: "1",
          MEMOREAL_API_URL: localApiUrl,
          MEMOREAL_API_KEY: "",
          MEMORIA_API_KEY: "",
          no_proxy: "*",
          NO_PROXY: "*",
        }

        // 1. SessionStart
        const startCmd = hooksData.hooks.SessionStart[0].hooks[0].command
        const startRes = await spawnAsync("sh", ["-c", startCmd], localEnv)
        assert.equal(startRes.status, 0)
        assert.equal(startRes.stderr, "")
        assert.match(startRes.stdout, /local-rust/)
        assert.match(startRes.stdout, /Local memory context from hooks\.json/)
        assert.doesNotMatch(startRes.stdout, /\[memoreal-setup-wizard\]/)
        assert.doesNotMatch(startRes.stdout, /Memoreal Cloud is not yet connected/)

        // 2. All 9 secondary hooks emit prompts instead of exiting early on empty API_KEY
        const secondary = [
          { name: "PreCompact", cmd: hooksData.hooks.PreCompact[0].hooks[0].command, match: /\[memoreal-pre-compact\]/ },
          { name: "PostCompact", cmd: hooksData.hooks.PostCompact[0].hooks[0].command, match: /\[memoreal-post-compact\]/ },
          {
            name: "UserPromptSubmit",
            cmd: hooksData.hooks.UserPromptSubmit[0].hooks[0].command,
            stdin: JSON.stringify({ prompt: "no, that is wrong, stop" }),
            match: /\[memoreal-correction\]/,
          },
          {
            name: "PostToolUse TaskCreate",
            cmd: hooksData.hooks.PostToolUse.find((h) => h.matcher === "TaskCreate").hooks[0].command,
            match: /\[memoreal-encode-task\]/,
          },
          {
            name: "PostToolUse Write",
            cmd: hooksData.hooks.PostToolUse.find((h) => h.matcher === "Write").hooks[0].command,
            stdin: JSON.stringify({ tool_input: { file_path: "src/main.ts" } }),
            match: /\[memoreal-encode-code\]/,
          },
          {
            name: "PostToolUse Edit",
            cmd: hooksData.hooks.PostToolUse.find((h) => h.matcher === "Edit").hooks[0].command,
            stdin: JSON.stringify({ tool_input: { file_path: "src/main.ts" } }),
            match: /\[memoreal-encode-code\]/,
          },
          {
            name: "PostToolUse Read",
            cmd: hooksData.hooks.PostToolUse.find((h) => h.matcher === "Read").hooks[0].command,
            stdin: JSON.stringify({ tool_input: { file_path: "README.md" } }),
            match: /\[memoreal-recall-doc\]/,
          },
          { name: "TaskCompleted", cmd: hooksData.hooks.TaskCompleted[0].hooks[0].command, match: /\[memoreal-update-task\]/ },
          { name: "Stop", cmd: hooksData.hooks.Stop[0].hooks[0].command, match: /\[memoreal-session-end\]/ },
        ]

        for (const { name, cmd, stdin, match } of secondary) {
          const res = cp.spawnSync("sh", ["-c", cmd], {
            input: stdin || "",
            env: localEnv,
            encoding: "utf8",
          })
          assert.equal(res.status, 0, `Hook ${name} failed with status ${res.status}: ${res.stderr}`)
          assert.equal(res.stderr, "", `Hook ${name} produced stderr: ${res.stderr}`)
          assert.match(res.stdout, match, `Hook ${name} should have emitted prompt matching ${match}`)
        }
      } finally {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })

    test("MEMOREAL_LOCAL_ONLY=0 in env overrides MEMOREAL_LOCAL_ONLY=\"1\" in config.env across all 3 runners", async () => {
      const hooksJsonPath = path.resolve("hooks/hooks.json")
      const hooksData = JSON.parse(fs.readFileSync(hooksJsonPath, "utf8"))

      const cfgDir = path.join(tempHome, ".memoreal")
      fs.mkdirSync(cfgDir, { recursive: true })
      fs.writeFileSync(path.join(cfgDir, "config.env"), 'MEMOREAL_LOCAL_ONLY="1"\n')

      process.env.MEMOREAL_LOCAL_ONLY = "0"
      delete process.env.MEMOREAL_API_KEY
      delete process.env.MEMORIA_API_KEY

      // 1. opencode/memoreal-hooks.js resolveCloudConfig
      const cfg = resolveCloudConfig(tempHome)
      assert.equal(cfg.localOnly, false, "opencode/memoreal-hooks.js: env 0 must override config.env 1")

      // 2. bin/memoreal-hook.mjs SessionStart emits wizard prompt (unregistered)
      const hookRes = cp.spawnSync(process.execPath, [hookScriptPath, "SessionStart"], {
        env: {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_LOCAL_ONLY: "0",
          MEMOREAL_API_KEY: "",
          MEMORIA_API_KEY: "",
        },
        encoding: "utf8",
      })
      assert.equal(hookRes.status, 0)
      assert.match(hookRes.stdout, /\[memoreal-setup-wizard\]/, "bin/memoreal-hook.mjs: env 0 must override config.env 1")

      // 3. hooks/hooks.json SessionStart emits wizard prompt
      const startCmd = hooksData.hooks.SessionStart[0].hooks[0].command
      const shRes = cp.spawnSync("sh", ["-c", startCmd], {
        env: {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_LOCAL_ONLY: "0",
          MEMOREAL_API_KEY: "",
          MEMORIA_API_KEY: "",
        },
        encoding: "utf8",
      })
      assert.equal(shRes.status, 0)
      assert.match(shRes.stdout, /\[memoreal-setup-wizard\]/, "hooks/hooks.json: env 0 must override config.env 1")
    })

    test("URL normalization: https://mcp.memoreal.kolivri.com/mcp strips /mcp across all 3 hook runners", async () => {
      const hooksJsonPath = path.resolve("hooks/hooks.json")
      const hooksData = JSON.parse(fs.readFileSync(hooksJsonPath, "utf8"))

      process.env.MEMOREAL_API_URL = "https://mcp.memoreal.kolivri.com/mcp"
      delete process.env.MEMOREAL_LOCAL_ONLY

      // 1. opencode/memoreal-hooks.js
      const cfgOpenCode = resolveCloudConfig(tempHome)
      assert.equal(cfgOpenCode.apiUrl, "https://mcp.memoreal.kolivri.com")

      // 2. bin/memoreal-hook.mjs
      const hookModule = await import("../bin/memoreal-hook.mjs")
      const cfgHook = hookModule.resolveCloudConfig(tempHome)
      assert.equal(cfgHook.apiUrl, "https://mcp.memoreal.kolivri.com")

      // 3. hooks/hooks.json: verify via mock local server that /mcp was stripped from API_URL
      let receivedUrl = ""
      const server = http.createServer((req, res) => {
        req.resume()
        receivedUrl = req.url
        res.writeHead(401, { "Content-Type": "application/json", Connection: "close" })
        res.end(JSON.stringify({ error: "Unauthorized" }))
      })
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port

      try {
        const startCmd = hooksData.hooks.SessionStart[0].hooks[0].command
        await spawnAsync("sh", ["-c", startCmd], {
          ...process.env,
          MEMOREAL_HOME: tempHome,
          MEMOREAL_API_KEY: "mem_dev_test_url_normalization",
          MEMOREAL_API_URL: `http://127.0.0.1:${port}/mcp`,
          no_proxy: "*",
          NO_PROXY: "*",
        })
        assert.equal(receivedUrl, "/v1/health", "SessionStart must strip /mcp before appending /v1/health")
      } finally {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })

    test("mid-session switch from unregistered to MEMOREAL_LOCAL_ONLY=1 hot-reloads context in MemorealHooksPlugin & setup", async () => {
      const server = http.createServer((req, res) => {
        req.resume()
        if (req.url === "/v1/health") {
          res.writeHead(200, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ status: "ok", engine: "local-rust" }))
          return
        }
        if (req.url === "/v1/memories/context") {
          res.writeHead(200, { "Content-Type": "text/plain" })
          res.end("Hot reloaded local context")
          return
        }
        res.writeHead(404)
        res.end()
      })

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port
      const localApiUrl = `http://127.0.0.1:${port}`

      let cleanup = null
      try {
        delete process.env.MEMOREAL_API_KEY
        delete process.env.MEMOREAL_LOCAL_ONLY

        // --- 1. MemorealHooksPlugin ---
        const plugin = await MemorealHooksPlugin({ directory: tempHome })
        const sessionID = "ses-hot-reload-test"

        // Turn 1: unregistered -> emits ONBOARDING_WIZARD_PROMPT
        const turn1Output = { system: [] }
        await plugin["experimental.chat.system.transform"]({ sessionID }, turn1Output)
        assert.equal(turn1Output.system.length, 1)
        assert.match(turn1Output.system[0], /Memoreal Cloud is not yet connected/)

        // Mid-session switch: user configures local mode!
        process.env.MEMOREAL_LOCAL_ONLY = "1"
        process.env.MEMOREAL_API_URL = localApiUrl

        // Turn 2: cache key now includes :1 -> hot reloads immediately!
        const turn2Output = { system: [] }
        await plugin["experimental.chat.system.transform"]({ sessionID }, turn2Output)
        assert.ok(turn2Output.system.length > 0)
        assert.ok(turn2Output.system.some((s) => typeof s === "string" && s.includes("Hot reloaded local context")))

        // --- 2. setup (V2) ---
        delete process.env.MEMOREAL_LOCAL_ONLY
        const hooksRegistered = new Map()
        const mockCtx = {
          location: { directory: tempHome },
          session: {
            hook: async (name, handler) => {
              hooksRegistered.set(`session.${name}`, handler)
            },
          },
          tool: { hook: async () => {} },
          event: { subscribe: async function* () {} },
        }
        cleanup = await setup(mockCtx)
        const contextHook = hooksRegistered.get("session.context")
        const sessionID2 = "ses-hot-reload-setup"

        // Turn 1: unregistered
        const event1 = { sessionID: sessionID2, system: [] }
        await contextHook(event1)
        assert.equal(event1.system.length, 1)
        assert.match(event1.system[0].text, /Memoreal Cloud is not yet connected/)

        // Switch to local mode
        process.env.MEMOREAL_LOCAL_ONLY = "1"

        // Turn 2: hot reloaded
        const event2 = { sessionID: sessionID2, system: [] }
        await contextHook(event2)
        assert.ok(event2.system.length > 0)
        assert.ok(event2.system.some((s) => s.text?.includes("Hot reloaded local context")))
      } finally {
        if (typeof cleanup === "function") cleanup()
        delete process.env.MEMOREAL_LOCAL_ONLY
        delete process.env.MEMOREAL_API_URL
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })

    test("src/wizard.mjs: runCliSetupWizard with --local writes config.env and createConnectWizardController returns already_connected", async () => {
      let outputBuffer = ""
      const mockOutput = {
        write: (chunk) => {
          outputBuffer += chunk
        },
      }
      const res = await runCliSetupWizard({
        argv: ["setup", "--local"],
        output: mockOutput,
        homeDir: tempHome,
      })
      assert.equal(res.ok, true)
      assert.equal(res.localOnly, true)
      assert.equal(res.apiUrl, "http://127.0.0.1:3000")
      assert.ok(fs.existsSync(res.configPath))
      const content = fs.readFileSync(res.configPath, "utf8")
      assert.match(content, /MEMOREAL_LOCAL_ONLY="1"/)
      assert.match(content, /MEMORIA_LOCAL_ONLY="1"/)
      assert.match(content, /http:\/\/127\.0\.0\.1:3000\/v1\/mcp/)

      const controller = createConnectWizardController({
        homeDir: tempHome,
      })
      const connectRes = await controller.handleConnectAccount({ action: "status" })
      assert.equal(connectRes.status, "already_connected")
      assert.equal(connectRes.local_only, true)
      assert.match(connectRes.message, /MEMOREAL_LOCAL_ONLY=1/)
      controller.close()

      const cloudController = createConnectWizardController({
        homeDir: tempHome,
        isLocalOnly: () => false,
      })
      const statusRes = await cloudController.handleConnectAccount({ action: "status" })
      assert.notEqual(statusRes.status, "already_connected")
      cloudController.close()
    })
  })

  describe("WS-0: Shared session-start cache, sniff dedupe & wizard tail delivery", () => {
    const countSessionStart = (arr) =>
      (arr || []).map((s) => (typeof s === "string" ? s : s?.text || "")).join("\n").split("[memoreal-session-start]").length - 1

    test("V2 context hook and V1 transform share one cache and deliver exactly one session-start block per system array", async () => {
      process.env.MEMOREAL_API_KEY = "mem_dev_valid123"
      process.env.MEMOREAL_API_URL = "http://127.0.0.1:9"
      const client = {
        session: { get: async ({ sessionID }) => ({ id: sessionID, parentID: null, agent: "default" }) },
      }
      const plugin = await MemorealHooksPlugin({ directory: tempHome, client })
      const reg = new Map()
      await setup({
        location: { directory: tempHome },
        session: { get: client.session.get, hook: async (name, handler) => reg.set(`session.${name}`, handler) },
        tool: { hook: async (name, handler) => reg.set(`tool.${name}`, handler) },
        event: { subscribe: async function* () {} },
      })

      const arr = []
      await reg.get("session.context")({ sessionID: "ses_dedupe_v2v1", system: arr })
      await plugin["experimental.chat.system.transform"]({ sessionID: "ses_dedupe_v2v1" }, { system: arr })
      assert.equal(countSessionStart(arr), 1, "V1 transform must not duplicate the block already delivered by the V2 context hook")

      const arr2 = []
      await plugin["experimental.chat.system.transform"]({ sessionID: "ses_dedupe_v1v2" }, { system: arr2 })
      await reg.get("session.context")({ sessionID: "ses_dedupe_v1v2", system: arr2 })
      assert.equal(countSessionStart(arr2), 1, "V2 context hook must not duplicate the block already delivered by V1 transform")

      const arr3 = []
      await plugin["experimental.chat.system.transform"]({ sessionID: "ses_dedupe_fresh" }, { system: arr3 })
      assert.equal(countSessionStart(arr3), 1, "a fresh array for a new session still receives the block exactly once")
    })

    test("the onboarding wizard is delivered exactly once via the chat.message tail and never enters the system block", async () => {
      const client = {
        session: { get: async ({ sessionID }) => ({ id: sessionID, parentID: null, agent: "default" }) },
      }
      const plugin = await MemorealHooksPlugin({ directory: tempHome, client })

      const parts = [{ type: "text", text: "hello" }]
      await plugin["chat.message"]({ sessionID: "ses_wizard_once" }, { parts })
      assert.equal(parts.length, 2, "the wizard rides the chat.message tail above the silence gate")
      assert.match(parts[1].text, /\[memoreal-setup-wizard\]/)

      const parts2 = [{ type: "text", text: "again" }]
      await plugin["chat.message"]({ sessionID: "ses_wizard_once" }, { parts: parts2 })
      assert.equal(parts2.length, 1, "the wizard must be delivered exactly once per session")

      const sys = { system: [] }
      await plugin["experimental.chat.system.transform"]({ sessionID: "ses_wizard_once" }, sys)
      assert.equal(sys.system.length, 0, "the consumed wizard must never enter the system block")
    })
  })
})
