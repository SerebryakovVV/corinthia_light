import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"
import ts from "typescript"

const source = await readFile(new URL("../src/savedPaths.ts", import.meta.url), "utf8")
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext }
}).outputText
const { savedPathShortcut, isCurrentSavedPath } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`
)

const key = (code, text, modifiers = {}) => ({
  code, key: text, ctrlKey: true, altKey: false, metaKey: false,
  shiftKey: false, isComposing: false, ...modifiers
})

test("Ctrl+1 through Ctrl+0 address slots in order", () => {
  for (let digit = 1; digit <= 9; digit += 1) {
    assert.deepEqual(savedPathShortcut(key(`Digit${digit}`, String(digit))), { action: "open", index: digit - 1 })
  }
  assert.deepEqual(savedPathShortcut(key("Digit0", "0")), { action: "open", index: 9 })
})

test("save and delete retain their physical shortcuts with Russian layouts", () => {
  assert.deepEqual(savedPathShortcut(key("KeyS", "ы")), { action: "save" })
  assert.deepEqual(savedPathShortcut(key("KeyD", "в")), { action: "delete" })
})

test("typing, shifted shortcuts, AltGr and composition are left alone", () => {
  assert.equal(savedPathShortcut(key("KeyS", "s", { ctrlKey: false })), null)
  for (const modifier of ["altKey", "metaKey", "shiftKey", "isComposing"]) {
    assert.equal(savedPathShortcut(key("KeyS", "s", { [modifier]: true })), null)
  }
  assert.equal(savedPathShortcut(key("KeyA", "a")), null)
})

test("saved paths follow their terminal task after an ancestor move", () => {
  const saved = { id: 4, value: [1, 2, 3] }
  assert.equal(isCurrentSavedPath(saved, [null, 5, 3]), true)
  assert.equal(isCurrentSavedPath(saved, [null, 1, 2]), false)
  assert.equal(isCurrentSavedPath({ id: 5, value: [] }, [null]), true)
  assert.equal(isCurrentSavedPath({ id: 5, value: [] }, [null, 1]), false)
})
