use super::*;

fn seed_database(connection: &Connection) {
    connection
        .execute_batch(
            "PRAGMA foreign_keys = ON;
         CREATE TABLE tasks (
             id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
             parent_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
             position INTEGER NOT NULL
         );
         INSERT INTO tasks(id, name, parent_id, position)
         VALUES (1, 'Root', NULL, 0),
                (2, 'First child', 1, 0),
                (3, 'Second child', 1, 1),
                (4, 'Other root', NULL, 1);",
        )
        .unwrap();
}

fn database() -> Connection {
    let connection = Connection::open_in_memory().unwrap();
    seed_database(&connection);
    create_tables(&connection).unwrap();
    connection
}

fn names(values: &[&str]) -> Vec<String> {
    values.iter().map(|value| value.to_string()).collect()
}

fn count(connection: &Connection, table: &str) -> i64 {
    connection
        .query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
            row.get(0)
        })
        .unwrap()
}

#[test]
fn migration_preserves_existing_tasks_and_can_repeat_with_populated_tables() {
    let mut connection = database();
    let group = insert_task_group(&connection, "Work").unwrap();
    update_membership(&connection, 1, group.id, true).unwrap();
    update_collapsed(&connection, group.id, true).unwrap();
    insert_unsorted_tasks(&mut connection, &names(&["Capture"])).unwrap();
    create_tables(&connection).unwrap();
    create_tables(&connection).unwrap();
    assert_eq!(count(&connection, "tasks"), 4);
    let groups = task_groups(&connection).unwrap();
    assert_eq!(groups.len(), 1);
    assert_eq!(groups[0].id, group.id);
    assert_eq!(groups[0].name, "Work");
    assert!(groups[0].is_collapsed);
    let root = &groups[0].tasks[0];
    assert_eq!(root.id, 1);
    assert_eq!(root.name, "Root");
    assert_eq!(root.parent_id, None);
    assert_eq!(root.position, 0);
    assert!(root.has_children);
    assert_eq!(unsorted_tasks(&connection).unwrap()[0].name, "Capture");
}

#[test]
fn unsorted_entries_keep_line_order_trim_names_and_do_not_create_hierarchy_tasks() {
    let mut connection = database();
    let entries = insert_unsorted_tasks(
        &mut connection,
        &names(&[" First ", "\t", "Second", "", "\u{2003}"]),
    )
    .unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].name, "First");
    assert_eq!(entries[1].name, "Second");
    assert!(entries[0].id < entries[1].id);
    let stored = unsorted_tasks(&connection).unwrap();
    assert_eq!(
        stored
            .iter()
            .map(|entry| entry.name.as_str())
            .collect::<Vec<_>>(),
        vec!["First", "Second"]
    );
    assert!(insert_unsorted_tasks(&mut connection, &[]).is_err());
    assert!(insert_unsorted_tasks(&mut connection, &names(&[" ", "\n"])).is_err());
    assert_eq!(count(&connection, "unsorted_tasks"), 2);
    assert_eq!(count(&connection, "tasks"), 4);
}

#[test]
fn failed_batch_insert_does_not_persist_earlier_lines() {
    let mut connection = database();
    connection
        .execute_batch(
            "CREATE TRIGGER reject_inbox_insert BEFORE INSERT ON unsorted_tasks
         WHEN NEW.name = 'Fail' BEGIN SELECT RAISE(ABORT, 'Simulated failure'); END;",
        )
        .unwrap();
    assert!(insert_unsorted_tasks(&mut connection, &names(&["First", "Fail", "Last"])).is_err());
    assert_eq!(count(&connection, "unsorted_tasks"), 0);
}

#[test]
fn unsorted_entries_can_be_edited_and_deleted_without_touching_tasks() {
    let mut connection = database();
    let entry = insert_unsorted_tasks(&mut connection, &names(&["Draft"]))
        .unwrap()
        .remove(0);
    update_unsorted_name(&connection, entry.id, " Edited ").unwrap();
    assert!(update_unsorted_name(&connection, entry.id, " \t ").is_err());
    assert!(update_unsorted_name(&connection, 999, "Missing").is_err());
    assert_eq!(unsorted_tasks(&connection).unwrap()[0].name, "Edited");
    remove_unsorted_task(&connection, entry.id).unwrap();
    assert!(remove_unsorted_task(&connection, entry.id).is_err());
    assert!(unsorted_tasks(&connection).unwrap().is_empty());
    assert_eq!(count(&connection, "tasks"), 4);
}

#[test]
fn filing_creates_one_real_task_at_the_end_of_the_selected_parent_and_removes_the_entry() {
    let mut connection = database();
    let entry = insert_unsorted_tasks(&mut connection, &names(&["File me"]))
        .unwrap()
        .remove(0);
    let task = file_unsorted_in_connection(&mut connection, entry.id, 1).unwrap();
    assert_eq!(task.name, "File me");
    assert_eq!(task.parent_id, Some(1));
    assert_eq!(task.position, 2);
    assert!(!task.has_children);
    assert!(unsorted_tasks(&connection).unwrap().is_empty());
    assert_eq!(count(&connection, "tasks"), 5);
    assert_eq!(
        crate::db::task_path(&connection, task.id).unwrap(),
        vec![1, task.id]
    );
    assert!(file_unsorted_in_connection(&mut connection, entry.id, 1).is_err());
    assert_eq!(count(&connection, "tasks"), 5);

    let entry = insert_unsorted_tasks(&mut connection, &names(&["First child"]))
        .unwrap()
        .remove(0);
    let task = file_unsorted_in_connection(&mut connection, entry.id, 4).unwrap();
    assert_eq!(task.parent_id, Some(4));
    assert_eq!(task.position, 0);
}

#[test]
fn failed_filing_preserves_the_unsorted_entry_and_rolls_back_the_created_task() {
    let mut connection = database();
    let entry = insert_unsorted_tasks(&mut connection, &names(&["Keep me"]))
        .unwrap()
        .remove(0);
    assert!(file_unsorted_in_connection(&mut connection, entry.id, 999).is_err());
    assert_eq!(count(&connection, "tasks"), 4);
    assert_eq!(count(&connection, "unsorted_tasks"), 1);
    connection
        .execute_batch(
            "CREATE TRIGGER reject_inbox_delete BEFORE DELETE ON unsorted_tasks
         BEGIN SELECT RAISE(ABORT, 'Simulated failure'); END;",
        )
        .unwrap();
    assert!(file_unsorted_in_connection(&mut connection, entry.id, 1).is_err());
    assert_eq!(count(&connection, "tasks"), 4);
    assert_eq!(unsorted_tasks(&connection).unwrap()[0].name, "Keep me");
    connection
        .execute_batch("DROP TRIGGER reject_inbox_delete;")
        .unwrap();
    file_unsorted_in_connection(&mut connection, entry.id, 1).unwrap();
    assert_eq!(count(&connection, "tasks"), 5);
    assert_eq!(count(&connection, "unsorted_tasks"), 0);
}

#[test]
fn groups_have_unique_trimmed_case_insensitive_names() {
    let connection = database();
    let group = insert_task_group(&connection, " Work ").unwrap();
    assert_eq!(group.name, "Work");
    assert!(!group.is_collapsed);
    assert!(group.tasks.is_empty());
    assert!(insert_task_group(&connection, "  ").is_err());
    assert!(insert_task_group(&connection, "WORK").is_err());
    let second = insert_task_group(&connection, "Чтение").unwrap();
    assert!(insert_task_group(&connection, "ЧТЕНИЕ").is_err());
    let groups = task_groups(&connection).unwrap();
    assert_eq!(groups[0].name, "Work");
    assert_eq!(groups[1].id, second.id);
    assert_eq!(groups[1].name, "Чтение");
}

#[test]
fn renaming_updates_the_unique_name_and_preserves_group_state() {
    let mut connection = database();
    let first = insert_task_group(&connection, "Work").unwrap().id;
    let second = insert_task_group(&connection, "Чтение").unwrap().id;
    update_collapsed(&connection, first, true).unwrap();
    update_membership(&connection, 1, first, true).unwrap();
    update_membership(&connection, 2, first, true).unwrap();
    reorder_groups(&mut connection, &[second, first]).unwrap();
    reorder_members(&mut connection, first, &[2, 1]).unwrap();

    update_task_group_name(&connection, first, " WORK ").unwrap();
    assert_eq!(task_groups(&connection).unwrap()[1].name, "WORK");
    update_task_group_name(&connection, first, " Projects ").unwrap();
    assert!(insert_task_group(&connection, "PROJECTS").is_err());
    assert!(update_task_group_name(&connection, first, " ЧТЕНИЕ ").is_err());
    assert!(update_task_group_name(&connection, first, "  ").is_err());
    assert!(update_task_group_name(&connection, 999, "Missing").is_err());

    let groups = task_groups(&connection).unwrap();
    assert_eq!(group_order(&connection), [second, first]);
    assert_eq!(groups[0].name, "Чтение");
    assert_eq!(groups[1].name, "Projects");
    assert!(groups[1].is_collapsed);
    assert_eq!(member_order(&connection, first), [2, 1]);
    assert!(insert_task_group(&connection, "Work").is_ok());
}

#[test]
fn memberships_are_many_to_many_idempotent_and_leave_the_hierarchy_unchanged() {
    let connection = database();
    let first = insert_task_group(&connection, "First").unwrap();
    let second = insert_task_group(&connection, "Second").unwrap();
    update_membership(&connection, 1, first.id, true).unwrap();
    update_membership(&connection, 2, first.id, true).unwrap();
    update_membership(&connection, 2, second.id, true).unwrap();
    update_membership(&connection, 2, second.id, true).unwrap();
    assert_eq!(
        task_group_ids(&connection, 2).unwrap(),
        vec![first.id, second.id]
    );
    assert!(task_group_ids(&connection, 4).unwrap().is_empty());
    let groups = task_groups(&connection).unwrap();
    assert_eq!(
        groups[0]
            .tasks
            .iter()
            .map(|task| task.id)
            .collect::<Vec<_>>(),
        vec![1, 2]
    );
    assert_eq!(groups[1].tasks.len(), 1);
    assert_eq!(groups[1].tasks[0].parent_id, Some(1));
    assert_eq!(groups[1].tasks[0].position, 0);
    update_membership(&connection, 2, first.id, false).unwrap();
    update_membership(&connection, 2, first.id, false).unwrap();
    assert_eq!(task_group_ids(&connection, 2).unwrap(), vec![second.id]);
    assert_eq!(count(&connection, "tasks"), 4);
}

#[test]
fn missing_tasks_and_groups_are_rejected_without_orphan_memberships() {
    let connection = database();
    let group = insert_task_group(&connection, "Work").unwrap();
    for is_member in [true, false] {
        assert!(update_membership(&connection, 999, group.id, is_member).is_err());
        assert!(update_membership(&connection, 1, 999, is_member).is_err());
    }
    assert!(task_group_ids(&connection, 999).is_err());
    assert!(update_collapsed(&connection, 999, true).is_err());
    assert!(remove_task_group(&connection, 999).is_err());
    assert_eq!(count(&connection, "task_group_memberships"), 0);
}

#[test]
fn deleting_a_task_cascades_memberships_and_deleting_a_group_preserves_tasks() {
    let connection = database();
    let first = insert_task_group(&connection, "First").unwrap();
    let second = insert_task_group(&connection, "Second").unwrap();
    for task_id in [1, 2, 3, 4] {
        update_membership(&connection, task_id, first.id, true).unwrap();
        update_membership(&connection, task_id, second.id, true).unwrap();
    }
    connection
        .execute("DELETE FROM tasks WHERE id = 1", [])
        .unwrap();
    let groups = task_groups(&connection).unwrap();
    assert_eq!(groups[0].tasks.len(), 1);
    assert_eq!(groups[0].tasks[0].id, 4);
    assert_eq!(count(&connection, "task_group_memberships"), 2);
    remove_task_group(&connection, first.id).unwrap();
    assert_eq!(count(&connection, "tasks"), 1);
    assert_eq!(task_group_ids(&connection, 4).unwrap(), vec![second.id]);
    remove_task_group(&connection, second.id).unwrap();
    assert_eq!(count(&connection, "tasks"), 1);
    assert_eq!(count(&connection, "task_group_memberships"), 0);
}

#[test]
fn inbox_groups_memberships_and_collapse_state_survive_reopening_the_database() {
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let path = std::env::temp_dir().join(format!(
        "corinthia-task-groups-{}-{nonce}.db",
        std::process::id()
    ));
    let group_id;
    let inbox_id;
    {
        let mut connection = Connection::open(&path).unwrap();
        seed_database(&connection);
        create_tables(&connection).unwrap();
        let group = insert_task_group(&connection, "Reading").unwrap();
        group_id = group.id;
        update_membership(&connection, 2, group.id, true).unwrap();
        update_collapsed(&connection, group.id, true).unwrap();
        update_task_group_name(&connection, group.id, "Books").unwrap();
        inbox_id =
            insert_unsorted_tasks(&mut connection, &names(&["Read this later"])).unwrap()[0].id;
    }
    {
        let connection = Connection::open(&path).unwrap();
        connection
            .execute_batch("PRAGMA foreign_keys = ON;")
            .unwrap();
        create_tables(&connection).unwrap();
        let groups = task_groups(&connection).unwrap();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].id, group_id);
        assert_eq!(groups[0].name, "Books");
        assert!(groups[0].is_collapsed);
        assert_eq!(groups[0].tasks[0].name, "First child");
        let entries = unsorted_tasks(&connection).unwrap();
        assert_eq!(entries[0].id, inbox_id);
        assert_eq!(entries[0].name, "Read this later");
        assert_eq!(task_group_ids(&connection, 2).unwrap(), vec![group_id]);
        assert_eq!(count(&connection, "tasks"), 4);
    }
    std::fs::remove_file(path).unwrap();
}

fn group_order(connection: &Connection) -> Vec<i64> {
    task_groups(connection)
        .unwrap()
        .iter()
        .map(|group| group.id)
        .collect()
}

fn member_order(connection: &Connection, group_id: i64) -> Vec<i64> {
    task_groups(connection)
        .unwrap()
        .into_iter()
        .find(|group| group.id == group_id)
        .unwrap()
        .tasks
        .iter()
        .map(|task| task.id)
        .collect()
}

#[test]
fn group_order_and_membership_order_are_persisted_independently_of_columns() {
    let mut connection = database();
    let first = insert_task_group(&connection, "First").unwrap().id;
    let second = insert_task_group(&connection, "Second").unwrap().id;
    let third = insert_task_group(&connection, "Third").unwrap().id;
    for group in [first, second] {
        for task in [1, 2, 3] {
            update_membership(&connection, task, group, true).unwrap();
        }
    }
    reorder_groups(&mut connection, &[third, first, second]).unwrap();
    reorder_members(&mut connection, first, &[3, 1, 2]).unwrap();
    assert_eq!(group_order(&connection), [third, first, second]);
    assert_eq!(member_order(&connection, first), [3, 1, 2]);
    assert_eq!(member_order(&connection, second), [1, 2, 3]);
    assert_eq!(crate::db::find_task(&connection, 2).unwrap().position, 0);
    assert_eq!(crate::db::find_task(&connection, 3).unwrap().position, 1);
    create_tables(&connection).unwrap();
    assert_eq!(group_order(&connection), [third, first, second]);
    assert_eq!(member_order(&connection, first), [3, 1, 2]);
    let fourth = insert_task_group(&connection, "Fourth").unwrap().id;
    assert_eq!(group_order(&connection), [third, first, second, fourth]);
    update_membership(&connection, 4, first, true).unwrap();
    update_membership(&connection, 1, first, true).unwrap();
    assert_eq!(member_order(&connection, first), [3, 1, 2, 4]);
    update_membership(&connection, 1, first, false).unwrap();
    update_membership(&connection, 1, first, true).unwrap();
    assert_eq!(member_order(&connection, first), [3, 2, 4, 1]);
}

#[test]
fn reorder_rejects_stale_missing_extra_duplicate_ids_without_changes() {
    let mut connection = database();
    let first = insert_task_group(&connection, "First").unwrap().id;
    let second = insert_task_group(&connection, "Second").unwrap().id;
    for task in [1, 2, 3] {
        update_membership(&connection, task, first, true).unwrap();
    }
    for ids in [
        vec![],
        vec![first],
        vec![first, first],
        vec![first, second, 99],
        vec![first, 99],
    ] {
        assert!(reorder_groups(&mut connection, &ids).is_err());
        assert_eq!(group_order(&connection), [first, second]);
    }
    for ids in [
        vec![],
        vec![1, 2],
        vec![1, 1, 3],
        vec![1, 2, 99],
        vec![1, 2, 3, 4],
    ] {
        assert!(reorder_members(&mut connection, first, &ids).is_err());
        assert_eq!(member_order(&connection, first), [1, 2, 3]);
    }
    assert!(reorder_members(&mut connection, 99, &[]).is_err());
    reorder_members(&mut connection, second, &[]).unwrap();
}

#[test]
fn partial_database_failure_rolls_back_reorder() {
    let mut connection = database();
    let first = insert_task_group(&connection, "First").unwrap().id;
    let second = insert_task_group(&connection, "Second").unwrap().id;
    for task in [1, 2, 3] {
        update_membership(&connection, task, first, true).unwrap();
    }
    connection
        .execute_batch(
            "CREATE TRIGGER reject_group_move BEFORE UPDATE OF position ON task_groups
        WHEN OLD.name = 'First' BEGIN SELECT RAISE(ABORT, 'Simulated failure'); END;
        CREATE TRIGGER reject_member_move BEFORE UPDATE OF position ON task_group_memberships
        WHEN OLD.task_id = 1 BEGIN SELECT RAISE(ABORT, 'Simulated failure'); END;",
        )
        .unwrap();
    assert!(reorder_groups(&mut connection, &[second, first]).is_err());
    assert_eq!(group_order(&connection), [first, second]);
    assert!(reorder_members(&mut connection, first, &[3, 2, 1]).is_err());
    assert_eq!(member_order(&connection, first), [1, 2, 3]);
}

#[test]
fn ordered_groups_and_members_survive_a_new_connection() {
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let path = std::env::temp_dir().join(format!("corinthia-light-order-{nonce}.db"));
    let (first, second);
    {
        let mut connection = Connection::open(&path).unwrap();
        seed_database(&connection);
        create_tables(&connection).unwrap();
        first = insert_task_group(&connection, "First").unwrap().id;
        second = insert_task_group(&connection, "Second").unwrap().id;
        for task in [1, 2, 3] {
            update_membership(&connection, task, first, true).unwrap();
        }
        reorder_groups(&mut connection, &[second, first]).unwrap();
        reorder_members(&mut connection, first, &[3, 1, 2]).unwrap();
    }
    {
        let connection = Connection::open(&path).unwrap();
        create_tables(&connection).unwrap();
        assert_eq!(group_order(&connection), [second, first]);
        assert_eq!(member_order(&connection, first), [3, 1, 2]);
    }
    std::fs::remove_file(path).unwrap();
}
