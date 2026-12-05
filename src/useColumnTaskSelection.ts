import { useCallback, useEffect, useRef, useState } from "react"
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, RefObject } from "react"
import { Task, useMainStore } from "./store"
import { ColumnTaskSelection, selectColumnTask } from "./columnTaskSelection"
import { edgeScrollSpeed } from "./taskDragDrop"
import { beginTaskNavigation } from "./taskNavigation"

type Marquee = {
  pointerId: number, list: HTMLElement, columnIndex: number, parentId: number | null,
  startX: number, startY: number, x: number, y: number, dragging: boolean,
  original: ColumnTaskSelection | null, baseIds: number[], siblings: Task[], frame: number
}
export type SelectionRectangle = { left: number, top: number, width: number, height: number }

export function useColumnTaskSelection(screenRef: RefObject<HTMLDivElement | null>, busy: boolean) {
  const [selection, setSelectionState] = useState<ColumnTaskSelection | null>(null)
  const selectionRef = useRef(selection)
  const [rectangle, setRectangle] = useState<SelectionRectangle | null>(null)
  const marquee = useRef<Marquee | null>(null)
  const suppressClickUntil = useRef(0)
  const setSelection = useCallback((value: ColumnTaskSelection | null) => {
    selectionRef.current = value
    setSelectionState(value)
  }, [])
  const reconcileSelection = useCallback((tasks: Task[][], activePath: (number | null)[]) => {
    if (["isDraggingTask", "isMovingTask", "isDeletingTasks", "isSelectingTasks"]
      .some(name => document.body.classList.contains(name))) return
    const current = selectionRef.current
    if (!current) return
    const columnIndex = activePath.indexOf(current.parentId)
    const siblings = columnIndex >= 0 ? tasks[columnIndex] ?? [] : []
    const ids = siblings.filter(task => current.ids.includes(task.id)).map(task => task.id)
    const hasAnchor = siblings.some(task => task.id === current.anchorId)
    if (!ids.length && !hasAnchor) { setSelection(null); return }
    const anchorId = hasAnchor ? current.anchorId : ids[0]
    if (anchorId !== current.anchorId || ids.length !== current.ids.length || ids.some((id, index) => id !== current.ids[index])) {
      setSelection({ parentId: current.parentId, ids, anchorId })
    }
  }, [setSelection])

  useEffect(() => {
    const cleanup = (restore: boolean) => {
      const drag = marquee.current
      if (!drag) return
      cancelAnimationFrame(drag.frame)
      marquee.current = null
      if (screenRef.current?.hasPointerCapture(drag.pointerId)) screenRef.current.releasePointerCapture(drag.pointerId)
      document.body.classList.remove("isSelectingTasks")
      setRectangle(null)
      if (drag.dragging) suppressClickUntil.current = Date.now() + 250
      if (restore) setSelection(drag.original)
    }
    const update = () => {
      const drag = marquee.current
      if (!drag?.dragging) return
      const state = useMainStore.getState()
      const currentList = screenRef.current?.querySelector<HTMLElement>(`[data-column-index="${drag.columnIndex}"] .columnTasks`)
      if (currentList !== drag.list || state.activePath[drag.columnIndex] !== drag.parentId
        || state.tasks[drag.columnIndex] !== drag.siblings) {
        cleanup(false)
        setSelection(null)
        return
      }
      const bounds = drag.list.getBoundingClientRect()
      const x = Math.max(0, Math.min(bounds.width, drag.x - bounds.left))
      const y = Math.max(0, Math.min(bounds.height, drag.y - bounds.top)) + drag.list.scrollTop
      const left = Math.min(drag.startX, x), right = Math.max(drag.startX, x)
      const top = Math.min(drag.startY, y), bottom = Math.max(drag.startY, y)
      const ids = new Set(drag.baseIds)
      drag.list.querySelectorAll<HTMLElement>(".columnTask").forEach(row => {
        const rect = row.getBoundingClientRect()
        const rowTop = rect.top - bounds.top + drag.list.scrollTop
        if (rect.right - bounds.left >= left && rect.left - bounds.left <= right
          && rowTop + rect.height >= top && rowTop <= bottom) ids.add(Number(row.dataset.taskId))
      })
      const siblings = drag.siblings
      const ordered = siblings.filter(task => ids.has(task.id)).map(task => task.id)
      setSelection(ordered.length ? { parentId: drag.parentId, ids: ordered,
        anchorId: drag.baseIds.length ? drag.original!.anchorId : ordered[0] } : null)
      const visibleTop = Math.max(0, top - drag.list.scrollTop)
      const visibleBottom = Math.min(bounds.height, bottom - drag.list.scrollTop)
      setRectangle({ left: bounds.left + left, top: bounds.top + visibleTop,
        width: right - left, height: Math.max(0, visibleBottom - visibleTop) })
    }
    const frame = () => {
      const drag = marquee.current
      if (!drag?.dragging) return
      const bounds = drag.list.getBoundingClientRect()
      drag.list.scrollTop += edgeScrollSpeed(drag.y, bounds.top, bounds.bottom)
      update()
      if (marquee.current === drag) drag.frame = requestAnimationFrame(frame)
    }
    const move = (event: PointerEvent) => {
      const drag = marquee.current
      if (!drag || drag.pointerId !== event.pointerId) return
      drag.x = event.clientX; drag.y = event.clientY
      if (!drag.dragging) {
        const bounds = drag.list.getBoundingClientRect()
        if (Math.hypot(drag.x - bounds.left - drag.startX, drag.y - bounds.top + drag.list.scrollTop - drag.startY) < 4) return
        drag.dragging = true
        beginTaskNavigation()
        document.body.classList.add("isSelectingTasks")
        try { screenRef.current?.setPointerCapture(drag.pointerId) } catch { /* Synthetic fixture pointers. */ }
        drag.frame = requestAnimationFrame(frame)
      }
      event.preventDefault()
      update()
    }
    const up = (event: PointerEvent) => {
      if (marquee.current?.pointerId !== event.pointerId) return
      if (marquee.current.dragging) { marquee.current.x = event.clientX; marquee.current.y = event.clientY; update() }
      cleanup(false)
    }
    const cancel = () => cleanup(true)
    const cancelPointer = (event: PointerEvent) => { if (marquee.current?.pointerId === event.pointerId) cancel() }
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      if (marquee.current) { event.preventDefault(); cancel() }
      else if (!document.body.classList.contains("isDraggingTask") && !document.querySelector('[role="menu"]')
        && !(event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]'))) setSelection(null)
    }
    window.addEventListener("pointermove", move, { passive: false })
    window.addEventListener("pointerup", up)
    window.addEventListener("pointercancel", cancelPointer)
    window.addEventListener("blur", cancel)
    window.addEventListener("keydown", key)
    return () => {
      cleanup(false)
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      window.removeEventListener("pointercancel", cancelPointer)
      window.removeEventListener("blur", cancel)
      window.removeEventListener("keydown", key)
    }
  }, [screenRef, setSelection])

  const selectTask = (event: ReactMouseEvent, task: Task, siblings: Task[]) => {
    if (busy) return false
    setSelection(selectColumnTask(selectionRef.current, task, siblings, event))
    return !event.ctrlKey && !event.metaKey && !event.shiftKey
  }
  const getDragTasks = (task: Task) => {
    const { tasks } = useMainStore.getState()
    const siblings = tasks.find(column => column.some(value => value.id === task.id)) ?? [task]
    const current = selectionRef.current
    if (current?.parentId === task.parentId && current.ids.includes(task.id)) {
      return siblings.filter(value => current.ids.includes(value.id))
    }
    return [task]
  }
  const startMarquee = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (busy || event.button !== 0 || event.pointerType === "touch" || marquee.current) return
    if (!(event.target instanceof Element) || event.target.closest("button")) return
    const list = event.target.closest<HTMLElement>(".columnTasks")
    if (!list || !screenRef.current?.contains(list) || list.closest<HTMLElement>(".column")?.dataset.ready !== "true") return
    const bounds = list.getBoundingClientRect()
    // Leave the scrollbar available for native scrolling.
    if (event.clientX >= bounds.left + list.clientWidth) return
    const columnIndex = Number(list.closest<HTMLElement>(".column")!.dataset.columnIndex)
    const state = useMainStore.getState()
    const parentId = state.activePath[columnIndex]
    const original = selectionRef.current
    const baseIds = (event.ctrlKey || event.metaKey || event.shiftKey) && original?.parentId === parentId ? original.ids : []
    marquee.current = { pointerId: event.pointerId, list, columnIndex, parentId,
      startX: event.clientX - bounds.left, startY: event.clientY - bounds.top + list.scrollTop,
      x: event.clientX, y: event.clientY, dragging: false, original, baseIds,
      siblings: state.tasks[columnIndex] ?? [], frame: 0 }
    if (!baseIds.length) setSelection(null)
    event.preventDefault()
  }
  return { selection, setSelection, reconcileSelection, selectTask, getDragTasks, startMarquee, rectangle,
    suppressSelectionClick: () => Date.now() < suppressClickUntil.current }
}
