use rusqlite::Connection;

/// Light schema changes are atomic. Demo data is only
/// inserted when the task table did not exist, never after the user clears it.
pub fn initialize_database(connection: &mut Connection, with_demo: bool) -> Result<(), String> {
    connection
        .execute_batch(
            "PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;",
        )
        .map_err(|e| e.to_string())?;
    let existing: bool = connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tasks')",
            [],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    let tx = connection.transaction().map_err(|e| e.to_string())?;
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS tasks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL CHECK(length(trim(name)) > 0),
            parent_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
            position INTEGER NOT NULL CHECK(position >= 0)
        );
        CREATE INDEX IF NOT EXISTS idx_tasks_parent_position ON tasks(parent_id, position);
        CREATE TABLE IF NOT EXISTS paths (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            value TEXT NOT NULL UNIQUE
        );",
    )
    .map_err(|e| e.to_string())?;
    remove_legacy_task_metadata(&tx)?;
    crate::task_groups::create_tables(&tx)?;
    if !existing && with_demo {
        tx.execute_batch(
            "INSERT INTO tasks(id, name, parent_id, position) VALUES
                (1, 'Work', NULL, 0),
                (2, 'Personal', NULL, 1),
                (3, 'Ideas', NULL, 2),
                (4, 'Website refresh', 1, 0),
                (5, 'Prepare the next release', 1, 1),
                (6, 'Team notes', 1, 2),
                (7, 'Review the homepage', 4, 0),
                (8, 'Simplify navigation', 4, 1),
                (9, 'Polish the small details', 4, 2),
                (10, 'Check spacing and typography', 9, 0),
                (11, 'Try the layout on a small screen', 9, 1),
                (12, 'Pack for the weekend', 2, 0),
                (13, 'Plan a quiet morning', 2, 1),
                (14, 'A place for a longer thought

Keep the first version simple.
Make space for notes, questions, and the next small step.

This is all one task. Click the text to edit it.', 3, 0),
                (15, 'A small creative project', 3, 1),
                (16, 'Write release notes', 5, 0),
                (17, 'Walk through the main flows', 5, 1),
                (18, 'Notebook', 12, 0),
                (19, 'Camera', 12, 1);
            INSERT INTO task_groups(id, name, name_key, position) VALUES
                (1, 'Next up', 'next up', 0),
                (2, 'Worth a thought', 'worth a thought', 1),
                (3, 'This weekend', 'this weekend', 2);
            INSERT INTO task_group_memberships(group_id, task_id, position) VALUES
                (1, 8, 0), (1, 16, 1), (1, 13, 2),
                (2, 14, 0), (2, 15, 1), (2, 8, 2),
                (3, 12, 0), (3, 15, 1);
            INSERT INTO unsorted_tasks(name) VALUES
                ('An idea to sort out later'), ('Look for a good walking route');
            INSERT INTO paths(value) VALUES ('1 4'), ('2'), ('3 14');",
        )
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

/// Remove the fields used by the initial Light build in place, so task IDs,
/// references, ordering and the AUTOINCREMENT sequence are left intact.
fn remove_legacy_task_metadata(connection: &Connection) -> Result<(), String> {
    let columns = connection
        .prepare("PRAGMA table_info(tasks)")
        .map_err(|e| e.to_string())?
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    for column in ["is_done", "created_at"] {
        if columns.iter().any(|name| name == column) {
            connection
                .execute_batch(&format!("ALTER TABLE tasks DROP COLUMN {column}"))
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn legacy_demo_database() -> Connection {
        let mut connection = Connection::open_in_memory().unwrap();
        initialize_database(&mut connection, true).unwrap();
        connection.execute_batch(
            "ALTER TABLE tasks ADD COLUMN is_done INTEGER NOT NULL DEFAULT 0 CHECK(is_done IN (0, 1));
             ALTER TABLE tasks ADD COLUMN created_at INTEGER NOT NULL DEFAULT 42;
             UPDATE tasks SET is_done = 1 WHERE id = 7;
             UPDATE tasks SET name = 'Keep this edit

And its exact newlines.' WHERE id = 14;
             UPDATE task_groups SET position = 2 - position, is_collapsed = 1 WHERE id = 1;
             UPDATE task_group_memberships SET position = 2 - position WHERE group_id = 1;
             INSERT INTO tasks(id, name, parent_id, position) VALUES (50, 'A removed task', NULL, 3);
             DELETE FROM tasks WHERE id = 50;"
        ).unwrap();
        connection
    }

    fn task_columns(connection: &Connection) -> Vec<String> {
        connection
            .prepare("PRAGMA table_info(tasks)")
            .unwrap()
            .query_map([], |row| row.get(1))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    // Compare every surviving field, including unrelated inbox/group/path data.
    fn records(
        connection: &Connection,
        table: &str,
        fields: &str,
        order: &str,
    ) -> Vec<Vec<rusqlite::types::Value>> {
        let mut statement = connection
            .prepare(&format!("SELECT {fields} FROM {table} ORDER BY {order}"))
            .unwrap();
        let count = statement.column_count();
        statement
            .query_map([], |row| (0..count).map(|index| row.get(index)).collect())
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    #[test]
    fn legacy_metadata_migration_preserves_all_records_and_the_id_sequence() {
        let mut connection = legacy_demo_database();
        let snapshots: Vec<_> = [
            ("tasks", "id, name, parent_id, position", "id"),
            (
                "task_groups",
                "id, name, name_key, position, is_collapsed",
                "id",
            ),
            (
                "task_group_memberships",
                "group_id, task_id, position",
                "group_id, task_id",
            ),
            ("paths", "id, value", "id"),
            ("unsorted_tasks", "id, name", "id"),
            ("sqlite_sequence", "name, seq", "name"),
        ]
        .into_iter()
        .map(|(table, fields, order)| {
            (
                table,
                fields,
                order,
                records(&connection, table, fields, order),
            )
        })
        .collect();

        initialize_database(&mut connection, true).unwrap();
        initialize_database(&mut connection, true).unwrap();

        assert_eq!(
            task_columns(&connection),
            ["id", "name", "parent_id", "position"]
        );
        for (table, fields, order, before) in snapshots {
            assert_eq!(
                records(&connection, table, fields, order),
                before,
                "Migration changed {table}"
            );
        }
        let violations: i64 = connection
            .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(violations, 0);
        let task = crate::db::insert_task(&connection, "A new task", Some(4)).unwrap();
        assert_eq!(task.id, 51);
        assert_eq!(
            crate::db::task_path(&connection, task.id).unwrap(),
            [1, 4, 51]
        );
    }

    #[test]
    fn metadata_migration_rolls_back_every_column_drop_if_a_later_drop_fails() {
        let mut connection = legacy_demo_database();
        // An external dependent index causes the second ALTER to fail after the
        // first succeeds, verifying the outer transaction actually restores it.
        connection
            .execute_batch("CREATE INDEX prevent_metadata_drop ON tasks(created_at)")
            .unwrap();
        let before_columns = task_columns(&connection);
        let before_tasks = records(
            &connection,
            "tasks",
            "id, name, parent_id, position, is_done, created_at",
            "id",
        );
        assert!(initialize_database(&mut connection, false).is_err());
        assert_eq!(task_columns(&connection), before_columns);
        assert_eq!(
            records(
                &connection,
                "tasks",
                "id, name, parent_id, position, is_done, created_at",
                "id"
            ),
            before_tasks
        );
        connection
            .execute_batch("DROP INDEX prevent_metadata_drop")
            .unwrap();
        initialize_database(&mut connection, false).unwrap();
        assert_eq!(
            task_columns(&connection),
            ["id", "name", "parent_id", "position"]
        );
    }

    #[test]
    fn first_run_has_demo_but_reopening_or_clearing_does_not_restore_it() {
        let mut connection = Connection::open_in_memory().unwrap();
        initialize_database(&mut connection, true).unwrap();
        assert_eq!(
            connection
                .query_row("SELECT count(*) FROM tasks", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            19
        );
        initialize_database(&mut connection, true).unwrap();
        assert_eq!(
            connection
                .query_row("SELECT count(*) FROM tasks", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            19
        );
        connection.execute("DELETE FROM tasks", []).unwrap();
        initialize_database(&mut connection, true).unwrap();
        assert_eq!(
            connection
                .query_row("SELECT count(*) FROM tasks", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
    }

    #[test]
    fn fresh_schema_contains_only_light_tables_and_one_task_text_column() {
        let mut connection = Connection::open_in_memory().unwrap();
        initialize_database(&mut connection, false).unwrap();
        let tables: Vec<String> = connection.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
            .unwrap().query_map([], |r| r.get(0)).unwrap().collect::<rusqlite::Result<_>>().unwrap();
        assert_eq!(
            tables,
            [
                "paths",
                "task_group_memberships",
                "task_groups",
                "tasks",
                "unsorted_tasks"
            ]
        );
        let columns: Vec<String> = connection
            .prepare("PRAGMA table_info(tasks)")
            .unwrap()
            .query_map([], |r| r.get(1))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert_eq!(columns, ["id", "name", "parent_id", "position"]);
    }
}
