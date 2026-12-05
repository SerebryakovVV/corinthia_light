import { Task, useMainStore } from "./store"
import { ChevronRight } from 'lucide-react';
import type { MouseEvent, PointerEvent } from "react"
import { beginTaskNavigation } from "./taskNavigation"
import { taskPreview } from "./taskPreview"

type ColumnTaskType = {
  task: Task,
  columnIndex: number,
  onDragStart: (event: PointerEvent<HTMLButtonElement>, task: Task) => void,
  onSelect: (event: MouseEvent) => boolean,
  onContextMenu: (event: MouseEvent) => void,
  isMultiSelected: boolean,
  isDragging: boolean,
  isDragHover: boolean
}


export default function ColumnTask({task, columnIndex, onDragStart, onSelect, onContextMenu, isMultiSelected, isDragging, isDragHover}: ColumnTaskType) {
  const { id, name, hasChildren } = task
  const activePath = useMainStore(state => state.activePath)
  
  const handleSelect = () => {
    beginTaskNavigation()
    const state = useMainStore.getState()
    const choosingInboxParent = state.sidebarTabState === "groups" && !state.isAdding
      && state.inboxParentPickerIds.length > 0
    useMainStore.setState({
      activeTask: task,
      activePath: [...state.activePath.slice(0, columnIndex + 1), id],
      isAdding: false,
      sidebarTabState: choosingInboxParent ? "groups" : "active_task",
    })
  }

  return (
    <button
      type="button"
      className={`columnTask${activePath.includes(id) ? " isSelected" : ""}${isMultiSelected ? " isMultiSelected" : ""}${isDragging ? " isDragging" : ""}${isDragHover ? " isDragHover" : ""}`}
      data-task-id={id}
      title={name}
      draggable={false}
      onPointerDown={event => onDragStart(event, task)}
      onDragStart={event => event.preventDefault()}
      onContextMenu={onContextMenu}
      aria-pressed={isMultiSelected}
      aria-current={activePath.includes(id) ? "true" : undefined}
      onClick={event => { if (onSelect(event)) handleSelect() }}>
        <span className="columnTaskName">{taskPreview(name)}</span>
        {(hasChildren || isDragHover) && (
          <ChevronRight className="columnTaskChildren" size={16} strokeWidth={1.75} aria-hidden="true" />
        )}
    </button>
  )
}

