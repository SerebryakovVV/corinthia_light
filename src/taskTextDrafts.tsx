import { invoke } from "@tauri-apps/api/core"
import { useMainStore } from "./store"
import { useTaskSelection } from "./useTaskSelection"

const pendingSaves = new Map<number, Promise<boolean>>()
export const EMPTY_TASK_TEXT_MESSAGE = "Add some text, or restore the previous text."

export function setTaskTextDraft(taskId: number, text: string) {
  useMainStore.setState(state => ({
    taskTextDrafts: {
      ...state.taskTextDrafts,
      [taskId]: { text, error: null, isSaving: false },
    },
  }))
}

export function discardTaskTextDraft(taskId: number) {
  useMainStore.setState(state => {
    const drafts = { ...state.taskTextDrafts }
    delete drafts[taskId]
    return { taskTextDrafts: drafts }
  })
}

export function saveTaskText(taskId: number): Promise<boolean> {
  const pending = pendingSaves.get(taskId)
  if (pending) return pending
  const draft = useMainStore.getState().taskTextDrafts[taskId]
  if (!draft) return Promise.resolve(true)
  if (!draft.text.trim()) {
    useMainStore.setState(state => ({
      taskTextDrafts: { ...state.taskTextDrafts, [taskId]: { ...draft, error: EMPTY_TASK_TEXT_MESSAGE } },
    }))
    return Promise.resolve(false)
  }
  useMainStore.setState(state => ({
    taskTextDrafts: { ...state.taskTextDrafts, [taskId]: { ...draft, error: null, isSaving: true } },
  }))
  const operation = (async () => {
    try {
      const changed = await invoke<number>("rename_task", { taskId, newName: draft.text })
      if (!changed) throw new Error("Task no longer exists.")
      useMainStore.getState().updateTask(taskId, { name: draft.text })
      const latest = useMainStore.getState().taskTextDrafts[taskId]
      if (latest?.text === draft.text) discardTaskTextDraft(taskId)
      return true
    } catch (error) {
      useMainStore.setState(state => ({
        taskTextDrafts: { ...state.taskTextDrafts,
          [taskId]: { ...(state.taskTextDrafts[taskId] ?? draft), error: String(error), isSaving: false } },
      }))
      return false
    } finally {
      pendingSaves.delete(taskId)
    }
  })()
  pendingSaves.set(taskId, operation)
  return operation
}

export function TaskSaveNotice() {
  const drafts = useMainStore(state => state.taskTextDrafts)
  const activeTaskId = useMainStore(state => state.sidebarTabState === "active_task" && !state.isAdding ? state.activeTask?.id : null)
  const { selectTask, selectionError } = useTaskSelection()
  const failed = Object.entries(drafts).filter(([id, draft]) => draft.error && Number(id) !== activeTaskId)
  if (!failed.length) return null
  const [id, draft] = failed[0]
  if (!draft.text.trim()) return <div className="sidebarMessage" role="status">
    A task still needs text. Its previous text has been kept.
    <div><button type="button" className="taskButton"
      onClick={() => { void selectTask(Number(id)) }}>Edit task</button>
      <button type="button" className="taskButton"
        onClick={() => discardTaskTextDraft(Number(id))}>Restore previous text</button></div>
    {selectionError && <div className="sidebarMessage isError" role="alert">{selectionError}</div>}
  </div>
  return <div className="sidebarMessage isError" role="alert">
    Task changes could not be saved. Your text is kept here until you close the app.
    <div><button type="button" className="taskButton" disabled={draft.isSaving}
      onClick={() => { void selectTask(Number(id)) }}>Open unsaved task</button>
      <button type="button" className="taskButton" disabled={draft.isSaving}
        onClick={() => { void saveTaskText(Number(id)) }}>Retry</button>
      <button type="button" className="taskButton" disabled={draft.isSaving}
        onClick={() => discardTaskTextDraft(Number(id))}>Discard changes</button></div>
    {selectionError}
  </div>
}
