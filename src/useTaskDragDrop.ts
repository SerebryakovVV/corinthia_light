import { invoke } from "@tauri-apps/api/core"
import { useEffect, useRef, useState } from "react"
import type { PointerEvent as ReactPointerEvent, RefObject } from "react"
import { DbPath, Task, useMainStore } from "./store"
import { beginTaskNavigation, isCurrentTaskNavigation } from "./taskNavigation"
import { canDropInColumn, edgeScrollSpeed, finalDropPosition, taskDropZone, TaskDropTarget } from "./taskDragDrop"
import { finalGroupDropPosition } from "./columnTaskSelection"

type DragSession = {
  task: Task,
  tasks: Task[],
  pointerId: number,
  startX: number,
  startY: number,
  x: number,
  y: number,
  originalPath: (number | null)[],
  originalTask: Task | null,
  dragging: boolean,
  target: TaskDropTarget | null,
  hoverId: number | null,
  hoverTimer: ReturnType<typeof setTimeout> | null,
  frame: number
}

export type TaskDragView = { task: Task, tasks: Task[], x: number, y: number, target: TaskDropTarget | null }

export function useTaskDragDrop(screenRef: RefObject<HTMLDivElement | null>, options: {
  getDragTasks: (task: Task) => Task[],
  onMoved: (tasks: Task[], parentId: number | null) => void,
  blocked: boolean
}) {
  const optionsRef = useRef(options)
  optionsRef.current = options
  const session = useRef<DragSession | null>(null)
  const mounted = useRef(true)
  const moving = useRef(false)
  const suppressClickUntil = useRef(0)
  const [dragView, setDragView] = useState<TaskDragView | null>(null)
  const [isMoving, setIsMoving] = useState(false)
  const [dragError, setDragError] = useState<string | null>(null)

  useEffect(() => {
    mounted.current = true

    const clearHover = (drag: DragSession) => {
      if (drag.hoverTimer !== null) clearTimeout(drag.hoverTimer)
      drag.hoverTimer = null
      drag.hoverId = null
    }

    const cleanup = (restorePath: boolean) => {
      const drag = session.current
      if (!drag) return
      clearHover(drag)
      cancelAnimationFrame(drag.frame)
      session.current = null
      const screen = screenRef.current
      if (screen?.hasPointerCapture(drag.pointerId)) screen.releasePointerCapture(drag.pointerId)
      document.body.classList.remove("isDraggingTask")
      if (drag.dragging) suppressClickUntil.current = Date.now() + 250
      if (restorePath && drag.dragging) useMainStore.getState().setActivePath(drag.originalPath)
      if (mounted.current) setDragView(null)
      return drag
    }

    const hitTest = (drag: DragSession): TaskDropTarget | null => {
      const screen = screenRef.current
      const hit = document.elementFromPoint(drag.x, drag.y)
      const column = hit?.closest<HTMLElement>(".column")
      if (!screen || !column || !screen.contains(column) || column.dataset.ready !== "true") return null
      const columnIndex = Number(column.dataset.columnIndex)
      const { activePath, tasks } = useMainStore.getState()
      const parentId = activePath[columnIndex]
      if (parentId === undefined) return null
      const siblings = tasks[columnIndex] ?? []
      const rows = Array.from(column.querySelectorAll<HTMLElement>(".columnTask"))
      const list = column.querySelector<HTMLElement>(".columnTasks")!
      const bounds = list.getBoundingClientRect()
      const valid = drag.tasks.every(task => canDropInColumn(task.id, activePath, columnIndex))
      const row = hit?.closest<HTMLElement>(".columnTask")
      let slot = siblings.length
      let top = rows.length ? rows[rows.length - 1].getBoundingClientRect().bottom + 1 : bounds.top + 10
      if (row && column.contains(row)) {
        const index = rows.indexOf(row)
        const task = siblings[index]
        if (!task) return null
        const rect = row.getBoundingClientRect()
        const zone = taskDropZone(drag.y, rect.top, rect.height)
        if (zone === "into") return {
          parentId: task.id, slot: 0, columnIndex, intoTaskId: task.id,
          label: `Move ${drag.tasks.length > 1 ? `${drag.tasks.length} tasks ` : ""}into ${task.name}`,
          valid: valid && !drag.tasks.some(source => source.id === task.id)
        }
        slot = index + (zone === "after" ? 1 : 0)
        top = zone === "before" ? rect.top - 1 : rect.bottom + 1
      } else if (rows.length && drag.y < rows[0].getBoundingClientRect().top) {
        slot = 0
        top = rows[0].getBoundingClientRect().top - 1
      }
      return {
        parentId, slot, columnIndex, valid,
        label: parentId === drag.task.parentId ? `Reorder ${drag.tasks.length > 1 ? "tasks" : "task"}`
          : parentId === null ? "Move to root" : "Move to this column",
        line: { left: bounds.left + 7, top: Math.min(top, bounds.bottom - 3), width: bounds.width - 14 }
      }
    }

    const updateTarget = (drag: DragSession) => {
      drag.target = hitTest(drag)
      const hoverId = drag.target?.valid ? drag.target.intoTaskId ?? null : null
      if (hoverId !== drag.hoverId) {
        clearHover(drag)
        drag.hoverId = hoverId
        if (hoverId !== null) {
          const columnIndex = drag.target!.columnIndex
          drag.hoverTimer = setTimeout(() => {
            if (session.current !== drag || drag.hoverId !== hoverId) return
            const state = useMainStore.getState()
            if (state.activePath[columnIndex + 1] !== hoverId) {
              state.setActivePath([...state.activePath.slice(0, columnIndex + 1), hoverId])
            }
            // Reveal the newly opened child column without jumping away from the pointer.
            requestAnimationFrame(() => {
              if (session.current !== drag) return
              const screen = screenRef.current
              const child = screen?.querySelector<HTMLElement>(`[data-column-index="${columnIndex + 1}"]`)
              if (screen && child) {
                const right = child.getBoundingClientRect().right - screen.getBoundingClientRect().right
                if (right > 0) screen.scrollLeft += Math.min(right, 220)
              }
            })
          }, 550)
        }
      }
      if (mounted.current) setDragView({ task: drag.task, tasks: drag.tasks, x: drag.x, y: drag.y, target: drag.target })
    }

    const scrollFrame = () => {
      const drag = session.current
      const screen = screenRef.current
      if (!drag?.dragging || !screen) return
      const rect = screen.getBoundingClientRect()
      const dx = edgeScrollSpeed(drag.x, rect.left, rect.right)
      if (dx) screen.scrollLeft += dx
      const hit = document.elementFromPoint(drag.x, drag.y)
      const list = hit?.closest(".column")?.querySelector<HTMLElement>(".columnTasks")
      if (list && screen.contains(list)) {
        const bounds = list.getBoundingClientRect()
        const dy = edgeScrollSpeed(drag.y, bounds.top, bounds.bottom)
        if (dy) list.scrollTop += dy
      }
      updateTarget(drag)
      drag.frame = requestAnimationFrame(scrollFrame)
    }

    const handleMove = (event: PointerEvent) => {
      const drag = session.current
      if (!drag || event.pointerId !== drag.pointerId) return
      drag.x = event.clientX
      drag.y = event.clientY
      if (!drag.dragging) {
        if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 6) return
        drag.dragging = true
        beginTaskNavigation()
        document.body.classList.add("isDraggingTask")
        setDragError(null)
        // Capture on the stable container: opening another branch may unmount the source row.
        try { screenRef.current?.setPointerCapture(drag.pointerId) } catch { /* Synthetic test events have no active pointer. */ }
        drag.frame = requestAnimationFrame(scrollFrame)
      }
      event.preventDefault()
      updateTarget(drag)
    }

    const handleUp = async (event: PointerEvent) => {
      const drag = session.current
      if (!drag || event.pointerId !== drag.pointerId) return
      if (!drag.dragging) { cleanup(false); return }
      event.preventDefault()
      drag.x = event.clientX
      drag.y = event.clientY
      updateTarget(drag)
      const target = drag.target
      const destinationPath = target ? [
        ...useMainStore.getState().activePath.slice(0, target.columnIndex + 1),
        ...(target.intoTaskId === undefined ? [] : [target.intoTaskId]), drag.task.id
      ] : drag.originalPath
      cleanup(false)
      if (!target?.valid) { useMainStore.getState().setActivePath(drag.originalPath); return }
      moving.current = true
      document.body.classList.add("isMovingTask")
      setIsMoving(true)
      const navigation = beginTaskNavigation()
      let committed = false
      let position = target.slot
      try {
        const slot = target.intoTaskId === undefined ? target.slot
          : (await invoke<Task[]>("get_tasks_by_parent_id", { parentId: target.parentId })).length
        position = drag.tasks.length > 1 ? finalGroupDropPosition(drag.tasks, target.parentId, slot)
          : finalDropPosition(drag.task, target.parentId, slot)
        if (target.parentId === drag.task.parentId && drag.tasks.every((task, index) => task.position === position + index)) {
          useMainStore.getState().setActivePath(drag.originalPath)
          return
        }
        if (drag.tasks.length > 1) await invoke("move_tasks", {
          taskIds: drag.tasks.map(task => task.id), newParentId: target.parentId, newPosition: position
        })
        else await invoke("move_task", {
          taskId: drag.task.id, oldParentId: drag.task.parentId, oldPosition: drag.task.position,
          newParentId: target.parentId, newPosition: position
        })
        committed = true
        // A newer sidebar navigation may win while saving, but columns still need fresh data.
        useMainStore.getState().setTasksChangeBeenHandled(false)
        const [path, task, savedPaths] = await Promise.all([
          invoke<number[]>("get_task_path", { taskId: drag.task.id }),
          invoke<Task>("get_task", { id: drag.task.id }),
          invoke<DbPath[]>("get_paths")
        ])
        if (mounted.current) useMainStore.getState().setSavedPaths(savedPaths)
        if (!mounted.current || !isCurrentTaskNavigation(navigation)) return
        useMainStore.setState({ activePath: [null, ...path], activeTask: task, savedPaths,
          sidebarTabState: "active_task", isAdding: false, tasksChangeBeenHandled: false })
        optionsRef.current.onMoved(drag.tasks, target.parentId)
      } catch (error) {
        if (!mounted.current || !isCurrentTaskNavigation(navigation)) return
        useMainStore.setState({ activePath: committed ? destinationPath : drag.originalPath,
          activeTask: committed ? { ...drag.task, parentId: target.parentId,
            position: position + drag.tasks.findIndex(task => task.id === drag.task.id) } : drag.originalTask,
          tasksChangeBeenHandled: false })
        if (committed) optionsRef.current.onMoved(drag.tasks, target.parentId)
        setDragError(committed ? `Tasks moved, but the view could not refresh: ${String(error)}` : String(error))
      } finally {
        moving.current = false
        document.body.classList.remove("isMovingTask")
        if (mounted.current) setIsMoving(false)
      }
    }

    const cancel = () => cleanup(true)
    const cancelPointer = (event: PointerEvent) => {
      if (session.current?.pointerId === event.pointerId) cancel()
    }
    const cancelKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && session.current) { event.preventDefault(); cancel() }
    }
    window.addEventListener("pointermove", handleMove, { passive: false })
    window.addEventListener("pointerup", handleUp)
    window.addEventListener("pointercancel", cancelPointer)
    window.addEventListener("blur", cancel)
    window.addEventListener("keydown", cancelKey)
    return () => {
      mounted.current = false
      cleanup(false)
      window.removeEventListener("pointermove", handleMove)
      window.removeEventListener("pointerup", handleUp)
      window.removeEventListener("pointercancel", cancelPointer)
      window.removeEventListener("blur", cancel)
      window.removeEventListener("keydown", cancelKey)
    }
  }, [screenRef])

  const startDrag = (event: ReactPointerEvent<HTMLButtonElement>, task: Task) => {
    if (event.button !== 0 || event.pointerType === "touch" || event.ctrlKey || event.metaKey || event.shiftKey
      || moving.current || session.current || optionsRef.current.blocked) return
    const { activePath, activeTask } = useMainStore.getState()
    const selected = optionsRef.current.getDragTasks(task).map(value => ({ ...value }))
    session.current = { task: { ...task }, tasks: selected, pointerId: event.pointerId,
      startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
      originalPath: [...activePath], originalTask: activeTask, dragging: false,
      target: null, hoverId: null, hoverTimer: null, frame: 0 }
  }

  const suppressClick = () => Date.now() < suppressClickUntil.current || moving.current
  return { dragView, isMoving, dragError, startDrag, suppressClick, clearError: () => setDragError(null) }
}
