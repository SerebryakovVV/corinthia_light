import { useEffect, useRef, useState } from "react"
import type { MouseEvent } from "react"
import { createPortal } from "react-dom"
import { DbPath, Task, useMainStore } from "./store"
import { invoke } from "@tauri-apps/api/core"
import Column from "./column"
import { useTaskDragDrop } from "./useTaskDragDrop"
import { useColumnTaskSelection } from "./useColumnTaskSelection"
import TaskSelectionMenu, { TaskSelectionMenuState } from "./taskSelectionMenu"
import { beginTaskNavigation } from "./taskNavigation"
import "./taskDragDrop.css"

export default function ColumnsScreen() {
  const columnsScreenRef = useRef<HTMLDivElement>(null)
  const tasks = useMainStore(state => state.tasks)
  const setTasks = useMainStore(state => state.setTasks)
  const activePath = useMainStore(state => state.activePath)
  const tasksChangeBeenHandled = useMainStore(state => state.tasksChangeBeenHandled)
  const setTasksChangeBeenHandled = useMainStore(state => state.setTasksChangeBeenHandled)
  const [loadedPath, setLoadedPath] = useState<(number | null)[]>([])
  const [reloadVersion, setReloadVersion] = useState(0)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [menu, setMenu] = useState<TaskSelectionMenuState | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const deleting = useRef(false)
  const { selection, setSelection, selectTask, getDragTasks, startMarquee, rectangle, suppressSelectionClick, reconcileSelection } =
    useColumnTaskSelection(columnsScreenRef, isDeleting)
  const { dragView, isMoving, dragError, startDrag, suppressClick, clearError } = useTaskDragDrop(columnsScreenRef, {
    getDragTasks,
    blocked: isDeleting,
    onMoved: (moved, parentId) => {
      const wasSelected = selection?.parentId === moved[0].parentId
        && moved.every(task => selection.ids.includes(task.id))
      setSelection({ parentId, ids: wasSelected ? moved.map(task => task.id) : [],
        anchorId: wasSelected && moved.some(task => task.id === selection.anchorId) ? selection.anchorId : moved[0].id })
    }
  })
  const busy = isMoving || isDeleting

  useEffect(() => { setMenu(null) }, [activePath])

  const openMenu = (event: MouseEvent, selected: Task[]) => {
    event.preventDefault(); event.stopPropagation()
    if (busy || dragView || !selected.length) return
    setDeleteError(null)
    setMenu({ x: event.clientX, y: event.clientY, taskIds: selected.map(task => task.id),
      returnFocus: event.currentTarget as HTMLElement })
  }

  const deleteSelected = async () => {
    if (!menu || deleting.current || isMoving) return
    deleting.current = true
    document.body.classList.add("isDeletingTasks")
    setIsDeleting(true)
    setDeleteError(null)
    beginTaskNavigation()
    try {
      await invoke("delete_tasks", { taskIds: menu.taskIds })
    } catch (error) {
      setDeleteError(String(error))
      deleting.current = false
      document.body.classList.remove("isDeletingTasks")
      setIsDeleting(false)
      return
    }
    const ids = new Set(menu.taskIds)
    const state = useMainStore.getState()
    const removedIndex = state.activePath.findIndex(id => id !== null && ids.has(id))
    useMainStore.setState({
      activePath: removedIndex >= 0 ? state.activePath.slice(0, removedIndex) : state.activePath,
      activeTask: removedIndex >= 0 || (state.activeTask && ids.has(state.activeTask.id)) ? null : state.activeTask,
      tasks: state.tasks.map(column => column.filter(task => !ids.has(task.id))),
      savedPaths: state.savedPaths.filter(path => !path.value.some(id => ids.has(id))),
      tasksChangeBeenHandled: false
    })
    setSelection(null)
    setMenu(null)
    try {
      useMainStore.getState().setSavedPaths(await invoke<DbPath[]>("get_paths"))
    } catch (error) {
      setRefreshError(`Tasks deleted, but saved paths could not refresh: ${String(error)}`)
    } finally {
      deleting.current = false
      document.body.classList.remove("isDeletingTasks")
      setIsDeleting(false)
    }
  }

  useEffect(() => {
    const columnsScreen = columnsScreenRef.current
    if (!columnsScreen) return

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()

      const column = event.target instanceof Element
        ? event.target.closest<HTMLElement>(".column")
        : null
      const scrollTarget = event.ctrlKey
        ? column?.querySelector<HTMLElement>(".columnTasks")
        : columnsScreen
      if (!scrollTarget) return

      // Wheel movement can be measured in pixels, lines, or pages.
      let scrollAmount = event.deltaY
      if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
        scrollAmount *= 16
      } else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
        scrollAmount *= event.ctrlKey ? scrollTarget.clientHeight : scrollTarget.clientWidth
      }

      if (event.ctrlKey) {
        scrollTarget.scrollTop += scrollAmount
      } else {
        scrollTarget.scrollLeft += scrollAmount
      }
    }

    columnsScreen.addEventListener("wheel", handleWheel, { passive: false })
    return () => columnsScreen.removeEventListener("wheel", handleWheel)
  }, [])

  useEffect(() => {
    if (!tasksChangeBeenHandled) {
      setTasksChangeBeenHandled(true)
      setReloadVersion(version => version + 1)
    }
  }, [tasksChangeBeenHandled])

  useEffect(() => {
    let cancelled = false
    setLoadError(null)
    const loadTasks = async () => {
      try {
        const res = await Promise.all(activePath.map(parentId =>
          invoke<Task[]>('get_tasks_by_parent_id', { parentId })))
        if (cancelled || useMainStore.getState().activePath !== activePath) return
        setTasks(res)
        setLoadedPath([...activePath])
        reconcileSelection(res, activePath)
      } catch (error) {
        if (!cancelled) setLoadError(String(error))
      }
    }
    void loadTasks()
    return () => { cancelled = true }
  }, [activePath, reloadVersion, reconcileSelection])

  return (
    <div id="columnsScreen" ref={columnsScreenRef} aria-busy={busy} tabIndex={-1}
      onPointerDownCapture={event => { if (busy) { event.preventDefault(); event.stopPropagation() } }}
      onPointerDown={event => { if (!busy) startMarquee(event) }}
      onContextMenu={event => {
        if (!(event.target instanceof Element)) return
        const column = event.target.closest<HTMLElement>('.column')
        const index = Number(column?.dataset.columnIndex)
        if (column?.dataset.ready === "true" && selection?.parentId === activePath[index]) {
          openMenu(event, (tasks[index] ?? []).filter(task => selection.ids.includes(task.id)))
        }
      }}
      onClickCapture={event => {
        if (busy || suppressClick() || suppressSelectionClick()) { event.preventDefault(); event.stopPropagation() }
      }}>
      {activePath.map((_, index) => {
        const ready = loadedPath[index] === activePath[index] && !!tasks[index]
        return <Column key={index} columnIndex={index} ready={ready}
          siblingTasks={ready ? tasks[index] : []} dragView={dragView} selectedIds={selection?.ids ?? []}
          onDragStart={startDrag} onSelect={(event, task, siblings) => !busy && selectTask(event, task, siblings)}
          onContextMenu={(event, task) => {
            event.preventDefault(); event.stopPropagation()
            if (!busy && !dragView) {
              const selected = getDragTasks(task)
              setSelection({ parentId: task.parentId, ids: selected.map(value => value.id),
                anchorId: selection?.ids.includes(task.id) ? selection.anchorId : task.id })
              openMenu(event, selected)
            }
          }}/>
      })}
      {(loadError || dragError || refreshError) && <div className="columnError" role="alert">
        <span>{dragError || refreshError || loadError}</span>
        <button type="button" className="taskButton" onClick={() => {
          clearError(); setRefreshError(null); setReloadVersion(version => version + 1)
          void invoke<DbPath[]>("get_paths").then(paths => useMainStore.getState().setSavedPaths(paths))
            .catch(error => setRefreshError(String(error)))
        }}>Retry</button>
      </div>}
      {rectangle && createPortal(<div className="taskSelectionMarquee" style={rectangle} aria-hidden="true" />, document.body)}
      {menu && <TaskSelectionMenu menu={menu} busy={isDeleting} error={deleteError}
        onDelete={() => { void deleteSelected() }} onClose={() => setMenu(null)} />}
      {dragView && createPortal(<>
        {dragView.target?.valid && dragView.target.line && (
          <div className="taskDropIndicator"
            style={{ left: dragView.target.line.left, top: dragView.target.line.top, width: dragView.target.line.width }}/>
        )}
        <div className={`taskDragPreview${dragView.target && !dragView.target.valid ? " isInvalid" : ""}`}
          style={{ left: Math.min(dragView.x + 14, window.innerWidth - 236), top: Math.min(dragView.y + 14, window.innerHeight - 74) }} aria-hidden="true">
          <span className="taskDragPreviewName">{dragView.tasks.length > 1 ? `${dragView.tasks.length} tasks` : dragView.task.name}</span>
          <span className="taskDragPreviewHint">{dragView.target?.valid ? dragView.target.label
            : dragView.target ? "Cannot move into itself or its children" : "Drop in a column"}</span>
        </div>
      </>, document.body)}
      {busy ? <div className="taskMoveStatus" role="status">{isDeleting ? "Deleting tasks…" : "Saving task positions…"}</div>
        : selection && selection.ids.length > 1 && activePath.includes(selection.parentId) && (
          <div className="taskSelectionStatus" role="status">{selection.ids.length} tasks selected · Drag to move · Right-click for actions</div>
        )}
    </div>
  )
}
