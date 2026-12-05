import ColumnAddTaskButton from "./columnAddTaskButton"
import ColumnTask from "./columnTask"
import type { Task } from "./store"
import type { MouseEvent, PointerEvent } from "react"
import type { TaskDragView } from "./useTaskDragDrop"


type ColumnProps = {
  columnIndex: number,
  siblingTasks: Task[],
  ready: boolean,
  dragView: TaskDragView | null,
  selectedIds: number[],
  onDragStart: (event: PointerEvent<HTMLButtonElement>, task: Task) => void,
  onSelect: (event: MouseEvent, task: Task, siblings: Task[]) => boolean,
  onContextMenu: (event: MouseEvent, task: Task, siblings: Task[]) => void
}

export default function Column({columnIndex, siblingTasks, ready, dragView, selectedIds, onDragStart, onSelect, onContextMenu}: ColumnProps) {
  return (
    <div className="column" data-column-index={columnIndex} data-ready={ready}>
       <div className="columnTasks" aria-busy={!ready}>
        {!ready && <div className="columnLoading">Loading...</div>}
        {siblingTasks.map(task =>(
          <ColumnTask 
            key={task.id} 
            task={task}
            columnIndex={columnIndex}
            onDragStart={onDragStart}
            onSelect={event => onSelect(event, task, siblingTasks)}
            onContextMenu={event => onContextMenu(event, task, siblingTasks)}
            isMultiSelected={selectedIds.includes(task.id)}
            isDragging={dragView?.tasks.some(value => value.id === task.id) === true}
            isDragHover={dragView?.target?.valid === true && dragView.target.intoTaskId === task.id}
            />
        ))}  
      </div>
     {ready && <ColumnAddTaskButton columnIndex={columnIndex}/>}
    </div>
  )
}





