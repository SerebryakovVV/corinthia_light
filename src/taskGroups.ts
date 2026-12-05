import type { Task } from "./store"

export type UnsortedTask = { id: number, name: string }
export type TaskGroup = { id: number, name: string, isCollapsed: boolean, tasks: Task[] }
