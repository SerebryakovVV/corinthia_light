import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"
import ts from "typescript"

const source = await readFile(new URL("../src/taskPreview.ts", import.meta.url), "utf8")
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
}).outputText
const { taskPreview } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`)

test("multiline list previews show the first line and indicate hidden text", () => {
  assert.equal(taskPreview("First line\n\nA long paragraph"), "First line…")
  assert.equal(taskPreview("First line\r\nNext line"), "First line…")
  assert.equal(taskPreview("First line\rNext line"), "First line…")
  assert.equal(taskPreview("\n\n  First line\nMore"), "First line…")
})

test("single-line task text remains intact and whitespace-only input has an empty preview", () => {
  assert.equal(taskPreview("Одна строка — single line"), "Одна строка — single line")
  assert.equal(taskPreview(" \n\n "), "")
  assert.equal(taskPreview("First line\n\n"), "First line")
})
