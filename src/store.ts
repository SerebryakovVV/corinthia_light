import { create } from "zustand"

export type Task = {
  id: number,
  name: string,
  parentId: number | null,
  position: number,
  hasChildren: boolean
}

type ActivePath = (number | null)[]
type SidebarTab = "active_task" | "groups" | "search"
export type DbPath = { id: number, value: number[] }
export type TaskTextDraft = { text: string, error: string | null, isSaving: boolean }

type MainStore = {
  activeTask: Task | null,
  tasks: Task[][],
  activePath: ActivePath,
  savedPaths: DbPath[],
  taskTextDrafts: Record<number, TaskTextDraft>,
  sidebarTabState: SidebarTab,
  inboxDraft: string,
  inboxSaving: boolean,
  inboxError: string | null,
  inboxParentPickerIds: number[],
  newTaskParentId: number | null,
  newTaskParentName: string,
  tasksChangeBeenHandled: boolean,
  isAdding: boolean,
  setInboxDraft: (draft: string) => void,
  setInboxParentPickerOpen: (taskId: number, isOpen: boolean) => void,
  setIsAdding: (isAdding: boolean) => void,
  setTasks: (tasks: Task[][]) => void,
  setActivePath: (activePath: ActivePath) => void,
  setSavedPaths: (savedPaths: DbPath[]) => void,
  updateTask: (taskId: number, updates: Partial<Task>) => void,
  setSidebarTabState: (sidebarTabState: SidebarTab) => void,
  setNewTaskParentId: (parentId: number | null) => void,
  setNewTaskParentName: (name: string) => void,
  setTasksChangeBeenHandled: (handled: boolean) => void,
}

export const useMainStore = create<MainStore>(set => ({
  activeTask: null,
  tasks: [[]],
  activePath: [null],
  savedPaths: [],
  taskTextDrafts: {},
  sidebarTabState: "active_task",
  inboxDraft: "",
  inboxSaving: false,
  inboxError: null,
  inboxParentPickerIds: [],
  newTaskParentId: null,
  newTaskParentName: "Root",
  tasksChangeBeenHandled: true,
  isAdding: false,
  setInboxDraft: inboxDraft => set({ inboxDraft }),
  setInboxParentPickerOpen: (taskId, isOpen) => set(state => ({
    inboxParentPickerIds: isOpen
      ? [...state.inboxParentPickerIds.filter(id => id !== taskId), taskId]
      : state.inboxParentPickerIds.filter(id => id !== taskId),
  })),
  setIsAdding: isAdding => set({ isAdding }),
  setTasks: tasks => set({ tasks }),
  setActivePath: activePath => set({ activePath }),
  setSavedPaths: savedPaths => set({ savedPaths }),
  updateTask: (taskId, updates) => set(state => ({
    activeTask: state.activeTask?.id === taskId ? { ...state.activeTask, ...updates } : state.activeTask,
    tasks: state.tasks.map(column => column.map(task => task.id === taskId ? { ...task, ...updates } : task)),
  })),
  setSidebarTabState: sidebarTabState => set({ sidebarTabState }),
  setNewTaskParentId: newTaskParentId => set({ newTaskParentId }),
  setNewTaskParentName: newTaskParentName => set({ newTaskParentName }),
  setTasksChangeBeenHandled: tasksChangeBeenHandled => set({ tasksChangeBeenHandled }),
}))

export function activePathToString(path: ActivePath): string {
  return path.slice(1).join(" ")
}
