import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import os from "node:os"

const root = path.resolve(process.cwd())
const cli = path.join(root, "bin", "memoreal-sync.mjs")

let mod
test("load module", async () => {
  mod = await import(pathToFileURL(cli).href)
})

test("walkDir returns code files and skips excluded dirs", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-test-"))
  try {
    fs.mkdirSync(path.join(tmp, "src"), { recursive: true })
    fs.mkdirSync(path.join(tmp, "node_modules"), { recursive: true })
    fs.writeFileSync(path.join(tmp, "src", "a.ts"), "export function a() {}\n")
    fs.writeFileSync(path.join(tmp, "node_modules", "b.js"), "export function b() {}\n")
    fs.writeFileSync(path.join(tmp, "src", "c.png"), "not code\n")
    const files = mod.walkDir(tmp).map((f) => path.basename(f))
    assert.ok(files.includes("a.ts"))
    assert.ok(!files.includes("b.js"))
    assert.ok(!files.includes("c.png"))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test("isCodeFile matches known extensions", () => {
  assert.ok(mod.isCodeFile("a.ts"))
  assert.ok(mod.isCodeFile("b.rs"))
  assert.ok(mod.isCodeFile("c.py"))
  assert.ok(!mod.isCodeFile("d.png"))
  assert.ok(!mod.isCodeFile("e.jpg"))
  assert.ok(!mod.isCodeFile("f.exe"))
})

test("extractSymbols finds declarations", () => {
  const code = [
    "export function foo() {}",
    "const bar = () => {}",
    "class Baz {}",
    "interface Qux {}",
    "type Quux = string",
    "enum Corge { A, B }",
    "methodGrault() {}",
  ].join("\n")
  const syms = mod.extractSymbols(code)
  const names = syms.map((s) => s.name)
  assert.ok(names.includes("foo"))
  assert.ok(names.includes("bar"))
  assert.ok(names.includes("Baz"))
  assert.ok(names.includes("Qux"))
  assert.ok(names.includes("Quux"))
  assert.ok(names.includes("Corge"))
  assert.ok(syms.some((s) => s.kind === "declaration"))
  assert.ok(syms.every((s) => typeof s.line === "number" && s.line >= 1))
})

test("CLI exits 1 with no --path", async () => {
  const { spawn } = await import("node:child_process")
  const child = spawn(process.execPath, [cli, "code"], { stdio: "pipe" })
  const code = await new Promise((res) => child.on("close", res))
  assert.strictEqual(code, 1)
})

test("CLI prints Found N source files for temp dir with code files", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-test-"))
  try {
    fs.writeFileSync(path.join(tmp, "a.ts"), "export function a() {}\n")
    const { spawn } = await import("node:child_process")
    const child = spawn(process.execPath, [cli, "code", "--path", tmp], { stdio: "pipe" })
    let out = ""
    child.stdout.on("data", (d) => (out += d.toString()))
    const code = await new Promise((res) => child.on("close", res))
    assert.strictEqual(code, 0)
    assert.ok(out.includes("Scanning"), "expected scanning log")
    assert.ok(out.includes("Found"), "expected found count log")
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
