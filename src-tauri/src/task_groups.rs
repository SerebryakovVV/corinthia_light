use crate::db::{insert_task, task_from_row, DbConnection, Task};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnsortedTask {
    pub id: i64,
    pub name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskGroup {
    pub id: i64,
    pub name: String,
    pub is_collapsed: bool,
    pub tasks: Vec<Task>,
}

pub(crate) fn create_tables(connection: &Connection) -> Result<(), String> {
    connection
        .execute_batch(
            "CREATE TABLE IF NOT EXISTS unsorted_tasks (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             name TEXT NOT NULL CHECK(length(trim(name)) > 0)
         );
         CREATE TABLE IF NOT EXISTS task_groups (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             name TEXT NOT NULL CHECK(length(trim(name)) > 0),
             name_key TEXT NOT NULL UNIQUE,
             is_collapsed INTEGER NOT NULL DEFAULT 0 CHECK(is_collapsed IN (0, 1)),
             position INTEGER NOT NULL DEFAULT 0
         );
         CREATE TABLE IF NOT EXISTS task_group_memberships (
             group_id INTEGER NOT NULL REFERENCES task_groups(id) ON DELETE CASCADE,
             task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
             position INTEGER NOT NULL DEFAULT 0,
             PRIMARY KEY (group_id, task_id)
         );
         CREATE INDEX IF NOT EXISTS idx_task_group_memberships_task
             ON task_group_memberships(task_id);",
        )
        .map_err(|e| e.to_string())
}

fn required_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("A name is required".to_string());
    }
    Ok(name)
}

fn require_changed(changed: usize, message: &str) -> Result<(), String> {
    if changed == 0 {
        return Err(message.to_string());
    }
    Ok(())
}

fn unsorted_tasks(connection: &Connection) -> Result<Vec<UnsortedTask>, String> {
    let mut statement = connection
        .prepare("SELECT id, name FROM unsorted_tasks ORDER BY id")
        .map_err(|e| e.to_string())?;
    let entries = statement
        .query_map([], |row| {
            Ok(UnsortedTask {
                id: row.get(0)?,
                name: row.get(1)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    Ok(entries)
}

#[tauri::command]
pub fn get_unsorted_tasks(db: tauri::State<DbConnection>) -> Result<Vec<UnsortedTask>, String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    unsorted_tasks(&connection)
}

fn insert_unsorted_tasks(
    connection: &mut Connection,
    names: &[String],
) -> Result<Vec<UnsortedTask>, String> {
    let names: Vec<_> = names
        .iter()
        .map(|name| name.trim())
        .filter(|name| !name.is_empty())
        .collect();
    if names.is_empty() {
        return Err("Enter at least one task name".to_string());
    }
    let tx = connection.transaction().map_err(|e| e.to_string())?;
    let mut entries = Vec::with_capacity(names.len());
    for name in names {
        tx.execute("INSERT INTO unsorted_tasks(name) VALUES (?1)", [name])
            .map_err(|e| e.to_string())?;
        entries.push(UnsortedTask {
            id: tx.last_insert_rowid(),
            name: name.to_string(),
        });
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(entries)
}

#[tauri::command]
pub fn add_unsorted_tasks(
    db: tauri::State<DbConnection>,
    names: Vec<String>,
) -> Result<Vec<UnsortedTask>, String> {
    let mut connection = db.0.lock().map_err(|e| e.to_string())?;
    insert_unsorted_tasks(&mut connection, &names)
}

fn update_unsorted_name(connection: &Connection, id: i64, name: &str) -> Result<(), String> {
    let name = required_name(name)?;
    let changed = connection
        .execute(
            "UPDATE unsorted_tasks SET name = ?1 WHERE id = ?2",
            params![name, id],
        )
        .map_err(|e| e.to_string())?;
    require_changed(changed, "Unsorted task no longer exists")
}

#[tauri::command]
pub fn rename_unsorted_task(
    db: tauri::State<DbConnection>,
    id: i64,
    name: String,
) -> Result<(), String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    update_unsorted_name(&connection, id, &name)
}

fn remove_unsorted_task(connection: &Connection, id: i64) -> Result<(), String> {
    let changed = connection
        .execute("DELETE FROM unsorted_tasks WHERE id = ?1", [id])
        .map_err(|e| e.to_string())?;
    require_changed(changed, "Unsorted task no longer exists")
}

#[tauri::command]
pub fn delete_unsorted_task(db: tauri::State<DbConnection>, id: i64) -> Result<(), String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    remove_unsorted_task(&connection, id)
}

fn file_unsorted_in_connection(
    connection: &mut Connection,
    id: i64,
    parent_id: i64,
) -> Result<Task, String> {
    let tx = connection.transaction().map_err(|e| e.to_string())?;
    let name: String = tx
        .query_row(
            "SELECT name FROM unsorted_tasks WHERE id = ?1",
            [id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Unsorted task no longer exists".to_string())?;
    let task = insert_task(&tx, &name, Some(parent_id))?;
    remove_unsorted_task(&tx, id)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(task)
}

#[tauri::command]
pub fn file_unsorted_task(
    db: tauri::State<DbConnection>,
    id: i64,
    parent_id: i64,
) -> Result<Task, String> {
    let mut connection = db.0.lock().map_err(|e| e.to_string())?;
    file_unsorted_in_connection(&mut connection, id, parent_id)
}

fn task_groups(connection: &Connection) -> Result<Vec<TaskGroup>, String> {
    let mut statement = connection
        .prepare("SELECT id, name, is_collapsed FROM task_groups ORDER BY position, id")
        .map_err(|e| e.to_string())?;
    let mut groups = statement
        .query_map([], |row| {
            Ok(TaskGroup {
                id: row.get(0)?,
                name: row.get(1)?,
                is_collapsed: row.get(2)?,
                tasks: Vec::new(),
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    let mut task_statement = connection
        .prepare(
            "SELECT t.id, t.name, t.parent_id, t.position,
                EXISTS(SELECT 1 FROM tasks child WHERE child.parent_id = t.id)
         FROM task_group_memberships membership JOIN tasks t ON t.id = membership.task_id
         WHERE membership.group_id = ?1 ORDER BY membership.position, t.id",
        )
        .map_err(|e| e.to_string())?;
    for group in &mut groups {
        group.tasks = task_statement
            .query_map([group.id], task_from_row)
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?;
    }
    Ok(groups)
}

#[tauri::command]
pub fn get_task_groups(db: tauri::State<DbConnection>) -> Result<Vec<TaskGroup>, String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    task_groups(&connection)
}

fn task_group_name_error(error: rusqlite::Error) -> String {
    match error {
        rusqlite::Error::SqliteFailure(code, _)
            if code.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE =>
        {
            "A group with that name already exists".to_string()
        }
        _ => error.to_string(),
    }
}

fn insert_task_group(connection: &Connection, name: &str) -> Result<TaskGroup, String> {
    let name = required_name(name)?;
    connection
        .execute(
            "INSERT INTO task_groups(name, name_key, position)
             SELECT ?1, ?2, COALESCE(MAX(position) + 1, 0) FROM task_groups",
            params![name, name.to_lowercase()],
        )
        .map_err(task_group_name_error)?;
    Ok(TaskGroup {
        id: connection.last_insert_rowid(),
        name: name.to_string(),
        is_collapsed: false,
        tasks: Vec::new(),
    })
}

#[tauri::command]
pub fn create_task_group(
    db: tauri::State<DbConnection>,
    name: String,
) -> Result<TaskGroup, String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    insert_task_group(&connection, &name)
}

fn update_task_group_name(
    connection: &Connection,
    group_id: i64,
    name: &str,
) -> Result<(), String> {
    let name = required_name(name)?;
    let changed = connection
        .execute(
            "UPDATE task_groups SET name = ?1, name_key = ?2 WHERE id = ?3",
            params![name, name.to_lowercase(), group_id],
        )
        .map_err(task_group_name_error)?;
    require_changed(changed, "Group no longer exists")
}

#[tauri::command]
pub fn rename_task_group(
    db: tauri::State<DbConnection>,
    group_id: i64,
    name: String,
) -> Result<(), String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    update_task_group_name(&connection, group_id, &name)
}

fn remove_task_group(connection: &Connection, group_id: i64) -> Result<(), String> {
    let changed = connection
        .execute("DELETE FROM task_groups WHERE id = ?1", [group_id])
        .map_err(|e| e.to_string())?;
    require_changed(changed, "Group no longer exists")
}

#[tauri::command]
pub fn delete_task_group(db: tauri::State<DbConnection>, group_id: i64) -> Result<(), String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    remove_task_group(&connection, group_id)
}

fn update_collapsed(
    connection: &Connection,
    group_id: i64,
    is_collapsed: bool,
) -> Result<(), String> {
    let changed = connection
        .execute(
            "UPDATE task_groups SET is_collapsed = ?1 WHERE id = ?2",
            params![is_collapsed, group_id],
        )
        .map_err(|e| e.to_string())?;
    require_changed(changed, "Group no longer exists")
}

#[tauri::command]
pub fn set_task_group_collapsed(
    db: tauri::State<DbConnection>,
    group_id: i64,
    is_collapsed: bool,
) -> Result<(), String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    update_collapsed(&connection, group_id, is_collapsed)
}

fn require_existing(
    connection: &Connection,
    table: &str,
    id: i64,
    message: &str,
) -> Result<(), String> {
    // The table name is chosen only by the helpers below, never from input.
    let exists: bool = connection
        .query_row(
            &format!("SELECT EXISTS(SELECT 1 FROM {table} WHERE id = ?1)"),
            [id],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if !exists {
        return Err(message.to_string());
    }
    Ok(())
}

fn task_group_ids(connection: &Connection, task_id: i64) -> Result<Vec<i64>, String> {
    require_existing(connection, "tasks", task_id, "Task no longer exists")?;
    let mut statement = connection
        .prepare("SELECT group_id FROM task_group_memberships WHERE task_id = ?1 ORDER BY group_id")
        .map_err(|e| e.to_string())?;
    let ids = statement
        .query_map([task_id], |row| row.get(0))
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    Ok(ids)
}

#[tauri::command]
pub fn get_task_group_ids(
    db: tauri::State<DbConnection>,
    task_id: i64,
) -> Result<Vec<i64>, String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    task_group_ids(&connection, task_id)
}

fn update_membership(
    connection: &Connection,
    task_id: i64,
    group_id: i64,
    is_member: bool,
) -> Result<(), String> {
    require_existing(connection, "tasks", task_id, "Task no longer exists")?;
    require_existing(
        connection,
        "task_groups",
        group_id,
        "Group no longer exists",
    )?;
    if is_member {
        connection
            .execute(
                "INSERT INTO task_group_memberships(group_id, task_id, position)
             SELECT ?1, ?2, COALESCE(MAX(position) + 1, 0) FROM task_group_memberships WHERE group_id = ?1
             ON CONFLICT(group_id, task_id) DO NOTHING",
                params![group_id, task_id],
            )
            .map_err(|e| e.to_string())?;
    } else {
        connection
            .execute(
                "DELETE FROM task_group_memberships WHERE group_id = ?1 AND task_id = ?2",
                params![group_id, task_id],
            )
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn set_task_group_membership(
    db: tauri::State<DbConnection>,
    task_id: i64,
    group_id: i64,
    is_member: bool,
) -> Result<(), String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    update_membership(&connection, task_id, group_id, is_member)
}

// Exact-list validation prevents stale clients from dropping memberships or
// silently omitting groups created while a reorder was in flight.
fn require_same_ids(current: &[i64], requested: &[i64]) -> Result<(), String> {
    let existing: std::collections::HashSet<_> = current.iter().collect();
    let next: std::collections::HashSet<_> = requested.iter().collect();
    if requested.len() != current.len() || next.len() != requested.len() || existing != next {
        return Err("The list changed. Refresh it and try again.".into());
    }
    Ok(())
}

fn reorder_groups(connection: &mut Connection, group_ids: &[i64]) -> Result<(), String> {
    let tx = connection.transaction().map_err(|e| e.to_string())?;
    let current = {
        let mut statement = tx
            .prepare("SELECT id FROM task_groups")
            .map_err(|e| e.to_string())?;
        let ids = statement
            .query_map([], |row| row.get(0))
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<Vec<i64>>>()
            .map_err(|e| e.to_string())?;
        ids
    };
    require_same_ids(&current, group_ids)?;
    for (position, id) in group_ids.iter().enumerate() {
        tx.execute(
            "UPDATE task_groups SET position = ?1 WHERE id = ?2",
            params![position as i64, id],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reorder_task_groups(
    db: tauri::State<DbConnection>,
    group_ids: Vec<i64>,
) -> Result<(), String> {
    let mut connection = db.0.lock().map_err(|e| e.to_string())?;
    reorder_groups(&mut connection, &group_ids)
}

fn reorder_members(
    connection: &mut Connection,
    group_id: i64,
    task_ids: &[i64],
) -> Result<(), String> {
    let tx = connection.transaction().map_err(|e| e.to_string())?;
    require_existing(&tx, "task_groups", group_id, "Group no longer exists")?;
    let current = {
        let mut statement = tx
            .prepare("SELECT task_id FROM task_group_memberships WHERE group_id = ?1")
            .map_err(|e| e.to_string())?;
        let ids = statement
            .query_map([group_id], |row| row.get(0))
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<Vec<i64>>>()
            .map_err(|e| e.to_string())?;
        ids
    };
    require_same_ids(&current, task_ids)?;
    for (position, id) in task_ids.iter().enumerate() {
        tx.execute(
            "UPDATE task_group_memberships SET position = ?1 WHERE group_id = ?2 AND task_id = ?3",
            params![position as i64, group_id, id],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reorder_group_tasks(
    db: tauri::State<DbConnection>,
    group_id: i64,
    task_ids: Vec<i64>,
) -> Result<(), String> {
    let mut connection = db.0.lock().map_err(|e| e.to_string())?;
    reorder_members(&mut connection, group_id, &task_ids)
}

#[cfg(test)]
mod tests;
