import { invoke } from "@tauri-apps/api/core"
import { Check, ChevronDown, ChevronRight, GripVertical, Pencil, Plus, Trash2, X } from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import type { FormEvent, KeyboardEvent, PointerEvent as ReactPointerEvent } from "react"
import { useMainStore } from "./store"
import type { TaskGroup } from "./taskGroups"
import { reorderAround } from "./groupOrdering"
import { taskPreview } from "./taskPreview"
import { useTaskSelection } from "./useTaskSelection"
import UnsortedTasks from "./unsortedTasks"
import "./groups.css"

type ReorderSource = { kind: "group", id: number } | { kind: "task", id: number, groupId: number }
type ReorderTarget = ReorderSource & { after: boolean }
type DragView = { source: ReorderSource, target: ReorderTarget | null }
type DragSession = DragView & {
  pointerId: number, x: number, y: number, startX: number, startY: number, started: boolean, frame: number
}

function sameSource(a: ReorderSource, b: ReorderSource): boolean {
  return a.kind === b.kind && a.id === b.id && (a.kind !== "task" || b.kind !== "task" || a.groupId === b.groupId)
}

export default function GroupsScreen() {
  const [groups, setGroups] = useState<TaskGroup[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [groupName, setGroupName] = useState("")
  const [groupRename, setGroupRename] = useState<{ groupId: number, name: string } | null>(null)
  const [renameError, setRenameError] = useState<string | null>(null)
  const [dragView, setDragView] = useState<DragView | null>(null)
  const groupList = useRef<HTMLDivElement>(null)
  const renameInput = useRef<HTMLInputElement>(null)
  const renameButton = useRef<HTMLButtonElement>(null)
  const dragSession = useRef<DragSession | null>(null)
  const mutation = useRef(false)
  const loadRequest = useRef(0)
  const mounted = useRef(true)
  const { selectTask, selectingTaskId, selectionError } = useTaskSelection()
  const tasks = useMainStore(state => state.tasks)
  const blocked = loading || !!loadError || isSaving
  const editingGroupId = groupRename?.groupId

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (mutation.current) return
    const request = ++loadRequest.current
    let cancelled = false
    setLoading(true)
    setLoadError(null)
    void invoke<TaskGroup[]>("get_task_groups").then(loadedGroups => {
      if (!cancelled && request === loadRequest.current) setGroups(loadedGroups)
    }).catch(error => {
      if (!cancelled && request === loadRequest.current) setLoadError(String(error))
    }).finally(() => {
      if (!cancelled && request === loadRequest.current) setLoading(false)
    })
    return () => { cancelled = true }
  }, [tasks, version])

  useLayoutEffect(() => {
    if (editingGroupId !== undefined) {
      renameInput.current?.focus()
      renameInput.current?.select()
    } else {
      renameButton.current?.focus()
      renameButton.current = null
    }
  }, [editingGroupId])

  const save = async (operation: () => Promise<unknown>, optimistic?: TaskGroup[],
    reportError: (message: string) => void = setError) => {
    if (blocked || mutation.current) return false
    mutation.current = true
    // An earlier refresh must not replace this optimistic order while it is saving.
    loadRequest.current += 1
    setIsSaving(true)
    setError(null)
    if (optimistic) setGroups(optimistic)
    try {
      await operation()
      return true
    } catch (error) {
      if (mounted.current) {
        if (optimistic) setGroups(groups)
        reportError(String(error))
      }
      return false
    } finally {
      mutation.current = false
      if (mounted.current) {
        setIsSaving(false)
        // Refresh memberships and recover from rejected stale orders without guessing.
        setVersion(value => value + 1)
      }
    }
  }

  const addGroup = async (event: FormEvent) => {
    event.preventDefault()
    const name = groupName.trim()
    if (!name) return
    const added = await save(() => invoke("create_task_group", { name }))
    if (added && mounted.current) setGroupName("")
  }

  const renameGroup = async (event: FormEvent<HTMLFormElement>, group: TaskGroup) => {
    event.preventDefault()
    const name = groupRename?.name.trim()
    if (!name || blocked || mutation.current) return
    if (name === group.name) {
      setGroupRename(null)
      return
    }
    setRenameError(null)
    const renamed = await save(() => invoke("rename_task_group", { groupId: group.id, name }),
      groups.map(value => value.id === group.id ? { ...value, name } : value), setRenameError)
    if (!mounted.current) return
    if (renamed) setGroupRename(null)
    else renameInput.current?.focus()
  }

  const reorder = async (source: ReorderSource, target: ReorderTarget) => {
    if (source.kind !== target.kind) return
    if (source.kind === "group") {
      const next = reorderAround(groups, source.id, target.id, target.after)
      if (next === groups) return
      await save(() => invoke("reorder_task_groups", { groupIds: next.map(group => group.id) }), next)
    } else if (target.kind === "task" && source.groupId === target.groupId) {
      const group = groups.find(group => group.id === source.groupId)
      if (!group) return
      const nextTasks = reorderAround(group.tasks, source.id, target.id, target.after)
      if (nextTasks === group.tasks) return
      const next = groups.map(value => value.id === group.id ? { ...value, tasks: nextTasks } : value)
      await save(() => invoke("reorder_group_tasks", { groupId: group.id, taskIds: nextTasks.map(task => task.id) }), next)
    }
  }
  const reorderRef = useRef(reorder)
  reorderRef.current = reorder

  const moveWithKeyboard = (event: KeyboardEvent<HTMLButtonElement>, source: ReorderSource) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
    event.preventDefault()
    if (blocked || mutation.current || dragSession.current) return
    const items = source.kind === "group" ? groups : groups.find(group => group.id === source.groupId)?.tasks
    if (!items) return
    const index = items.findIndex(item => item.id === source.id)
    const after = event.key === "ArrowDown"
    const target = items[index + (after ? 1 : -1)]
    if (target) void reorder(source, { ...source, id: target.id, after })
  }

  useEffect(() => {
    const cleanup = () => {
      const session = dragSession.current
      if (!session) return
      cancelAnimationFrame(session.frame)
      const list = groupList.current
      if (list?.hasPointerCapture(session.pointerId)) list.releasePointerCapture(session.pointerId)
      dragSession.current = null
      document.body.classList.remove("isReorderingGroup")
      if (mounted.current) setDragView(null)
    }

    const updateTarget = (session: DragSession) => {
      const list = groupList.current
      const hit = document.elementFromPoint(session.x, session.y)
      const row = hit?.closest<HTMLElement>(session.source.kind === "group" ? "[data-reorder-group]" : "[data-reorder-task]")
      let target: ReorderTarget | null = null
      if (list && row && list.contains(row)) {
        const id = Number(session.source.kind === "group" ? row.dataset.reorderGroup : row.dataset.reorderTask)
        const bounds = row.getBoundingClientRect()
        if (id !== session.source.id) {
          const after = session.y > bounds.top + bounds.height / 2
          if (session.source.kind === "group") target = { kind: "group", id, after }
          else if (Number(row.dataset.groupId) === session.source.groupId) target = { ...session.source, id, after }
        }
      }
      session.target = target
      setDragView(current => {
        if (current && current.target?.id === target?.id && current.target?.after === target?.after) return current
        return { source: session.source, target }
      })
    }

    const frame = () => {
      const session = dragSession.current
      if (!session?.started) return
      const scroller = groupList.current?.closest<HTMLElement>(".sidebarScroll")
      if (scroller) {
        const bounds = scroller.getBoundingClientRect()
        if (session.x >= bounds.left && session.x <= bounds.right && session.y >= bounds.top && session.y <= bounds.bottom) {
          const edge = 38
          if (session.y < bounds.top + edge) scroller.scrollTop -= Math.ceil((bounds.top + edge - session.y) / 4)
          else if (session.y > bounds.bottom - edge) scroller.scrollTop += Math.ceil((session.y - bounds.bottom + edge) / 4)
        }
      }
      updateTarget(session)
      session.frame = requestAnimationFrame(frame)
    }

    const move = (event: PointerEvent) => {
      const session = dragSession.current
      if (!session || event.pointerId !== session.pointerId) return
      session.x = event.clientX
      session.y = event.clientY
      if (!session.started) {
        if (Math.hypot(session.x - session.startX, session.y - session.startY) < 5) return
        session.started = true
        document.body.classList.add("isReorderingGroup")
        try { groupList.current?.setPointerCapture(session.pointerId) } catch { /* A pointer may already have ended. */ }
        session.frame = requestAnimationFrame(frame)
      }
      event.preventDefault()
      updateTarget(session)
    }
    const end = (event: PointerEvent) => {
      const session = dragSession.current
      if (!session || event.pointerId !== session.pointerId) return
      if (session.started) {
        event.preventDefault()
        session.x = event.clientX
        session.y = event.clientY
        updateTarget(session)
      }
      const target = session.started ? session.target : null
      cleanup()
      if (target) void reorderRef.current(session.source, target)
    }
    const cancelPointer = (event: PointerEvent) => {
      if (event.pointerId === dragSession.current?.pointerId) cleanup()
    }
    const cancelKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && dragSession.current) { event.preventDefault(); cleanup() }
    }
    window.addEventListener("pointermove", move, { passive: false })
    window.addEventListener("pointerup", end)
    window.addEventListener("pointercancel", cancelPointer)
    window.addEventListener("keydown", cancelKey)
    window.addEventListener("blur", cleanup)
    return () => {
      cleanup()
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", end)
      window.removeEventListener("pointercancel", cancelPointer)
      window.removeEventListener("keydown", cancelKey)
      window.removeEventListener("blur", cleanup)
    }
  }, [])

  const startDrag = (event: ReactPointerEvent<HTMLButtonElement>, source: ReorderSource) => {
    if (event.button !== 0 || blocked || mutation.current || dragSession.current) return
    event.currentTarget.focus()
    dragSession.current = { source, target: null, pointerId: event.pointerId,
      x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, started: false, frame: 0 }
  }

  const reorderHandle = (source: ReorderSource, label: string) => <button type="button" className="groupReorderHandle"
    aria-label={`Reorder ${label}. Use up and down arrow keys.`} aria-disabled={blocked} aria-keyshortcuts="ArrowUp ArrowDown"
    title="Drag to reorder · ↑/↓ when focused" onPointerDown={event => startDrag(event, source)}
    onKeyDown={event => moveWithKeyboard(event, source)}>
    <GripVertical size={14} aria-hidden="true" />
  </button>

  const dragClass = (source: ReorderSource) => {
    if (!dragView) return ""
    return sameSource(dragView.source, source) ? " isReorderSource"
      : dragView.target && sameSource(dragView.target, source) ? ` isDrop${dragView.target.after ? "After" : "Before"}` : ""
  }

  return <div id="groupsScreen">
    <UnsortedTasks />
    <section className="taskGroupsBlock" aria-labelledby="groups-heading">
      <h2 id="groups-heading" className="groupsHeading">Groups</h2>
      <form className="groupCreate" onSubmit={event => { void addGroup(event) }}>
        <input aria-label="New group name" placeholder="New group…" value={groupName} disabled={isSaving}
          onChange={event => setGroupName(event.target.value)} />
        <button type="submit" className="taskButton" aria-label="Create group" title="Create group"
          disabled={blocked || !groupName.trim()}><Plus size={16} aria-hidden="true" /></button>
      </form>
      {loading && groups.length === 0 && <div className="sidebarMessage" role="status">Loading groups…</div>}
      {loadError && <div className="sidebarMessage isError" role="alert">{loadError}
        <button type="button" className="taskButton" onClick={() => setVersion(value => value + 1)}>Retry</button>
      </div>}
      {error && <div className="sidebarMessage isError" role="alert">{error}</div>}
      {selectionError && <div className="sidebarMessage isError" role="alert">{selectionError}</div>}
      <div className="groupList" ref={groupList} aria-busy={isSaving}>
        {groups.map(group => <section className={`taskGroup${dragClass({ kind: "group", id: group.id })}`} key={group.id} data-reorder-group={group.id}>
          <div className="taskGroupHeading">
            {reorderHandle({ kind: "group", id: group.id }, `group ${group.name}`)}
            {groupRename?.groupId === group.id ? <form className="groupRename" onSubmit={event => { void renameGroup(event, group) }}
              onKeyDown={event => {
                if (event.key === "Escape" && !event.nativeEvent.isComposing && !mutation.current) {
                  event.preventDefault()
                  setGroupRename(null)
                }
              }}>
              <input ref={renameInput} aria-label="Group name" value={groupRename.name} readOnly={isSaving}
                aria-invalid={!!renameError} aria-describedby={renameError ? `group-rename-error-${group.id}` : undefined}
                onChange={event => {
                  setGroupRename({ ...groupRename, name: event.target.value })
                  setRenameError(null)
                }} />
              <button type="submit" className="iconButton" title="Save group name" aria-label="Save group name"
                disabled={blocked || !groupRename.name.trim()}><Check size={14} aria-hidden="true" /></button>
              <button type="button" className="iconButton" title="Cancel rename" aria-label="Cancel rename"
                disabled={isSaving} onClick={() => setGroupRename(null)}><X size={14} aria-hidden="true" /></button>
            </form> : <h3 className="taskGroupTitle">
              <button type="button" className="taskGroupToggle" aria-expanded={!group.isCollapsed}
                aria-controls={`task-group-${group.id}`} disabled={blocked}
                onClick={() => { void save(() => invoke("set_task_group_collapsed", { groupId: group.id, isCollapsed: !group.isCollapsed }),
                  groups.map(value => value.id === group.id ? { ...value, isCollapsed: !value.isCollapsed } : value)) }}>
                {group.isCollapsed ? <ChevronRight size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
                <span className="taskGroupName">{group.name}</span><span className="taskGroupCount">{group.tasks.length}</span>
              </button>
            </h3>}
            <button type="button" className="iconButton taskGroupRename" title="Rename group" aria-label={`Rename group: ${group.name}`}
              hidden={editingGroupId === group.id} aria-disabled={blocked}
              onClick={event => {
                if (blocked || mutation.current) return
                renameButton.current = event.currentTarget
                setRenameError(null)
                setGroupRename({ groupId: group.id, name: group.name })
              }}>
              <Pencil size={14} aria-hidden="true" />
            </button>
            <button type="button" className="iconButton isDanger taskGroupDelete"
              title="Delete group (tasks are kept)" aria-label={`Delete group: ${group.name}`}
              hidden={editingGroupId === group.id} disabled={blocked}
              onClick={() => { void save(() => invoke("delete_task_group", { groupId: group.id }), groups.filter(value => value.id !== group.id)) }}>
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </div>
          {editingGroupId === group.id && renameError && <div id={`group-rename-error-${group.id}`} className="sidebarMessage isError" role="alert">{renameError}</div>}
          <div className="taskGroupContent" id={`task-group-${group.id}`} hidden={group.isCollapsed}>
            {group.tasks.length > 0 ? <ul className="groupTaskList" aria-label={`${group.name} tasks`}>
              {group.tasks.map(task => <li className={`groupTaskRow${dragClass({ kind: "task", groupId: group.id, id: task.id })}`}
                key={task.id} data-reorder-task={task.id} data-group-id={group.id}>
                {reorderHandle({ kind: "task", groupId: group.id, id: task.id }, `task ${task.name}`)}
                <button type="button" className="groupTaskLink" title={task.name}
                  disabled={selectingTaskId === task.id || isSaving} aria-busy={selectingTaskId === task.id}
                  onClick={() => { void selectTask(task.id) }}><span className="taskListPreview">{taskPreview(task.name)}</span></button>
              </li>)}
            </ul> : <p className="groupsEmpty">Add tasks using the Groups checkboxes on a task.</p>}
          </div>
        </section>)}
      </div>
    </section>
  </div>
}
