import { test, describe, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import os from "node:os"

import { MemorealHooksPlugin, setup } from "../opencode/memoreal-hooks.js"

const systemEntriesText = (entries) =>
  (entries || [])
    .map((s) => (typeof s === "string" ? s : s?.text || ""))
    .join("\n")

describe("PRD 022: Append-only injection end-to-end flow", () => {
  let tempHome
  let originalEnv
  let origFetch

  beforeEach(() => {
    originalEnv = { ...process.env }
    origFetch = globalThis.fetch
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      text: async () => '{"status":"ok"}',
    })
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-e2e-"))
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
  })

  afterEach(() => {
    globalThis.fetch = origFetch
    process.env = originalEnv
    try {
      fs.rmSync(tempHome, { recursive: true, force: true })
    } catch {}
  })

  test("Scenario A: message 0 is byte-frozen across turns and session-end is delivered exactly once as a chat.message tail part", async () => {
    process.env.MEMOREAL_API_KEY = "mem_dev_valid123"
    const client = {
      session: {
        get: async ({ sessionID }) => ({ id: sessionID, parentID: null, agent: "default" }),
      },
    }
    const plugin = await MemorealHooksPlugin({ directory: tempHome, client })

    const t1 = { system: [] }
    await plugin["experimental.chat.system.transform"]({ sessionID: "ses_e2e" }, t1)

    await plugin.event({ event: { type: "session.idle", sessionID: "ses_e2e" } })

    const t2 = { system: [] }
    await plugin["experimental.chat.system.transform"]({ sessionID: "ses_e2e" }, t2)
    assert.equal(JSON.stringify(t2.system), JSON.stringify(t1.system), "message 0 must be byte-identical across turns")

    const parts = [{ type: "text", text: "continue" }]
    await plugin["chat.message"]({ sessionID: "ses_e2e" }, { parts })
    assert.equal(parts.length, 2, "chat.message must append exactly one trailing session-end part")
    assert.match(parts[1].text, /\[memoreal-session-end\]/)

    const parts2 = [{ type: "text", text: "again" }]
    await plugin["chat.message"]({ sessionID: "ses_e2e" }, { parts: parts2 })
    assert.equal(parts2.length, 1, "session-end stash must be consumed exactly once")
  })

  test("Scenario B: correction is delivered on the correcting turn while the system block stays frozen", async () => {
    process.env.MEMOREAL_API_KEY = "mem_dev_valid123"
    const client = {
      session: {
        get: async ({ sessionID }) => ({ id: sessionID, parentID: null, agent: "default" }),
      },
    }
    const plugin = await MemorealHooksPlugin({ directory: tempHome, client })

    const parts = [{ type: "text", text: "actually, that's wrong" }]
    await plugin["chat.message"]({ sessionID: "ses_corr2" }, { parts })
    assert.equal(parts.length, 2, "correction message must append exactly one trailing part")
    assert.match(parts[1].text, /\[memoreal-correction\]/)

    const sys = { system: [] }
    await plugin["experimental.chat.system.transform"]({ sessionID: "ses_corr2" }, sys)
    assert.equal(
      /\[memoreal-correction\]/.test(systemEntriesText(sys.system)),
      false,
      "correction prompt must never enter the system block"
    )
    assert.equal(
      /\[memoreal-session-end\]/.test(systemEntriesText(sys.system)),
      false,
      "session-end prompt must never enter the system block"
    )
  })

  test("Scenario C: child sessions and unregistered homes append nothing", async () => {
    process.env.MEMOREAL_API_KEY = "mem_dev_valid123"
    const childClient = {
      session: {
        get: async ({ sessionID }) =>
          sessionID === "ses_child_e2e"
            ? { id: sessionID, parentID: "ses_root", agent: "default" }
            : { id: sessionID, parentID: null, agent: "default" },
      },
    }
    const childPlugin = await MemorealHooksPlugin({ directory: tempHome, client: childClient })
    const childParts = [{ type: "text", text: "actually, that's wrong" }]
    await childPlugin["chat.message"]({ sessionID: "ses_child_e2e" }, { parts: childParts })
    assert.equal(childParts.length, 1, "child sessions must receive no appended delivery parts")

    const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-e2e-unreg-"))
    try {
      delete process.env.MEMOREAL_API_KEY
      process.env.MEMOREAL_HOME = emptyHome
      const unregPlugin = await MemorealHooksPlugin({ directory: emptyHome })
      const unregParts = [{ type: "text", text: "actually, that's wrong" }]
      await unregPlugin["chat.message"]({ sessionID: "ses_unreg" }, { parts: unregParts })
      assert.equal(unregParts.length, 1, "unregistered homes must receive no appended delivery parts")

      const unregSys = { system: [] }
      await unregPlugin["experimental.chat.system.transform"]({ sessionID: "ses_unreg" }, unregSys)
      const unregSysText = systemEntriesText(unregSys.system)
      assert.equal(
        /\[memoreal-session-end\]/.test(unregSysText),
        false,
        "unregistered homes must never receive the session-end prompt"
      )
      assert.equal(
        /\[memoreal-correction\]/.test(unregSysText),
        false,
        "unregistered homes must never receive the correction prompt"
      )
    } finally {
      try {
        fs.rmSync(emptyHome, { recursive: true, force: true })
      } catch {}
    }
  })

  test("Scenario D: V2 context hook stays frozen after session.execution.succeeded and a correction prompt", async () => {
    process.env.MEMOREAL_API_KEY = "mem_dev_valid123"
    const hooksRegistered = new Map()
    const eventQueue = []

    const mockCtx = {
      location: { directory: tempHome },
      session: {
        get: async ({ sessionID }) => ({ id: sessionID, parentID: null, agent: "default" }),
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
        subscribe: async function* ({ signal }) {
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

    const dispose = await setup(mockCtx)
    try {
      const promptHook = hooksRegistered.get("session.prompt")
      const contextHook = hooksRegistered.get("session.context")

      eventQueue.push({
        type: "session.execution.succeeded",
        data: { sessionID: "ses_v2" },
      })
      await new Promise((r) => setTimeout(r, 30))

      await promptHook({ sessionID: "ses_v2", prompt: { text: "actually, that's wrong" } })

      const ev = { sessionID: "ses_v2", system: [] }
      await contextHook(ev)
      const evText = systemEntriesText(ev.system)
      assert.equal(
        /\[memoreal-session-end\]/.test(evText),
        false,
        "message 0 must stay frozen: V2 context hook must not push the session-end summary"
      )
      assert.equal(
        /\[memoreal-correction\]/.test(evText),
        false,
        "message 0 must stay frozen: V2 context hook must not push the correction prompt"
      )
    } finally {
      dispose()
    }
  })
})