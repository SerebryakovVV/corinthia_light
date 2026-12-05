import { useMainStore } from "./store"
import { Search, ScrollText, Layers } from 'lucide-react';

const tabs = [
  { value: "active_task", label: "Active task", Icon: ScrollText },
  { value: "groups", label: "Inbox & groups", Icon: Layers },
  { value: "search", label: "Search", Icon: Search }
] as const

export default function SidebarTabs() {
  const sidebarTabState = useMainStore(state => state.sidebarTabState)
  const setSidebarTabState = useMainStore(state => state.setSidebarTabState)
  
  return(
    <nav id="sidebarTabs" aria-label="Sidebar views">
      {tabs.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          className="sidebarTab"
          title={label}
          aria-label={label}
          aria-pressed={sidebarTabState === value}
          onClick={() => setSidebarTabState(value)}>
          <Icon size={18} strokeWidth={1.5} aria-hidden="true"/>
        </button>
      ))}
    </nav>
  )
}


