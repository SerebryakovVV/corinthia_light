# Corinthia Light

A focused version of Corinthia with nested task columns, inbox, groups, search and saved paths. White interface with black and gray accents and colored saved-path dots.

Tasks have one text value that can include long paragraphs and newlines. The active task panel contains a borderless text editor, group checkboxes and delete action. Columns, groups and search show a single-line preview of each task. Mindmaps, books, deadlines, schedules, timers, task descriptions and task completion have been removed from the UI, application state, native commands and database schema.

## Run

Open `Corinthia Light.exe` in this folder to use the Windows release build with your real database in Local AppData. To run development from source with the separate mock database:

```powershell
npm install
npm run tauri dev
```

Build a standalone Windows executable:

```powershell
npm run tauri build -- --no-bundle
```

The newly built executable is `src-tauri/target/release/corinthia-light.exe`; copy it over `Corinthia Light.exe` to refresh the convenient root copy.

## Data

Release builds use `%LOCALAPPDATA%\Corinthia Light\db.db`, alongside the executable in the default Windows installation. The project copy of the executable uses the same database. The app creates the folder and an empty database if needed. A missing, empty or relative `LOCALAPPDATA` produces an explicit startup error.

Development builds (`npm run tauri dev`) continue using `db.db` in this project's root, independent of the launch directory. They create mock tasks, groups, inbox entries and three saved paths only when the task table does not exist. Clearing development data does not restore it.

Migration from the original Corinthia database is an explicit one-time operation, never an automatic reimport on launch. It preserves task IDs, hierarchy, ordering, saved paths, inbox entries and groups supported by Light. A nonempty task description is combined with its task name using a blank line, preserving the description's exact text. Creation times, deadlines, completion flags and data for removed features (books, repeating tasks, schedules, timers and history) are omitted. The original Corinthia database remains unchanged.

The import script reads the original database through a consistent SQLite snapshot and uses the development database only as a schema template. It validates every imported record before publishing the destination and refuses to overwrite an existing database:

```powershell
python scripts/migrate_corinthia.py --source "$env:LOCALAPPDATA\corinthia\db.db" --target "$env:LOCALAPPDATA\Corinthia Light\db.db"
```

SQLite may also create `db.db-wal` and `db.db-shm` alongside the database while the app is open. Close the app before making a simple database file backup.

## Controls

- Click tasks to open nested columns. Hover over a column to reveal its add button.
- Drag tasks to reorder, move between columns, or nest them under another task. Hover while dragging to open a branch.
- Ctrl/Cmd-click or Shift-click for multiple selection; drag selected tasks together. Right-click for deletion.
- Scroll the mouse wheel to move across columns; Ctrl+wheel scrolls the column under the pointer.
- Enter inserts a newline in task text. Ctrl+Enter or leaving the field saves. Escape cancels the current edit.
- In Inbox & groups, drag the grip handles to reorder groups or their tasks. Focus a grip and use Up/Down for keyboard reordering. Each group keeps its own task order.
- Inbox capture keeps the original quick-entry behavior: one task per line, saved when the field loses focus.
- Ctrl+S saves the current path; Ctrl+D removes it; Ctrl+1 through Ctrl+0 open the ten saved slots. Shortcuts are suspended while typing.
- Click the shuffle icon to the right of the saved-path dots to open a random task.

## Checks

```powershell
npm run build
npm test
cargo test --manifest-path src-tauri/Cargo.toml
```

Vite uses port 1422 so it can run alongside the original app.
