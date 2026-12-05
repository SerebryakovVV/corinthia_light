import { invoke } from "@tauri-apps/api/core"
import { useEffect, useRef, useState } from "react"
import { useMainStore } from "./store"
import { useGrowingTextarea } from "./useGrowingTextarea"

export default function AddTaskScreen() {
  const [text, setText] = useState("")
  const textarea = useGrowingTextarea(text)
  const [submission, setSubmission] = useState<"single" | "lines" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const saving = useRef(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const parentId = useMainStore(state => state.newTaskParentId)
  const parentName = useMainStore(state => state.newTaskParentName)
  const close = () => useMainStore.setState({ isAdding: false, sidebarTabState: "active_task" })
  const names = text.split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean)
  const isSubmitting = submission !== null

  const add = async (mode: "single" | "lines") => {
    if (saving.current || !text.trim()) return
    saving.current = true
    setSubmission(mode)
    setError(null)
    try {
      if (mode === "lines") {
        await invoke("add_tasks", { names, parentId })
      } else {
        await invoke("add_task", { name: text, parentId })
      }
      useMainStore.getState().setTasksChangeBeenHandled(false)
      if (mounted.current) close()
    } catch (error) {
      if (mounted.current) setError(String(error))
    } finally {
      saving.current = false
      setSubmission(null)
    }
  }

  return <form className="taskForm" onSubmit={event => { event.preventDefault(); void add("single") }}>
    <h2 className="taskScreenHeading">Add task</h2>
    <p className="taskScreenContext">In <span>{parentName}</span></p>
    <textarea ref={textarea} className="taskInlineInput" aria-label="Task text" placeholder="Write a task…" rows={1}
      autoFocus required disabled={isSubmitting} value={text} onChange={event => setText(event.target.value)}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault(); event.currentTarget.form?.requestSubmit()
        } else if (event.key === "Escape" && !isSubmitting) close()
      }} />
    {error && <div className="sidebarMessage isError" role="alert">{error}</div>}
    <div className="taskFormActions">
      <button className="taskButton isPrimary" type="submit" disabled={isSubmitting || !text.trim()}>
        {submission === "single" ? "Adding…" : "Add task"}
      </button>
      {names.length > 1 && <button className="taskButton" type="button" disabled={isSubmitting}
        onClick={() => { void add("lines") }}>
        {submission === "lines" ? "Adding…" : `Add ${names.length} tasks`}
      </button>}
      <button className="taskButton" type="button" disabled={isSubmitting} onClick={close}>Cancel</button>
    </div>
  </form>
}
