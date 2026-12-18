import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import http from "node:http"
import { execFileSync, execFile } from "node:child_process"
import { promisify } from "node:util"
import { fileURLToPath, pathToFileURL } from "node:url"

const execFileAsync = promisify(execFile)

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, "..")

describe("End-to-End Unified Single-Source-of-Truth Parity Suite", () => {
  let inRepoMemoreal
  let inRepoMemoria
  let tempBaseDir
  let stagedBinHome
  let mockServer
  let mockServerUrl
  let healthStatus = 200
  let contextStatus = 200

  before(async () => {
    tempBaseDir = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-e2e-parity-"))
    stagedBinHome = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-e2e-nodebin-"))
    const stagedBinDir = path.join(stagedBinHome, ".memoreal", "bin")
    fs.mkdirSync(stagedBinDir, { recursive: true })
    for (const name of ["memoreal-hook.mjs", "memoreal-ns.mjs", "memoreal-sync-contract.mjs"]) {
      fs.copyFileSync(path.join(repoRoot, "bin", name), path.join(stagedBinDir, name))
    }
    inRepoMemoreal = await import(pathToFileURL(path.join(repoRoot, "opencode/memoreal-hooks.js")).href)
    inRepoMemoria = await import(pathToFileURL(path.join(repoRoot, "opencode/memoria-hooks.js")).href)

    mockServer = http.createServer((req, res) => {
      if (req.url === "/v1/health") {
        res.writeHead(healthStatus, { "Content-Type": "text/plain" })
        res.end(healthStatus === 401 ? "Unauthorized" : "OK")
      } else if (req.url === "/v1/memories/context") {
        res.writeHead(contextStatus, { "Content-Type": "text/plain" })
        res.end(contextStatus === 401 ? "Unauthorized" : "Context payload")
      } else {
        res.writeHead(404, { "Content-Type": "text/plain" })
        res.end("Not Found")
      }
    })

    await new Promise((resolve) => {
      mockServer.listen(0, "127.0.0.1", () => resolve())
    })
    const port = mockServer.address().port
    mockServerUrl = `http://127.0.0.1:${port}`
  })

  after(async () => {
    if (mockServer) {
      await new Promise((resolve) => mockServer.close(resolve))
    }
    if (tempBaseDir && fs.existsSync(tempBaseDir)) {
      try {
        fs.rmSync(tempBaseDir, { recursive: true, force: true })
      } catch {}
    }
    if (stagedBinHome && fs.existsSync(stagedBinHome)) {
      try {
        fs.rmSync(stagedBinHome, { recursive: true, force: true })
      } catch {}
    }
  })

  it("(a) opencode/memoreal-hooks.js has < 500 lines and matches installed plugin across 32-ecosystem manifests", async () => {
    const memorealFile = path.join(repoRoot, "opencode/memoreal-hooks.js")
    const code = fs.readFileSync(memorealFile, "utf8")
    const lines = code.split(/\r?\n/)
    assert.ok(
      lines.length < 500,
      `opencode/memoreal-hooks.js must be under 500 lines (no duplicated manifest code), but was ${lines.length} lines`
    )

    assert.ok(!code.includes("function extractManifestProjectName"), "Must not duplicate extractManifestProjectName")
    assert.ok(!code.includes("function findNearestCodeRoot"), "Must not duplicate findNearestCodeRoot")
    assert.ok(!code.includes("function resolveCanonicalProjectRoot"), "Must not duplicate resolveCanonicalProjectRoot")
    assert.ok(!code.includes("const GENERIC_MANIFEST_NAMES"), "Must not duplicate GENERIC_MANIFEST_NAMES")

    const fixturesDir = path.join(tempBaseDir, "manifest-fixtures")
    fs.mkdirSync(fixturesDir, { recursive: true })

    const cargoDir = path.join(fixturesDir, "cargo")
    fs.mkdirSync(cargoDir, { recursive: true })
    fs.writeFileSync(path.join(cargoDir, "Cargo.toml"), '[package]\nname = "unified-cargo-sample"\nversion = "1.0.0"\n', "utf8")

    const pyDir = path.join(fixturesDir, "py")
    fs.mkdirSync(pyDir, { recursive: true })
    fs.writeFileSync(path.join(pyDir, "pyproject.toml"), '[project]\nname = "unified-python-sample"\nversion = "1.0.0"\n', "utf8")

    const goDir = path.join(fixturesDir, "go")
    fs.mkdirSync(goDir, { recursive: true })
    fs.writeFileSync(path.join(goDir, "go.mod"), "module github.com/user/unified-go-sample\n\ngo 1.22\n", "utf8")

    const pomDir = path.join(fixturesDir, "pom")
    fs.mkdirSync(pomDir, { recursive: true })
    fs.writeFileSync(
      path.join(pomDir, "pom.xml"),
      "<project><modelVersion>4.0.0</modelVersion><artifactId>unified-pom-sample</artifactId></project>",
      "utf8"
    )

    const fakeHome = path.join(tempBaseDir, "installed-home")
    fs.mkdirSync(fakeHome, { recursive: true })
    const installEnv = {
      ...process.env,
      HOME: fakeHome,
      MEMOREAL_HOME: path.join(fakeHome, ".memoreal"),
      MEMORIA_HOME: path.join(fakeHome, ".memoria"),
      XDG_CONFIG_HOME: path.join(fakeHome, ".config"),
      MEMOREAL_NONINTERACTIVE: "1",
      MEMORIA_NONINTERACTIVE: "1",
      MEMOREAL_SKIP_CLAUDE_CLI: "1",
      MEMORIA_SKIP_CLAUDE_CLI: "1",
      MEMOREAL_API_KEY: "test_key_sample_12345",
      MEMORIA_API_KEY: "test_key_sample_12345",
    }

    execFileSync("bash", [path.join(repoRoot, "install.sh")], { env: installEnv, cwd: repoRoot, stdio: "pipe" })

    const installedPluginPath = path.join(fakeHome, ".config/opencode/plugins/memoreal-hooks.js")
    const installedOpencodeBin = path.join(fakeHome, ".config/opencode/bin/memoreal-ns.mjs")
    const installedMemorealBin = path.join(fakeHome, ".memoreal/bin/memoreal-ns.mjs")

    assert.ok(fs.existsSync(installedPluginPath), "Installed plugin must exist in ~/.config/opencode/plugins")
    assert.ok(fs.existsSync(installedOpencodeBin), "Installed memoreal-ns.mjs must exist in ~/.config/opencode/bin")
    assert.ok(fs.existsSync(installedMemorealBin), "Installed memoreal-ns.mjs must exist in ~/.memoreal/bin")

    const installedHooks = await import(pathToFileURL(installedPluginPath).href)

    assert.strictEqual(inRepoMemoreal.deriveNamespace(cargoDir), "unified-cargo-sample")
    assert.strictEqual(installedHooks.deriveNamespace(cargoDir), "unified-cargo-sample")

    assert.strictEqual(inRepoMemoreal.deriveNamespace(pyDir), "unified-python-sample")
    assert.strictEqual(installedHooks.deriveNamespace(pyDir), "unified-python-sample")

    assert.strictEqual(inRepoMemoreal.deriveNamespace(goDir), "user-unified-go-sample")
    assert.strictEqual(installedHooks.deriveNamespace(goDir), "user-unified-go-sample")

    assert.strictEqual(inRepoMemoreal.deriveNamespace(pomDir), "unified-pom-sample")
    assert.strictEqual(installedHooks.deriveNamespace(pomDir), "unified-pom-sample")
  })

  it("(b) all 21 named exports exist on both memoreal-hooks.js and memoria-hooks.js with correct IDs", () => {
    const EXPECTED_EXPORTS = [
      "MEMOREAL_CLIENT_VERSION",
      "ONBOARDING_WIZARD_PROMPT",
      "PLACEHOLDER_KEY_REGEX",
      "isPlaceholderApiKey",
      "isUnregisteredApiKey",
      "isSecondaryHookSilenced",
      "buildSetupWizardPrompt",
      "isChildSession",
      "isChildSubagentSession",
      "derivePathNamespace",
      "sanitizeLogicalNamespace",
      "resolveOpenCodeNamespaceInfo",
      "deriveNamespace",
      "resolveCloudConfig",
      "fetchSessionStartContext",
      "buildReadSuffix",
      "buildWriteSuffix",
      "buildEditSuffix",
      "MemorealHooksPlugin",
      "MemoriaHooksPlugin",
      "setup",
    ]

    assert.strictEqual(EXPECTED_EXPORTS.length, 21, "Must define exactly 21 named exports")

    for (const name of EXPECTED_EXPORTS) {
      assert.ok(name in inRepoMemoreal, `memoreal-hooks.js missing export ${name}`)
      assert.ok(name in inRepoMemoria, `memoria-hooks.js missing export ${name}`)
      assert.strictEqual(
        typeof inRepoMemoreal[name],
        typeof inRepoMemoria[name],
        `Export ${name} type mismatch between memoreal and memoria`
      )
    }

    assert.strictEqual(inRepoMemoreal.default.id, "memoreal-hooks")
    assert.strictEqual(inRepoMemoria.default.id, "memoria-hooks")
    assert.strictEqual(inRepoMemoreal.default.server, inRepoMemoreal.MemorealHooksPlugin)
    assert.strictEqual(inRepoMemoria.default.server, inRepoMemoria.MemorealHooksPlugin)
    assert.strictEqual(inRepoMemoreal.default.setup, inRepoMemoreal.setup)
    assert.strictEqual(inRepoMemoria.default.setup, inRepoMemoria.setup)
    assert.strictEqual(inRepoMemoreal.isUnregisteredApiKey, inRepoMemoreal.isPlaceholderApiKey)
    assert.strictEqual(inRepoMemoria.isUnregisteredApiKey, inRepoMemoria.isPlaceholderApiKey)
    assert.strictEqual(inRepoMemoreal.MemoriaHooksPlugin, inRepoMemoreal.MemorealHooksPlugin)
    assert.strictEqual(inRepoMemoria.MemoriaHooksPlugin, inRepoMemoria.MemorealHooksPlugin)
  })

  it("(c) .memoreal-namespace and .memoria-namespace resolve accurately from worktrees across tools", () => {
    const tempRepo = path.join(tempBaseDir, "worktree-repo")
    const wtDir = path.join(tempRepo, ".worktrees", "task1")
    fs.mkdirSync(wtDir, { recursive: true })

    fs.writeFileSync(path.join(tempRepo, ".memoreal-namespace"), "proj-e2e-alpha\n", "utf8")

    const binMemorealNs = path.join(repoRoot, "bin/memoreal-ns")
    const binMemoriaNs = path.join(repoRoot, "bin/memoria-ns")
    const binMemorealMjs = path.join(repoRoot, "bin/memoreal-ns.mjs")

    const res1 = execFileSync(binMemorealNs, [wtDir], { encoding: "utf8" })
    assert.strictEqual(res1, "proj-e2e-alpha")

    const res2 = execFileSync(binMemoriaNs, [wtDir], { encoding: "utf8" })
    assert.strictEqual(res2, "proj-e2e-alpha")

    const res3 = execFileSync(process.execPath, [binMemorealMjs, wtDir], { encoding: "utf8" })
    assert.strictEqual(res3, "proj-e2e-alpha")

    const res4 = inRepoMemoreal.deriveNamespace(wtDir)
    assert.strictEqual(res4, "proj-e2e-alpha")

    const nonExistentWt = path.join(tempRepo, ".worktrees", "branch-not-created")
    assert.strictEqual(inRepoMemoreal.deriveNamespace(nonExistentWt), "proj-e2e-alpha")
    assert.strictEqual(execFileSync(process.execPath, [binMemorealMjs, nonExistentWt], { encoding: "utf8" }), "proj-e2e-alpha")

    fs.unlinkSync(path.join(tempRepo, ".memoreal-namespace"))
    fs.writeFileSync(path.join(tempRepo, ".memoria-namespace"), "proj-e2e-beta\n", "utf8")

    assert.strictEqual(execFileSync(binMemorealNs, [wtDir], { encoding: "utf8" }), "proj-e2e-beta")
    assert.strictEqual(execFileSync(binMemoriaNs, [wtDir], { encoding: "utf8" }), "proj-e2e-beta")
    assert.strictEqual(inRepoMemoreal.deriveNamespace(wtDir), "proj-e2e-beta")
    assert.strictEqual(inRepoMemoreal.deriveNamespace(nonExistentWt), "proj-e2e-beta")
  })

  it("(d) HTTP 401 from Cloud server triggers [memoreal-setup-wizard] across hooks.json, memoreal-hook.mjs, and memoreal-hooks.js", async () => {
    const hooksJson = JSON.parse(fs.readFileSync(path.join(repoRoot, "hooks/hooks.json"), "utf8"))
    const sessionStartCmd = hooksJson.hooks.SessionStart[0].hooks[0].command
    const hookScript = path.join(repoRoot, "bin/memoreal-hook.mjs")

    const fakeHome = path.join(tempBaseDir, "auth-test-home")
    fs.mkdirSync(path.join(fakeHome, ".memoreal"), { recursive: true })
    fs.writeFileSync(
      path.join(fakeHome, ".memoreal", "config.env"),
      `MEMOREAL_API_URL="${mockServerUrl}"\nMEMOREAL_API_KEY="valid_key_auth_401_test"\nMEMORIA_API_URL="${mockServerUrl}"\nMEMORIA_API_KEY="valid_key_auth_401_test"\n`,
      "utf8"
    )

    const testEnv = {
      ...process.env,
      HOME: fakeHome,
      MEMOREAL_HOME: stagedBinHome,
      MEMORIA_HOME: path.join(fakeHome, ".memoria"),
      MEMOREAL_API_URL: mockServerUrl,
      MEMORIA_API_URL: mockServerUrl,
      MEMOREAL_API_KEY: "valid_key_auth_401_test",
      MEMORIA_API_KEY: "valid_key_auth_401_test",
    }

    const prevApiUrl = process.env.MEMOREAL_API_URL
    const prevApiKey = process.env.MEMOREAL_API_KEY
    process.env.MEMOREAL_API_URL = mockServerUrl
    process.env.MEMOREAL_API_KEY = "valid_key_auth_401_test"

    try {
      // Scenario 1: /v1/health returns 401
      healthStatus = 401
      contextStatus = 200

      const opencodeRes1 = await inRepoMemoreal.fetchSessionStartContext(repoRoot, fakeHome)
      assert.ok(
        opencodeRes1.includes("[memoreal-setup-wizard]"),
        `opencode fetchSessionStartContext must emit [memoreal-setup-wizard] on 401 health, got:\n${opencodeRes1}`
      )

      const { stdout: hookMjsRes1 } = await execFileAsync(process.execPath, [hookScript, "SessionStart"], {
        env: testEnv,
        encoding: "utf8",
      })
      assert.ok(
        hookMjsRes1.includes("[memoreal-setup-wizard]"),
        `bin/memoreal-hook.mjs must emit [memoreal-setup-wizard] on 401 health, got:\n${hookMjsRes1}`
      )

      const { stdout: hooksJsonRes1 } = await execFileAsync("bash", ["-c", sessionStartCmd], {
        env: testEnv,
        cwd: repoRoot,
        encoding: "utf8",
      })
      assert.ok(
        hooksJsonRes1.includes("[memoreal-setup-wizard]"),
        `hooks/hooks.json SessionStart must emit [memoreal-setup-wizard] on 401 health, got:\n${hooksJsonRes1}`
      )

      // Scenario 2: /v1/health returns 200, but /v1/memories/context returns 401
      healthStatus = 200
      contextStatus = 401

      const opencodeRes2 = await inRepoMemoreal.fetchSessionStartContext(repoRoot, fakeHome)
      assert.ok(
        opencodeRes2.includes("[memoreal-setup-wizard]"),
        `opencode fetchSessionStartContext must emit [memoreal-setup-wizard] on 401 context, got:\n${opencodeRes2}`
      )

      const { stdout: hookMjsRes2 } = await execFileAsync(process.execPath, [hookScript, "SessionStart"], {
        env: testEnv,
        encoding: "utf8",
      })
      assert.ok(
        hookMjsRes2.includes("[memoreal-setup-wizard]"),
        `bin/memoreal-hook.mjs must emit [memoreal-setup-wizard] on 401 context, got:\n${hookMjsRes2}`
      )

      const { stdout: hooksJsonRes2 } = await execFileAsync("bash", ["-c", sessionStartCmd], {
        env: testEnv,
        cwd: repoRoot,
        encoding: "utf8",
      })
      assert.ok(
        hooksJsonRes2.includes("[memoreal-setup-wizard]"),
        `hooks/hooks.json SessionStart must emit [memoreal-setup-wizard] on 401 context, got:\n${hooksJsonRes2}`
      )
    } finally {
      if (prevApiUrl === undefined) delete process.env.MEMOREAL_API_URL
      else process.env.MEMOREAL_API_URL = prevApiUrl

      if (prevApiKey === undefined) delete process.env.MEMOREAL_API_KEY
      else process.env.MEMOREAL_API_KEY = prevApiKey
    }
  })

  it("(e) MEMOREAL_FORCE_UNREGISTERED=1 emits [memoreal-setup-wizard] on SessionStart and silences all 9 secondary hooks", async () => {
    const hooksJson = JSON.parse(fs.readFileSync(path.join(repoRoot, "hooks/hooks.json"), "utf8"))
    const hookScript = path.join(repoRoot, "bin/memoreal-hook.mjs")

    const forceUnregEnv = {
      ...process.env,
      MEMOREAL_FORCE_UNREGISTERED: "1",
      MEMORIA_FORCE_UNREGISTERED: "1",
      MEMOREAL_API_KEY: "valid_but_force_unregistered_key",
      MEMOREAL_HOME: stagedBinHome,
    }

    const sessionStartCmd = hooksJson.hooks.SessionStart[0].hooks[0].command
    const hooksJsonStart = execFileSync("bash", ["-c", sessionStartCmd], {
      env: forceUnregEnv,
      cwd: repoRoot,
      encoding: "utf8",
    })
    assert.ok(
      hooksJsonStart.includes("[memoreal-setup-wizard]"),
      `hooks.json SessionStart must output [memoreal-setup-wizard] with force unregistered, got:\n${hooksJsonStart}`
    )
    assert.ok(
      !hooksJsonStart.includes("Call build_context"),
      "hooks.json SessionStart must not call build_context under force unregistered"
    )

    const hookMjsStart = execFileSync(process.execPath, [hookScript, "SessionStart"], {
      env: forceUnregEnv,
      encoding: "utf8",
    })
    assert.ok(
      hookMjsStart.includes("[memoreal-setup-wizard]"),
      `memoreal-hook.mjs SessionStart must output [memoreal-setup-wizard] with force unregistered, got:\n${hookMjsStart}`
    )
    assert.ok(
      !hookMjsStart.includes("Call build_context"),
      "memoreal-hook.mjs SessionStart must not call build_context under force unregistered"
    )

    const secondaryHookCommands = [
      { name: "PreCompact", cmd: hooksJson.hooks.PreCompact[0].hooks[0].command },
      { name: "PostCompact", cmd: hooksJson.hooks.PostCompact[0].hooks[0].command },
      { name: "UserPromptSubmit", cmd: hooksJson.hooks.UserPromptSubmit[0].hooks[0].command },
      { name: "PostToolUse:TaskCreate", cmd: hooksJson.hooks.PostToolUse.find((h) => h.matcher === "TaskCreate").hooks[0].command },
      { name: "PostToolUse:Write", cmd: hooksJson.hooks.PostToolUse.find((h) => h.matcher === "Write").hooks[0].command },
      { name: "PostToolUse:Edit", cmd: hooksJson.hooks.PostToolUse.find((h) => h.matcher === "Edit").hooks[0].command },
      { name: "PostToolUse:Read", cmd: hooksJson.hooks.PostToolUse.find((h) => h.matcher === "Read").hooks[0].command },
      { name: "TaskCompleted", cmd: hooksJson.hooks.TaskCompleted[0].hooks[0].command },
      { name: "Stop", cmd: hooksJson.hooks.Stop[0].hooks[0].command },
    ]

    assert.strictEqual(secondaryHookCommands.length, 9, "Must test exactly 9 secondary hook commands")

    for (const { name, cmd } of secondaryHookCommands) {
      const out = execFileSync("bash", ["-c", cmd], {
        env: forceUnregEnv,
        cwd: repoRoot,
        encoding: "utf8",
      })
      assert.strictEqual(out.trim(), "", `Secondary hook ${name} must be silenced when MEMOREAL_FORCE_UNREGISTERED=1`)
    }

    const secondaryEvents = [
      "PreCompact",
      "PostCompact",
      "UserPromptSubmit",
      "TaskCreate",
      "Write",
      "Edit",
      "Read",
      "TaskCompleted",
      "Stop",
    ]

    for (const evt of secondaryEvents) {
      const out = execFileSync(process.execPath, [hookScript, evt], {
        env: forceUnregEnv,
        encoding: "utf8",
      })
      assert.strictEqual(out.trim(), "", `bin/memoreal-hook.mjs ${evt} must be silenced when MEMOREAL_FORCE_UNREGISTERED=1`)
    }

    const prevUnreg = process.env.MEMOREAL_FORCE_UNREGISTERED
    try {
      process.env.MEMOREAL_FORCE_UNREGISTERED = "1"
      assert.strictEqual(inRepoMemoreal.isSecondaryHookSilenced(), true)
      assert.strictEqual(inRepoMemoreal.buildReadSuffix("test.md", "ns"), "")
      assert.strictEqual(inRepoMemoreal.buildWriteSuffix("test.ts", "ns"), "")
      assert.strictEqual(inRepoMemoreal.buildEditSuffix("test.ts", "ns"), "")

      const opencodeForceUnreg = await inRepoMemoreal.fetchSessionStartContext(repoRoot)
      assert.ok(
        opencodeForceUnreg.includes("tool=opencode") || opencodeForceUnreg.includes('tool: "opencode"'),
        "opencode fetchSessionStartContext must specify tool=opencode under force unregistered"
      )
      assert.ok(
        !opencodeForceUnreg.includes("Call build_context"),
        "opencode fetchSessionStartContext must not ask to call build_context under force unregistered"
      )
      assert.ok(
        opencodeForceUnreg.includes("Interactive In-Chat Wizard") || opencodeForceUnreg.includes("[memoreal-setup-wizard]"),
        "opencode fetchSessionStartContext must drive setup wizard under force unregistered"
      )
    } finally {
      if (prevUnreg === undefined) {
        delete process.env.MEMOREAL_FORCE_UNREGISTERED
      } else {
        process.env.MEMOREAL_FORCE_UNREGISTERED = prevUnreg
      }
    }
  })

  it("(f) npm pack includes .claude-plugin/plugin.json and .cursor-plugin/plugin.json while excluding test/ and prd/", () => {
    const rawJson = execFileSync("npm", ["pack", "--dry-run", "--json"], {
      cwd: repoRoot,
      encoding: "utf8",
    })

    const parsed = JSON.parse(rawJson)
    const files = parsed[0]?.files || []
    const paths = files.map((f) => f.path)

    assert.ok(
      paths.includes(".claude-plugin/plugin.json"),
      "npm pack must include .claude-plugin/plugin.json"
    )
    assert.ok(
      paths.includes(".cursor-plugin/plugin.json"),
      "npm pack must include .cursor-plugin/plugin.json"
    )

    const testFiles = paths.filter((p) => p.startsWith("test/") || p === "test")
    assert.deepStrictEqual(testFiles, [], "npm pack must exclude test/ directory")

    const prdFiles = paths.filter((p) => p.startsWith("prd/") || p === "prd")
    assert.deepStrictEqual(prdFiles, [], "npm pack must exclude prd/ directory")

    const pluginJsonPath = path.join(repoRoot, ".claude-plugin/plugin.json")
    const pluginData = JSON.parse(fs.readFileSync(pluginJsonPath, "utf8"))
    assert.strictEqual(pluginData.name, "memoreal")
    assert.strictEqual(pluginData.author?.url, "https://memoreal.kolivri.com")
  })

  it("(g) end-to-end HTTP 401 session silencing and mid-session config.env hot-reload on installed plugin", async () => {
    const installedTestHome = path.join(tempBaseDir, "hot-reload-home")
    fs.mkdirSync(path.join(installedTestHome, ".memoreal"), { recursive: true })

    const installEnv = {
      ...process.env,
      HOME: installedTestHome,
      MEMOREAL_HOME: path.join(installedTestHome, ".memoreal"),
      MEMORIA_HOME: path.join(installedTestHome, ".memoria"),
      XDG_CONFIG_HOME: path.join(installedTestHome, ".config"),
      MEMOREAL_NONINTERACTIVE: "1",
      MEMORIA_NONINTERACTIVE: "1",
      MEMOREAL_SKIP_CLAUDE_CLI: "1",
      MEMORIA_SKIP_CLAUDE_CLI: "1",
    }
    execFileSync("bash", [path.join(repoRoot, "install.sh")], { env: installEnv, cwd: repoRoot, stdio: "pipe" })

    const installedPluginPath = path.join(installedTestHome, ".config/opencode/plugins/memoreal-hooks.js")
    const installedHooks = await import(pathToFileURL(installedPluginPath).href)

    // Step 1: Start session with revoked key -> 401
    healthStatus = 401
    contextStatus = 401
    fs.writeFileSync(
      path.join(installedTestHome, ".memoreal", "config.env"),
      `MEMOREAL_API_URL="${mockServerUrl}"\nMEMOREAL_API_KEY="revoked_key_turn1"\n`,
      "utf8"
    )

    const prevApiUrl = process.env.MEMOREAL_API_URL
    const prevApiKey = process.env.MEMOREAL_API_KEY
    const prevHome = process.env.MEMOREAL_HOME
    process.env.MEMOREAL_API_URL = mockServerUrl
    process.env.MEMOREAL_API_KEY = "revoked_key_turn1"
    process.env.MEMOREAL_HOME = installedTestHome

    try {
      const revokedStart = await installedHooks.fetchSessionStartContext(repoRoot, installedTestHome)
      assert.ok(
        revokedStart.includes("[memoreal-setup-wizard]"),
        `Revoked key on start must emit [memoreal-setup-wizard], got:\n${revokedStart}`
      )

      // When unauthenticated/silenced:
      // Test with placeholder key in config.env to verify secondary hooks silencing
      fs.writeFileSync(
        path.join(installedTestHome, ".memoreal", "config.env"),
        `MEMOREAL_API_URL="${mockServerUrl}"\nMEMOREAL_API_KEY="your_api_key"\n`,
        "utf8"
      )
      process.env.MEMOREAL_API_KEY = "your_api_key"

      assert.strictEqual(installedHooks.isSecondaryHookSilenced(installedTestHome), true)
      assert.strictEqual(installedHooks.buildReadSuffix("test.md", "ns", installedTestHome), "")
      assert.strictEqual(installedHooks.buildWriteSuffix("test.ts", "ns", installedTestHome), "")
      assert.strictEqual(installedHooks.buildEditSuffix("test.ts", "ns", installedTestHome), "")

      const plugin = await installedHooks.MemorealHooksPlugin({ directory: repoRoot })
      const toolOut = { output: "existing code" }
      await plugin["tool.execute.after"]({ sessionID: "turn1", tool: "read", args: { path: "test.md" } }, toolOut)
      assert.strictEqual(toolOut.output, "existing code", "Secondary tool output must remain untouched when silenced")

      const compactOut = { context: [] }
      await plugin["experimental.session.compacting"]({ sessionID: "turn1" }, compactOut)
      assert.deepStrictEqual(compactOut.context, [], "Compacting context must remain untouched when silenced")

      // Step 2: Mid-session write valid key to config.env -> next turn hot-reloads 200 OK
      healthStatus = 200
      contextStatus = 200
      fs.writeFileSync(
        path.join(installedTestHome, ".memoreal", "config.env"),
        `MEMOREAL_API_URL="${mockServerUrl}"\nMEMOREAL_API_KEY="valid_fresh_key_turn2"\n`,
        "utf8"
      )
      process.env.MEMOREAL_API_KEY = "valid_fresh_key_turn2"

      const activeStart = await installedHooks.fetchSessionStartContext(repoRoot, installedTestHome)
      assert.ok(
        activeStart.includes("[memoreal-session-start]"),
        `Fresh valid key on next turn must load session start context, got:\n${activeStart}`
      )
      assert.ok(
        activeStart.includes("Context payload"),
        `Fresh valid key on next turn must fetch memories context, got:\n${activeStart}`
      )

      assert.strictEqual(installedHooks.isSecondaryHookSilenced(installedTestHome), false)
      assert.ok(installedHooks.buildReadSuffix("test.md", "ns", installedTestHome).includes("[memoreal-recall-doc]"))
      assert.ok(installedHooks.buildWriteSuffix("test.ts", "ns", installedTestHome).includes("[memoreal-encode-code]"))
      assert.ok(installedHooks.buildEditSuffix("test.ts", "ns", installedTestHome).includes("[memoreal-encode-code]"))

      await plugin["tool.execute.after"]({ sessionID: "turn2", tool: "read", args: { path: "test.md" } }, toolOut)
      assert.ok(toolOut.output.includes("[memoreal-recall-doc]"), "Secondary tool output must be appended when re-enabled")

      await plugin["experimental.session.compacting"]({ sessionID: "turn2" }, compactOut)
      assert.ok(compactOut.context.some((c) => c.includes("[memoreal-pre-compact]")), "Compaction prompt must be added when re-enabled")
    } finally {
      if (prevApiUrl === undefined) delete process.env.MEMOREAL_API_URL
      else process.env.MEMOREAL_API_URL = prevApiUrl

      if (prevApiKey === undefined) delete process.env.MEMOREAL_API_KEY
      else process.env.MEMOREAL_API_KEY = prevApiKey

      if (prevHome === undefined) delete process.env.MEMOREAL_HOME
      else process.env.MEMOREAL_HOME = prevHome
    }
  })
})
