import { invoke } from "@tauri-apps/api/core"
import { useCallback, useEffect, useRef, useState } from "react"
import type { CSSProperties } from "react"
import { Shuffle } from "lucide-react"
import { activePathToString, DbPath, Task, useMainStore } from "./store"
import { isCurrentSavedPath, MAX_SAVED_PATHS, savedPathColors, savedPathEndpoint, savedPathShortcut } from "./savedPaths"
import { beginTaskNavigation, isCurrentTaskNavigation } from "./taskNavigation"

function taskIsBeingMoved() {
  return ["isDraggingTask", "isMovingTask", "isSelectingTasks", "isDeletingTasks"]
    .some(name => document.body.classList.contains(name))
}

function editableTarget(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || Boolean(target.closest("input, textarea, select")))
}

export default function SidebarPathsBlock() {
  const savedPaths = useMainStore(state => state.savedPaths)
  const activePath = useMainStore(state => state.activePath)
  const [isLoading, setIsLoading] = useState(true)
  const [isWorking, setIsWorking] = useState(false)
  const [isOpeningRandomTask, setIsOpeningRandomTask] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const mounted = useRef(false)
  const loaded = useRef(false)
  const mutationInProgress = useRef(false)
  const randomTaskInProgress = useRef(false)
  const navigationRequest = useRef(0)
  const loadRequest = useRef(0)

  const loadPaths = useCallback(async () => {
    const request = ++loadRequest.current
    setIsLoading(true)
    setError(null)
    try {
      const paths = await invoke<DbPath[]>("get_paths")
      if (!mounted.current || request !== loadRequest.current) return
      useMainStore.getState().setSavedPaths(paths)
      loaded.current = true
    } catch (error) {
      if (mounted.current && request === loadRequest.current) setError(String(error))
    } finally {
      if (mounted.current && request === loadRequest.current) setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    void loadPaths()
    return () => {
      mounted.current = false
      loadRequest.current += 1
      navigationRequest.current += 1
    }
  }, [loadPaths])

  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(null), 5000)
    return () => window.clearTimeout(timeout)
  }, [notice])

  const changeSavedPaths = useCallback(async (action: "save" | "delete") => {
    if (!loaded.current || mutationInProgress.current || taskIsBeingMoved()) return
    const state = useMainStore.getState()
    const existing = state.savedPaths.find(path => isCurrentSavedPath(path, state.activePath))
    setNotice(null)
    setError(null)
    if (action === "save" && existing) { setNotice("This path is already saved."); return }
    if (action === "delete" && !existing) return
    if (action === "save" && state.savedPaths.length >= MAX_SAVED_PATHS) {
      setNotice("All 10 slots are saved. Open a saved path and press Ctrl+D to free a slot.")
      return
    }

    mutationInProgress.current = true
    navigationRequest.current += 1
    setIsWorking(true)
    try {
      if (action === "save") {
        await invoke("add_path", { value: activePathToString(state.activePath) })
      } else {
        await invoke("delete_path", { pathId: existing!.id })
      }
      const paths = await invoke<DbPath[]>("get_paths")
      if (!mounted.current) return
      useMainStore.getState().setSavedPaths(paths)
      setNotice(action === "save" ? "Path saved." : "Path removed.")
    } catch (error) {
      if (mounted.current) setError(String(error))
    } finally {
      mutationInProgress.current = false
      if (mounted.current) setIsWorking(false)
    }
  }, [])

  const openPath = useCallback(async (path: DbPath) => {
    if (!loaded.current || mutationInProgress.current || taskIsBeingMoved()) return
    const request = ++navigationRequest.current
    const globalRequest = beginTaskNavigation()
    const initialState = useMainStore.getState()
    const taskId = savedPathEndpoint(path)
    setError(null)
    setNotice(null)
    try {
      const [task, ancestry] = taskId === null
        ? [null, []] as const
        : await Promise.all([
          invoke<Task>("get_task", { id: taskId }),
          invoke<number[]>("get_task_path", { taskId })
        ])
      const state = useMainStore.getState()
      if (!mounted.current || request !== navigationRequest.current || !isCurrentTaskNavigation(globalRequest) || taskIsBeingMoved() ||
        state.activePath !== initialState.activePath || state.activeTask?.id !== initialState.activeTask?.id) return
      useMainStore.setState({
        activeTask: task,
        activePath: [null, ...ancestry],
        sidebarTabState: "active_task",
        isAdding: false
      })
    } catch (error) {
      if (!mounted.current || request !== navigationRequest.current || !isCurrentTaskNavigation(globalRequest)) return
      setError(`Could not open the saved path: ${String(error)}`)
      // Refresh also removes bookmarks whose terminal task was deleted.
      try {
        const paths = await invoke<DbPath[]>("get_paths")
        if (mounted.current && request === navigationRequest.current) useMainStore.getState().setSavedPaths(paths)
      } catch { /* Keep the original navigation error visible. */ }
    }
  }, [])

  const openRandomTask = useCallback(async () => {
    if (randomTaskInProgress.current || mutationInProgress.current || taskIsBeingMoved()) return
    randomTaskInProgress.current = true
    setIsOpeningRandomTask(true)
    const request = ++navigationRequest.current
    const globalRequest = beginTaskNavigation()
    const initialState = useMainStore.getState()
    const isCurrent = () => {
      const state = useMainStore.getState()
      return mounted.current && request === navigationRequest.current && isCurrentTaskNavigation(globalRequest)
        && !taskIsBeingMoved() && state.activePath === initialState.activePath
        && state.activeTask?.id === initialState.activeTask?.id
    }
    setError(null)
    setNotice(null)
    try {
      const task = await invoke<Task | null>("get_random_task")
      if (!isCurrent()) return
      if (!task) { setNotice("No tasks to open yet."); return }
      const ancestry = await invoke<number[]>("get_task_path", { taskId: task.id })
      if (!isCurrent()) return
      useMainStore.setState({
        activeTask: task,
        activePath: [null, ...ancestry],
        sidebarTabState: "active_task",
        isAdding: false
      })
    } catch (error) {
      if (isCurrent()) setError(`Could not open a random task: ${String(error)}`)
    } finally {
      randomTaskInProgress.current = false
      if (mounted.current) setIsOpeningRandomTask(false)
    }
  }, [])

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || editableTarget(event.target)) return
      const shortcut = savedPathShortcut(event)
      if (!shortcut) return
      event.preventDefault()
      if (event.repeat || taskIsBeingMoved()) return
      if (shortcut.action === "open") {
        const path = useMainStore.getState().savedPaths[shortcut.index]
        if (path) void openPath(path)
      } else {
        void changeSavedPaths(shortcut.action)
      }
    }
    window.addEventListener("keydown", handleShortcut)
    return () => window.removeEventListener("keydown", handleShortcut)
  }, [changeSavedPaths, openPath])

  return (
    <div id="pathsBar" aria-label="Saved paths and task navigation" aria-busy={isLoading || isWorking || isOpeningRandomTask}>
      <div className="sidebarPathsRow">
        <div className="savedPathCircles">
          {savedPaths.slice(0, MAX_SAVED_PATHS).map((path, index) => {
            const shortcut = index === 9 ? 0 : index + 1
            const current = isCurrentSavedPath(path, activePath)
            return (
              <button
                key={path.id}
                type="button"
                className="savedPathCircle"
                style={{ "--path-color": savedPathColors[index] } as CSSProperties}
                title={`Saved path ${index + 1} · Ctrl+${shortcut}${current ? " · Ctrl+D to remove" : ""}`}
                aria-label={`Open saved path ${index + 1}, Ctrl+${shortcut}`}
                aria-current={current ? "true" : undefined}
                disabled={isLoading || isWorking}
                onClick={() => void openPath(path)}>
                <span aria-hidden="true" />
              </button>
            )
          })}
        </div>
        <button
          type="button"
          className="randomTaskButton"
          title="Open a random task"
          aria-label="Open a random task"
          aria-busy={isOpeningRandomTask}
          disabled={isWorking || isOpeningRandomTask}
          onClick={() => void openRandomTask()}>
          <Shuffle size={16} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>
      <div role="status">
        {isLoading && <p className="savedPathNote">Loading saved paths…</p>}
        {!isLoading && !error && savedPaths.length === 0 && <p className="savedPathNote">No saved paths · Ctrl+S to save</p>}
        {notice && <p className="savedPathNote">{notice}</p>}
        {error && <p className="savedPathNote isError">{error} {!loaded.current && <button className="savedPathRetry" onClick={() => void loadPaths()}>Retry</button>}</p>}
      </div>
    </div>
  )
}
