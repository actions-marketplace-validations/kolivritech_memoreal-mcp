#!/usr/bin/env node
import { fileURLToPath } from "node:url"
import path from "node:path"
import fs from "node:fs"
import os from "node:os"
import crypto from "node:crypto"

export function deriveNamespaceCrossOs(rawPath = process.cwd()) {
  if (!rawPath) return ""
  let p = String(rawPath).replace(/\\/g, "/")
  p = p
    .replace(/\/\.worktrees(?:\/.*)?$/, "")
    .replace(/\/\.claude\/worktrees(?:\/.*)?$/, "")
    .replace(/\/\.opencode\/worktrees(?:\/.*)?$/, "")
    .replace(/\/\.codex\/worktrees(?:\/.*)?$/, "")
    .replace(/\/\.cursor\/worktrees(?:\/.*)?$/, "")
    .replace(/\/\.local\/share\/opencode\/worktree\/[^/]+\/[^/]+(?:\/.*)?$/, "")
  if (p.length > 1 && !/^[a-zA-Z]:\/$/.test(p)) {
    p = p.replace(/\/+$/, "")
  }
  if (/^[a-zA-Z]:/.test(p)) {
    p = p.replace(/^([a-zA-Z]):\/*/, "$1-")
  }
  p = p.replace(/[:/]/g, "-")
  p = p.replace(/^([a-zA-Z])-+(?=[^/-])/, "$1-")
  return p
}

export function readSmallText(filePath, maxBytes = 65536) {
  try {
    const stat = fs.lstatSync(filePath, { throwIfNoEntry: false })
    if (!stat || stat.isSymbolicLink() || stat.isDirectory()) return ""
    const fd = fs.openSync(filePath, "r")
    try {
      const bytesToRead = Math.min(stat.size, maxBytes)
      const buf = Buffer.alloc(bytesToRead)
      const bytesRead = fs.readSync(fd, buf, 0, bytesToRead, 0)
      return buf.toString("utf8", 0, bytesRead)
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return ""
  }
}

function resolveClientVersion() {
  try {
    const pkgPath = fileURLToPath(new URL("../package.json", import.meta.url))
    const raw = readSmallText(pkgPath)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed?.version) return String(parsed.version)
    }
  } catch {}
  return "1.1.4"
}

export const MEMOREAL_CLIENT_VERSION = resolveClientVersion()

export function sanitizeLogicalNamespace(raw) {
  if (!raw || typeof raw !== "string") return ""
  let str = raw.trim()
  if (/^wing:[a-z0-9_-]+$/.test(str)) {
    return str
  }
  str = str.replace(/^(?:[:/]*org:)+/i, "")
  str = str.replace(/^@([^/]+)\/(.+)$/, "$1-$2")
  str = str.replace(/[^A-Za-z0-9._-]+/g, "-")
  str = str.replace(/^[-.]+|[-.]+$/g, "")
  str = str.toLowerCase()
  if (str.length > 128) {
    const hash = crypto.createHash("sha256").update(str).digest("hex").slice(0, 8)
    str = str.slice(0, 119) + "-" + hash
  }
  return str
}

export const GENERIC_MANIFEST_NAMES = new Set([
  "app",
  "my-app",
  "myapp",
  "vite-project",
  "server",
  "client",
  "api",
  "web",
  "frontend",
  "backend",
  "root",
  "monorepo",
  "workspace",
  "main",
  "__main__",
  "laravel-laravel",
  "laravel/laravel",
  "symfony-skeleton",
  "example",
  "starter",
  "template",
  "demo",
  "sample",
  "test",
  "tests",
  "core",
  "base",
  "src",
])

function parseJsonc(text) {
  if (!text) return null
  try {
    const stripped = text
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^\\:])\/\/.*$/gm, "$1")
    return JSON.parse(stripped)
  } catch {
    return null
  }
}

export function extractGitRemoteSlug(commonGitDir) {
  if (!commonGitDir) return null
  const configPath = path.join(commonGitDir, "config")
  const content = readSmallText(configPath)
  if (!content) return null

  const remoteMatch = content.match(/\[remote\s+["']origin["']\]([\s\S]*?)(?:\r?\n\s*\[|$)/i)
  if (!remoteMatch) return null

  const urlMatch = remoteMatch[1].match(/^\s*url\s*=\s*(.+)$/m)
  if (!urlMatch) return null

  let rawUrl = urlMatch[1].trim()
  rawUrl = rawUrl.replace(/\.git\/?$/i, "")
  const parts = rawUrl.split(/[/:]/).filter(Boolean)
  if (!parts.length) return null
  const slug = parts[parts.length - 1]
  const sanitized = sanitizeLogicalNamespace(slug)
  return sanitized && !GENERIC_MANIFEST_NAMES.has(sanitized) ? sanitized : null
}

export function extractManifestProjectName(rootDir) {
  if (!rootDir || typeof rootDir !== "string") return null

  // 1. package.json
  const pkg = parseJsonc(readSmallText(path.join(rootDir, "package.json")))
  if (pkg?.name && typeof pkg.name === "string") return pkg.name

  // 2. deno.json / deno.jsonc
  for (const f of ["deno.json", "deno.jsonc"]) {
    const d = parseJsonc(readSmallText(path.join(rootDir, f)))
    if (d?.name && typeof d.name === "string") return d.name
  }

  // 3. jsr.json / jsr.jsonc
  for (const f of ["jsr.json", "jsr.jsonc"]) {
    const j = parseJsonc(readSmallText(path.join(rootDir, f)))
    if (j?.name && typeof j.name === "string") return j.name
  }

  // 4. Cargo.toml: scoped to [package] line-anchored section
  const cargoText = readSmallText(path.join(rootDir, "Cargo.toml"))
  if (cargoText) {
    const pkgSection = cargoText.match(/\[package\]([\s\S]*?)(?:\r?\n\s*\[|$)/)
    if (pkgSection) {
      const m = pkgSection[1].match(/^\s*name\s*=\s*["']([^"']+)["']/m)
      if (m) return m[1]
    }
  }

  // 5. pyproject.toml: [project].name, [tool.poetry].name, [tool.flit.metadata].module
  const pyprojText = readSmallText(path.join(rootDir, "pyproject.toml"))
  if (pyprojText) {
    const projSection = pyprojText.match(/\[project\]([\s\S]*?)(?:\r?\n\s*\[|$)/)
    if (projSection) {
      const m = projSection[1].match(/^\s*name\s*=\s*["']([^"']+)["']/m)
      if (m) return m[1]
    }
    const poetrySection = pyprojText.match(/\[tool\.poetry\]([\s\S]*?)(?:\r?\n\s*\[|$)/)
    if (poetrySection) {
      const m = poetrySection[1].match(/^\s*name\s*=\s*["']([^"']+)["']/m)
      if (m) return m[1]
    }
    const flitSection = pyprojText.match(/\[tool\.flit\.metadata\]([\s\S]*?)(?:\r?\n\s*\[|$)/)
    if (flitSection) {
      const m = flitSection[1].match(/^\s*(?:module|name)\s*=\s*["']([^"']+)["']/m)
      if (m) return m[1]
    }
  }

  // 6. setup.cfg: [metadata].name
  const setupCfg = readSmallText(path.join(rootDir, "setup.cfg"))
  if (setupCfg) {
    const meta = setupCfg.match(/\[metadata\]([\s\S]*?)(?:\r?\n\s*\[|$)/)
    if (meta) {
      const m = meta[1].match(/^\s*name\s*=\s*["']?([^"'#\r\n]+)["']?/m)
      if (m) return m[1].trim()
    }
  }

  // 7. setup.py: setup(name='...')
  const setupPy = readSmallText(path.join(rootDir, "setup.py"))
  if (setupPy) {
    const m = setupPy.match(/\bsetup\s*\([^)]*?\bname\s*=\s*["']([^"']+)["']/s)
    if (m) return m[1]
  }

  // 8. go.mod: module <mod> stripping /v2..vN and domain prefix
  const goMod = readSmallText(path.join(rootDir, "go.mod"))
  if (goMod) {
    const m = goMod.match(/^\s*module\s+([^\s\r\n]+)/m)
    if (m) {
      let mod = m[1].trim()
      mod = mod.replace(/\/v\d+$/i, "")
      mod = mod.replace(/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?::\d+)?\//, "")
      if (mod) return mod
    }
  }

  // 9. settings.gradle / settings.gradle.kts: rootProject.name
  for (const f of ["settings.gradle", "settings.gradle.kts"]) {
    const t = readSmallText(path.join(rootDir, f))
    if (t) {
      const m = t.match(/rootProject\.name\s*=\s*['"]([^'"]+)['"]/)
      if (m) return m[1]
    }
  }

  // 10. build.gradle / build.gradle.kts: applicationId, namespace, archivesBaseName
  for (const f of ["build.gradle", "build.gradle.kts"]) {
    const t = readSmallText(path.join(rootDir, f))
    if (t) {
      const m = t.match(/(?:applicationId|namespace|archivesBaseName)\s*(?:=|\s)\s*['"]([^'"]+)['"]/)
      if (m) return m[1]
    }
  }

  // 11. pom.xml: <artifactId> after stripping parent/build/dependencies/etc.
  const pomXml = readSmallText(path.join(rootDir, "pom.xml"))
  if (pomXml) {
    let stripped = pomXml.replace(/<!--[\s\S]*?-->/g, "")
    stripped = stripped
      .replace(/<parent>[\s\S]*?<\/parent>/gi, "")
      .replace(/<build>[\s\S]*?<\/build>/gi, "")
      .replace(/<dependencies>[\s\S]*?<\/dependencies>/gi, "")
      .replace(/<dependencyManagement>[\s\S]*?<\/dependencyManagement>/gi, "")
      .replace(/<profiles>[\s\S]*?<\/profiles>/gi, "")
      .replace(/<reporting>[\s\S]*?<\/reporting>/gi, "")
    const m = stripped.match(/<artifactId>\s*([^<\s]+)\s*<\/artifactId>/i)
    if (m) return m[1]
  }

  // 12. module.yaml: product: ...
  const modYaml = readSmallText(path.join(rootDir, "module.yaml"))
  if (modYaml) {
    const m = modYaml.match(/^\s*product:\s*['"]?([^'"\s\r\n]+)['"]?/m)
    if (m) return m[1]
  }

  // 13. build.sbt: val root or top-level name :=
  const sbt = readSmallText(path.join(rootDir, "build.sbt"))
  if (sbt) {
    const m = sbt.match(/\bname\s*:=\s*["']([^"']+)["']/)
    if (m) return m[1]
  }

  // 14. *.slnx / *.sln / *.csproj / *.fsproj / *.vbproj
  try {
    const files = fs.readdirSync(rootDir)
    for (const f of files) {
      if (/\.(csproj|fsproj|vbproj)$/i.test(f)) {
        const proj = readSmallText(path.join(rootDir, f))
        const pMatch = proj.match(/<(?:PackageId|AssemblyName)>\s*([^<\s]+)\s*<\/(?:PackageId|AssemblyName)>/i)
        if (pMatch) return pMatch[1]
        const stem = f.replace(/\.(csproj|fsproj|vbproj)$/i, "")
        if (!/(?:tests?|\.tests?)$/i.test(stem)) return stem
      }
    }
    for (const f of files) {
      if (/\.(slnx|sln)$/i.test(f)) {
        const stem = f.replace(/\.(slnx|sln)$/i.test(f) ? /\.(slnx|sln)$/i : "", "")
        if (!/(?:tests?|\.tests?)$/i.test(stem)) return stem
      }
    }
  } catch {}

  // 15. CMakeLists.txt: project(...)
  const cmake = readSmallText(path.join(rootDir, "CMakeLists.txt"))
  if (cmake) {
    const m = cmake.match(/\bproject\s*\(\s*["']?([A-Za-z0-9_.-]+)/i)
    if (m) return m[1]
  }

  // 16. meson.build: project('name')
  const meson = readSmallText(path.join(rootDir, "meson.build"))
  if (meson) {
    const m = meson.match(/\bproject\s*\(\s*['"]([^'"]+)['"]/)
    if (m) return m[1]
  }

  // 17. vcpkg.json
  const vcpkg = parseJsonc(readSmallText(path.join(rootDir, "vcpkg.json")))
  if (vcpkg?.name && typeof vcpkg.name === "string") return vcpkg.name

  // 18. conanfile.py: name = '...'
  const conan = readSmallText(path.join(rootDir, "conanfile.py"))
  if (conan) {
    const m = conan.match(/^\s*name\s*=\s*['"]([^'"]+)['"]/m)
    if (m) return m[1]
  }

  // 19. MODULE.bazel / WORKSPACE
  const bazelMod = readSmallText(path.join(rootDir, "MODULE.bazel"))
  if (bazelMod) {
    const m = bazelMod.match(/\bmodule\s*\(\s*name\s*=\s*["']([^"']+)["']/)
    if (m) return m[1]
  }
  for (const wf of ["WORKSPACE.bazel", "WORKSPACE"]) {
    const w = readSmallText(path.join(rootDir, wf))
    if (w) {
      const m = w.match(/\bworkspace\s*\(\s*name\s*=\s*["']([^"']+)["']/)
      if (m) return m[1]
    }
  }

  // 20. xmake.lua: set_project
  const xmake = readSmallText(path.join(rootDir, "xmake.lua"))
  if (xmake) {
    const m = xmake.match(/\bset_project\s*(?:\(\s*["']([^"']+)["']\s*\)|["']([^"']+)["'])/)
    if (m) return m[1] || m[2]
  }

  // 21. Package.swift: anchored Package(name:) with comments stripped
  const swiftPkg = readSmallText(path.join(rootDir, "Package.swift"))
  if (swiftPkg) {
    const stripped = swiftPkg
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^\\:])\/\/.*$/gm, "$1")
    const m = stripped.match(/\bPackage\s*\([\s\S]*?\bname\s*:\s*["']([^"']+)["']/)
    if (m) return m[1]
  }

  // 22. *.podspec
  try {
    const files = fs.readdirSync(rootDir)
    for (const f of files) {
      if (/\.podspec$/i.test(f)) {
        const pod = readSmallText(path.join(rootDir, f))
        const m = pod.match(/\.name\s*=\s*['"]([^'"]+)['"]/)
        if (m) return m[1]
        return f.replace(/\.podspec$/i, "")
      }
    }
  } catch {}

  // 23. pubspec.yaml: col-0 ^name:
  const pubspec = readSmallText(path.join(rootDir, "pubspec.yaml"))
  if (pubspec) {
    const m = pubspec.match(/^name:\s*['"]?([A-Za-z0-9_-]+)['"]?/m)
    if (m) return m[1]
  }

  // 24. composer.json
  const composer = parseJsonc(readSmallText(path.join(rootDir, "composer.json")))
  if (composer?.name && typeof composer.name === "string") return composer.name

  // 25. *.gemspec & Rails config/application.rb
  try {
    const files = fs.readdirSync(rootDir)
    for (const f of files) {
      if (/\.gemspec$/i.test(f)) {
        const gem = readSmallText(path.join(rootDir, f))
        const m = gem.match(/\.name\s*=\s*['"]([^'"]+)['"]/)
        if (m) return m[1]
      }
    }
  } catch {}
  const railsApp = readSmallText(path.join(rootDir, "config", "application.rb"))
  if (railsApp) {
    const m = railsApp.match(/^\s*module\s+([A-Za-z0-9_]+)/m)
    if (m) return m[1]
  }

  // 26. mix.exs: app: :atom or defmodule X.MixProject
  const mix = readSmallText(path.join(rootDir, "mix.exs"))
  if (mix) {
    const mApp = mix.match(/\bapp:\s*:([a-zA-Z0-9_]+)/)
    if (mApp) return mApp[1]
    const mMod = mix.match(/\bdefmodule\s+([A-Za-z0-9_]+)\.MixProject/)
    if (mMod) return mMod[1]
  }

  // 27. src/*.app.src & rebar.config
  try {
    const srcDir = path.join(rootDir, "src")
    if (fs.existsSync(srcDir)) {
      const srcFiles = fs.readdirSync(srcDir)
      for (const sf of srcFiles) {
        if (/\.app\.src$/i.test(sf)) {
          const appSrc = readSmallText(path.join(srcDir, sf))
          const m = appSrc.match(/\{\s*application\s*,\s*([a-zA-Z0-9_]+)/)
          if (m) return m[1]
        }
      }
    }
  } catch {}

  // 28. *.cabal & package.yaml
  const hpack = readSmallText(path.join(rootDir, "package.yaml"))
  if (hpack) {
    const m = hpack.match(/^name:\s*['"]?([A-Za-z0-9_-]+)['"]?/m)
    if (m) return m[1]
  }
  try {
    const files = fs.readdirSync(rootDir)
    for (const f of files) {
      if (/\.cabal$/i.test(f)) {
        const cabal = readSmallText(path.join(rootDir, f))
        const m = cabal.match(/^name:\s*([^\s\r\n]+)/im)
        if (m) return m[1]
        return f.replace(/\.cabal$/i, "")
      }
    }
  } catch {}

  // 29. dune-project & *.opam
  const dune = readSmallText(path.join(rootDir, "dune-project"))
  if (dune) {
    const m = dune.match(/\(name\s+([^\s\)]+)\)/)
    if (m) return m[1]
  }
  try {
    const files = fs.readdirSync(rootDir)
    for (const f of files) {
      if (/\.opam$/i.test(f)) {
        const opam = readSmallText(path.join(rootDir, f))
        const m = opam.match(/^name:\s*["']([^"']+)["']/m)
        if (m) return m[1]
        return f.replace(/\.opam$/i, "")
      }
    }
  } catch {}

  // 30. project.clj & deps.edn
  const clj = readSmallText(path.join(rootDir, "project.clj"))
  if (clj) {
    const m = clj.match(/\(\s*defproject\s+([^\s]+)/)
    if (m) return m[1]
  }

  // 31. build.zig.zon: before .dependencies supporting .name = "pkg" / .pkg / .@"pkg"
  const zigZon = readSmallText(path.join(rootDir, "build.zig.zon"))
  if (zigZon) {
    const beforeDeps = zigZon.split(/\.dependencies\s*=/)[0]
    const m = beforeDeps.match(/\.name\s*=\s*(?:\.@["']([^"']+)["']|@["']([^"']+)["']|["']([^"']+)["']|\.([a-zA-Z0-9_-]+))/)
    if (m) return m[1] || m[2] || m[3] || m[4]
  }

  // 32. Nim, Julia, R, Lua, Perl, Gleam, Crystal, V, D, Elm, Helm, Skaffold, Ansible
  try {
    const files = fs.readdirSync(rootDir)
    for (const f of files) {
      if (/\.nimble$/i.test(f)) return f.replace(/\.nimble$/i, "")
      if (/\.rockspec$/i.test(f)) {
        const rock = readSmallText(path.join(rootDir, f))
        const m = rock.match(/\bpackage\s*=\s*["']([^"']+)["']/)
        if (m) return m[1]
      }
    }
  } catch {}

  for (const jf of ["Project.toml", "JuliaProject.toml"]) {
    const jt = readSmallText(path.join(rootDir, jf))
    if (jt) {
      const rootSection = jt.split(/\r?\n\[/)[0]
      const m = rootSection.match(/^\s*name\s*=\s*["']([^"']+)["']/m)
      if (m) return m[1]
    }
  }

  const desc = readSmallText(path.join(rootDir, "DESCRIPTION"))
  if (desc && /(?:Version|Title):/i.test(desc)) {
    const m = desc.match(/^Package:\s*([^\s\r\n]+)/im)
    if (m) return m[1]
  }

  const perlMeta = parseJsonc(readSmallText(path.join(rootDir, "META.json")))
  if (perlMeta?.name && typeof perlMeta.name === "string") return perlMeta.name

  const distIni = readSmallText(path.join(rootDir, "dist.ini"))
  if (distIni) {
    const m = distIni.match(/^\s*name\s*=\s*([^\s\r\n]+)/m)
    if (m) return m[1]
  }

  const makefilePl = readSmallText(path.join(rootDir, "Makefile.PL"))
  if (makefilePl) {
    const m = makefilePl.match(/NAME\s*=>\s*['"]([^'"]+)['"]/)
    if (m) return m[1]
  }

  const gleam = readSmallText(path.join(rootDir, "gleam.toml"))
  if (gleam) {
    const m = gleam.match(/^\s*name\s*=\s*["']([^"']+)["']/m)
    if (m) return m[1]
  }

  const shard = readSmallText(path.join(rootDir, "shard.yml"))
  if (shard) {
    const m = shard.match(/^name:\s*['"]?([A-Za-z0-9_-]+)['"]?/m)
    if (m) return m[1]
  }

  const vmod = readSmallText(path.join(rootDir, "v.mod"))
  if (vmod) {
    const m = vmod.match(/\bname:\s*['"]([^'"]+)["']/)
    if (m) return m[1]
  }

  const dub = parseJsonc(readSmallText(path.join(rootDir, "dub.json")))
  if (dub?.name && typeof dub.name === "string") return dub.name

  const elm = parseJsonc(readSmallText(path.join(rootDir, "elm.json")))
  if (elm?.name && typeof elm.name === "string") return elm.name

  const chart = readSmallText(path.join(rootDir, "Chart.yaml"))
  if (chart) {
    const m = chart.match(/^name:\s*['"]?([A-Za-z0-9_-]+)['"]?/m)
    if (m) return m[1]
  }

  const skaffold = readSmallText(path.join(rootDir, "skaffold.yaml"))
  if (skaffold) {
    const m = skaffold.match(/^\s*name:\s*['"]?([A-Za-z0-9_-]+)['"]?/m)
    if (m) return m[1]
  }

  const galaxy = readSmallText(path.join(rootDir, "galaxy.yml"))
  if (galaxy) {
    const m = galaxy.match(/^name:\s*['"]?([A-Za-z0-9_-]+)['"]?/m)
    if (m) return m[1]
  }

  return null
}

const MONOREPO_ROOT_FILES = [
  "pnpm-workspace.yaml",
  "nx.json",
  "turbo.json",
  "lerna.json",
  "rush.json",
  "go.work",
  "settings.gradle",
  "settings.gradle.kts",
  "cabal.project",
  "stack.yaml",
  "MODULE.bazel",
  "pants.toml",
]

function hasMonorepoWorkspaceMarker(dir) {
  for (const f of MONOREPO_ROOT_FILES) {
    if (fs.existsSync(path.join(dir, f))) return true
  }
  if (fs.existsSync(path.join(dir, ".moon", "workspace.yml"))) return true
  const cargoText = readSmallText(path.join(dir, "Cargo.toml"))
  if (cargoText && /\[workspace\]/.test(cargoText)) return true
  try {
    const files = fs.readdirSync(dir)
    if (files.some((f) => /\.(slnx|sln)$/i.test(f))) return true
  } catch {}
  return false
}

const BUILD_ROOT_MARKERS = [
  "Makefile",
  "GNUmakefile",
  "BSDmakefile",
  "Justfile",
  "Taskfile.yml",
  "Taskfile.yaml",
  "Dockerfile",
  "docker-compose.yml",
  "docker-compose.yaml",
  "compose.yml",
  "compose.yaml",
  "Vagrantfile",
  "Procfile",
  "compile_commands.json",
]

const LAYOUT_SUBDIRS = new Set([
  "src",
  "lib",
  "include",
  "cmd",
  "internal",
  "pkg",
  "app",
  "crates",
  "packages",
  "test",
  "tests",
  "bin",
])

const CODE_FILE_EXTENSIONS = /\.(js|mjs|cjs|jsx|ts|mts|cts|tsx|rs|py|go|java|kt|kts|c|h|cc|cpp|hpp|cxx|cs|rb|php|swift|scala|dart|ex|exs|lua|sh|bash|zsh|sql|zig|nim|hs|ml|clj|r|jl|gleam|v|d|elm|proto|graphql)$/i

function getStopDirs(env = process.env) {
  const home = env?.MEMOREAL_HOME || env?.HOME || env?.USERPROFILE || os.homedir()
  const dirs = [home, os.homedir(), os.tmpdir(), "/tmp", "/var/tmp", "/private/tmp"]
  const res = new Set()
  for (const d of dirs) {
    if (!d) continue
    const p = path.resolve(d)
    res.add(p)
    try {
      res.add(fs.realpathSync(p))
    } catch {}
  }
  return res
}

function hasBuildRootMarker(dir) {
  for (const m of BUILD_ROOT_MARKERS) {
    if (fs.existsSync(path.join(dir, m))) return true
  }
  return false
}

function hasChildLayoutDirWithFiles(dir) {
  for (const sub of ["src", "lib", "include", "cmd", "internal"]) {
    const subPath = path.join(dir, sub)
    if (fs.existsSync(subPath)) {
      try {
        if (fs.readdirSync(subPath).length > 0) return true
      } catch {}
    }
  }
  return false
}

function findNearestCodeRoot(resolvedStart, stopDirs) {
  // Step A: If resolvedStart itself has a BUILD_ROOT_MARKERS file OR has a child layout directory containing entries
  if (hasBuildRootMarker(resolvedStart) || hasChildLayoutDirWithFiles(resolvedStart)) {
    return resolvedStart
  }

  // Step B: Walk upward looking for BUILD_ROOT_MARKERS or exiting a LAYOUT_SUBDIRS chain
  let curr = path.dirname(resolvedStart)
  while (curr && curr !== path.dirname(curr) && !stopDirs.has(curr)) {
    if (hasBuildRootMarker(curr)) {
      return curr
    }

    const rel = path.relative(curr, resolvedStart)
    const firstSeg = rel.split(path.sep)[0]
    if (LAYOUT_SUBDIRS.has(firstSeg.toLowerCase())) {
      const currBase = path.basename(curr).toLowerCase()
      if (!LAYOUT_SUBDIRS.has(currBase)) {
        return curr
      }
    }

    curr = path.dirname(curr)
  }

  // Step C: If neither Step A nor Step B found a root, and resolvedStart itself contains source code files
  try {
    const entries = fs.readdirSync(resolvedStart)
    if (entries.some((e) => CODE_FILE_EXTENSIONS.test(e))) {
      return resolvedStart
    }
  } catch {}

  return null
}

export function resolveCanonicalProjectRoot(startDir = process.cwd(), env = process.env) {
  if (!startDir) startDir = process.cwd()
  let p = String(startDir).replace(/\\/g, "/")
  p = p
    .replace(/\/\.worktrees(?:\/.*)?$/, "")
    .replace(/\/\.claude\/worktrees(?:\/.*)?$/, "")
    .replace(/\/\.opencode\/worktrees(?:\/.*)?$/, "")
    .replace(/\/\.codex\/worktrees(?:\/.*)?$/, "")
    .replace(/\/\.cursor\/worktrees(?:\/.*)?$/, "")

  if (!fs.existsSync(p)) {
    p = p.replace(/\/\.local\/share\/opencode\/worktree\/[^/]+\/[^/]+(?:\/.*)?$/, "")
    return {
      canonicalRoot: p,
      isCodeProject: false,
      gitDir: null,
      commonGitDir: null,
    }
  }

  const resolvedStart = path.resolve(p)
  const stopDirs = getStopDirs(env)

  const normResolved = resolvedStart.replace(/\\/g, "/")
  const opencodeWtMatch = normResolved.match(/^([\s\S]*?\/\.local\/share\/opencode\/worktree\/[^/]+)\/([^/]+)(?:\/.*)?$/)
  if (opencodeWtMatch) {
    const wtParent = path.resolve(opencodeWtMatch[1])
    stopDirs.add(wtParent)
    try {
      stopDirs.add(fs.realpathSync(wtParent))
    } catch {}
  }

  let curr = resolvedStart
  let gitDir = null
  let commonGitDir = null
  let gitRoot = null
  let outermostMonorepoRoot = null
  let manifestAncestorRoot = null

  while (true) {
    if (stopDirs.has(curr)) break

    // 1. Check VCS roots (.git, .hg, .svn, .jj)
    const gitPath = path.join(curr, ".git")
    if (!gitRoot && fs.existsSync(gitPath)) {
      try {
        const stat = fs.lstatSync(gitPath)
        if (stat.isDirectory()) {
          gitDir = gitPath
          commonGitDir = gitPath
          gitRoot = curr
        } else if (stat.isFile()) {
          const content = readSmallText(gitPath)
          const m = content.match(/^\s*gitdir:\s*(.+)$/m)
          if (m) {
            const targetGitDir = path.resolve(curr, m[1].trim())
            gitDir = targetGitDir
            const commondirFile = path.join(targetGitDir, "commondir")
            if (fs.existsSync(commondirFile)) {
              const commondirContent = readSmallText(commondirFile).trim()
              if (commondirContent) {
                commonGitDir = path.resolve(targetGitDir, commondirContent)
                gitRoot = path.dirname(commonGitDir)
              }
            }
            if (!gitRoot) {
              const normTarget = targetGitDir.replace(/\\/g, "/")
              if (normTarget.includes("/.git/worktrees/")) {
                commonGitDir = path.resolve(targetGitDir, "../..")
                gitRoot = path.dirname(commonGitDir)
              } else {
                commonGitDir = targetGitDir
                gitRoot = curr
              }
            }
          }
        }
      } catch {}
    } else if (!gitRoot) {
      for (const vcs of [".hg", ".svn", ".jj"]) {
        if (fs.existsSync(path.join(curr, vcs))) {
          gitRoot = curr
          break
        }
      }
    }

    // 2. Check monorepo workspace markers
    if (hasMonorepoWorkspaceMarker(curr)) {
      outermostMonorepoRoot = curr
    }

    // 3. Check manifest or .memoreal/.memoria-namespace file
    const hasManifest =
      Boolean(extractManifestProjectName(curr)) ||
      fs.existsSync(path.join(curr, ".memoreal-namespace")) ||
      fs.existsSync(path.join(curr, ".memoria-namespace"))
    if (hasManifest) {
      manifestAncestorRoot = curr
    }

    const parent = path.dirname(curr)
    if (!parent || parent === curr) break
    curr = parent
  }

  // When gitRoot resolved via commondir outside ancestors, inspect gitRoot for monorepo roots
  if (gitRoot && fs.existsSync(gitRoot)) {
    let checkDir = gitRoot
    while (true) {
      if (stopDirs.has(checkDir)) break
      if (hasMonorepoWorkspaceMarker(checkDir)) {
        outermostMonorepoRoot = checkDir
      }
      const parent = path.dirname(checkDir)
      if (!parent || parent === checkDir) break
      checkDir = parent
    }
  }

  const nearestCodeRoot = findNearestCodeRoot(resolvedStart, stopDirs)
  const canonicalRoot = outermostMonorepoRoot || gitRoot || manifestAncestorRoot || nearestCodeRoot || resolvedStart
  const isCodeProject = Boolean(outermostMonorepoRoot || gitRoot || manifestAncestorRoot || nearestCodeRoot)

  return {
    canonicalRoot,
    isCodeProject,
    gitDir,
    commonGitDir,
  }
}

export function resolveProjectNamespaceInfo(rawPath = process.cwd(), explicitNamespace, env = process.env) {
  const rootInfo = resolveCanonicalProjectRoot(rawPath, env)
  const canonicalRoot = rootInfo.canonicalRoot
  const isCodeProject = rootInfo.isCodeProject
  const legacyNamespace = isCodeProject ? deriveNamespaceCrossOs(canonicalRoot) : null

  // 1. Explicit namespace
  if (explicitNamespace && typeof explicitNamespace === "string" && explicitNamespace.trim()) {
    const ns = sanitizeLogicalNamespace(explicitNamespace)
    return {
      namespace: ns,
      legacyNamespace: isCodeProject ? legacyNamespace : null,
      isCodeProject,
      canonicalRoot,
      source: "explicit",
      clientVersion: MEMOREAL_CLIENT_VERSION,
    }
  }

  // 2. .memoreal-namespace or .memoria-namespace file
  for (const checkDir of [canonicalRoot, rawPath]) {
    if (checkDir && fs.existsSync(checkDir)) {
      for (const dotName of [".memoreal-namespace", ".memoria-namespace"]) {
        const dotFile = path.join(checkDir, dotName)
        const dotContent = readSmallText(dotFile).trim()
        if (dotContent) {
          const cleanContent = dotContent.replace(/^(?:[:/]*org:)+/i, "").trim()
          const ns = sanitizeLogicalNamespace(cleanContent)
          if (ns) {
            return {
              namespace: ns,
              legacyNamespace: isCodeProject ? legacyNamespace : null,
              isCodeProject: isCodeProject ? true : false,
              canonicalRoot,
              source: "file",
              clientVersion: MEMOREAL_CLIENT_VERSION,
            }
          }
        }
      }
    }
  }

  // 3. Environment variable MEMOREAL_NAMESPACE or MEMORIA_NAMESPACE
  const envVal = env?.MEMOREAL_NAMESPACE || env?.MEMORIA_NAMESPACE
  if (envVal && typeof envVal === "string" && envVal.trim() && envVal.trim() !== "default") {
    const ns = sanitizeLogicalNamespace(envVal)
    return {
      namespace: ns,
      legacyNamespace: isCodeProject ? legacyNamespace : null,
      isCodeProject,
      canonicalRoot,
      source: "env",
      clientVersion: MEMOREAL_CLIENT_VERSION,
    }
  }

  // 4. Non-generic manifest name
  if (fs.existsSync(canonicalRoot)) {
    const manifestRaw =
      extractManifestProjectName(canonicalRoot) ||
      (canonicalRoot !== rawPath && fs.existsSync(rawPath) ? extractManifestProjectName(rawPath) : null)
    if (manifestRaw) {
      const sanitized = sanitizeLogicalNamespace(manifestRaw)
      if (sanitized && !GENERIC_MANIFEST_NAMES.has(sanitized)) {
        return {
          namespace: sanitized,
          legacyNamespace,
          isCodeProject: true,
          canonicalRoot,
          source: "manifest",
          clientVersion: MEMOREAL_CLIENT_VERSION,
        }
      }
    }
  }

  // 5. Git remote origin slug
  if (rootInfo.commonGitDir) {
    const remoteSlug = extractGitRemoteSlug(rootInfo.commonGitDir)
    if (remoteSlug && !GENERIC_MANIFEST_NAMES.has(remoteSlug)) {
      return {
        namespace: remoteSlug,
        legacyNamespace,
        isCodeProject: true,
        canonicalRoot,
        source: "git-remote",
        clientVersion: MEMOREAL_CLIENT_VERSION,
      }
    }
  }

  // 6. Directory basename directly as namespace
  if (isCodeProject && fs.existsSync(canonicalRoot)) {
    const baseSlug = sanitizeLogicalNamespace(path.basename(canonicalRoot))
    if (baseSlug) {
      return {
        namespace: baseSlug,
        legacyNamespace,
        isCodeProject: true,
        canonicalRoot,
        source: "repo-dir",
        clientVersion: MEMOREAL_CLIENT_VERSION,
      }
    }
  }

  // 7. Fallback to path string
  const pathNs = deriveNamespaceCrossOs(canonicalRoot)
  return {
    namespace: pathNs,
    legacyNamespace: null,
    isCodeProject: false,
    canonicalRoot,
    source: "path",
    clientVersion: MEMOREAL_CLIENT_VERSION,
  }
}

const isDirectRun =
  process.argv[1] &&
  (process.argv[1] === fileURLToPath(import.meta.url) ||
    path.basename(process.argv[1]).startsWith("memoreal-ns") ||
    path.basename(process.argv[1]).startsWith("memoria-ns"))

if (isDirectRun) {
  const args = process.argv.slice(2)
  const isJson = args.includes("--json")
  const pathArg = args.find((a) => a !== "--json") || process.cwd()
  const info = resolveProjectNamespaceInfo(pathArg)
  process.stdout.write(isJson ? JSON.stringify(info) : info.namespace)
}
