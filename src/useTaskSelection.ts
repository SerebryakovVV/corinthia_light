import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { Task, useMainStore } from "./store";
import { beginTaskNavigation, isCurrentTaskNavigation } from "./taskNavigation";

// Sidebar lists all open tasks with the same ancestry and freshest task details.
export function useTaskSelection() {
  const [selectingTaskId, setSelectingTaskId] = useState<number | null>(null)
  const [selectionError, setSelectionError] = useState<string | null>(null)
  const requestId = useRef(0)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; requestId.current += 1 }
  }, [])

  const cancelSelection = useCallback(() => {
    requestId.current += 1
    setSelectingTaskId(null)
    setSelectionError(null)
  }, [])

  const selectTask = useCallback(async (taskId: number) => {
    const request = ++requestId.current
    const navigation = beginTaskNavigation()
    const startingPath = useMainStore.getState().activePath
    setSelectingTaskId(taskId)
    setSelectionError(null)
    try {
      const [task, path] = await Promise.all([
        invoke<Task>("get_task", { id: taskId }),
        invoke<number[]>("get_task_path", { taskId })
      ])
      if (!mounted.current || request !== requestId.current || !isCurrentTaskNavigation(navigation)
        || useMainStore.getState().activePath !== startingPath) return false
      useMainStore.setState({
        activeTask: task, activePath: [null, ...path],
        sidebarTabState: "active_task", isAdding: false
      })
      return true
    } catch (error) {
      if (mounted.current && request === requestId.current) setSelectionError(String(error))
      return false
    } finally {
      if (mounted.current && request === requestId.current) setSelectingTaskId(null)
    }
  }, [])

  return { selectTask, selectingTaskId, selectionError, cancelSelection }
}
