
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { Search } from "lucide-react";

import { Task } from "./store";
import { useTaskSelection } from "./useTaskSelection";
import { taskPreview } from "./taskPreview";

export default function SearchScreen() {
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<Task[]>([])
  const [error, setError] = useState<string | null>(null)
  const [isSearching, setIsSearching] = useState(false)
  const { selectTask, selectingTaskId, selectionError, cancelSelection } = useTaskSelection()

  useEffect(() => {
    let cancelled = false
    cancelSelection()
    setResults([])
    setError(null)
    setIsSearching(Boolean(query.trim()))
    if (!query.trim()) return;

    const loadResults = async () => {
      try {
        const tasks = await invoke<Task[]>("search_tasks", { query })
        if (!cancelled) setResults(tasks)
      } catch (e) {
        if (!cancelled) setError(String(e))
      } finally {
        if (!cancelled) setIsSearching(false)
      }
    }

    const timer = setTimeout(() => { void loadResults() }, 150)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [query, cancelSelection])

  return(
    <div id="searchScreen">
      <div className="searchField">
        <Search size={16} strokeWidth={1.5} aria-hidden="true" />
        <input
          type="search"
          autoFocus
          aria-label="Search tasks"
          placeholder="Search tasks..."
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
      </div>
      {error && <div className="sidebarMessage isError" role="alert">{error}</div>}
      {selectionError && <div className="sidebarMessage isError" role="alert">{selectionError}</div>}
      {!error && (
        <div className="sidebarMessage" role="status">
          {!query.trim() ? "Search task text."
            : isSearching ? "Searching..."
            : results.length === 0 ? "No tasks found." : null}
        </div>
      )}
      <ul className="searchResults" aria-label="Matching tasks">
        {results.map(task => (
          <li key={task.id}>
            <button type="button" className="searchResult" title={task.name}
              disabled={selectingTaskId === task.id} aria-busy={selectingTaskId === task.id}
              onClick={() => { void selectTask(task.id) }}>
              <span className="taskListPreview">{taskPreview(task.name)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
