import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { beforeEach, test } from "node:test"
import { pathToFileURL } from "node:url"
import ts from "typescript"

const require = createRequire(import.meta.url)
const invokeKey = Symbol.for("corinthia-light.task-text-tests.invoke")
const moduleUrl = source => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
const compile = source => ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
}).outputText

// Exercise the actual Zustand store and persistence helper without rendering the notice UI.
const storeSource = await readFile(new URL("../src/store.ts", import.meta.url), "utf8")
const storeUrl = moduleUrl(compile(storeSource).replace(
  'from "zustand"', `from ${JSON.stringify(pathToFileURL(require.resolve("zustand")).href)}`,
))
const invokeUrl = moduleUrl(`export const invoke = (...args) => globalThis[Symbol.for("corinthia-light.task-text-tests.invoke")](...args)`)
const source = await readFile(new URL("../src/taskTextDrafts.tsx", import.meta.url), "utf8")
assert.ok(source.includes("export function TaskSaveNotice"), "The helper/UI boundary should remain explicit")
const helperSource = source.slice(0, source.indexOf("export function TaskSaveNotice"))
const helperUrl = moduleUrl(compile(helperSource)
  .replace('from "@tauri-apps/api/core"', `from ${JSON.stringify(invokeUrl)}`)
  .replace('from "./store"', `from ${JSON.stringify(storeUrl)}`))
const { useMainStore } = await import(storeUrl)
const { setTaskTextDraft, saveTaskText, EMPTY_TASK_TEXT_MESSAGE } = await import(helperUrl)

const task = (id, name) => ({
  id, name, parentId: null, position: id - 1, hasChildren: false,
})
const firstTask = task(1, "Original text")
const otherTask = task(2, "Another task")
const multilineText = "  First line\n\nSecond paragraph\nТретья строка — keep spacing  "

function deferred() {
  let resolve, reject
  const promise = new Promise((accept, fail) => { resolve = accept; reject = fail })
  return { promise, resolve, reject }
}

beforeEach(() => {
  useMainStore.setState({ ...useMainStore.getInitialState(), activeTask: firstTask, tasks: [[firstTask, otherTask]] }, true)
  globalThis[invokeKey] = () => { throw new Error("Unexpected backend call") }
})

test("a failed blur save retains its text and error after switching to another task", async () => {
  const request = deferred()
  globalThis[invokeKey] = () => request.promise
  setTaskTextDraft(firstTask.id, multilineText)
  const saving = saveTaskText(firstTask.id)
  assert.equal(useMainStore.getState().taskTextDrafts[firstTask.id].isSaving, true)

  useMainStore.setState({ activeTask: otherTask, activePath: [null, otherTask.id] })
  request.reject(new Error("Database is locked"))
  assert.equal(await saving, false)

  const state = useMainStore.getState()
  assert.deepEqual(state.taskTextDrafts[firstTask.id], {
    text: multilineText, error: "Error: Database is locked", isSaving: false,
  })
  assert.equal(state.activeTask.id, otherTask.id)
  assert.equal(state.tasks[0][0].name, firstTask.name)
})

test("retry saves the exact multiline text and clears the recoverable draft", async () => {
  setTaskTextDraft(firstTask.id, multilineText)
  globalThis[invokeKey] = () => Promise.reject(new Error("Temporary write failure"))
  assert.equal(await saveTaskText(firstTask.id), false)

  const calls = []
  globalThis[invokeKey] = (...args) => { calls.push(args); return Promise.resolve(1) }
  useMainStore.setState({ activeTask: otherTask })
  assert.equal(await saveTaskText(firstTask.id), true)

  assert.deepEqual(calls, [["rename_task", { taskId: firstTask.id, newName: multilineText }]])
  assert.equal(useMainStore.getState().taskTextDrafts[firstTask.id], undefined)
  assert.equal(useMainStore.getState().tasks[0][0].name, multilineText)
  assert.equal(useMainStore.getState().activeTask.id, otherTask.id)
})

test("blur and shortcut saves share one pending backend write", async () => {
  const request = deferred()
  let calls = 0
  globalThis[invokeKey] = () => { calls++; return request.promise }
  setTaskTextDraft(firstTask.id, multilineText)

  const blurSave = saveTaskText(firstTask.id)
  const shortcutSave = saveTaskText(firstTask.id)
  assert.equal(blurSave, shortcutSave)
  assert.equal(calls, 1)
  request.resolve(1)
  assert.deepEqual(await Promise.all([blurSave, shortcutSave]), [true, true])
  assert.equal(useMainStore.getState().activeTask.name, multilineText)
  assert.equal(await saveTaskText(firstTask.id), true)
  assert.equal(calls, 1)
})

test("blank text is kept for correction without a backend write", async () => {
  setTaskTextDraft(firstTask.id, " \n\n ")
  assert.equal(await saveTaskText(firstTask.id), false)
  assert.deepEqual(useMainStore.getState().taskTextDrafts[firstTask.id], {
    text: " \n\n ", error: EMPTY_TASK_TEXT_MESSAGE, isSaving: false,
  })
  assert.equal(useMainStore.getState().activeTask.name, firstTask.name)
})

test("correcting a blank task clears validation and saves the replacement text", async () => {
  setTaskTextDraft(firstTask.id, "")
  assert.equal(await saveTaskText(firstTask.id), false)
  setTaskTextDraft(firstTask.id, multilineText)
  assert.equal(useMainStore.getState().taskTextDrafts[firstTask.id].error, null)
  globalThis[invokeKey] = () => Promise.resolve(1)
  assert.equal(await saveTaskText(firstTask.id), true)
  assert.equal(useMainStore.getState().taskTextDrafts[firstTask.id], undefined)
  assert.equal(useMainStore.getState().activeTask.name, multilineText)
})

test("a task removed during a save preserves the draft and reports the missing task", async () => {
  setTaskTextDraft(firstTask.id, multilineText)
  globalThis[invokeKey] = () => Promise.resolve(0)
  assert.equal(await saveTaskText(firstTask.id), false)
  assert.equal(useMainStore.getState().taskTextDrafts[firstTask.id].text, multilineText)
  assert.match(useMainStore.getState().taskTextDrafts[firstTask.id].error, /Task no longer exists/)
  assert.equal(useMainStore.getState().taskTextDrafts[firstTask.id].isSaving, false)
})
