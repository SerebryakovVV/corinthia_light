import { useMainStore } from "./store"
import { Plus } from 'lucide-react';


export default function ColumnAddTaskButton({columnIndex}: {columnIndex: number}) {
  const setIsAdding = useMainStore(state => state.setIsAdding)
  const setNewTaskParentId = useMainStore(state => state.setNewTaskParentId)
  const setNewTaskParentName = useMainStore(state => state.setNewTaskParentName)
  const activePath = useMainStore(state => state.activePath)


  const tasks = useMainStore(state => state.tasks)


  const handleClick = () => {

    let parentId: null | number = null;
    let parentName = "Root";
    if (columnIndex !== 0) {
      parentId = activePath[columnIndex];
      parentName = tasks[columnIndex-1].filter((task)=>task.id === parentId)[0].name
    }

    setIsAdding(true);
    setNewTaskParentId(parentId);   // i need name too, so first we check if the parent is root, then if not, we get id, and check previous column for item with that id, use tasks main array
    setNewTaskParentName(parentName);
  }

  return(
    <button
      type="button"
      className="columnAddTaskButton"
      aria-label="Add task to this column"
      title="Add task"
      onClick={() => handleClick()}>
      <Plus size={16} strokeWidth={1.75} aria-hidden="true"/>
    </button>
  )
}


