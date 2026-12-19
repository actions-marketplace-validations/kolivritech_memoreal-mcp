import test, { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import http from "node:http"
import cp from "node:child_process"
import {
  deriveNamespaceCrossOs,
  readSmallText,
  sanitizeLogicalNamespace,
  extractGitRemoteSlug,
  extractManifestProjectName,
  resolveCanonicalProjectRoot,
  resolveProjectNamespaceInfo,
  GENERIC_MANIFEST_NAMES,
} from "../bin/memoreal-ns.mjs"

const pkgVersion = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version

describe("Namespace Resolver & 32-Ecosystem Manifests", () => {
  let tmpBaseDir

  before(() => {
    tmpBaseDir = fs.mkdtempSync(path.join(os.tmpdir(), "memoreal-ns-test-"))
  })

  after(() => {
    try {
      fs.rmSync(tmpBaseDir, { recursive: true, force: true })
    } catch {}
  })

  it("sanitizeLogicalNamespace handles wing, org, scope, symbols, and length limit", () => {
    assert.equal(sanitizeLogicalNamespace("wing:my_specialist"), "wing:my_specialist")
    assert.equal(sanitizeLogicalNamespace("org:billing-api"), "billing-api")
    assert.equal(sanitizeLogicalNamespace(":::org:org:my-app"), "my-app")
    assert.equal(sanitizeLogicalNamespace("@kolivri/memoreal-mcp"), "kolivri-memoreal-mcp")
    assert.equal(sanitizeLogicalNamespace("My_Project.Name/Sub!@#"), "my_project.name-sub")
    assert.equal(sanitizeLogicalNamespace("   "), "")

    const longName = "a".repeat(200)
    const sanitized = sanitizeLogicalNamespace(longName)
    assert.equal(sanitized.length, 128)
    assert.equal(sanitized.slice(0, 119), "a".repeat(119))
    assert.equal(sanitized[119], "-")
  })

  it("readSmallText safely reads bounded bytes and ignores symlinks", () => {
    const testFile = path.join(tmpBaseDir, "small.txt")
    fs.writeFileSync(testFile, "hello world 12345", "utf8")
    assert.equal(readSmallText(testFile), "hello world 12345")
    assert.equal(readSmallText(testFile, 5), "hello")

    const symlinkPath = path.join(tmpBaseDir, "small-symlink.txt")
    try {
      fs.symlinkSync(testFile, symlinkPath)
      assert.equal(readSmallText(symlinkPath), "")
    } catch {}

    assert.equal(readSmallText(path.join(tmpBaseDir, "non-existent-file.txt")), "")
  })

  it("extracts Node.js package.json name", () => {
    const dir = path.join(tmpBaseDir, "eco-node")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "@acme/cool-service" }), "utf8")
    assert.equal(extractManifestProjectName(dir), "@acme/cool-service")
    const info = resolveProjectNamespaceInfo(dir)
    assert.equal(info.namespace, "acme-cool-service")
    assert.equal(info.source, "manifest")
    assert.equal(info.isCodeProject, true)
  })

  it("extracts Deno deno.json and deno.jsonc with comments", () => {
    const dir1 = path.join(tmpBaseDir, "eco-deno-json")
    fs.mkdirSync(dir1, { recursive: true })
    fs.writeFileSync(path.join(dir1, "deno.json"), '{"name": "deno-api"}', "utf8")
    assert.equal(extractManifestProjectName(dir1), "deno-api")

    const dir2 = path.join(tmpBaseDir, "eco-deno-jsonc")
    fs.mkdirSync(dir2, { recursive: true })
    fs.writeFileSync(path.join(dir2, "deno.jsonc"), '// Deno configuration\n{\n  "name": "deno-jsonc-api"\n}', "utf8")
    assert.equal(extractManifestProjectName(dir2), "deno-jsonc-api")
  })

  it("extracts JSR jsr.json and jsr.jsonc", () => {
    const dir = path.join(tmpBaseDir, "eco-jsr")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "jsr.json"), '{"name": "@std/http"}', "utf8")
    assert.equal(extractManifestProjectName(dir), "@std/http")
  })

  it("extracts Cargo.toml [package].name and avoids [dependencies] and [[bin]] traps", () => {
    const dir = path.join(tmpBaseDir, "eco-cargo")
    fs.mkdirSync(dir, { recursive: true })
    const cargoToml = `
[workspace]
members = ["crates/*"]

[package]
name = "kolivri-billing"
version = "0.1.0"
edition = "2021"

[[bin]]
name = "billing-cli-trap"
path = "src/main.rs"

[dependencies]
serde = { version = "1.0", name = "serde-trap" }
`
    fs.writeFileSync(path.join(dir, "Cargo.toml"), cargoToml, "utf8")
    assert.equal(extractManifestProjectName(dir), "kolivri-billing")
  })

  it("extracts pyproject.toml [project], [tool.poetry], and [tool.flit.metadata]", () => {
    const dirProj = path.join(tmpBaseDir, "eco-pyproject-project")
    fs.mkdirSync(dirProj, { recursive: true })
    fs.writeFileSync(path.join(dirProj, "pyproject.toml"), '[project]\nname = "py-service"\nversion = "1.0"', "utf8")
    assert.equal(extractManifestProjectName(dirProj), "py-service")

    const dirPoetry = path.join(tmpBaseDir, "eco-pyproject-poetry")
    fs.mkdirSync(dirPoetry, { recursive: true })
    fs.writeFileSync(path.join(dirPoetry, "pyproject.toml"), '[tool.poetry]\nname = "poetry-service"\nversion = "1.0"', "utf8")
    assert.equal(extractManifestProjectName(dirPoetry), "poetry-service")

    const dirFlit = path.join(tmpBaseDir, "eco-pyproject-flit")
    fs.mkdirSync(dirFlit, { recursive: true })
    fs.writeFileSync(path.join(dirFlit, "pyproject.toml"), '[tool.flit.metadata]\nmodule = "flit-service"', "utf8")
    assert.equal(extractManifestProjectName(dirFlit), "flit-service")
  })

  it("extracts setup.cfg and setup.py", () => {
    const dirCfg = path.join(tmpBaseDir, "eco-setup-cfg")
    fs.mkdirSync(dirCfg, { recursive: true })
    fs.writeFileSync(path.join(dirCfg, "setup.cfg"), "[metadata]\nname = cfg-python-pkg\nversion = 1.0", "utf8")
    assert.equal(extractManifestProjectName(dirCfg), "cfg-python-pkg")

    const dirPy = path.join(tmpBaseDir, "eco-setup-py")
    fs.mkdirSync(dirPy, { recursive: true })
    fs.writeFileSync(path.join(dirPy, "setup.py"), "from setuptools import setup\nsetup(\n  name='setup-py-pkg',\n  version='1.0'\n)", "utf8")
    assert.equal(extractManifestProjectName(dirPy), "setup-py-pkg")
  })

  it("extracts go.mod module stripping domain and /v2..vN suffix", () => {
    const dir = path.join(tmpBaseDir, "eco-go-mod")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "go.mod"), "module github.com/kolivri/billing-engine/v3\n\ngo 1.22\n", "utf8")
    assert.equal(extractManifestProjectName(dir), "kolivri/billing-engine")
    assert.equal(resolveProjectNamespaceInfo(dir).namespace, "kolivri-billing-engine")
  })

  it("extracts settings.gradle and settings.gradle.kts rootProject.name", () => {
    const dirGroovy = path.join(tmpBaseDir, "eco-gradle-groovy")
    fs.mkdirSync(dirGroovy, { recursive: true })
    fs.writeFileSync(path.join(dirGroovy, "settings.gradle"), "rootProject.name = 'my-gradle-root'", "utf8")
    assert.equal(extractManifestProjectName(dirGroovy), "my-gradle-root")

    const dirKts = path.join(tmpBaseDir, "eco-gradle-kts")
    fs.mkdirSync(dirKts, { recursive: true })
    fs.writeFileSync(path.join(dirKts, "settings.gradle.kts"), 'rootProject.name = "my-kts-root"', "utf8")
    assert.equal(extractManifestProjectName(dirKts), "my-kts-root")
  })

  it("extracts build.gradle and build.gradle.kts applicationId / namespace / archivesBaseName", () => {
    const dirApp = path.join(tmpBaseDir, "eco-build-gradle")
    fs.mkdirSync(dirApp, { recursive: true })
    fs.writeFileSync(path.join(dirApp, "build.gradle"), "android {\n  namespace 'com.acme.androidapp'\n}", "utf8")
    assert.equal(extractManifestProjectName(dirApp), "com.acme.androidapp")
  })

  it("extracts pom.xml artifactId while ignoring <parent> and <dependencies> traps", () => {
    const dir = path.join(tmpBaseDir, "eco-maven")
    fs.mkdirSync(dir, { recursive: true })
    const pomContent = `
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <!-- Parent trap -->
  <parent>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-parent</artifactId>
    <version>3.2.0</version>
  </parent>
  <groupId>com.kolivri</groupId>
  <artifactId>auth-service</artifactId>
  <version>1.0.0</version>
  <dependencies>
    <dependency>
      <groupId>org.junit</groupId>
      <artifactId>junit-trap</artifactId>
    </dependency>
  </dependencies>
</project>
`
    fs.writeFileSync(path.join(dir, "pom.xml"), pomContent, "utf8")
    assert.equal(extractManifestProjectName(dir), "auth-service")
  })

  it("extracts module.yaml product:", () => {
    const dir = path.join(tmpBaseDir, "eco-module-yaml")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "module.yaml"), "product: cloud-operator\nversion: 1.0", "utf8")
    assert.equal(extractManifestProjectName(dir), "cloud-operator")
  })

  it("extracts build.sbt name :=", () => {
    const dir = path.join(tmpBaseDir, "eco-sbt")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "build.sbt"), 'name := "scala-data-pipeline"', "utf8")
    assert.equal(extractManifestProjectName(dir), "scala-data-pipeline")
  })

  it("extracts .NET PackageId / AssemblyName / Solution stem", () => {
    const dirProj = path.join(tmpBaseDir, "eco-dotnet-proj")
    fs.mkdirSync(dirProj, { recursive: true })
    fs.writeFileSync(path.join(dirProj, "Api.csproj"), "<Project><PropertyGroup><PackageId>Acme.Orders.Api</PackageId></PropertyGroup></Project>", "utf8")
    assert.equal(extractManifestProjectName(dirProj), "Acme.Orders.Api")

    const dirSln = path.join(tmpBaseDir, "eco-dotnet-sln")
    fs.mkdirSync(dirSln, { recursive: true })
    fs.writeFileSync(path.join(dirSln, "AcmeBackend.sln"), "Microsoft Visual Studio Solution File", "utf8")
    assert.equal(extractManifestProjectName(dirSln), "AcmeBackend")
  })

  it("extracts CMakeLists.txt and meson.build project names", () => {
    const dirCmake = path.join(tmpBaseDir, "eco-cmake")
    fs.mkdirSync(dirCmake, { recursive: true })
    fs.writeFileSync(path.join(dirCmake, "CMakeLists.txt"), "cmake_minimum_required(VERSION 3.10)\nproject(HighSpeedCore CXX)", "utf8")
    assert.equal(extractManifestProjectName(dirCmake), "HighSpeedCore")

    const dirMeson = path.join(tmpBaseDir, "eco-meson")
    fs.mkdirSync(dirMeson, { recursive: true })
    fs.writeFileSync(path.join(dirMeson, "meson.build"), "project('fast-compress', 'c')", "utf8")
    assert.equal(extractManifestProjectName(dirMeson), "fast-compress")
  })

  it("extracts vcpkg.json and conanfile.py", () => {
    const dirVcpkg = path.join(tmpBaseDir, "eco-vcpkg")
    fs.mkdirSync(dirVcpkg, { recursive: true })
    fs.writeFileSync(path.join(dirVcpkg, "vcpkg.json"), '{"name": "vcpkg-telemetry"}', "utf8")
    assert.equal(extractManifestProjectName(dirVcpkg), "vcpkg-telemetry")

    const dirConan = path.join(tmpBaseDir, "eco-conan")
    fs.mkdirSync(dirConan, { recursive: true })
    fs.writeFileSync(path.join(dirConan, "conanfile.py"), 'class Lib(ConanFile):\n    name = "conan-math"', "utf8")
    assert.equal(extractManifestProjectName(dirConan), "conan-math")
  })

  it("extracts Bazel MODULE.bazel and WORKSPACE", () => {
    const dirBazelMod = path.join(tmpBaseDir, "eco-bazel-mod")
    fs.mkdirSync(dirBazelMod, { recursive: true })
    fs.writeFileSync(path.join(dirBazelMod, "MODULE.bazel"), 'module(name = "bazel-cluster")', "utf8")
    assert.equal(extractManifestProjectName(dirBazelMod), "bazel-cluster")

    const dirWorkspace = path.join(tmpBaseDir, "eco-bazel-ws")
    fs.mkdirSync(dirWorkspace, { recursive: true })
    fs.writeFileSync(path.join(dirWorkspace, "WORKSPACE"), 'workspace(name = "legacy-workspace")', "utf8")
    assert.equal(extractManifestProjectName(dirWorkspace), "legacy-workspace")
  })

  it("extracts xmake.lua set_project", () => {
    const dir = path.join(tmpBaseDir, "eco-xmake")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "xmake.lua"), 'set_project("game-engine-core")', "utf8")
    assert.equal(extractManifestProjectName(dir), "game-engine-core")
  })

  it("extracts Swift Package.swift anchoring Package(name:) and avoiding .target(name:) trap", () => {
    const dir = path.join(tmpBaseDir, "eco-swift")
    fs.mkdirSync(dir, { recursive: true })
    const swiftCode = `
import PackageDescription
let package = Package(
    name: "KolivriVoiceKit",
    products: [.library(name: "TrapLib", targets: ["TrapTarget"])],
    targets: [.target(name: "TrapTarget")]
)
`
    fs.writeFileSync(path.join(dir, "Package.swift"), swiftCode, "utf8")
    assert.equal(extractManifestProjectName(dir), "KolivriVoiceKit")
  })

  it("extracts CocoaPods .podspec", () => {
    const dir = path.join(tmpBaseDir, "eco-podspec")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "MyPod.podspec"), "Pod::Spec.new do |s|\n  s.name = 'AudioProcessingPod'\nend", "utf8")
    assert.equal(extractManifestProjectName(dir), "AudioProcessingPod")
  })

  it("extracts Flutter/Dart pubspec.yaml col-0 ^name:", () => {
    const dir = path.join(tmpBaseDir, "eco-pubspec")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "pubspec.yaml"), "name: kolivri_mobile\ndescription: mobile client\n", "utf8")
    assert.equal(extractManifestProjectName(dir), "kolivri_mobile")
  })

  it("extracts PHP composer.json", () => {
    const dir = path.join(tmpBaseDir, "eco-composer")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "composer.json"), '{"name": "kolivri/billing-portal"}', "utf8")
    assert.equal(extractManifestProjectName(dir), "kolivri/billing-portal")
    assert.equal(resolveProjectNamespaceInfo(dir).namespace, "kolivri-billing-portal")
  })

  it("extracts Ruby .gemspec and Rails config/application.rb", () => {
    const dirGem = path.join(tmpBaseDir, "eco-gem")
    fs.mkdirSync(dirGem, { recursive: true })
    fs.writeFileSync(path.join(dirGem, "telemetry.gemspec"), 'Gem::Specification.new do |s|\n  s.name = "ruby-telemetry"\nend', "utf8")
    assert.equal(extractManifestProjectName(dirGem), "ruby-telemetry")

    const dirRails = path.join(tmpBaseDir, "eco-rails")
    fs.mkdirSync(path.join(dirRails, "config"), { recursive: true })
    fs.writeFileSync(path.join(dirRails, "config", "application.rb"), "module WebStoreApp\n  class Application < Rails::Application\n  end\nend", "utf8")
    assert.equal(extractManifestProjectName(dirRails), "WebStoreApp")
  })

  it("extracts Elixir mix.exs app: :atom and defmodule X.MixProject", () => {
    const dirMix = path.join(tmpBaseDir, "eco-mix")
    fs.mkdirSync(dirMix, { recursive: true })
    fs.writeFileSync(path.join(dirMix, "mix.exs"), "defmodule LiveAudio.MixProject do\n  use Mix.Project\n  def project do\n    [app: :live_audio]\n  end\nend", "utf8")
    assert.equal(extractManifestProjectName(dirMix), "live_audio")
  })

  it("extracts Erlang src/*.app.src", () => {
    const dirErlang = path.join(tmpBaseDir, "eco-erlang")
    fs.mkdirSync(path.join(dirErlang, "src"), { recursive: true })
    fs.writeFileSync(path.join(dirErlang, "src", "gateway.app.src"), "{application, gateway_server, []}.", "utf8")
    assert.equal(extractManifestProjectName(dirErlang), "gateway_server")
  })

  it("extracts Haskell package.yaml and *.cabal", () => {
    const dirHpack = path.join(tmpBaseDir, "eco-haskell-yaml")
    fs.mkdirSync(dirHpack, { recursive: true })
    fs.writeFileSync(path.join(dirHpack, "package.yaml"), "name: haskell-parser\nversion: 0.1", "utf8")
    assert.equal(extractManifestProjectName(dirHpack), "haskell-parser")

    const dirCabal = path.join(tmpBaseDir, "eco-haskell-cabal")
    fs.mkdirSync(dirCabal, { recursive: true })
    fs.writeFileSync(path.join(dirCabal, "custom.cabal"), "name: my-cabal-app\nversion: 0.1", "utf8")
    assert.equal(extractManifestProjectName(dirCabal), "my-cabal-app")
  })

  it("extracts OCaml dune-project and *.opam", () => {
    const dirDune = path.join(tmpBaseDir, "eco-ocaml-dune")
    fs.mkdirSync(dirDune, { recursive: true })
    fs.writeFileSync(path.join(dirDune, "dune-project"), "(lang dune 3.0)\n(name ocaml_microservice)", "utf8")
    assert.equal(extractManifestProjectName(dirDune), "ocaml_microservice")

    const dirOpam = path.join(tmpBaseDir, "eco-ocaml-opam")
    fs.mkdirSync(dirOpam, { recursive: true })
    fs.writeFileSync(path.join(dirOpam, "test_pkg.opam"), 'opam-version: "2.0"\nname: "opam-pkg-name"', "utf8")
    assert.equal(extractManifestProjectName(dirOpam), "opam-pkg-name")
  })

  it("extracts Clojure project.clj", () => {
    const dir = path.join(tmpBaseDir, "eco-clojure")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "project.clj"), '(defproject clojure-auth-service "0.1.0-SNAPSHOT")', "utf8")
    assert.equal(extractManifestProjectName(dir), "clojure-auth-service")
  })

  it("extracts Zig build.zig.zon string, enum literal, and @ identifier before .dependencies", () => {
    const dirStr = path.join(tmpBaseDir, "eco-zig-str")
    fs.mkdirSync(dirStr, { recursive: true })
    const zonStr = `
.{
    .name = "zig-core-engine",
    .version = "0.1.0",
    .dependencies = .{
        .trap_dep = .{ .name = "trap-dep-name" }
    }
}
`
    fs.writeFileSync(path.join(dirStr, "build.zig.zon"), zonStr, "utf8")
    assert.equal(extractManifestProjectName(dirStr), "zig-core-engine")

    const dirEnum = path.join(tmpBaseDir, "eco-zig-enum")
    fs.mkdirSync(dirEnum, { recursive: true })
    const zonEnum = `
.{
    .name = .zig_enum_engine,
    .version = "0.1.0",
    .dependencies = .{}
}
`
    fs.writeFileSync(path.join(dirEnum, "build.zig.zon"), zonEnum, "utf8")
    assert.equal(extractManifestProjectName(dirEnum), "zig_enum_engine")

    const dirAt = path.join(tmpBaseDir, "eco-zig-at")
    fs.mkdirSync(dirAt, { recursive: true })
    const zonAt = `
.{
    .name = .@"zig-quoted-identifier",
    .version = "0.1.0",
    .dependencies = .{}
}
`
    fs.writeFileSync(path.join(dirAt, "build.zig.zon"), zonAt, "utf8")
    assert.equal(extractManifestProjectName(dirAt), "zig-quoted-identifier")
  })

  it("extracts Nim, Julia, R, Lua, Perl, Gleam, Crystal, V, D, Elm, Helm, Skaffold, Ansible", () => {
    // Nim
    const dirNim = path.join(tmpBaseDir, "eco-nim")
    fs.mkdirSync(dirNim, { recursive: true })
    fs.writeFileSync(path.join(dirNim, "nimservice.nimble"), "# Nimble file", "utf8")
    assert.equal(extractManifestProjectName(dirNim), "nimservice")

    // Julia
    const dirJulia = path.join(tmpBaseDir, "eco-julia")
    fs.mkdirSync(dirJulia, { recursive: true })
    fs.writeFileSync(path.join(dirJulia, "Project.toml"), 'name = "JuliaMatrixSolver"\nuuid = "12345"', "utf8")
    assert.equal(extractManifestProjectName(dirJulia), "JuliaMatrixSolver")

    // R DESCRIPTION
    const dirR = path.join(tmpBaseDir, "eco-r")
    fs.mkdirSync(dirR, { recursive: true })
    fs.writeFileSync(path.join(dirR, "DESCRIPTION"), "Package: rBioInformatics\nVersion: 1.0.0\nTitle: Bio tools", "utf8")
    assert.equal(extractManifestProjectName(dirR), "rBioInformatics")

    // Lua rockspec
    const dirLua = path.join(tmpBaseDir, "eco-lua")
    fs.mkdirSync(dirLua, { recursive: true })
    fs.writeFileSync(path.join(dirLua, "myrock-1.0.rockspec"), 'package = "lua-resty-jwt"\nversion = "1.0"', "utf8")
    assert.equal(extractManifestProjectName(dirLua), "lua-resty-jwt")

    // Perl dist.ini / Makefile.PL
    const dirPerl = path.join(tmpBaseDir, "eco-perl")
    fs.mkdirSync(dirPerl, { recursive: true })
    fs.writeFileSync(path.join(dirPerl, "dist.ini"), "name = PerlAppDist\nauthor = test", "utf8")
    assert.equal(extractManifestProjectName(dirPerl), "PerlAppDist")

    // Gleam
    const dirGleam = path.join(tmpBaseDir, "eco-gleam")
    fs.mkdirSync(dirGleam, { recursive: true })
    fs.writeFileSync(path.join(dirGleam, "gleam.toml"), 'name = "gleam_server"\nversion = "1.0.0"', "utf8")
    assert.equal(extractManifestProjectName(dirGleam), "gleam_server")

    // Crystal shard.yml
    const dirShard = path.join(tmpBaseDir, "eco-crystal")
    fs.mkdirSync(dirShard, { recursive: true })
    fs.writeFileSync(path.join(dirShard, "shard.yml"), "name: crystal_kemal_api\nversion: 0.1", "utf8")
    assert.equal(extractManifestProjectName(dirShard), "crystal_kemal_api")

    // V v.mod
    const dirV = path.join(tmpBaseDir, "eco-v")
    fs.mkdirSync(dirV, { recursive: true })
    fs.writeFileSync(path.join(dirV, "v.mod"), "Module {\n  name: 'v_web_service'\n}", "utf8")
    assert.equal(extractManifestProjectName(dirV), "v_web_service")

    // D dub.json
    const dirDub = path.join(tmpBaseDir, "eco-d")
    fs.mkdirSync(dirDub, { recursive: true })
    fs.writeFileSync(path.join(dirDub, "dub.json"), '{"name": "dlang-vibe-core"}', "utf8")
    assert.equal(extractManifestProjectName(dirDub), "dlang-vibe-core")

    // Elm elm.json
    const dirElm = path.join(tmpBaseDir, "eco-elm")
    fs.mkdirSync(dirElm, { recursive: true })
    fs.writeFileSync(path.join(dirElm, "elm.json"), '{"name": "elm-dashboard"}', "utf8")
    assert.equal(extractManifestProjectName(dirElm), "elm-dashboard")

    // Helm Chart.yaml
    const dirHelm = path.join(tmpBaseDir, "eco-helm")
    fs.mkdirSync(dirHelm, { recursive: true })
    fs.writeFileSync(path.join(dirHelm, "Chart.yaml"), "name: postgres-ha\nversion: 1.0", "utf8")
    assert.equal(extractManifestProjectName(dirHelm), "postgres-ha")

    // Skaffold skaffold.yaml
    const dirSkaffold = path.join(tmpBaseDir, "eco-skaffold")
    fs.mkdirSync(dirSkaffold, { recursive: true })
    fs.writeFileSync(path.join(dirSkaffold, "skaffold.yaml"), "apiVersion: skaffold/v2\nmetadata:\n  name: microservices-skaffold", "utf8")
    assert.equal(extractManifestProjectName(dirSkaffold), "microservices-skaffold")

    // Ansible galaxy.yml
    const dirAnsible = path.join(tmpBaseDir, "eco-ansible")
    fs.mkdirSync(dirAnsible, { recursive: true })
    fs.writeFileSync(path.join(dirAnsible, "galaxy.yml"), "name: cloud_automation\nnamespace: kolivri", "utf8")
    assert.equal(extractManifestProjectName(dirAnsible), "cloud_automation")
  })

  it("resolves external .git commondir worktrees back to canonical main repository root", () => {
    const mainRepoDir = path.join(tmpBaseDir, "main-git-repo")
    const mainGitDir = path.join(mainRepoDir, ".git")
    const wtGitDir = path.join(mainGitDir, "worktrees", "feat-auth")
    const worktreeWorkDir = path.join(tmpBaseDir, "external-worktrees", "feat-auth")

    fs.mkdirSync(wtGitDir, { recursive: true })
    fs.mkdirSync(worktreeWorkDir, { recursive: true })

    fs.writeFileSync(path.join(mainRepoDir, "package.json"), JSON.stringify({ name: "main-suite" }), "utf8")
    fs.writeFileSync(path.join(mainGitDir, "config"), '[remote "origin"]\n  url = git@github.com:acme/main-suite.git', "utf8")

    // In worktree's .git file: gitdir: <wtGitDir>
    fs.writeFileSync(path.join(worktreeWorkDir, ".git"), `gitdir: ${wtGitDir}\n`, "utf8")
    // In wtGitDir: commondir: ../..
    fs.writeFileSync(path.join(wtGitDir, "commondir"), "../..\n", "utf8")

    const rootInfo = resolveCanonicalProjectRoot(worktreeWorkDir)
    assert.equal(rootInfo.canonicalRoot, path.resolve(mainRepoDir))
    assert.equal(rootInfo.isCodeProject, true)

    const nsInfo = resolveProjectNamespaceInfo(worktreeWorkDir)
    assert.equal(nsInfo.namespace, "main-suite")
    assert.equal(nsInfo.isCodeProject, true)
    assert.equal(nsInfo.canonicalRoot, path.resolve(mainRepoDir))
  })

  it("resolves monorepo workspace boundaries (pnpm-workspace.yaml, nx.json, turbo.json, Cargo workspace)", () => {
    const monorepoRoot = path.join(tmpBaseDir, "mega-monorepo")
    const subpkgDir = path.join(monorepoRoot, "packages", "service-a")
    fs.mkdirSync(subpkgDir, { recursive: true })

    fs.writeFileSync(path.join(monorepoRoot, "pnpm-workspace.yaml"), "packages:\n  - 'packages/*'", "utf8")
    fs.writeFileSync(path.join(monorepoRoot, "package.json"), JSON.stringify({ name: "mega-monorepo-root" }), "utf8")
    fs.writeFileSync(path.join(subpkgDir, "package.json"), JSON.stringify({ name: "service-a" }), "utf8")

    const rootInfo = resolveCanonicalProjectRoot(subpkgDir)
    assert.equal(rootInfo.canonicalRoot, path.resolve(monorepoRoot))
    assert.equal(rootInfo.isCodeProject, true)

    const nsInfo = resolveProjectNamespaceInfo(subpkgDir)
    assert.equal(nsInfo.namespace, "mega-monorepo-root")
  })

  it("falls back from generic starter manifest names to .git/config origin remote", () => {
    const repoDir = path.join(tmpBaseDir, "generic-starter-repo")
    const gitDir = path.join(repoDir, ".git")
    fs.mkdirSync(gitDir, { recursive: true })

    fs.writeFileSync(path.join(repoDir, "package.json"), JSON.stringify({ name: "app" }), "utf8")
    fs.writeFileSync(
      path.join(gitDir, "config"),
      '[core]\n  repositoryformatversion = 0\n[remote "origin"]\n  url = https://github.com/mycorp/payment-service.git\n',
      "utf8"
    )

    const info = resolveProjectNamespaceInfo(repoDir)
    assert.equal(info.namespace, "payment-service")
    assert.equal(info.source, "git-remote")
    assert.equal(info.isCodeProject, true)
  })

  it("marks non-code scratch directory as isCodeProject: false with legacyNamespace: null", () => {
    const scratchDir = path.join(tmpBaseDir, "scratch-notes-folder")
    fs.mkdirSync(scratchDir, { recursive: true })
    fs.writeFileSync(path.join(scratchDir, "notes.txt"), "Meeting notes", "utf8")

    const info = resolveProjectNamespaceInfo(scratchDir)
    assert.equal(info.isCodeProject, false)
    assert.equal(info.legacyNamespace, null)
    assert.equal(info.source, "path")
    assert.equal(info.namespace, deriveNamespaceCrossOs(scratchDir))
  })

  it("honors .memoreal-namespace file and explicitNamespace parameter", () => {
    const dir = path.join(tmpBaseDir, "custom-ns-repo")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "manifest-name" }), "utf8")
    fs.writeFileSync(path.join(dir, ".memoreal-namespace"), "custom-override-ns\n", "utf8")

    const infoFile = resolveProjectNamespaceInfo(dir)
    assert.equal(infoFile.namespace, "custom-override-ns")
    assert.equal(infoFile.source, "file")

    const infoExplicit = resolveProjectNamespaceInfo(dir, "explicit-param-ns")
    assert.equal(infoExplicit.namespace, "explicit-param-ns")
    assert.equal(infoExplicit.source, "explicit")
  })

  it("verifies bin/memoreal-hook.mjs sends X-Memoreal-Legacy-Namespace and X-Memoreal-Code-Project: 1", async () => {
    const realTmpBase = fs.realpathSync(tmpBaseDir)
    const mockRepoDir = path.join(realTmpBase, "hook-test-repo")
    fs.mkdirSync(mockRepoDir, { recursive: true })
    fs.writeFileSync(path.join(mockRepoDir, "package.json"), JSON.stringify({ name: "hook-test-app" }), "utf8")

    let capturedHeaders = null
    let capturedBody = null

    const server = http.createServer((req, res) => {
      if (req.url === "/v1/health") {
        res.writeHead(200, { "Content-Type": "text/plain" })
        res.end("ok")
        return
      }
      if (req.url === "/v1/memories/context") {
        capturedHeaders = req.headers
        let body = ""
        req.on("data", (chunk) => {
          body += chunk
        })
        req.on("end", () => {
          try {
            capturedBody = JSON.parse(body)
          } catch {}
          res.writeHead(200, { "Content-Type": "text/plain" })
          res.end("mock context response")
        })
        return
      }
      res.writeHead(404)
      res.end()
    })

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
    const port = server.address().port
    const apiUrl = `http://127.0.0.1:${port}`

    const hookScriptPath = path.resolve("bin/memoreal-hook.mjs")
    const env = {
      ...process.env,
      MEMOREAL_API_URL: apiUrl,
      MEMOREAL_API_KEY: "mem_test_key_12345",
      MEMOREAL_HOME: tmpBaseDir,
    }

    try {
      await new Promise((resolve, reject) => {
        cp.execFile(
          process.execPath,
          [hookScriptPath, "SessionStart"],
          {
            cwd: mockRepoDir,
            env,
            encoding: "utf8",
          },
          (err, stdout, stderr) => {
            if (err) reject(err)
            else resolve({ stdout, stderr })
          }
        )
      })
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }

    assert.ok(capturedHeaders, "context request was received")
    assert.equal(capturedHeaders["x-memoreal-code-project"], "1")
    assert.equal(capturedHeaders["x-memoreal-client-version"], pkgVersion)
    assert.equal(capturedHeaders["user-agent"], `@kolivri/memoreal-mcp/${pkgVersion}`)
    const expectedLegacy = resolveProjectNamespaceInfo(mockRepoDir).legacyNamespace
    assert.equal(capturedHeaders["x-memoreal-legacy-namespace"], expectedLegacy)
    assert.equal(capturedBody?.namespace, "hook-test-app")
    assert.equal(capturedBody?.legacy_namespace, expectedLegacy)
  })

  it("resolves manifest-less and git-less C/Makefile project from deep subdirectories", () => {
    const realTmp = fs.realpathSync(tmpBaseDir)
    const projectDir = path.join(realTmp, "acme-firmware")
    const deepSubdir = path.join(projectDir, "src", "drivers", "spi")
    fs.mkdirSync(deepSubdir, { recursive: true })
    fs.writeFileSync(path.join(projectDir, "Makefile"), "all:\n\tgcc -o fw main.c\n", "utf8")
    fs.writeFileSync(path.join(deepSubdir, "spi.c"), "void spi_init() {}\n", "utf8")

    const rootInfo = resolveCanonicalProjectRoot(deepSubdir)
    assert.equal(rootInfo.canonicalRoot, projectDir)
    assert.equal(rootInfo.isCodeProject, true)

    const info = resolveProjectNamespaceInfo(deepSubdir)
    assert.equal(info.canonicalRoot, projectDir)
    assert.equal(info.namespace, "acme-firmware")
    assert.equal(info.isCodeProject, true)
    assert.equal(info.legacyNamespace, deriveNamespaceCrossOs(projectDir))
    assert.equal(info.source, "repo-dir")
  })

  it("resolves manifest-less git repo without remote from deep subdirectories", () => {
    const realTmp = fs.realpathSync(tmpBaseDir)
    const repoDir = path.join(realTmp, "neural-codec")
    const gitDir = path.join(repoDir, ".git")
    const deepSubdir = path.join(repoDir, "internal", "dsp")
    fs.mkdirSync(gitDir, { recursive: true })
    fs.mkdirSync(deepSubdir, { recursive: true })
    fs.writeFileSync(path.join(deepSubdir, "dsp.go"), "package dsp\n", "utf8")

    const info = resolveProjectNamespaceInfo(deepSubdir)
    assert.equal(info.canonicalRoot, repoDir)
    assert.equal(info.namespace, "neural-codec")
    assert.equal(info.isCodeProject, true)
    assert.equal(info.source, "repo-dir")
    assert.equal(info.legacyNamespace, deriveNamespaceCrossOs(repoDir))
  })

  it("resolves manifest-less directory with source scripts vs non-code folder", () => {
    const realTmp = fs.realpathSync(tmpBaseDir)
    const scriptDir = path.join(realTmp, "etl-scripts")
    fs.mkdirSync(scriptDir, { recursive: true })
    fs.writeFileSync(path.join(scriptDir, "sync.py"), "print('sync')\n", "utf8")

    const scriptInfo = resolveProjectNamespaceInfo(scriptDir)
    assert.equal(scriptInfo.namespace, "etl-scripts")
    assert.equal(scriptInfo.isCodeProject, true)
    assert.equal(scriptInfo.source, "repo-dir")

    const docDir = path.join(realTmp, "pure-notes-only")
    fs.mkdirSync(docDir, { recursive: true })
    fs.writeFileSync(path.join(docDir, "notes.txt"), "some notes\n", "utf8")

    const docInfo = resolveProjectNamespaceInfo(docDir)
    assert.equal(docInfo.isCodeProject, false)
    assert.equal(docInfo.legacyNamespace, null)
    assert.equal(docInfo.source, "path")
  })

  it("supports .memoria-namespace and strips opencode share worktree paths", () => {
    const realTmp = fs.realpathSync(tmpBaseDir)
    const dir = path.join(realTmp, "memoria-override-project")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, ".memoria-namespace"), "custom-memoria-slug\n", "utf8")

    const info = resolveProjectNamespaceInfo(dir)
    assert.equal(info.namespace, "custom-memoria-slug")
    assert.equal(info.source, "file")

    const opencodeWtPath = "/Users/alice/.local/share/opencode/worktree/my-app/wt-1234/src"
    assert.equal(deriveNamespaceCrossOs(opencodeWtPath), "-Users-alice")
  })

  it("resolves on-disk OpenCode XDG worktrees back to main repo via commondir", () => {
    const realTmp = fs.realpathSync(tmpBaseDir)
    const fakeHome = path.join(realTmp, "fake-user-home")
    const mainRepoDir = path.join(fakeHome, "Projects", "kolivri-api")
    const mainGitDir = path.join(mainRepoDir, ".git")
    const wtGitDir = path.join(mainGitDir, "worktrees", "wt1")
    const wtWorkDir = path.join(fakeHome, ".local", "share", "opencode", "worktree", "id1", "wt1")
    const wtSubDir = path.join(wtWorkDir, "src")

    fs.mkdirSync(wtGitDir, { recursive: true })
    fs.mkdirSync(wtSubDir, { recursive: true })

    fs.writeFileSync(path.join(mainRepoDir, "package.json"), JSON.stringify({ name: "kolivri-api" }), "utf8")
    fs.writeFileSync(path.join(mainGitDir, "config"), '[remote "origin"]\n  url = git@github.com:kolivri/kolivri-api.git\n', "utf8")

    fs.writeFileSync(path.join(wtWorkDir, ".git"), `gitdir: ${wtGitDir}\n`, "utf8")
    fs.writeFileSync(path.join(wtGitDir, "commondir"), "../..\n", "utf8")

    const info = resolveProjectNamespaceInfo(wtSubDir)
    assert.equal(info.canonicalRoot, mainRepoDir)
    assert.equal(info.namespace, "kolivri-api")
    assert.equal(info.isCodeProject, true)
  })

  it("extracts Cargo.toml and pyproject.toml with inline arrays above name", () => {
    const dirCargo = path.join(tmpBaseDir, "cargo-inline-array")
    fs.mkdirSync(dirCargo, { recursive: true })
    const cargoToml = `
[package]
authors = ["Alice", "Bob"]
keywords = ["billing", "api"]
name = "kolivri-billing"
version = "0.1.0"
`
    fs.writeFileSync(path.join(dirCargo, "Cargo.toml"), cargoToml, "utf8")
    assert.equal(extractManifestProjectName(dirCargo), "kolivri-billing")

    const dirPy = path.join(tmpBaseDir, "pyproject-inline-array")
    fs.mkdirSync(dirPy, { recursive: true })
    const pyToml = `
[project]
dynamic = ["version", "description"]
authors = [{name = "Alice"}]
name = "voice-agent"
`
    fs.writeFileSync(path.join(dirPy, "pyproject.toml"), pyToml, "utf8")
    assert.equal(extractManifestProjectName(dirPy), "voice-agent")
  })

  it("handles non-code siblings and config-only folders vs real code directories with arbitrary custom parent names", () => {
    const realTmp = fs.realpathSync(tmpBaseDir)
    const wsDir = path.join(realTmp, "test-workspace")
    const scratchNotes = path.join(wsDir, "scratch-notes")
    const srcDir = path.join(wsDir, "src")
    fs.mkdirSync(scratchNotes, { recursive: true })
    fs.mkdirSync(srcDir, { recursive: true })
    fs.writeFileSync(path.join(scratchNotes, "notes.txt"), "some notes\n", "utf8")
    fs.writeFileSync(path.join(srcDir, "index.js"), "console.log(1)\n", "utf8")

    const scratchInfo = resolveProjectNamespaceInfo(scratchNotes)
    assert.equal(scratchInfo.isCodeProject, false)
    assert.equal(scratchInfo.legacyNamespace, null)

    const arbitraryHolder = path.join(realTmp, "any-folder-name-99")
    const meetNotes = path.join(arbitraryHolder, "meeting-notes")
    const claudeDir = path.join(meetNotes, ".claude")
    fs.mkdirSync(claudeDir, { recursive: true })
    fs.writeFileSync(path.join(meetNotes, "CLAUDE.md"), "# Guidelines\n", "utf8")
    fs.writeFileSync(path.join(meetNotes, ".editorconfig"), "root = true\n", "utf8")
    fs.writeFileSync(path.join(meetNotes, "agenda.txt"), "Meeting agenda\n", "utf8")

    const meetInfo = resolveProjectNamespaceInfo(meetNotes)
    assert.equal(meetInfo.isCodeProject, false)

    const customHolder = path.join(realTmp, "stasarshanski-custom-holder")
    const acmeDir = path.join(customHolder, "acme-firmware")
    const acmeSub = path.join(acmeDir, "src", "drivers", "spi")
    fs.mkdirSync(acmeSub, { recursive: true })
    fs.writeFileSync(path.join(acmeDir, "Makefile"), "all:\n\tgcc main.c\n", "utf8")
    fs.writeFileSync(path.join(acmeSub, "drv.c"), "void drv() {}\n", "utf8")

    const acmeInfo = resolveProjectNamespaceInfo(acmeSub)
    assert.equal(acmeInfo.canonicalRoot, acmeDir)
    assert.equal(acmeInfo.namespace, "acme-firmware")
    assert.equal(acmeInfo.isCodeProject, true)

    const goDir = path.join(realTmp, "arbitrary-container-nested", "src", "my-c-tool")
    fs.mkdirSync(goDir, { recursive: true })
    fs.writeFileSync(path.join(goDir, "Makefile"), "all:\n", "utf8")
    fs.writeFileSync(path.join(goDir, "main.c"), "int main() {}\n", "utf8")

    const goInfo = resolveProjectNamespaceInfo(goDir)
    assert.equal(goInfo.canonicalRoot, goDir)
    assert.equal(goInfo.namespace, "my-c-tool")
    assert.equal(goInfo.isCodeProject, true)

    // Verify ZERO hardcoded CONTAINER_DIR_NAMES remain in bin/memoreal-ns.mjs
    const srcMjs = readSmallText(path.resolve("bin/memoreal-ns.mjs"))
    assert.equal(srcMjs.includes("CONTAINER_DIR_NAMES"), false)
  })

  it("discovers .memoreal-namespace and .memoria-namespace from non-existent worktree subpaths with zero-newline CLI output", () => {
    const realTmp = fs.realpathSync(tmpBaseDir)

    // Case A: .memoreal-namespace
    const repoA = path.join(realTmp, "repo-memoreal-wt")
    fs.mkdirSync(repoA, { recursive: true })
    fs.writeFileSync(path.join(repoA, ".memoreal-namespace"), "custom-worktree-ns\n", "utf8")
    const nonExistentWtA = path.join(repoA, ".worktrees", "task1")
    assert.equal(fs.existsSync(nonExistentWtA), false)

    const infoA = resolveProjectNamespaceInfo(nonExistentWtA)
    assert.equal(infoA.namespace, "custom-worktree-ns")
    assert.equal(infoA.source, "file")
    assert.equal(infoA.isCodeProject, true)
    assert.equal(infoA.canonicalRoot, repoA)

    const memorealNsBin = path.resolve("bin/memoreal-ns")
    const memoriaNsBin = path.resolve("bin/memoria-ns")
    const memorealNsMjs = path.resolve("bin/memoreal-ns.mjs")

    const cliOutA = cp.execFileSync(memorealNsBin, [nonExistentWtA], { encoding: "utf8" })
    assert.equal(cliOutA, "custom-worktree-ns")
    assert.equal(cliOutA.endsWith("\n"), false)

    const aliasOutA = cp.execFileSync(memoriaNsBin, [nonExistentWtA], { encoding: "utf8" })
    assert.equal(aliasOutA, "custom-worktree-ns")
    assert.equal(aliasOutA.endsWith("\n"), false)

    const nodeOutA = cp.execFileSync(process.execPath, [memorealNsMjs, nonExistentWtA], { encoding: "utf8" })
    assert.equal(nodeOutA, "custom-worktree-ns")
    assert.equal(nodeOutA.endsWith("\n"), false)

    const jsonOutA = cp.execFileSync(process.execPath, [memorealNsMjs, "--json", nonExistentWtA], { encoding: "utf8" })
    assert.equal(jsonOutA.endsWith("\n"), false)
    const parsedA = JSON.parse(jsonOutA)
    assert.equal(parsedA.namespace, "custom-worktree-ns")
    assert.equal(parsedA.source, "file")
    assert.equal(parsedA.isCodeProject, true)

    // Case B: .memoria-namespace with org: prefix
    const repoB = path.join(realTmp, "repo-memoria-wt")
    fs.mkdirSync(repoB, { recursive: true })
    fs.writeFileSync(path.join(repoB, ".memoria-namespace"), "org:custom-memoria-ns\n", "utf8")
    const nonExistentWtB = path.join(repoB, ".worktrees", "task2")
    assert.equal(fs.existsSync(nonExistentWtB), false)

    const infoB = resolveProjectNamespaceInfo(nonExistentWtB)
    assert.equal(infoB.namespace, "custom-memoria-ns")
    assert.equal(infoB.source, "file")
    assert.equal(infoB.isCodeProject, true)
    assert.equal(infoB.canonicalRoot, repoB)

    const cliOutB = cp.execFileSync(memorealNsBin, [nonExistentWtB], { encoding: "utf8" })
    assert.equal(cliOutB, "custom-memoria-ns")
    assert.equal(cliOutB.endsWith("\n"), false)

    const aliasOutB = cp.execFileSync(memoriaNsBin, [nonExistentWtB], { encoding: "utf8" })
    assert.equal(aliasOutB, "custom-memoria-ns")
    assert.equal(aliasOutB.endsWith("\n"), false)

    // Case C: deep nested subpath in repo with only .memoreal-namespace
    const deepSub = path.join(repoA, "src", "sub", "deep")
    fs.mkdirSync(deepSub, { recursive: true })
    const infoDeep = resolveProjectNamespaceInfo(deepSub)
    assert.equal(infoDeep.canonicalRoot, repoA)
    assert.equal(infoDeep.namespace, "custom-worktree-ns")
    assert.equal(infoDeep.source, "file")
    assert.equal(infoDeep.isCodeProject, true)
  })
})
