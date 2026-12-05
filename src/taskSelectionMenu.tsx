import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Trash2 } from "lucide-react"

export type TaskSelectionMenuState = { x: number, y: number, taskIds: number[], returnFocus: HTMLElement }

export default function TaskSelectionMenu({ menu, busy, error, onDelete, onClose }: {
  menu: TaskSelectionMenuState, busy: boolean, error: string | null,
  onDelete: () => void, onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [position, setPosition] = useState({ left: menu.x, top: menu.y })
  useLayoutEffect(() => {
    const bounds = ref.current!.getBoundingClientRect()
    setPosition({ left: Math.max(4, Math.min(menu.x, window.innerWidth - bounds.width - 4)),
      top: Math.max(4, Math.min(menu.y, window.innerHeight - bounds.height - 4)) })
  }, [menu.x, menu.y, error])
  useEffect(() => { buttonRef.current?.focus() }, [menu])
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!busy && event.target instanceof Node && !ref.current?.contains(event.target)) onClose()
    }
    const close = () => { if (!busy) onClose() }
    window.addEventListener("pointerdown", outside)
    window.addEventListener("blur", close)
    window.addEventListener("resize", close)
    window.addEventListener("scroll", close, true)
    return () => {
      window.removeEventListener("pointerdown", outside)
      window.removeEventListener("blur", close)
      window.removeEventListener("resize", close)
      window.removeEventListener("scroll", close, true)
    }
  }, [busy, onClose])
  return createPortal(<div ref={ref} className="taskSelectionMenu" role="menu" aria-label="Selected task actions"
    aria-busy={busy} style={position} onContextMenu={event => event.preventDefault()}
    onKeyDown={event => {
      if (event.key === "Escape" || event.key === "Tab") {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation() }
        if (!busy) { onClose(); if (event.key === "Escape") menu.returnFocus.focus() }
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
        event.preventDefault(); buttonRef.current?.focus()
      }
    }}>
    <div className="taskSelectionMenuCount">{menu.taskIds.length} {menu.taskIds.length === 1 ? "task" : "tasks"} selected</div>
    <button type="button" role="menuitem" className="taskSelectionDelete" ref={buttonRef} disabled={busy} onClick={onDelete}>
      <Trash2 size={15} aria-hidden="true" />{busy ? "Deleting…" : "Delete"}
    </button>
    {error && <div className="taskSelectionMenuError" role="alert">{error}</div>}
  </div>, document.body)
}
