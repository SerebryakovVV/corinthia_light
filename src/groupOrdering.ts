/** Move one item around a visible target without changing the other items' order. */
export function reorderAround<T extends { id: number }>(items: T[], sourceId: number, targetId: number, after: boolean): T[] {
  if (sourceId === targetId) return items
  const source = items.find(item => item.id === sourceId)
  if (!source || !items.some(item => item.id === targetId)) return items
  const next = items.filter(item => item.id !== sourceId)
  const targetIndex = next.findIndex(item => item.id === targetId)
  next.splice(targetIndex + (after ? 1 : 0), 0, source)
  return next.every((item, index) => item === items[index]) ? items : next
}
