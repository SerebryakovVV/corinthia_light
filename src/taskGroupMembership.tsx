import { invoke } from "@tauri-apps/api/core";
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

type GroupChoice = { id: number, name: string }

export default function TaskGroupMembership({ taskId }: { taskId: number }) {
  const headingId = useId()
  const contentId = `${headingId}-content`
  const [isExpanded, setIsExpanded] = useState(true)
  const [groups, setGroups] = useState<GroupChoice[]>([])
  const [groupIds, setGroupIds] = useState<number[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [version, setVersion] = useState(0)
  const saving = useRef(false)

  useEffect(() => {
    let cancelled = false
    setIsLoading(true)
    setLoadError(null)
    setSaveError(null)
    void Promise.all([
      invoke<GroupChoice[]>("get_task_groups"),
      invoke<number[]>("get_task_group_ids", { taskId })
    ]).then(([loadedGroups, loadedIds]) => {
      if (cancelled) return
      setGroups(loadedGroups)
      setGroupIds(loadedIds)
    }).catch(error => {
      if (!cancelled) setLoadError(String(error))
    }).finally(() => {
      if (!cancelled) setIsLoading(false)
    })
    return () => { cancelled = true }
  }, [taskId, version])

  const setMembership = async (groupId: number, isMember: boolean) => {
    if (saving.current) return
    saving.current = true
    setIsSaving(true)
    setSaveError(null)
    try {
      await invoke("set_task_group_membership", { taskId, groupId, isMember })
      setGroupIds(current => isMember
        ? [...current.filter(id => id !== groupId), groupId]
        : current.filter(id => id !== groupId))
    } catch (error) {
      setSaveError(String(error))
    } finally {
      saving.current = false
      setIsSaving(false)
    }
  }

  return <section className="taskGroupMembership" aria-labelledby={headingId} aria-busy={isSaving}>
    <h3 className="taskSectionHeading" id={headingId}>
      <button type="button" className="taskGroupMembershipToggle" aria-expanded={isExpanded}
        aria-controls={contentId} onClick={() => setIsExpanded(expanded => !expanded)}>
        {isExpanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
        <span>Groups</span>
      </button>
    </h3>
    <div className="taskGroupMembershipContent" id={contentId} hidden={!isExpanded}>
      {isLoading && <div className="sidebarMessage" role="status">Loading groups…</div>}
      {!isLoading && !loadError && groups.length > 0 && <div className="taskGroupChoices">
        {groups.map(group => <label key={group.id} className="taskGroupChoice">
          <input type="checkbox" checked={groupIds.includes(group.id)} disabled={isSaving}
            onChange={event => { void setMembership(group.id, event.target.checked) }} />
          <span>{group.name}</span>
        </label>)}
      </div>}
      {!isLoading && !loadError && groups.length === 0 && <div className="sidebarMessage">Create a group in Inbox &amp; groups.</div>}
    </div>
    {loadError && <div className="sidebarMessage isError" role="alert">
      {loadError}
      <button type="button" className="taskButton" onClick={() => setVersion(value => value + 1)}>Retry</button>
    </div>}
    {saveError && <div className="sidebarMessage isError" role="alert">{saveError}</div>}
  </section>
}
