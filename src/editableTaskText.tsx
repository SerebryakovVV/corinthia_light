import { useId, useLayoutEffect } from "react"
import { useMainStore } from "./store"
import { discardTaskTextDraft, EMPTY_TASK_TEXT_MESSAGE, saveTaskText, setTaskTextDraft } from "./taskTextDrafts"
import { useGrowingTextarea } from "./useGrowingTextarea"

export default function EditableTaskText({ taskId, value, disabled, onSavingChange }: {
  taskId: number, value: string, disabled?: boolean, onSavingChange: (saving: boolean) => void
}) {
  const draft = useMainStore(state => state.taskTextDrafts[taskId])
  const text = draft?.text ?? value
  const isSaving = draft?.isSaving ?? false
  const textarea = useGrowingTextarea(text)
  const messageId = useId()
  const needsText = Boolean(draft?.error && !text.trim())

  useLayoutEffect(() => {
    onSavingChange(isSaving)
    return () => onSavingChange(false)
  }, [isSaving, onSavingChange])

  const save = () => {
    if (text === value && !isSaving) discardTaskTextDraft(taskId)
    else void saveTaskText(taskId)
  }

  return <div className="editableTaskText" aria-busy={isSaving}>
    <textarea ref={textarea} className="taskInlineInput" aria-label="Task text" rows={1} placeholder="Write a task…"
      aria-invalid={needsText} aria-describedby={draft?.error ? messageId : undefined}
      value={text} readOnly={isSaving} disabled={disabled}
      onChange={event => setTaskTextDraft(taskId, event.target.value)}
      onBlur={save} onKeyDown={event => {
        if (event.nativeEvent.isComposing || isSaving) return
        if (event.key === "Escape") {
          event.preventDefault()
          discardTaskTextDraft(taskId)
        } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault()
          save()
        }
      }} />
    {needsText ? <div className="sidebarMessage" id={messageId} role="status">{EMPTY_TASK_TEXT_MESSAGE}
      <button type="button" className="taskButton" disabled={disabled || isSaving} onClick={() => {
        discardTaskTextDraft(taskId)
        textarea.current?.focus()
      }}>Restore previous text</button>
    </div> : draft?.error && <div className="sidebarMessage isError" id={messageId} role="alert">{draft.error}
      <button type="button" className="taskButton" disabled={disabled || isSaving} onClick={save}>Retry</button>
    </div>}
  </div>
}
