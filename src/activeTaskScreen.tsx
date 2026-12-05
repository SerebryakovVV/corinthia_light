import { invoke } from "@tauri-apps/api/core"
import { Trash2 } from "lucide-react"
import { useRef, useState } from "react"
import { DbPath, Task, useMainStore } from "./store"
import EditableTaskText from "./editableTaskText"
import TaskGroupMembership from "./taskGroupMembership"
import { beginTaskNavigation } from "./taskNavigation"

export default function ActiveTaskScreen() {
  const task = useMainStore(state => state.activeTask)
  return task ? <TaskDetails key={task.id} task={task} />
    : <div className="sidebarMessage">Select a task to edit it.</div>
}

function TaskDetails({ task }: { task: Task }) {
  const [error, setError] = useState<string | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const deleting = useRef(false)

  const handleDelete = async () => {
    if (deleting.current) return
    deleting.current = true
    setIsDeleting(true)
    setError(null)
    beginTaskNavigation()
    try {
      await invoke("delete_task", { taskId: task.id })
      const state = useMainStore.getState()
      const index = state.activePath.indexOf(task.id)
      useMainStore.setState({
        activeTask: index >= 0 || state.activeTask?.id === task.id ? null : state.activeTask,
        activePath: index >= 0 ? state.activePath.slice(0, index) : state.activePath,
        savedPaths: state.savedPaths.filter(path => !path.value.includes(task.id)),
        tasksChangeBeenHandled: false,
      })
      useMainStore.getState().setSavedPaths(await invoke<DbPath[]>("get_paths"))
    } catch (error) {
      setError(String(error))
    } finally {
      deleting.current = false
      setIsDeleting(false)
    }
  }

  return <div className="activeTaskDetails">
    <EditableTaskText taskId={task.id} value={task.name} disabled={isDeleting} onSavingChange={setIsSaving} />
    <TaskGroupMembership taskId={task.id} />
    <div className="taskDeleteAction">
      <button className="taskButton isDanger" type="button" disabled={isDeleting || isSaving}
        onClick={() => { void handleDelete() }}>
        <Trash2 size={14} aria-hidden="true" />{isDeleting ? "Deleting…" : "Delete task"}
      </button>
      {error && <div className="sidebarMessage isError" role="alert">{error}</div>}
    </div>
  </div>
}
