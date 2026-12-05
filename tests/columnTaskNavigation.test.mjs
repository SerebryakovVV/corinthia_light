import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { beforeEach, test } from "node:test"
import { pathToFileURL } from "node:url"
import ts from "typescript"

const require = createRequire(import.meta.url)
const moduleUrl = source => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
const compile = source => ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
}).outputText
const compileFile = async path => compile(await readFile(new URL(path, import.meta.url), "utf8"))
const storeUrl = moduleUrl((await compileFile("../src/store.ts")).replace(
  'from "zustand"', `from ${JSON.stringify(pathToFileURL(require.resolve("zustand")).href)}`,
))
const { useMainStore } = await import(storeUrl)

// Only the selector hook is replaced; clicks exercise the real component and Zustand state.
const selectorUrl = moduleUrl(`
  import { useMainStore as store } from ${JSON.stringify(storeUrl)};
  export const useMainStore = Object.assign(selector => selector(store.getState()), {
    getState: store.getState, setState: store.setState
  });
`)
const navigationUrl = moduleUrl(await compileFile("../src/taskNavigation.ts"))
const previewUrl = moduleUrl(await compileFile("../src/taskPreview.ts"))
const iconsUrl = moduleUrl("export function ChevronRight() { return null }")
const componentUrl = moduleUrl((await compileFile("../src/columnTask.tsx"))
  .replace('from "./store"', `from ${JSON.stringify(selectorUrl)}`)
  .replace('from "./taskNavigation"', `from ${JSON.stringify(navigationUrl)}`)
  .replace('from "./taskPreview"', `from ${JSON.stringify(previewUrl)}`)
  .replace(/from ["']lucide-react["']/, `from ${JSON.stringify(iconsUrl)}`)
  .replace('from "react/jsx-runtime"', `from ${JSON.stringify(pathToFileURL(require.resolve("react/jsx-runtime")).href)}`))
const { default: ColumnTask } = await import(componentUrl)
const { beginTaskNavigation, isCurrentTaskNavigation } = await import(navigationUrl)
const task = { id: 7, name: "First line\n\nKeep this full text", parentId: 1, position: 0, hasChildren: true }
const render = (onSelect = () => true) => ColumnTask({
  task, columnIndex: 1, onDragStart() {}, onSelect, onContextMenu() {},
  isMultiSelected: false, isDragging: false, isDragHover: false,
})

beforeEach(() => {
  useMainStore.setState({ ...useMainStore.getInitialState(), sidebarTabState: "groups",
    activePath: [null, 1, 2, 3], isAdding: true }, true)
})

test("a column click from Inbox & groups opens the active task and replaces the old branch", () => {
  const previousNavigation = beginTaskNavigation()
  render().props.onClick({})
  const state = useMainStore.getState()
  assert.equal(state.sidebarTabState, "active_task")
  assert.equal(state.activeTask, task)
  assert.deepEqual(state.activePath, [null, 1, task.id])
  assert.equal(state.isAdding, false)
  assert.equal(isCurrentTaskNavigation(previousNavigation), false)
})

test("a column click chooses a parent without closing an open inbox move form", () => {
  useMainStore.setState({ isAdding: false })
  useMainStore.getState().setInboxParentPickerOpen(11, true)
  const previousNavigation = beginTaskNavigation()
  render().props.onClick({})
  const state = useMainStore.getState()
  assert.equal(state.sidebarTabState, "groups")
  assert.equal(state.activeTask, task)
  assert.deepEqual(state.activePath, [null, 1, task.id])
  assert.deepEqual(state.inboxParentPickerIds, [11])
  assert.equal(isCurrentTaskNavigation(previousNavigation), false)
})

test("normal task navigation returns after the last parent picker closes", () => {
  useMainStore.setState({ isAdding: false })
  const setPickerOpen = useMainStore.getState().setInboxParentPickerOpen
  setPickerOpen(11, true)
  setPickerOpen(12, true)
  setPickerOpen(11, true)
  setPickerOpen(11, false)
  render().props.onClick({})
  assert.equal(useMainStore.getState().sidebarTabState, "groups")
  assert.deepEqual(useMainStore.getState().inboxParentPickerIds, [12])
  setPickerOpen(12, false)
  render().props.onClick({})
  assert.equal(useMainStore.getState().sidebarTabState, "active_task")
  assert.deepEqual(useMainStore.getState().inboxParentPickerIds, [])
})

test("a picker cannot keep an unrelated sidebar screen open", () => {
  useMainStore.setState({ sidebarTabState: "search", isAdding: false })
  useMainStore.getState().setInboxParentPickerOpen(11, true)
  render().props.onClick({})
  assert.equal(useMainStore.getState().sidebarTabState, "active_task")
})

test("selection-only clicks leave the sidebar and navigation untouched", () => {
  const previousState = useMainStore.getState()
  const previousNavigation = beginTaskNavigation()
  const event = { ctrlKey: true }
  let receivedEvent
  render(value => { receivedEvent = value; return false }).props.onClick(event)
  assert.equal(receivedEvent, event)
  assert.equal(useMainStore.getState(), previousState)
  assert.equal(isCurrentTaskNavigation(previousNavigation), true)
})

test("the column displays a first-line preview while retaining the complete task text", () => {
  const button = render()
  assert.equal(button.props.children[0].props.children, "First line…")
  assert.equal(button.props.title, task.name)
  button.props.onClick({})
  assert.equal(useMainStore.getState().activeTask.name, task.name)
})
