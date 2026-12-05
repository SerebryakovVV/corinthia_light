import type { Task } from "./store"

export type ColumnTaskSelection = {
  parentId: number | null,
  ids: number[],
  anchorId: number
}

export function selectColumnTask(
  current: ColumnTaskSelection | null, task: Task, siblings: Task[],
  modifiers: { shiftKey: boolean, ctrlKey: boolean, metaKey: boolean }
): ColumnTaskSelection {
  const sameColumn = current?.parentId === task.parentId
  const additive = modifiers.ctrlKey || modifiers.metaKey
  if (!modifiers.shiftKey && !additive) {
    // Navigation remembers the range anchor without creating a bulk selection.
    return { parentId: task.parentId, ids: [], anchorId: task.id }
  }
  if (modifiers.shiftKey && sameColumn) {
    const anchor = siblings.findIndex(value => value.id === current.anchorId)
    const end = siblings.findIndex(value => value.id === task.id)
    if (anchor >= 0 && end >= 0) {
      const range = siblings.slice(Math.min(anchor, end), Math.max(anchor, end) + 1).map(value => value.id)
      const ids = new Set(additive ? [...current.ids, ...range] : range)
      return { ...current, ids: siblings.filter(value => ids.has(value.id)).map(value => value.id) }
    }
  }
  if (additive && sameColumn) {
    const ids = new Set(current.ids)
    if (ids.has(task.id)) ids.delete(task.id)
    else ids.add(task.id)
    return { parentId: task.parentId, ids: siblings.filter(value => ids.has(value.id)).map(value => value.id), anchorId: task.id }
  }
  return { parentId: task.parentId, ids: [task.id], anchorId: task.id }
}

export function finalGroupDropPosition(tasks: Pick<Task, "parentId" | "position">[], parentId: number | null, slot: number) {
  return slot - tasks.filter(task => task.parentId === parentId && task.position < slot).length
}
