import ActiveTaskScreen from "./activeTaskScreen";
import AddTaskScreen from "./addTaskScreen";
import SearchScreen from "./searchScreen";
import GroupsScreen from "./groupsScreen";
import SidebarPathsBlock from "./sidebarPathsBlock";
import SidebarTabs from "./sidebarTabs";
import { useMainStore } from "./store";
import { useLayoutEffect, useRef } from "react";
import "./savedPaths.css";
import { TaskSaveNotice } from "./taskTextDrafts";



const sidebarScreens = {
  active_task: <ActiveTaskScreen/>,
  groups: <GroupsScreen/>,
  search: <SearchScreen/>
}


export default function Sidebar() {
  const sidebarRef = useRef<HTMLDivElement>(null)
  const sidebarTabState = useMainStore(state => state.sidebarTabState)
  const isAdding = useMainStore(state => state.isAdding)
  const newTaskParentId = useMainStore(state => state.newTaskParentId)
  const activeTaskId = useMainStore(state => state.activeTask?.id)
  const displayedTaskId = sidebarTabState === "active_task" ? activeTaskId : null

  useLayoutEffect(() => {
    if (sidebarRef.current) sidebarRef.current.scrollTop = 0
  }, [sidebarTabState, isAdding, displayedTaskId])
  
  return(
    <div id="sidebar">
      {!isAdding && <SidebarTabs/>}
      <div className="sidebarScroll" ref={sidebarRef}>
        <div className="sidebarContent">
          <TaskSaveNotice />
          {isAdding ? <AddTaskScreen key={newTaskParentId ?? "root"}/> : sidebarScreens[sidebarTabState]}
        </div>
      </div>
      <SidebarPathsBlock/>
    </div>
  )
}
