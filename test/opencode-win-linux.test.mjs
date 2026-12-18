import test, { describe, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs"
import { join, basename } from "node:path"
import { fileURLToPath } from "node:url"
import { tmpdir } from "node:os"
import http from "node:http"

import memorealDefault, {
  deriveNamespace,
  derivePathNamespace,
  sanitizeLogicalNamespace,
  resolveOpenCodeNamespaceInfo,
  resolveCloudConfig,
  fetchSessionStartContext,
  MEMOREAL_CLIENT_VERSION,
  ONBOARDING_WIZARD_PROMPT,
  PLACEHOLDER_KEY_REGEX,
  isPlaceholderApiKey,
  isUnregisteredApiKey,
  isSecondaryHookSilenced,
  buildSetupWizardPrompt,
  isChildSession,
  isChildSubagentSession,
  buildReadSuffix,
  buildWriteSuffix,
  buildEditSuffix,
  MemorealHooksPlugin,
  MemoriaHooksPlugin,
  setup,
} from "../opencode/memoreal-hooks.js"
import * as memorealModule from "../opencode/memoreal-hooks.js"
import memoriaDefault, * as memoriaModule from "../opencode/memoria-hooks.js"

const pkgVersion = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version

describe("WS-1: Windows Backslash & Linux XDG_CONFIG_HOME Support in OpenCode Hooks", () => {
  let tempDirs = []
  let envBackup

  beforeEach(() => {
    envBackup = { ...process.env }
  })

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in envBackup)) {
        delete process.env[key]
      }
    }
    Object.assign(process.env, envBackup)
    for (const d of tempDirs) {
      try {
        rmSync(d, { recursive: true, force: true })
      } catch {}
    }
    tempDirs = []
  })

  function makeTempDir(prefix = "memoreal-test-") {
    const dir = mkdtempSync(join(tmpdir(), prefix))
    tempDirs.push(dir)
    return dir
  }

  describe("Atomic Change 1: deriveNamespace Windows & Linux worktree normalization", () => {
    test("derives namespace from Windows path with .worktrees", () => {
      const ns1 = deriveNamespace("C:\\Users\\alice\\projects\\app\\.worktrees\\feat-1")
      assert.equal(ns1, "C-Users-alice-projects-app")

      const ns2 = deriveNamespace("C:\\Users\\alice\\repo\\.worktrees\\feat-1")
      assert.equal(ns2, "C-Users-alice-repo")
    })

    test("derives namespace from Windows path with .codex\\worktrees", () => {
      const ns = deriveNamespace("D:\\work\\repo\\.codex\\worktrees\\w1")
      assert.equal(ns, "D-work-repo")
    })

    test("derives namespace from Windows path with .claude\\worktrees and .opencode\\worktrees", () => {
      assert.equal(
        deriveNamespace("C:\\Users\\alice\\repo\\.claude\\worktrees\\feat-x"),
        "C-Users-alice-repo"
      )
      assert.equal(
        deriveNamespace("C:\\Users\\alice\\repo\\.opencode\\worktrees\\feat-y"),
        "C-Users-alice-repo"
      )
    })

    test("derives namespace from Linux path with .codex/worktrees", () => {
      const ns1 = deriveNamespace("/home/alice/app/.codex/worktrees/w1")
      assert.equal(ns1, "-home-alice-app")

      const ns2 = deriveNamespace("/home/alice/repo/.codex/worktrees/feat-1")
      assert.equal(ns2, "-home-alice-repo")
    })

    test("derives namespace from standard Windows and POSIX paths without worktrees", () => {
      assert.equal(deriveNamespace("C:\\Users\\alice\\repo"), "C-Users-alice-repo")
      assert.equal(deriveNamespace("C:/Users/alice/repo"), "C-Users-alice-repo")
      assert.equal(deriveNamespace("/home/alice/repo"), "-home-alice-repo")
      assert.equal(deriveNamespace("/Users/alice/repo/"), "-Users-alice-repo")
      assert.equal(deriveNamespace("C:\\Users\\alice\\repo\\"), "C-Users-alice-repo")
    })
  })

  describe("Atomic Change 1: Windows backslash detection in buildReadSuffix, buildWriteSuffix, buildEditSuffix", () => {
    let mockHome

    beforeEach(() => {
      mockHome = makeTempDir("memoreal-home-")
      const cfgDir = join(mockHome, ".memoreal")
      mkdirSync(cfgDir, { recursive: true })
      writeFileSync(
        join(cfgDir, "config.env"),
        "MEMOREAL_API_KEY=test_valid_api_key_12345\nMEMOREAL_API_URL=https://memoria.kolivri.com\n",
        "utf8"
      )
    })

    test("buildReadSuffix detects Windows backslash plan file paths", () => {
      const res = buildReadSuffix(
        "C:\\Users\\alice\\repo\\design-log\\001-plan.md",
        "test-ns",
        mockHome
      )
      assert.match(res, /\[memoreal-recall-doc\]/)
      assert.match(res, /Reading: C:\\Users\\alice\\repo\\design-log\\001-plan\.md/)
    })

    test("buildReadSuffix detects relative Windows backslash plan and doc files", () => {
      const planRes = buildReadSuffix("design-log\\001-plan.md", "test-ns", mockHome)
      assert.match(planRes, /\[memoreal-recall-doc\]/)
      assert.match(planRes, /Reading: design-log\\001-plan\.md/)

      const prdRes = buildReadSuffix("prd\\005-feature.md", "test-ns", mockHome)
      assert.match(prdRes, /\[memoreal-recall-doc\]/)

      const readmeRes = buildReadSuffix("README.md", "test-ns", mockHome)
      assert.match(readmeRes, /\[memoreal-recall-doc\]/)
      assert.match(readmeRes, /Reading: README\.md/)
    })

    test("buildReadSuffix detects Windows backslash README.md path", () => {
      const res = buildReadSuffix(
        "C:\\Users\\alice\\repo\\README.md",
        "test-ns",
        mockHome
      )
      assert.match(res, /\[memoreal-recall-doc\]/)
      assert.match(res, /Reading: C:\\Users\\alice\\repo\\README\.md/)
    })

    test("buildReadSuffix skips system skills with Windows backslashes", () => {
      const res1 = buildReadSuffix(
        "C:\\Users\\alice\\repo\\.claude\\skills\\foo\\SKILL.md",
        "test-ns",
        mockHome
      )
      assert.equal(res1, "")

      const res2 = buildReadSuffix(
        "C:\\Users\\alice\\AppData\\Roaming\\opencode\\skills\\bar\\SKILL.md",
        "test-ns",
        mockHome
      )
      assert.equal(res2, "")

      const res3 = buildReadSuffix(
        "/home/alice/.config/opencode/skills/baz/SKILL.md",
        "test-ns",
        mockHome
      )
      assert.equal(res3, "")
    })

    test("buildWriteSuffix emits encode-plan for Windows backslash plan paths", () => {
      const res = buildWriteSuffix(
        "C:\\Users\\alice\\repo\\design-log\\001-plan.md",
        "test-ns",
        mockHome
      )
      assert.match(res, /\[memoreal-encode-plan\]/)
      assert.match(res, /Plan file written: C:\\Users\\alice\\repo\\design-log\\001-plan\.md/)
    })

    test("buildWriteSuffix emits encode-doc for Windows backslash markdown files", () => {
      const res = buildWriteSuffix(
        "C:\\Users\\alice\\repo\\README.md",
        "test-ns",
        mockHome
      )
      assert.match(res, /\[memoreal-encode-doc\]/)
      assert.match(res, /Markdown document written: C:\\Users\\alice\\repo\\README\.md/)
    })

    test("buildWriteSuffix emits encode-code for Windows backslash code files", () => {
      const res = buildWriteSuffix(
        "C:\\Users\\alice\\repo\\src\\main.ts",
        "test-ns",
        mockHome
      )
      assert.match(res, /\[memoreal-encode-code\]/)
      assert.match(res, /Code file written: C:\\Users\\alice\\repo\\src\\main\.ts/)
    })

    test("buildEditSuffix emits encode-plan for Windows backslash plan paths", () => {
      const res = buildEditSuffix(
        "C:\\Users\\alice\\repo\\design-log\\001-plan.md",
        "test-ns",
        mockHome
      )
      assert.match(res, /\[memoreal-encode-plan\]/)
      assert.match(res, /Plan file updated: C:\\Users\\alice\\repo\\design-log\\001-plan\.md/)
    })

    test("buildEditSuffix emits encode-doc for Windows backslash markdown files", () => {
      const res = buildEditSuffix(
        "C:\\Users\\alice\\repo\\README.md",
        "test-ns",
        mockHome
      )
      assert.match(res, /\[memoreal-encode-doc\]/)
      assert.match(res, /Markdown document edited: C:\\Users\\alice\\repo\\README\.md/)
    })

    test("buildEditSuffix emits encode-code for Windows backslash code files", () => {
      const res = buildEditSuffix(
        "C:\\Users\\alice\\repo\\src\\main.ts",
        "test-ns",
        mockHome
      )
      assert.match(res, /\[memoreal-encode-code\]/)
      assert.match(res, /Code file edited: C:\\Users\\alice\\repo\\src\\main\.ts/)
    })
  })

  describe("Atomic Change 2: resolveCloudConfig with USERPROFILE and XDG_CONFIG_HOME", () => {
    test("resolves config when HOME is unset and USERPROFILE points to Windows user directory", () => {
      const winUserDir = makeTempDir("win-user-")
      const memDir = join(winUserDir, ".memoreal")
      mkdirSync(memDir, { recursive: true })
      writeFileSync(
        join(memDir, "config.env"),
        "MEMOREAL_API_KEY=win_user_api_key_777\nMEMOREAL_API_URL=https://custom-win.memoria.kolivri.com\n",
        "utf8"
      )

      delete process.env.MEMOREAL_HOME
      delete process.env.HOME
      delete process.env.MEMOREAL_API_KEY
      delete process.env.MEMORIA_API_KEY
      delete process.env.MEMOREAL_API_URL
      delete process.env.MEMORIA_API_URL
      delete process.env.XDG_CONFIG_HOME
      process.env.USERPROFILE = winUserDir

      const cfg = resolveCloudConfig()
      assert.equal(cfg.apiKey, "win_user_api_key_777")
      assert.equal(cfg.apiUrl, "https://custom-win.memoria.kolivri.com")
    })

    test("resolves config when XDG_CONFIG_HOME is set on Linux", () => {
      const xdgDir = makeTempDir("xdg-home-")
      const memDir = join(xdgDir, "memoreal")
      mkdirSync(memDir, { recursive: true })
      writeFileSync(
        join(memDir, "config.env"),
        "MEMOREAL_API_KEY=xdg_api_key_888\n",
        "utf8"
      )

      const emptyHome = makeTempDir("empty-home-")
      delete process.env.MEMOREAL_HOME
      delete process.env.MEMOREAL_API_KEY
      delete process.env.MEMORIA_API_KEY
      process.env.HOME = emptyHome
      delete process.env.USERPROFILE
      process.env.XDG_CONFIG_HOME = xdgDir

      const cfg = resolveCloudConfig()
      assert.equal(cfg.apiKey, "xdg_api_key_888")
    })

    test("resolves config with export prefix in config.env", () => {
      const customHome = makeTempDir("export-home-")
      const memDir = join(customHome, ".memoreal")
      mkdirSync(memDir, { recursive: true })
      writeFileSync(
        join(memDir, "config.env"),
        'export MEMOREAL_API_KEY="mem_dev_exported"\nexport MEMOREAL_API_URL="https://custom.memoria.kolivri.com"\n',
        "utf8"
      )

      delete process.env.MEMOREAL_HOME
      delete process.env.MEMOREAL_API_KEY
      delete process.env.MEMORIA_API_KEY
      delete process.env.MEMOREAL_API_URL
      delete process.env.MEMORIA_API_URL
      delete process.env.USERPROFILE
      delete process.env.XDG_CONFIG_HOME
      process.env.HOME = customHome

      const cfg = resolveCloudConfig()
      assert.equal(cfg.apiKey, "mem_dev_exported")
      assert.equal(cfg.apiUrl, "https://custom.memoria.kolivri.com")
    })
  })

  describe("Integration: OpenCode hooks with Windows backslash tool execution", () => {
    let mockHome

    beforeEach(() => {
      mockHome = makeTempDir("memoreal-plugin-home-")
      const cfgDir = join(mockHome, ".memoreal")
      mkdirSync(cfgDir, { recursive: true })
      writeFileSync(
        join(cfgDir, "config.env"),
        "MEMOREAL_API_KEY=test_plugin_key_999\n",
        "utf8"
      )
      process.env.MEMOREAL_HOME = mockHome
      delete process.env.PRD_FLASH_LEAF_WORKER
    })

    test("MemorealHooksPlugin tool hook handles Windows backslash file path", async () => {
      const plugin = await MemorealHooksPlugin({
        directory: "C:\\Users\\alice\\projects\\app\\.worktrees\\feat-1",
      })

      const readOutput = { output: "File content here" }
      await plugin["tool.execute.after"](
        {
          sessionID: "s-1",
          tool: "read",
          args: { path: "C:\\Users\\alice\\projects\\app\\design-log\\001-plan.md" },
        },
        readOutput
      )
      assert.match(readOutput.output, /\[memoreal-recall-doc\]/)
      assert.match(readOutput.output, /namespace: C-Users-alice-projects-app/)

      const writeOutput = { output: "Write completed" }
      await plugin["tool.execute.after"](
        {
          sessionID: "s-1",
          tool: "write",
          args: { path: "C:\\Users\\alice\\projects\\app\\README.md" },
        },
        writeOutput
      )
      assert.match(writeOutput.output, /\[memoreal-encode-doc\]/)
      assert.match(writeOutput.output, /namespace: C-Users-alice-projects-app/)
    })

    test("setup V2 tool hook handles Windows backslash file path", async () => {
      const hooks = {}
      const mockCtx = {
        location: { directory: "D:\\work\\repo\\.codex\\worktrees\\w1" },
        session: {
          hook: async () => {},
          get: async () => ({ id: "s-2" }),
        },
        tool: {
          hook: async (name, handler) => {
            hooks[name] = handler
          },
        },
        event: {
          subscribe: () => ({
            [Symbol.asyncIterator]: async function* () {},
          }),
        },
      }

      await setup(mockCtx)
      assert.ok(hooks["execute.after"])

      const readEvent = {
        sessionID: "s-2",
        status: "completed",
        tool: "read",
        input: { path: "D:\\work\\repo\\design-log\\001-plan.md" },
        result: { content: "Original read output" },
      }
      await hooks["execute.after"](readEvent)
      assert.match(readEvent.result.content, /\[memoreal-recall-doc\]/)
      assert.match(readEvent.result.content, /namespace: D-work-repo/)
    })
  })

  describe("Atomic Changes 1 & 2: Standalone 32-Ecosystem Manifest Namespace & Migration Headers (WS-1)", () => {
    test("resolveOpenCodeNamespaceInfo extracts normalized manifest names across ecosystems", () => {
      // 1. Node package.json with scope
      const nodeDir = makeTempDir("memoreal-node-")
      writeFileSync(
        join(nodeDir, "package.json"),
        JSON.stringify({ name: "@myorg/payments-api", version: "1.0.0" }),
        "utf8"
      )
      const nodeInfo = resolveOpenCodeNamespaceInfo(nodeDir)
      assert.equal(nodeInfo.isCodeProject, true)
      assert.equal(nodeInfo.namespace, "myorg-payments-api")
      assert.equal(deriveNamespace(nodeDir), "myorg-payments-api")
      assert.equal(typeof nodeInfo.legacyNamespace, "string")

      // 2. Rust Cargo.toml with [package] section
      const rustDir = makeTempDir("memoreal-rust-")
      writeFileSync(
        join(rustDir, "Cargo.toml"),
        '[package]\nname = "rust-billing-engine"\nversion = "0.1.0"\n[dependencies]\nserde = "1.0"\n',
        "utf8"
      )
      const rustInfo = resolveOpenCodeNamespaceInfo(rustDir)
      assert.equal(rustInfo.isCodeProject, true)
      assert.equal(rustInfo.namespace, "rust-billing-engine")
      assert.equal(deriveNamespace(rustDir), "rust-billing-engine")

      // 3. Python pyproject.toml
      const pyDir = makeTempDir("memoreal-py-")
      writeFileSync(
        join(pyDir, "pyproject.toml"),
        '[project]\nname = "ai-voice-agent"\nversion = "2.0.0"\n',
        "utf8"
      )
      const pyInfo = resolveOpenCodeNamespaceInfo(pyDir)
      assert.equal(pyInfo.isCodeProject, true)
      assert.equal(pyInfo.namespace, "ai-voice-agent")

      // 4. Go go.mod with v3 suffix
      const goDir = makeTempDir("memoreal-go-")
      writeFileSync(
        join(goDir, "go.mod"),
        "module github.com/user/micro-service/v3\n\ngo 1.22\n",
        "utf8"
      )
      const goInfo = resolveOpenCodeNamespaceInfo(goDir)
      assert.equal(goInfo.isCodeProject, true)
      assert.equal(goInfo.namespace, "user-micro-service")

      // 5. Maven pom.xml with <parent> trap
      const mavenDir = makeTempDir("memoreal-maven-")
      writeFileSync(
        join(mavenDir, "pom.xml"),
        `<?xml version="1.0" encoding="UTF-8"?>
<project>
  <parent>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-parent</artifactId>
    <version>3.2.0</version>
  </parent>
  <groupId>com.example</groupId>
  <artifactId>order-service</artifactId>
  <version>1.0.0</version>
</project>`,
        "utf8"
      )
      const mavenInfo = resolveOpenCodeNamespaceInfo(mavenDir)
      assert.equal(mavenInfo.isCodeProject, true)
      assert.equal(mavenInfo.namespace, "order-service")

      // 6. .memoreal-namespace override
      const customDir = makeTempDir("memoreal-custom-")
      writeFileSync(join(customDir, "package.json"), '{"name":"ignored-by-override"}', "utf8")
      writeFileSync(join(customDir, ".memoreal-namespace"), "custom-override-slug\n", "utf8")
      const customInfo = resolveOpenCodeNamespaceInfo(customDir)
      assert.equal(customInfo.isCodeProject, true)
      assert.equal(customInfo.namespace, "custom-override-slug")
    })

    test("resolveOpenCodeNamespaceInfo handles generic starter names and falls back to git remote", () => {
      const gitRepoDir = makeTempDir("memoreal-git-generic-")
      writeFileSync(join(gitRepoDir, "package.json"), JSON.stringify({ name: "app" }), "utf8")
      const gitDir = join(gitRepoDir, ".git")
      mkdirSync(gitDir, { recursive: true })
      writeFileSync(
        join(gitDir, "config"),
        '[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = git@github.com:myorg/real-project.git\n',
        "utf8"
      )
      const info = resolveOpenCodeNamespaceInfo(gitRepoDir)
      assert.equal(info.isCodeProject, true)
      assert.equal(info.namespace, "real-project")
    })

    test("resolveOpenCodeNamespaceInfo resolves external git worktrees via commondir back to main repo root", () => {
      const mainRepoDir = makeTempDir("memoreal-main-repo-")
      writeFileSync(
        join(mainRepoDir, "package.json"),
        JSON.stringify({ name: "main-monorepo-app" }),
        "utf8"
      )
      const mainGitDir = join(mainRepoDir, ".git")
      const worktreeGitDir = join(mainGitDir, "worktrees", "feat-wt")
      mkdirSync(worktreeGitDir, { recursive: true })
      writeFileSync(join(worktreeGitDir, "commondir"), "../..\n", "utf8")

      const extWtDir = makeTempDir("memoreal-ext-worktree-")
      writeFileSync(join(extWtDir, ".git"), `gitdir: ${worktreeGitDir}\n`, "utf8")

      const wtInfo = resolveOpenCodeNamespaceInfo(extWtDir)
      assert.equal(wtInfo.isCodeProject, true)
      assert.equal(wtInfo.namespace, "main-monorepo-app")
    })

    test("resolveOpenCodeNamespaceInfo treats empty non-code scratch dirs and non-existent paths as non-code", () => {
      // Empty scratch directory
      const scratchDir = makeTempDir("memoreal-scratch-")
      const scratchInfo = resolveOpenCodeNamespaceInfo(scratchDir)
      assert.equal(scratchInfo.isCodeProject, false)
      assert.equal(scratchInfo.legacyNamespace, null)
      assert.equal(scratchInfo.namespace, derivePathNamespace(scratchDir))

      // Scratch folder with only notes.txt stays non-code
      const notesDir = makeTempDir("scratch-notes-")
      writeFileSync(join(notesDir, "notes.txt"), "Meeting notes from today\n", "utf8")
      const notesInfo = resolveOpenCodeNamespaceInfo(notesDir)
      assert.equal(notesInfo.isCodeProject, false)
      assert.equal(notesInfo.legacyNamespace, null)
      assert.equal(notesInfo.namespace, derivePathNamespace(notesDir))

      // Synthetic non-existent path
      const syntheticPath = "C:\\Users\\bob\\scratch\\.worktrees\\w1"
      const synthInfo = resolveOpenCodeNamespaceInfo(syntheticPath)
      assert.equal(synthInfo.isCodeProject, false)
      assert.equal(synthInfo.legacyNamespace, null)
      assert.equal(synthInfo.namespace, "C-Users-bob-scratch")
      assert.equal(deriveNamespace(syntheticPath), "C-Users-bob-scratch")
    })

    test("resolveOpenCodeNamespaceInfo handles manifest-less git and git-less C/Python code projects", () => {
      // 1. Manifest-less git repo
      const gitRepoDir = makeTempDir("acme-firmware-git-")
      mkdirSync(join(gitRepoDir, ".git"), { recursive: true })
      writeFileSync(join(gitRepoDir, "main.c"), "int main() { return 0; }\n", "utf8")
      const gitInfo = resolveOpenCodeNamespaceInfo(gitRepoDir)
      assert.equal(gitInfo.isCodeProject, true)
      assert.equal(gitInfo.namespace, sanitizeLogicalNamespace(basename(gitRepoDir)))
      assert.equal(gitInfo.legacyNamespace, derivePathNamespace(gitRepoDir))

      // 2. Git-less C project from deep subfolder (src/drivers)
      const baseDir = makeTempDir("acme-firmware-")
      const subDir = join(baseDir, "src", "drivers")
      mkdirSync(subDir, { recursive: true })
      writeFileSync(join(baseDir, "Makefile"), "all:\n\tgcc -o fw src/main.c\n", "utf8")
      writeFileSync(join(baseDir, "src", "main.c"), "int main() {}\n", "utf8")
      writeFileSync(join(subDir, "sensor.c"), "void init_sensor() {}\n", "utf8")

      const deepInfo = resolveOpenCodeNamespaceInfo(subDir)
      assert.equal(deepInfo.isCodeProject, true)
      assert.equal(deepInfo.namespace, sanitizeLogicalNamespace(basename(baseDir)))
      assert.equal(deepInfo.legacyNamespace, derivePathNamespace(baseDir))

      // 3. Git-less Python project
      const pyBaseDir = makeTempDir("voice-telecom-")
      const pySubDir = join(pyBaseDir, "app", "handlers")
      mkdirSync(pySubDir, { recursive: true })
      writeFileSync(join(pyBaseDir, "CLAUDE.md"), "# Voice Telecom System\n", "utf8")
      writeFileSync(join(pySubDir, "call.py"), "def handle_call(): pass\n", "utf8")

      const pyDeepInfo = resolveOpenCodeNamespaceInfo(pySubDir)
      assert.equal(pyDeepInfo.isCodeProject, true)
      assert.equal(pyDeepInfo.namespace, sanitizeLogicalNamespace(basename(pyBaseDir)))
      assert.equal(pyDeepInfo.legacyNamespace, derivePathNamespace(pyBaseDir))
    })

    test("resolveOpenCodeNamespaceInfo regression: on-disk opencode worktrees, TOML/Zig/Swift traps, and non-code siblings", () => {
      // A. On-disk <fakeHome>/.local/share/opencode/worktree/id1/wt1 following .git commondir back to <fakeHome>/Projects/kolivri-api
      const fakeHome = makeTempDir("fake-home-")
      const mainRepoDir = join(fakeHome, "Projects", "kolivri-api")
      mkdirSync(mainRepoDir, { recursive: true })
      writeFileSync(
        join(mainRepoDir, "package.json"),
        JSON.stringify({ name: "kolivri-api-service" }),
        "utf8"
      )
      const mainGitDir = join(mainRepoDir, ".git")
      const wtGitDir = join(mainGitDir, "worktrees", "wt1")
      mkdirSync(wtGitDir, { recursive: true })
      writeFileSync(join(wtGitDir, "commondir"), "../..\n", "utf8")

      const opencodeWtDir = join(fakeHome, ".local", "share", "opencode", "worktree", "id1", "wt1")
      mkdirSync(opencodeWtDir, { recursive: true })
      writeFileSync(join(opencodeWtDir, ".git"), `gitdir: ${wtGitDir}\n`, "utf8")

      const opencodeWtInfo = resolveOpenCodeNamespaceInfo(opencodeWtDir)
      assert.equal(opencodeWtInfo.isCodeProject, true)
      assert.equal(opencodeWtInfo.namespace, "kolivri-api-service")
      assert.equal(opencodeWtInfo.legacyNamespace, derivePathNamespace(mainRepoDir))

      // B. Cargo.toml with authors = ["Alice"] array field above name = "..."
      const cargoTrapDir = makeTempDir("cargo-trap-")
      writeFileSync(
        join(cargoTrapDir, "Cargo.toml"),
        '[package]\nauthors = ["Alice", "Bob"]\nname = "cargo-authors-trap"\nversion = "0.1.0"\n',
        "utf8"
      )
      const cargoTrapInfo = resolveOpenCodeNamespaceInfo(cargoTrapDir)
      assert.equal(cargoTrapInfo.isCodeProject, true)
      assert.equal(cargoTrapInfo.namespace, "cargo-authors-trap")

      // C. Zig build.zig.zon with .@"zig-core" and .dependencies trap
      const zigDir = makeTempDir("zig-trap-")
      writeFileSync(
        join(zigDir, "build.zig.zon"),
        `.{\n    .name = .@"zig-core",\n    .version = "0.11.0",\n    .dependencies = .{\n        .zap = .{\n            .url = "...",\n        },\n    },\n}\n`,
        "utf8"
      )
      const zigInfo = resolveOpenCodeNamespaceInfo(zigDir)
      assert.equal(zigInfo.isCodeProject, true)
      assert.equal(zigInfo.namespace, "zig-core")

      // D. Swift Package.swift with helper name: trap and comments
      const swiftDir = makeTempDir("swift-trap-")
      writeFileSync(
        join(swiftDir, "Package.swift"),
        `// swift-tools-version: 5.9\n/* Header comment with name: "fake" */\nimport PackageDescription\n\nlet package = Package(\n    name: "swift-network-kit",\n    products: [\n        .library(name: "helper", targets: ["helper"])\n    ]\n)\n`,
        "utf8"
      )
      const swiftInfo = resolveOpenCodeNamespaceInfo(swiftDir)
      assert.equal(swiftInfo.isCodeProject, true)
      assert.equal(swiftInfo.namespace, "swift-network-kit")

      // E. Non-code sibling <tmp>/workspace/scratch-notes and <tmp>/Projects/meeting-notes with CLAUDE.md in parent
      const parentProjects = makeTempDir("custom-parent-projects-")
      writeFileSync(join(parentProjects, "CLAUDE.md"), "# Guidelines for all projects\n", "utf8")
      mkdirSync(join(parentProjects, ".claude"), { recursive: true })

      const meetingNotes = join(parentProjects, "meeting-notes")
      mkdirSync(meetingNotes, { recursive: true })
      writeFileSync(join(meetingNotes, "notes.txt"), "Discussed architecture\n", "utf8")

      const notesInfo = resolveOpenCodeNamespaceInfo(meetingNotes)
      assert.equal(notesInfo.isCodeProject, false)
      assert.equal(notesInfo.legacyNamespace, null)
      assert.equal(notesInfo.namespace, derivePathNamespace(meetingNotes))
    })

    test(`fetchSessionStartContext sends X-Memoreal-Legacy-Namespace, X-Memoreal-Client-Version: ${pkgVersion}, and User-Agent`, async () => {
      const codeRepoDir = makeTempDir("memoreal-code-fetch-")
      writeFileSync(
        join(codeRepoDir, "package.json"),
        JSON.stringify({ name: "cloud-migrated-service" }),
        "utf8"
      )

      let receivedHealthHeaders = null
      let receivedContextHeaders = null
      let receivedContextBody = null

      const server = http.createServer((req, res) => {
        if (req.method === "GET" && req.url === "/v1/health") {
          receivedHealthHeaders = req.headers
          res.writeHead(200, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ status: "healthy" }))
          return
        }
        if (req.method === "POST" && req.url === "/v1/memories/context") {
          receivedContextHeaders = req.headers
          let rawBody = ""
          req.on("data", (chunk) => {
            rawBody += chunk
          })
          req.on("end", () => {
            try {
              receivedContextBody = JSON.parse(rawBody)
            } catch {}
            res.writeHead(200, { "Content-Type": "text/plain" })
            res.end("mock cloud memories context")
          })
          return
        }
        res.writeHead(404)
        res.end()
      })

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port

      const mockHome = makeTempDir("memoreal-fetch-home-")
      const cfgDir = join(mockHome, ".memoreal")
      mkdirSync(cfgDir, { recursive: true })
      writeFileSync(
        join(cfgDir, "config.env"),
        `MEMOREAL_API_KEY=test_valid_key_111\nMEMOREAL_API_URL=http://127.0.0.1:${port}\n`,
        "utf8"
      )

      try {
        const out = await fetchSessionStartContext(codeRepoDir, mockHome)
        assert.match(out, /\[memoreal-session-start\] namespace=cloud-migrated-service/)
        assert.match(out, /mock cloud memories context/)

        // Health call assertions
        assert.ok(receivedHealthHeaders)
        assert.equal(receivedHealthHeaders["x-memoreal-client-version"], pkgVersion)
        assert.equal(receivedHealthHeaders["user-agent"], `@kolivri/memoreal-mcp/${MEMOREAL_CLIENT_VERSION}`)

        // Context call assertions
        assert.ok(receivedContextHeaders)
        assert.equal(receivedContextHeaders["x-memoreal-client-version"], pkgVersion)
        assert.equal(receivedContextHeaders["user-agent"], `@kolivri/memoreal-mcp/${MEMOREAL_CLIENT_VERSION}`)
        assert.equal(receivedContextHeaders["x-memoreal-code-project"], "1")
        assert.equal(
          receivedContextHeaders["x-memoreal-legacy-namespace"],
          derivePathNamespace(codeRepoDir)
        )

        // Body assertions
        assert.ok(receivedContextBody)
        assert.equal(receivedContextBody.namespace, "cloud-migrated-service")
        assert.equal(receivedContextBody.legacy_namespace, derivePathNamespace(codeRepoDir))
        assert.equal(receivedContextBody.token_budget, 4096)
      } finally {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })

    test("fetchSessionStartContext suppresses migration headers for non-code scratch directories", async () => {
      const scratchDir = makeTempDir("memoreal-scratch-fetch-")

      let receivedContextHeaders = null
      let receivedContextBody = null

      const server = http.createServer((req, res) => {
        if (req.method === "GET" && req.url === "/v1/health") {
          res.writeHead(200, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ status: "healthy" }))
          return
        }
        if (req.method === "POST" && req.url === "/v1/memories/context") {
          receivedContextHeaders = req.headers
          let rawBody = ""
          req.on("data", (chunk) => {
            rawBody += chunk
          })
          req.on("end", () => {
            try {
              receivedContextBody = JSON.parse(rawBody)
            } catch {}
            res.writeHead(200, { "Content-Type": "text/plain" })
            res.end("mock scratch context")
          })
          return
        }
        res.writeHead(404)
        res.end()
      })

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port

      const mockHome = makeTempDir("memoreal-scratch-home-")
      const cfgDir = join(mockHome, ".memoreal")
      mkdirSync(cfgDir, { recursive: true })
      writeFileSync(
        join(cfgDir, "config.env"),
        `MEMOREAL_API_KEY=test_valid_key_222\nMEMOREAL_API_URL=http://127.0.0.1:${port}\n`,
        "utf8"
      )

      try {
        const out = await fetchSessionStartContext(scratchDir, mockHome)
        const expectedScratchNs = derivePathNamespace(scratchDir)
        assert.match(out, new RegExp(`\\[memoreal-session-start\\] namespace=${expectedScratchNs}`))

        assert.ok(receivedContextHeaders)
        assert.equal(receivedContextHeaders["x-memoreal-client-version"], pkgVersion)
        assert.equal(receivedContextHeaders["x-memoreal-legacy-namespace"], undefined)
        assert.equal(receivedContextHeaders["x-memoreal-code-project"], undefined)

        assert.ok(receivedContextBody)
        assert.equal(receivedContextBody.namespace, expectedScratchNs)
        assert.equal(receivedContextBody.legacy_namespace, undefined)
      } finally {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })
  })

  describe("WS-1: Single Source of Truth Parity, Delegation to bin/memoreal-ns.mjs, and 401 Recovery", () => {
    test("opencode/memoreal-hooks.js line count is < 500 proving zero duplicated manifest parser", () => {
      const filePath = fileURLToPath(new URL("../opencode/memoreal-hooks.js", import.meta.url))
      const content = readFileSync(filePath, "utf8")
      const lines = content.split(/\r?\n/)
      assert.ok(
        lines.length < 500,
        `Expected opencode/memoreal-hooks.js to have < 500 lines, but found ${lines.length}`
      )
      assert.ok(
        lines.length > 200,
        `Expected opencode/memoreal-hooks.js to be substantive (> 200 lines), found ${lines.length}`
      )
      assert.equal(content.includes("function extractManifestProjectName"), false)
      assert.equal(content.includes("function findNearestCodeRoot"), false)
      assert.equal(content.includes("function resolveCanonicalProjectRoot"), false)
      assert.equal(content.includes("const GENERIC_MANIFEST_NAMES"), false)
    })

    test("all 21 canonical and legacy symbols are exported from both memoreal-hooks.js and memoria-hooks.js", () => {
      const expectedExports = [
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

      for (const name of expectedExports) {
        assert.ok(name in memorealModule, `memoreal-hooks.js missing export: ${name}`)
        assert.ok(name in memoriaModule, `memoria-hooks.js missing export: ${name}`)
        assert.ok(name in memorealDefault, `memorealDefault missing property: ${name}`)
        assert.ok(name in memoriaDefault, `memoriaDefault missing property: ${name}`)
        assert.equal(
          typeof memorealModule[name],
          typeof memoriaModule[name],
          `Export type mismatch for ${name}`
        )
      }

      assert.equal(isUnregisteredApiKey, isPlaceholderApiKey)
      assert.equal(MemoriaHooksPlugin, MemorealHooksPlugin)
      assert.ok(PLACEHOLDER_KEY_REGEX instanceof RegExp)
      assert.equal(PLACEHOLDER_KEY_REGEX.test("mem_dev_your_key_here"), true)
      assert.equal(PLACEHOLDER_KEY_REGEX.test("your_api_key"), true)
      assert.equal(PLACEHOLDER_KEY_REGEX.test("placeholder"), true)
      assert.equal(PLACEHOLDER_KEY_REGEX.test("<your-key>"), true)
      assert.equal(PLACEHOLDER_KEY_REGEX.test("${MEMOREAL_API_KEY}"), true)
      assert.equal(PLACEHOLDER_KEY_REGEX.test("..."), true)
      assert.equal(PLACEHOLDER_KEY_REGEX.test("valid_key_12345"), false)

      assert.equal(memorealDefault.id, "memoreal-hooks")
      assert.equal(memoriaDefault.id, "memoria-hooks")
      assert.equal(memorealDefault.server, MemorealHooksPlugin)
      assert.equal(memoriaDefault.server, MemorealHooksPlugin)
      assert.equal(memorealDefault.setup, setup)
      assert.equal(memoriaDefault.setup, setup)

      assert.ok(ONBOARDING_WIZARD_PROMPT.includes("[memoreal-setup-wizard]"))
      assert.ok(
        ONBOARDING_WIZARD_PROMPT.includes(
          "[memoreal-session-start] Memoreal Cloud is not yet connected.\n[memoreal-setup-wizard]"
        )
      )

      const wizardDefault = buildSetupWizardPrompt("my-repo")
      assert.match(wizardDefault, /\[memoreal-setup-wizard\] namespace=my-repo/)
      assert.match(wizardDefault, /\?tool=opencode/)
      assert.match(wizardDefault, /Step 1:/)
      assert.match(wizardDefault, /Step 2:/)
      assert.match(wizardDefault, /Step 3:/)

      const wizardCustom = buildSetupWizardPrompt("other-repo", { tool: "cursor", clientName: "Cursor" })
      assert.match(wizardCustom, /\[memoreal-setup-wizard\] namespace=other-repo/)
      assert.match(wizardCustom, /\?tool=cursor/)
      assert.match(wizardCustom, /client_name: "Cursor"/)
    })

    test("fetchSessionStartContext emits [memoreal-setup-wizard] on HTTP 401 on /v1/health or /v1/memories/context", async () => {
      const codeRepoDir = makeTempDir("memoreal-401-code-")
      writeFileSync(
        join(codeRepoDir, "package.json"),
        JSON.stringify({ name: "unauthorized-service" }),
        "utf8"
      )

      let healthStatus = 401
      let contextStatus = 200

      const server = http.createServer((req, res) => {
        if (req.method === "GET" && req.url === "/v1/health") {
          res.writeHead(healthStatus, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ error: "Unauthorized", status: healthStatus }))
          return
        }
        if (req.method === "POST" && req.url === "/v1/memories/context") {
          res.writeHead(contextStatus, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ error: "Unauthorized", status: contextStatus }))
          return
        }
        res.writeHead(404)
        res.end()
      })

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port

      const mockHome = makeTempDir("memoreal-401-home-")
      const cfgDir = join(mockHome, ".memoreal")
      mkdirSync(cfgDir, { recursive: true })
      writeFileSync(
        join(cfgDir, "config.env"),
        `MEMOREAL_API_KEY=test_revoked_key\nMEMOREAL_API_URL=http://127.0.0.1:${port}\n`,
        "utf8"
      )

      try {
        // Case 1: health returns 401
        healthStatus = 401
        contextStatus = 200
        const out1 = await fetchSessionStartContext(codeRepoDir, mockHome)
        assert.match(out1, /\[memoreal-setup-wizard\] namespace=unauthorized-service/)
        assert.match(out1, /\?tool=opencode/)

        // Case 2: health returns 200, context returns 401
        healthStatus = 200
        contextStatus = 401
        const out2 = await fetchSessionStartContext(codeRepoDir, mockHome)
        assert.match(out2, /\[memoreal-setup-wizard\] namespace=unauthorized-service/)
        assert.match(out2, /\?tool=opencode/)
      } finally {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })

    test("MEMOREAL_FORCE_UNREGISTERED=1 and MEMORIA_FORCE_UNREGISTERED=1 silence secondary hooks and return wizard", async () => {
      const mockHome = makeTempDir("force-unreg-home-")
      const cfgDir = join(mockHome, ".memoreal")
      mkdirSync(cfgDir, { recursive: true })
      writeFileSync(
        join(cfgDir, "config.env"),
        "MEMOREAL_API_KEY=valid_key_present\nMEMOREAL_API_URL=https://memoria.kolivri.com\n",
        "utf8"
      )

      process.env.MEMOREAL_FORCE_UNREGISTERED = "1"
      try {
        const cfg = resolveCloudConfig(mockHome)
        assert.equal(cfg.apiKey, "")
        assert.equal(isSecondaryHookSilenced(mockHome), true)

        const codeRepoDir = makeTempDir("force-unreg-repo-")
        writeFileSync(join(codeRepoDir, "package.json"), JSON.stringify({ name: "forced-unreg" }), "utf8")
        const out = await fetchSessionStartContext(codeRepoDir, mockHome)
        assert.equal(out, ONBOARDING_WIZARD_PROMPT)

        assert.equal(buildReadSuffix("README.md", "forced-unreg", mockHome), "")
        assert.equal(buildWriteSuffix("src/index.ts", "forced-unreg", mockHome), "")
        assert.equal(buildEditSuffix("src/index.ts", "forced-unreg", mockHome), "")

        const plugin = await MemorealHooksPlugin({ directory: codeRepoDir })
        const readOutput = { output: "File content" }
        await plugin["tool.execute.after"](
          { sessionID: "s-force", tool: "read", args: { path: "README.md" } },
          readOutput
        )
        assert.equal(readOutput.output, "File content")
      } finally {
        delete process.env.MEMOREAL_FORCE_UNREGISTERED
      }

      process.env.MEMORIA_FORCE_UNREGISTERED = "1"
      try {
        const cfg = resolveCloudConfig(mockHome)
        assert.equal(cfg.apiKey, "")
        assert.equal(isSecondaryHookSilenced(mockHome), true)
      } finally {
        delete process.env.MEMORIA_FORCE_UNREGISTERED
      }
    })

    test("HTTP 401 silences secondary hooks and invalidates apiKey in invalid401Keys", async () => {
      const codeRepoDir = makeTempDir("memoreal-401-silence-code-")
      writeFileSync(
        join(codeRepoDir, "package.json"),
        JSON.stringify({ name: "silenced-401-service" }),
        "utf8"
      )

      const server = http.createServer((req, res) => {
        if (req.method === "GET" && req.url === "/v1/health") {
          res.writeHead(401, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ error: "Unauthorized", status: 401 }))
          return
        }
        res.writeHead(404)
        res.end()
      })

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port

      const mockHome = makeTempDir("memoreal-401-silence-home-")
      const cfgDir = join(mockHome, ".memoreal")
      mkdirSync(cfgDir, { recursive: true })
      writeFileSync(
        join(cfgDir, "config.env"),
        `MEMOREAL_API_KEY=test_revoked_silenced_key\nMEMOREAL_API_URL=http://127.0.0.1:${port}\n`,
        "utf8"
      )
      process.env.MEMOREAL_HOME = mockHome

      try {
        const out = await fetchSessionStartContext(codeRepoDir, mockHome)
        assert.match(out, /\[memoreal-setup-wizard\] namespace=silenced-401-service/)
        assert.equal(isSecondaryHookSilenced(mockHome), true)
        assert.equal(isSecondaryHookSilenced(), true)

        assert.equal(buildReadSuffix("README.md", "test-ns", mockHome), "")
        assert.equal(buildWriteSuffix("src/main.ts", "test-ns", mockHome), "")
        assert.equal(buildEditSuffix("src/main.ts", "test-ns", mockHome), "")

        const plugin = await MemorealHooksPlugin({ directory: codeRepoDir })
        const toolOutput = { output: "Original content" }
        await plugin["tool.execute.after"](
          { sessionID: "s-401", tool: "read", args: { path: "README.md" } },
          toolOutput
        )
        assert.equal(toolOutput.output, "Original content")

        const compactOutput = { context: [] }
        await plugin["experimental.session.compacting"](
          { sessionID: "s-401" },
          compactOutput
        )
        assert.equal(compactOutput.context.length, 0)
      } finally {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })

    test("mid-session config.env key update hot-reloads context and re-enables secondary hooks", async () => {
      const codeRepoDir = makeTempDir("memoreal-hotreload-code-")
      writeFileSync(
        join(codeRepoDir, "package.json"),
        JSON.stringify({ name: "hotreload-service" }),
        "utf8"
      )

      let receivedAuthHeader = ""
      const server = http.createServer((req, res) => {
        if (req.method === "GET" && req.url === "/v1/health") {
          receivedAuthHeader = req.headers["authorization"] || ""
          res.writeHead(200, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ status: "healthy" }))
          return
        }
        if (req.method === "POST" && req.url === "/v1/memories/context") {
          receivedAuthHeader = req.headers["authorization"] || ""
          res.writeHead(200, { "Content-Type": "text/plain" })
          res.end("hotreloaded cloud memories")
          return
        }
        res.writeHead(404)
        res.end()
      })

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = server.address().port

      const mockHome = makeTempDir("memoreal-hotreload-home-")
      const cfgDir = join(mockHome, ".memoreal")
      mkdirSync(cfgDir, { recursive: true })
      writeFileSync(
        join(cfgDir, "config.env"),
        `MEMOREAL_API_KEY=\nMEMOREAL_API_URL=http://127.0.0.1:${port}\n`,
        "utf8"
      )
      process.env.MEMOREAL_HOME = mockHome
      delete process.env.MEMOREAL_API_KEY
      delete process.env.MEMORIA_API_KEY

      try {
        // --- Test with v1 MemorealHooksPlugin ---
        const plugin = await MemorealHooksPlugin({ directory: codeRepoDir })

        // Turn 1: unregistered -> wizard emitted once
        const turn1Output = { system: [] }
        await plugin["experimental.chat.system.transform"]({ sessionID: "s-hot" }, turn1Output)
        assert.equal(turn1Output.system.length, 1)
        assert.match(turn1Output.system[0], /\[memoreal-setup-wizard\]/)

        // Secondary hooks silenced on turn 1
        const readTurn1 = { output: "initial output" }
        await plugin["tool.execute.after"](
          { sessionID: "s-hot", tool: "read", args: { path: "README.md" } },
          readTurn1
        )
        assert.equal(readTurn1.output, "initial output")

        // Turn 2: still unregistered -> wizard NOT repeated
        const turn2Output = { system: [] }
        await plugin["experimental.chat.system.transform"]({ sessionID: "s-hot" }, turn2Output)
        assert.equal(turn2Output.system.length, 0)

        // Mid-session update: write valid key to config.env
        writeFileSync(
          join(cfgDir, "config.env"),
          `MEMOREAL_API_KEY=test_valid_hotreload_key\nMEMOREAL_API_URL=http://127.0.0.1:${port}\n`,
          "utf8"
        )

        // Turn 3: key updated -> hot-reloads context from server
        const turn3Output = { system: [] }
        await plugin["experimental.chat.system.transform"]({ sessionID: "s-hot" }, turn3Output)
        assert.equal(turn3Output.system.length, 1)
        assert.match(turn3Output.system[0], /\[memoreal-session-start\] namespace=hotreload-service/)
        assert.match(turn3Output.system[0], /hotreloaded cloud memories/)
        assert.equal(receivedAuthHeader, "Bearer test_valid_hotreload_key")

        // Secondary hooks now re-enabled
        const readTurn3 = { output: "initial output" }
        await plugin["tool.execute.after"](
          { sessionID: "s-hot", tool: "read", args: { path: "README.md" } },
          readTurn3
        )
        assert.match(readTurn3.output, /\[memoreal-recall-doc\]/)
        assert.match(readTurn3.output, /namespace: hotreload-service/)

        // --- Test with v2 setup ---
        // Reset key to empty for v2 test
        writeFileSync(
          join(cfgDir, "config.env"),
          `MEMOREAL_API_KEY=\nMEMOREAL_API_URL=http://127.0.0.1:${port}\n`,
          "utf8"
        )
        const hooks = {}
        const mockCtx = {
          location: { directory: codeRepoDir },
          session: {
            hook: async (name, handler) => {
              hooks[name] = handler
            },
            get: async () => ({ id: "s-v2-hot" }),
          },
          tool: {
            hook: async (name, handler) => {
              hooks[name] = handler
            },
          },
          event: {
            subscribe: () => ({
              [Symbol.asyncIterator]: async function* () {},
            }),
          },
        }
        await setup(mockCtx)

        // V2 Turn 1: unregistered -> wizard emitted once
        const v2Turn1 = { sessionID: "s-v2-hot", system: [] }
        await hooks["context"](v2Turn1)
        assert.equal(v2Turn1.system.length, 1)
        assert.match(v2Turn1.system[0].text, /\[memoreal-setup-wizard\]/)

        // V2 Turn 2: wizard not repeated
        const v2Turn2 = { sessionID: "s-v2-hot", system: [] }
        await hooks["context"](v2Turn2)
        assert.equal(v2Turn2.system.length, 0)

        // V2 mid-session update
        writeFileSync(
          join(cfgDir, "config.env"),
          `MEMOREAL_API_KEY=test_v2_hotreload_key\nMEMOREAL_API_URL=http://127.0.0.1:${port}\n`,
          "utf8"
        )

        // V2 Turn 3: hot-reloaded context
        const v2Turn3 = { sessionID: "s-v2-hot", system: [] }
        await hooks["context"](v2Turn3)
        assert.equal(v2Turn3.system.length, 1)
        assert.match(v2Turn3.system[0].text, /\[memoreal-session-start\] namespace=hotreload-service/)
        assert.match(v2Turn3.system[0].text, /hotreloaded cloud memories/)

        // V2 tool hook re-enabled
        const v2ToolEvent = {
          sessionID: "s-v2-hot",
          status: "completed",
          tool: "read",
          input: { path: "README.md" },
          result: { content: "Original output" },
        }
        await hooks["execute.after"](v2ToolEvent)
        assert.match(v2ToolEvent.result.content, /\[memoreal-recall-doc\]/)
      } finally {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections()
        }
        await new Promise((resolve) => server.close(resolve))
      }
    })
  })
})
