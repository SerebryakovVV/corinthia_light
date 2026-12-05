import type { Task } from "./store"

export type TaskDropTarget = {
  parentId: number | null,
  slot: number,
  columnIndex: number,
  intoTaskId?: number,
  label: string,
  valid: boolean,
  line?: { left: number, top: number, width: number }
}

// A drop slot is a gap before/after rows. move_task expects the final position.
export function finalDropPosition(task: Pick<Task, "parentId" | "position">, parentId: number | null, slot: number) {
  return slot - (task.parentId === parentId && task.position < slot ? 1 : 0)
}

export function canDropInColumn(taskId: number, path: (number | null)[], columnIndex: number) {
  return !path.slice(0, columnIndex + 1).includes(taskId)
}

export function taskDropZone(y: number, top: number, height: number): "before" | "into" | "after" {
  const fraction = (y - top) / height
  return fraction < 0.25 ? "before" : fraction > 0.75 ? "after" : "into"
}

export function edgeScrollSpeed(pointer: number, start: number, end: number) {
  const edge = 32
  if (pointer < start || pointer > end) return 0
  if (pointer < start + edge) return -Math.ceil(12 * (1 - (pointer - start) / edge))
  if (pointer > end - edge) return Math.ceil(12 * (1 - (end - pointer) / edge))
  return 0
}
