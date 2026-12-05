import { invoke } from "@tauri-apps/api/core"
import { ArrowRight, Search, Trash2 } from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import type { RefObject, TextareaHTMLAttributes } from "react"
import { Task, useMainStore } from "./store"
import type { UnsortedTask } from "./taskGroups"
import { taskPreview } from "./taskPreview"

// Keep a blur save alive across tab changes and prevent the same draft being added twice.
let pendingCapture: Promise<UnsortedTask[]> | null = null
const pendingRowWrites = new Set<Promise<void>>()

function captureDraft(): Promise<UnsortedTask[]> {
  if (pendingCapture) return pendingCapture
  const draft = useMainStore.getState().inboxDraft
  const names = draft.split(/\r?\n/).map(name => name.trim()).filter(Boolean)
  if (!names.length) return Promise.resolve([])
  useMainStore.setState({ inboxSaving: true, inboxError: null })
  pendingCapture = invoke<UnsortedTask[]>("add_unsorted_tasks", { names }).then(created => {
    if (useMainStore.getState().inboxDraft === draft) useMainStore.getState().setInboxDraft("")
    return created
  }).catch(error => {
    useMainStore.setState({ inboxError: String(error) })
    throw error
  }).finally(() => {
    pendingCapture = null
    useMainStore.setState({ inboxSaving: false })
  })
  return pendingCapture
}

export default function UnsortedTasks() {
  const [items, setItems] = useState<UnsortedTask[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const draft = useMainStore(state => state.inboxDraft)
  const setDraft = useMainStore(state => state.setInboxDraft)
  const saving = useMainStore(state => state.inboxSaving)
  const error = useMainStore(state => state.inboxError)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setLoadError(null)
    void (async () => {
      // A previous screen may still be saving an entry that blurred during navigation.
      await Promise.allSettled([pendingCapture, ...pendingRowWrites])
      const unsorted = await invoke<UnsortedTask[]>("get_unsorted_tasks")
      if (!cancelled) setItems(unsorted)
    })().catch(error => {
      if (!cancelled) setLoadError(String(error))
    }).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [version])

  const commit = async () => {
    if (loading || loadError || useMainStore.getState().inboxSaving || !useMainStore.getState().inboxDraft.trim()) return
    try {
      const created = await captureDraft()
      if (mounted.current) setItems(current => [...current, ...created])
    } catch {
      // The draft and error stay available even if this screen was closed during the save.
    }
  }

  return <section className="unsortedBlock" aria-labelledby="unsorted-heading">
    <h2 id="unsorted-heading" className="groupsHeading">Unsorted tasks</h2>
    <div className="unsortedEditor" aria-busy={loading || saving}>
      <ul className="unsortedList" aria-label="Unsorted tasks">
        {items.map(item => <UnsortedRow key={item.id} item={item}
          onNext={() => inputRef.current?.focus()}
          onRenamed={name => setItems(current => current.map(value => value.id === item.id ? { ...value, name } : value))}
          onRemoved={() => setItems(current => current.filter(value => value.id !== item.id))} />)}
        <li className="unsortedDraftRow">
          <GrowingTaskInput inputRef={inputRef} className="unsortedName" aria-label="New unsorted task"
            placeholder="New task…" value={draft} readOnly={loading || saving || !!loadError}
            onChange={event => setDraft(event.target.value)} onBlur={() => { void commit() }}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault(); void commit()
              }
            }} />
        </li>
      </ul>
    </div>
    {loading && <div className="sidebarMessage" role="status">Loading inbox…</div>}
    {loadError && <div className="sidebarMessage isError" role="alert">{loadError}
      <button type="button" className="taskButton" onClick={() => setVersion(value => value + 1)}>Retry</button>
    </div>}
    {error && <div className="sidebarMessage isError" role="alert">{error}</div>}
  </section>
}

function GrowingTaskInput({ inputRef, value, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  inputRef?: RefObject<HTMLTextAreaElement | null>
}) {
  const fallbackRef = useRef<HTMLTextAreaElement>(null)
  const ref = inputRef ?? fallbackRef
  const resize = () => {
    if (!ref.current) return
    ref.current.style.height = "auto"
    ref.current.style.height = `${ref.current.scrollHeight}px`
    // Growing the row can reveal the sidebar scrollbar and make the text wrap again.
    if (ref.current.scrollHeight > ref.current.clientHeight) {
      ref.current.style.height = `${ref.current.scrollHeight}px`
    }
  }
  useLayoutEffect(resize, [value])
  useEffect(() => {
    if (!ref.current) return
    let width = 0
    const observer = new ResizeObserver(entries => {
      const nextWidth = entries[0]?.contentRect.width
      if (nextWidth === width) return
      width = nextWidth
      resize()
    })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [ref])
  return <textarea {...props} ref={ref} rows={1} value={value} />
}

function UnsortedRow({ item, onNext, onRenamed, onRemoved }: {
  item: UnsortedTask, onNext: () => void, onRenamed: (name: string) => void, onRemoved: () => void
}) {
  const [name, setName] = useState(item.name)
  const [savedName, setSavedName] = useState(item.name)
  const [isFiling, setIsFiling] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pending = useRef(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const saveName = async () => {
    const trimmed = name.trim()
    if (!trimmed) throw new Error("A task name cannot be empty.")
    if (trimmed !== savedName) {
      await invoke("rename_unsorted_task", { id: item.id, name: trimmed })
      setSavedName(trimmed)
      onRenamed(trimmed)
    }
    setName(trimmed)
  }

  const run = async (action: () => Promise<void>) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError(null)
    const operation = action()
    pendingRowWrites.add(operation)
    try { await operation }
    catch (error) { setError(String(error)) }
    finally { pendingRowWrites.delete(operation); pending.current = false; setBusy(false) }
  }

  const file = (parentId: number) => {
    void run(async () => {
      await saveName()
      await invoke<Task>("file_unsorted_task", { id: item.id, parentId })
      const state = useMainStore.getState()
      state.updateTask(parentId, { hasChildren: true })
      if (state.activePath.includes(parentId)) state.setTasksChangeBeenHandled(false)
      onRemoved()
    })
  }

  return <li className={`unsortedRow${isFiling ? " isFiling" : ""}`} aria-busy={busy} onBlur={event => {
    if (event.currentTarget.contains(event.relatedTarget)) return
    if (name.trim() !== savedName) void run(saveName)
  }}>
    <div className="unsortedRowControls">
      <GrowingTaskInput inputRef={inputRef} className="unsortedName" aria-label={`Edit unsorted task: ${savedName}`}
        value={name} readOnly={busy} onChange={event => setName(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault()
            void run(async () => {
              await saveName()
              if (document.activeElement === inputRef.current) onNext()
            })
          }
          if (event.key === "Escape") { setName(savedName); setError(null) }
        }} />
      <div className="unsortedActions">
        <button className="iconButton" type="button" title="Move to parent" aria-label={`Move ${savedName} to a parent`}
          disabled={busy} aria-expanded={isFiling} onClick={() => { void run(async () => {
            await saveName(); setIsFiling(value => !value)
          }) }}><ArrowRight size={16} aria-hidden="true" /></button>
        <button className="iconButton isDanger" type="button" title="Delete unsorted task" aria-label={`Delete unsorted task: ${savedName}`}
          disabled={busy} onClick={() => { void run(async () => {
            await invoke("delete_unsorted_task", { id: item.id }); onRemoved()
          }) }}><Trash2 size={14} aria-hidden="true" /></button>
      </div>
    </div>
    {isFiling && <ParentPicker inboxTaskId={item.id} disabled={busy} onCancel={() => {
      void run(async () => { await saveName(); setIsFiling(false) })
    }} onSelect={file} />}
    {error && <div className="sidebarMessage isError" role="alert">{error}</div>}
  </li>
}

function ParentPicker({ inboxTaskId, disabled, onSelect, onCancel }: {
  inboxTaskId: number, disabled: boolean, onSelect: (id: number) => void, onCancel: () => void
}) {
  const [query, setQuery] = useState("")
  const searchQuery = query.trim()
  const [parents, setParents] = useState<Task[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const activeTask = useMainStore(state => state.activeTask)

  useLayoutEffect(() => {
    const setPickerOpen = useMainStore.getState().setInboxParentPickerOpen
    setPickerOpen(inboxTaskId, true)
    return () => setPickerOpen(inboxTaskId, false)
  }, [inboxTaskId])

  useEffect(() => {
    let cancelled = false
    setParents([])
    setError(null)
    if (!searchQuery) {
      setLoading(false)
      return
    }
    setLoading(true)
    const timer = setTimeout(() => {
      void invoke<Task[]>("search_tasks", { query: searchQuery }).then(tasks => { if (!cancelled) setParents(tasks) })
        .catch(error => { if (!cancelled) setError(String(error)) })
        .finally(() => { if (!cancelled) setLoading(false) })
    }, 150)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [searchQuery, version])

  return <div className="inboxParentPicker">
    <div className="inboxParentHeading"><span>Move under a task</span>
      <button type="button" className="inboxCancel" disabled={disabled} onClick={onCancel}>Cancel</button>
    </div>
    <button type="button" className="taskButton inboxActiveParent" disabled={disabled || !activeTask}
      onClick={() => {
        const task = useMainStore.getState().activeTask
        if (task) onSelect(task.id)
      }}>
      <span>Select active task</span>
      <span className="inboxActiveParentName">{activeTask?.name ?? "Choose a task in the columns"}</span>
    </button>
    <div className="searchField"><Search size={14} aria-hidden="true" />
      <input type="search" aria-label="Search parent tasks" placeholder="Find a parent…" value={query}
        disabled={disabled} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { if (event.key === "Escape") onCancel() }} />
    </div>
    {searchQuery && loading && <p className="groupsEmpty" role="status">Loading tasks…</p>}
    {searchQuery && error && <div className="sidebarMessage isError" role="alert">{error}
      <button type="button" className="taskButton" onClick={() => setVersion(value => value + 1)}>Retry</button>
    </div>}
    {searchQuery && !loading && !error && <ul className="parentOptions" aria-label="Parent tasks">
      {parents.map(task => <li key={task.id}><button type="button" className="groupTaskLink" disabled={disabled}
        title={task.name} onClick={() => onSelect(task.id)}><span className="taskListPreview">{taskPreview(task.name)}</span></button></li>)}
    </ul>}
    {searchQuery && !loading && !error && !parents.length && <p className="groupsEmpty">No matching tasks.</p>}
  </div>
}
