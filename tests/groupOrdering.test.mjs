import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"
import ts from "typescript"

const source = await readFile(new URL("../src/groupOrdering.ts", import.meta.url), "utf8")
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext }
}).outputText
const { reorderAround } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`)

test("group and membership drops use before/after slots correctly in either direction", () => {
  const items = [1, 2, 3, 4].map(id => ({ id }))
  const ids = result => result.map(item => item.id)
  assert.deepEqual(ids(reorderAround(items, 1, 3, false)), [2, 1, 3, 4])
  assert.deepEqual(ids(reorderAround(items, 1, 3, true)), [2, 3, 1, 4])
  assert.deepEqual(ids(reorderAround(items, 4, 2, false)), [1, 4, 2, 3])
  assert.deepEqual(ids(reorderAround(items, 4, 2, true)), [1, 2, 4, 3])
  assert.deepEqual(ids(reorderAround(items, 1, 4, true)), [2, 3, 4, 1])
  assert.deepEqual(items.map(item => item.id), [1, 2, 3, 4])
})

test("dropping onto self, a stale target, or the existing slot preserves the list", () => {
  const items = [1, 2, 3].map(id => ({ id }))
  assert.equal(reorderAround(items, 2, 2, true), items)
  assert.equal(reorderAround(items, 9, 2, true), items)
  assert.equal(reorderAround(items, 2, 9, false), items)
  assert.equal(reorderAround(items, 2, 3, false), items)
  assert.equal(reorderAround(items, 2, 1, true), items)
})
