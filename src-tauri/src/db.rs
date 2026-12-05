use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;
use std::{collections::HashSet, sync::Mutex};

pub struct DbConnection(pub Mutex<Connection>);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: i64,
    pub name: String,
    pub parent_id: Option<i64>,
    pub position: i64,
    pub has_children: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Path {
    pub id: i64,
    pub value: Vec<i64>,
}

pub(crate) fn task_from_row(row: &Row<'_>) -> rusqlite::Result<Task> {
    Ok(Task {
        id: row.get(0)?,
        name: row.get(1)?,
        parent_id: row.get(2)?,
        position: row.get(3)?,
        has_children: row.get(4)?,
    })
}

const TASK_SELECT: &str = "SELECT t.id, t.name, t.parent_id, t.position,
    EXISTS(SELECT 1 FROM tasks child WHERE child.parent_id = t.id) FROM tasks t";

pub(crate) fn task_path(connection: &Connection, task_id: i64) -> Result<Vec<i64>, String> {
    let mut path = Vec::new();
    let mut visited = HashSet::new();
    let mut current = Some(task_id);
    while let Some(id) = current {
        if !visited.insert(id) {
            return Err("Task hierarchy contains a cycle".into());
        }
        current = connection
            .query_row("SELECT parent_id FROM tasks WHERE id = ?1", [id], |row| {
                row.get(0)
            })
            .map_err(|e| e.to_string())?;
        path.push(id);
    }
    path.reverse();
    Ok(path)
}

#[tauri::command]
pub fn get_task_path(db: tauri::State<DbConnection>, task_id: i64) -> Result<Vec<i64>, String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    task_path(&connection, task_id)
}

#[tauri::command]
pub fn move_task(
    db: tauri::State<DbConnection>,
    task_id: i64,
    new_parent_id: Option<i64>,
    old_parent_id: Option<i64>,
    new_position: i64,
    old_position: i64,
) -> Result<(), String> {
    let mut connection = db.0.lock().map_err(|e| e.to_string())?;
    move_task_in_connection(
        &mut connection,
        task_id,
        new_parent_id,
        old_parent_id,
        new_position,
        old_position,
    )
}

fn move_task_in_connection(
    connection: &mut rusqlite::Connection,
    task_id: i64,
    new_parent_id: Option<i64>,
    old_parent_id: Option<i64>,
    new_position: i64,
    old_position: i64,
) -> Result<(), String> {
    let tx = connection.transaction().map_err(|e| e.to_string())?;
    let (current_parent_id, current_position): (Option<i64>, i64) = tx
        .query_row(
            "select parent_id, position from tasks where id = ?1",
            [task_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| e.to_string())?;
    if current_parent_id != old_parent_id || current_position != old_position {
        return Err("The task moved already. Refresh the column and try again".to_string());
    }
    if let Some(parent_id) = new_parent_id {
        // Walking the destination's ancestors also rejects moving under one's own descendants.
        let parent_path = task_path(&tx, parent_id)?;
        if parent_path.contains(&task_id) {
            return Err("A task cannot be moved into itself or one of its descendants".to_string());
        }
    }
    let destination_count: i64 = tx
        .query_row(
            "select count(*) from tasks where parent_id is ?1",
            [new_parent_id],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    let maximum_position = destination_count - i64::from(old_parent_id == new_parent_id);
    if new_position < 0 || new_position > maximum_position {
        return Err("The destination position is outside the column".to_string());
    }
    if old_parent_id == new_parent_id {
        if new_position > old_position {
            tx.execute(
                "update tasks 
                 set position = position - 1 
                 where parent_id is ?1 and position > ?2 and position <= ?3",
                rusqlite::params![old_parent_id, old_position, new_position],
            )
            .map_err(|e| e.to_string())?;
        } else {
            tx.execute(
                "update tasks 
                 set position = position + 1 
                 where parent_id is ?1 and position < ?2 and position >= ?3",
                rusqlite::params![old_parent_id, old_position, new_position],
            )
            .map_err(|e| e.to_string())?;
        }
    } else {
        tx.execute(
            "update tasks
             set position = position - 1
             where parent_id is ?1 and position > ?2",
            rusqlite::params![old_parent_id, old_position],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "update tasks
             set position = position + 1
             where parent_id is ?1 and position >= ?2",
            rusqlite::params![new_parent_id, new_position],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.execute(
        "update tasks 
         set parent_id = ?1, position = ?2 
         where id = ?3",
        rusqlite::params![new_parent_id, new_position, task_id],
    )
    .map_err(|e| e.to_string())?;
    refresh_paths(&tx)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn move_tasks(
    db: tauri::State<DbConnection>,
    task_ids: Vec<i64>,
    new_parent_id: Option<i64>,
    new_position: i64,
) -> Result<(), String> {
    let mut connection = db.0.lock().map_err(|e| e.to_string())?;
    move_tasks_in_connection(&mut connection, &task_ids, new_parent_id, new_position)
}

fn sibling_task_ids(
    connection: &rusqlite::Connection,
    parent_id: Option<i64>,
) -> Result<Vec<i64>, String> {
    let mut statement = connection
        .prepare("select id from tasks where parent_id is ?1 order by position, id")
        .map_err(|e| e.to_string())?;
    let task_ids = statement
        .query_map([parent_id], |row| row.get(0))
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<i64>>>()
        .map_err(|e| e.to_string())?;
    Ok(task_ids)
}

fn selected_sibling_tasks(
    connection: &rusqlite::Connection,
    task_ids: &[i64],
) -> Result<(Option<i64>, Vec<i64>), String> {
    let first_id = task_ids
        .first()
        .ok_or_else(|| "Select at least one task".to_string())?;
    let selected: std::collections::HashSet<_> = task_ids.iter().copied().collect();
    if selected.len() != task_ids.len() {
        return Err("Selected task IDs must be unique".to_string());
    }
    let parent_id: Option<i64> = connection
        .query_row(
            "select parent_id from tasks where id = ?1",
            [first_id],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    for task_id in task_ids.iter().skip(1) {
        let current_parent_id: Option<i64> = connection
            .query_row(
                "select parent_id from tasks where id = ?1",
                [task_id],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        if current_parent_id != parent_id {
            return Err("Selected tasks must belong to the same column".to_string());
        }
    }
    // The database's current sibling order wins over the order of IDs sent by the client.
    let ordered_ids = sibling_task_ids(connection, parent_id)?
        .into_iter()
        .filter(|task_id| selected.contains(task_id))
        .collect();
    Ok((parent_id, ordered_ids))
}

fn write_sibling_order(
    connection: &rusqlite::Connection,
    parent_id: Option<i64>,
    task_ids: &[i64],
) -> Result<(), String> {
    for (position, task_id) in task_ids.iter().enumerate() {
        connection
            .execute(
                "update tasks set parent_id = ?1, position = ?2 where id = ?3",
                rusqlite::params![parent_id, position as i64, task_id],
            )
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn move_tasks_in_connection(
    connection: &mut rusqlite::Connection,
    task_ids: &[i64],
    new_parent_id: Option<i64>,
    new_position: i64,
) -> Result<(), String> {
    let tx = connection.transaction().map_err(|e| e.to_string())?;
    let (old_parent_id, ordered_ids) = selected_sibling_tasks(&tx, task_ids)?;
    let selected: std::collections::HashSet<_> = ordered_ids.iter().copied().collect();
    if let Some(parent_id) = new_parent_id {
        let parent_path = task_path(&tx, parent_id)?;
        if parent_path.iter().any(|task_id| selected.contains(task_id)) {
            return Err("Tasks cannot be moved into themselves or their descendants".to_string());
        }
    }
    let remaining_source: Vec<_> = sibling_task_ids(&tx, old_parent_id)?
        .into_iter()
        .filter(|task_id| !selected.contains(task_id))
        .collect();
    let mut destination = if old_parent_id == new_parent_id {
        remaining_source.clone()
    } else {
        sibling_task_ids(&tx, new_parent_id)?
    };
    // Same-column insertion indices refer to the column after removing the selection.
    let insertion_index = usize::try_from(new_position)
        .map_err(|_| "The destination position is outside the column".to_string())?;
    if insertion_index > destination.len() {
        return Err("The destination position is outside the column".to_string());
    }
    destination.splice(insertion_index..insertion_index, ordered_ids);
    if old_parent_id != new_parent_id {
        write_sibling_order(&tx, old_parent_id, &remaining_source)?;
    }
    write_sibling_order(&tx, new_parent_id, &destination)?;
    refresh_paths(&tx)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn delete_tasks(db: tauri::State<DbConnection>, task_ids: Vec<i64>) -> Result<(), String> {
    let mut connection = db.0.lock().map_err(|e| e.to_string())?;
    delete_tasks_in_connection(&mut connection, &task_ids)
}

fn delete_tasks_in_connection(
    connection: &mut rusqlite::Connection,
    task_ids: &[i64],
) -> Result<(), String> {
    let tx = connection.transaction().map_err(|e| e.to_string())?;
    let (parent_id, ordered_ids) = selected_sibling_tasks(&tx, task_ids)?;
    for task_id in ordered_ids {
        // Foreign keys cascade to descendants and group memberships.
        tx.execute("delete from tasks where id = ?1", [task_id])
            .map_err(|e| e.to_string())?;
    }
    let remaining_ids = sibling_task_ids(&tx, parent_id)?;
    write_sibling_order(&tx, parent_id, &remaining_ids)?;
    refresh_paths(&tx)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn delete_task(db: tauri::State<DbConnection>, task_id: i64) -> Result<(), String> {
    let mut connection = db.0.lock().map_err(|e| e.to_string())?;
    // Read and compact the actual current siblings inside the transaction. The
    // caller's cached parent/position may be stale after another operation.
    delete_tasks_in_connection(&mut connection, &[task_id])
}

fn children(connection: &Connection, parent_id: Option<i64>) -> Result<Vec<Task>, String> {
    let mut statement = connection
        .prepare(&format!(
            "{TASK_SELECT} WHERE t.parent_id IS ?1 ORDER BY t.position, t.id"
        ))
        .map_err(|e| e.to_string())?;
    let tasks = statement
        .query_map([parent_id], task_from_row)
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    Ok(tasks)
}

#[tauri::command]
pub fn get_tasks_by_parent_id(
    db: tauri::State<DbConnection>,
    parent_id: Option<i64>,
) -> Result<Vec<Task>, String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    children(&connection, parent_id)
}

pub(crate) fn find_task(connection: &Connection, id: i64) -> Result<Task, String> {
    connection
        .query_row(
            &format!("{TASK_SELECT} WHERE t.id = ?1"),
            [id],
            task_from_row,
        )
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_task(db: tauri::State<DbConnection>, id: i64) -> Result<Task, String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    find_task(&connection, id)
}

fn random_task(connection: &Connection) -> Result<Option<Task>, String> {
    connection
        .query_row(
            &format!("{TASK_SELECT} ORDER BY RANDOM() LIMIT 1"),
            [],
            task_from_row,
        )
        .optional()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_random_task(db: tauri::State<DbConnection>) -> Result<Option<Task>, String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    random_task(&connection)
}

fn search(connection: &Connection, query: &str) -> Result<Vec<Task>, String> {
    if query.trim().is_empty() {
        return Ok(Vec::new());
    }
    let pattern = format!(
        "%{}%",
        query
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_")
    );
    let mut statement = connection
        .prepare(&format!(
            "{TASK_SELECT} WHERE t.name LIKE ?1 ESCAPE '\\' ORDER BY t.name, t.id"
        ))
        .map_err(|e| e.to_string())?;
    let tasks = statement
        .query_map([pattern], task_from_row)
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    Ok(tasks)
}

#[tauri::command]
pub fn search_tasks(db: tauri::State<DbConnection>, query: String) -> Result<Vec<Task>, String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    search(&connection, &query)
}

pub(crate) fn insert_task(
    connection: &Connection,
    name: &str,
    parent_id: Option<i64>,
) -> Result<Task, String> {
    if name.trim().is_empty() {
        return Err("Enter task text.".into());
    }
    if let Some(id) = parent_id {
        task_path(connection, id)?;
    }
    connection
        .execute(
            "INSERT INTO tasks(name, parent_id, position)
        SELECT ?1, ?2, COALESCE(MAX(position) + 1, 0) FROM tasks WHERE parent_id IS ?2",
            params![name, parent_id],
        )
        .map_err(|e| e.to_string())?;
    find_task(connection, connection.last_insert_rowid())
}

#[tauri::command]
pub fn add_task(
    db: tauri::State<DbConnection>,
    name: String,
    parent_id: Option<i64>,
) -> Result<Task, String> {
    let mut connection = db.0.lock().map_err(|e| e.to_string())?;
    let tx = connection.transaction().map_err(|e| e.to_string())?;
    let task = insert_task(&tx, &name, parent_id)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(task)
}

fn insert_tasks(
    connection: &mut Connection,
    names: &[String],
    parent_id: Option<i64>,
) -> Result<(), String> {
    let names: Vec<_> = names
        .iter()
        .map(|name| name.trim())
        .filter(|name| !name.is_empty())
        .collect();
    if names.is_empty() {
        return Err("Enter task text.".into());
    }
    let tx = connection.transaction().map_err(|e| e.to_string())?;
    for name in names {
        insert_task(&tx, name, parent_id)?;
    }
    tx.commit().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn add_tasks(
    db: tauri::State<DbConnection>,
    names: Vec<String>,
    parent_id: Option<i64>,
) -> Result<(), String> {
    let mut connection = db.0.lock().map_err(|e| e.to_string())?;
    insert_tasks(&mut connection, &names, parent_id)
}

fn require_task(result: rusqlite::Result<usize>) -> Result<usize, String> {
    let changed = result.map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err("Task no longer exists".into());
    }
    Ok(changed)
}

fn update_name(connection: &Connection, task_id: i64, name: &str) -> Result<usize, String> {
    if name.trim().is_empty() {
        return Err("Task text cannot be empty.".into());
    }
    require_task(connection.execute(
        "UPDATE tasks SET name = ?1 WHERE id = ?2",
        params![name, task_id],
    ))
}

#[tauri::command]
pub fn rename_task(
    db: tauri::State<DbConnection>,
    task_id: i64,
    new_name: String,
) -> Result<usize, String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    update_name(&connection, task_id, &new_name)
}

#[tauri::command]
pub fn get_paths(db: tauri::State<DbConnection>) -> Result<Vec<Path>, String> {
    let mut connection = db.0.lock().map_err(|e| e.to_string())?;
    let tx = connection.transaction().map_err(|e| e.to_string())?;
    let paths = refresh_paths(&tx)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(paths)
}

fn parse_path(value: &str) -> Result<Vec<i64>, String> {
    value
        .split_whitespace()
        .map(|part| part.parse::<i64>().map_err(|e| e.to_string()))
        .collect()
}

fn path_to_string(value: &[i64]) -> String {
    value
        .iter()
        .map(i64::to_string)
        .collect::<Vec<_>>()
        .join(" ")
}

fn refresh_paths(connection: &rusqlite::Connection) -> Result<Vec<Path>, String> {
    let mut statement = connection
        .prepare("select id, value from paths order by id")
        .map_err(|e| e.to_string())?;
    let paths_with_string_values: Vec<(i64, String)> = statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<(i64, String)>>>()
        .map_err(|e| e.to_string())?;
    drop(statement);
    let mut paths: Vec<Path> = Vec::new();
    let mut endpoints = std::collections::HashSet::new();
    let mut removed_ids = Vec::new();
    for (id, value_string) in paths_with_string_values {
        let saved_value = parse_path(&value_string)?;
        let endpoint = saved_value.last().copied();
        let exists: bool = match endpoint {
            Some(task_id) => connection
                .query_row(
                    "select exists(select 1 from tasks where id = ?1)",
                    [task_id],
                    |row| row.get(0),
                )
                .map_err(|e| e.to_string())?,
            None => true,
        };
        if !exists || !endpoints.insert(endpoint) {
            removed_ids.push(id);
            continue;
        }
        let value = match endpoint {
            Some(task_id) => task_path(connection, task_id)?,
            None => Vec::new(),
        };
        paths.push(Path { id, value });
    }
    // Remove duplicates before updating so the UNIQUE value constraint stays valid.
    for id in removed_ids {
        connection
            .execute("delete from paths where id = ?1", [id])
            .map_err(|e| e.to_string())?;
    }
    for path in &paths {
        connection
            .execute(
                "update paths set value = ?1 where id = ?2 and value != ?1",
                rusqlite::params![path_to_string(&path.value), path.id],
            )
            .map_err(|e| e.to_string())?;
    }
    Ok(paths)
}

#[tauri::command]
pub fn add_path(db: tauri::State<DbConnection>, value: String) -> Result<usize, String> {
    let mut connection = db.0.lock().map_err(|e| e.to_string())?;
    add_path_in_connection(&mut connection, &value)
}

fn add_path_in_connection(
    connection: &mut rusqlite::Connection,
    value: &str,
) -> Result<usize, String> {
    let path = parse_path(value)?;
    if let Some(&task_id) = path.last() {
        if task_path(connection, task_id)? != path {
            return Err("The saved path must contain the task's complete ancestry".to_string());
        }
    }
    let tx = connection.transaction().map_err(|e| e.to_string())?;
    let paths = refresh_paths(&tx)?;
    if paths.iter().any(|saved| saved.value == path) {
        tx.commit().map_err(|e| e.to_string())?;
        return Ok(0);
    }
    if paths.len() >= 10 {
        return Err("You can save up to ten paths".to_string());
    }
    let inserted = tx
        .execute(
            "insert into paths (value) values (?1)",
            [path_to_string(&path)],
        )
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(inserted)
}

#[tauri::command]
pub fn delete_path(db: tauri::State<DbConnection>, path_id: i64) -> Result<usize, String> {
    let connection = db.0.lock().map_err(|e| e.to_string())?;
    connection
        .execute(
            "delete from paths 
             where id = ?1",
            [path_id],
        )
        .map_err(|e| e.to_string())
}

#[cfg(test)]
#[path = "db_tests.rs"]
mod tests;
