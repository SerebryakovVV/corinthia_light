use super::*;

fn database() -> rusqlite::Connection {
    let connection = rusqlite::Connection::open_in_memory().unwrap();
    let mut connection = connection;
    crate::schema::initialize_database(&mut connection, false).unwrap();
    connection
        .execute_batch(
            "INSERT INTO tasks (id, name, parent_id, position) VALUES
             (1, 'First root', NULL, 0), (2, 'Second root', NULL, 1), (3, 'Third root', NULL, 2),
             (4, 'First child', 1, 0), (5, 'Second child', 1, 1), (6, 'Leaf', 4, 0),
             (7, 'Other child', 2, 0);",
        )
        .unwrap();
    connection
}

fn column(connection: &rusqlite::Connection, parent_id: Option<i64>) -> Vec<(i64, i64)> {
    let mut statement = connection
        .prepare("select id, position from tasks where parent_id is ?1 order by position")
        .unwrap();
    statement
        .query_map([parent_id], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

#[test]
fn reorders_tasks_in_both_directions_and_preserves_dense_positions() {
    let mut connection = database();
    move_task_in_connection(&mut connection, 1, None, None, 2, 0).unwrap();
    assert_eq!(column(&connection, None), vec![(2, 0), (3, 1), (1, 2)]);
    move_task_in_connection(&mut connection, 1, None, None, 0, 2).unwrap();
    assert_eq!(column(&connection, None), vec![(1, 0), (2, 1), (3, 2)]);
    move_task_in_connection(&mut connection, 2, None, None, 1, 1).unwrap();
    assert_eq!(column(&connection, None), vec![(1, 0), (2, 1), (3, 2)]);
    assert_eq!(column(&connection, Some(1)), vec![(4, 0), (5, 1)]);
}

#[test]
fn moves_tasks_between_parents_at_start_and_end_with_their_subtree() {
    let mut connection = database();
    move_task_in_connection(&mut connection, 4, Some(2), Some(1), 0, 0).unwrap();
    assert_eq!(column(&connection, Some(1)), vec![(5, 0)]);
    assert_eq!(column(&connection, Some(2)), vec![(4, 0), (7, 1)]);
    assert_eq!(column(&connection, Some(4)), vec![(6, 0)]);
    move_task_in_connection(&mut connection, 5, Some(2), Some(1), 2, 0).unwrap();
    assert!(column(&connection, Some(1)).is_empty());
    assert_eq!(column(&connection, Some(2)), vec![(4, 0), (7, 1), (5, 2)]);
    move_task_in_connection(&mut connection, 5, None, Some(2), 3, 2).unwrap();
    assert_eq!(
        column(&connection, None),
        vec![(1, 0), (2, 1), (3, 2), (5, 3)]
    );
    move_task_in_connection(&mut connection, 5, Some(3), None, 0, 3).unwrap();
    assert_eq!(column(&connection, Some(3)), vec![(5, 0)]);
}

#[test]
fn rejects_cycles_missing_tasks_stale_sources_and_invalid_destinations_without_writes() {
    let mut connection = database();
    let invalid_moves = [
        (1, Some(1), None, 0, 0),
        (1, Some(6), None, 0, 0),
        (1, Some(99), None, 0, 0),
        (99, None, None, 0, 0),
        (4, Some(2), Some(2), 0, 0),
        (4, Some(2), Some(1), 0, 1),
        (4, Some(2), Some(1), -1, 0),
        (4, Some(2), Some(1), 2, 0),
        (1, None, None, 3, 0),
    ];
    for (task_id, new_parent, old_parent, new_position, old_position) in invalid_moves {
        assert!(move_task_in_connection(
            &mut connection,
            task_id,
            new_parent,
            old_parent,
            new_position,
            old_position
        )
        .is_err());
        assert_eq!(column(&connection, None), vec![(1, 0), (2, 1), (3, 2)]);
        assert_eq!(column(&connection, Some(1)), vec![(4, 0), (5, 1)]);
        assert_eq!(column(&connection, Some(2)), vec![(7, 0)]);
    }
}

#[test]
fn saved_paths_follow_moved_ancestors_and_keep_their_ids() {
    let mut connection = database();
    add_path_in_connection(&mut connection, "1 4 6").unwrap();
    let saved_id = refresh_paths(&connection).unwrap()[0].id;
    move_task_in_connection(&mut connection, 4, Some(2), Some(1), 1, 0).unwrap();
    let paths = refresh_paths(&connection).unwrap();
    assert_eq!(paths[0].id, saved_id);
    assert_eq!(paths[0].value, vec![2, 4, 6]);
    assert_eq!(add_path_in_connection(&mut connection, "2 4 6").unwrap(), 0);
}

#[test]
fn failed_saved_path_refresh_rolls_back_task_positions_and_parent() {
    let mut connection = database();
    connection
        .execute("insert into paths(value) values ('invalid')", [])
        .unwrap();
    assert!(move_task_in_connection(&mut connection, 4, Some(2), Some(1), 0, 0).is_err());
    assert_eq!(column(&connection, Some(1)), vec![(4, 0), (5, 1)]);
    assert_eq!(column(&connection, Some(2)), vec![(7, 0)]);
}

#[test]
fn paths_allow_root_normalize_whitespace_and_reject_invalid_ancestry() {
    let mut connection = database();
    assert_eq!(add_path_in_connection(&mut connection, " ").unwrap(), 1);
    assert_eq!(add_path_in_connection(&mut connection, "").unwrap(), 0);
    assert_eq!(
        add_path_in_connection(&mut connection, " 1\t4\n6 ").unwrap(),
        1
    );
    assert_eq!(add_path_in_connection(&mut connection, "1 4 6").unwrap(), 0);
    for value in ["6", "1 6", "2 4 6", "1 4 99", "invalid"] {
        assert!(add_path_in_connection(&mut connection, value).is_err());
    }
    let paths = refresh_paths(&connection).unwrap();
    assert_eq!(paths.len(), 2);
    assert!(paths[0].value.is_empty());
    assert_eq!(paths[1].value, vec![1, 4, 6]);
    assert!(paths[0].id < paths[1].id);
}

#[test]
fn paths_limit_saves_to_ten_but_allow_saving_an_existing_path() {
    let mut connection = database();
    for id in 8..=12 {
        connection.execute(
            "insert into tasks(id, name, parent_id, position) values (?1, 'Additional root', null, ?2)",
            rusqlite::params![id, id - 5]
        ).unwrap();
    }
    for path in ["", "1", "2", "3", "1 4", "1 5", "1 4 6", "2 7", "8", "9"] {
        assert_eq!(add_path_in_connection(&mut connection, path).unwrap(), 1);
    }
    assert_eq!(add_path_in_connection(&mut connection, "9").unwrap(), 0);
    assert!(add_path_in_connection(&mut connection, "10").is_err());
    assert_eq!(refresh_paths(&connection).unwrap().len(), 10);
}

#[test]
fn refresh_paths_removes_deleted_endpoints_and_duplicate_legacy_paths() {
    let connection = database();
    connection
        .execute_batch(
            "insert into paths(id, value) values (1, '1 4 6'), (2, '1  4 6'), (3, ''), (4, '1 5');
         delete from tasks where id = 5;",
        )
        .unwrap();
    let paths = refresh_paths(&connection).unwrap();
    assert_eq!(
        paths.iter().map(|path| path.id).collect::<Vec<_>>(),
        vec![1, 3]
    );
    assert_eq!(paths[0].value, vec![1, 4, 6]);
    assert!(paths[1].value.is_empty());
}

fn task_snapshot(connection: &rusqlite::Connection) -> Vec<(i64, Option<i64>, i64)> {
    let mut statement = connection
        .prepare("select id, parent_id, position from tasks order by id")
        .unwrap();
    statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

#[test]
fn batch_moves_nonadjacent_siblings_as_one_ordered_block_in_both_directions() {
    let mut connection = database();
    connection
        .execute_batch(
            "insert into tasks(id, name, parent_id, position) values
             (8, 'Fourth root', null, 3), (9, 'Fifth root', null, 4),
             (10, 'Sixth root', null, 5);",
        )
        .unwrap();
    move_tasks_in_connection(&mut connection, &[9, 2], None, 4).unwrap();
    assert_eq!(
        column(&connection, None),
        vec![(1, 0), (3, 1), (8, 2), (10, 3), (2, 4), (9, 5)]
    );
    move_tasks_in_connection(&mut connection, &[9, 2], None, 0).unwrap();
    assert_eq!(
        column(&connection, None),
        vec![(2, 0), (9, 1), (1, 2), (3, 3), (8, 4), (10, 5)]
    );
    move_tasks_in_connection(&mut connection, &[10, 8, 3, 1, 9, 2], None, 0).unwrap();
    assert_eq!(
        column(&connection, None),
        vec![(2, 0), (9, 1), (1, 2), (3, 3), (8, 4), (10, 5)]
    );
    assert_eq!(column(&connection, Some(1)), vec![(4, 0), (5, 1)]);
}

#[test]
fn batch_reparenting_preserves_subtrees_and_refreshes_all_saved_paths() {
    let mut connection = database();
    for path in ["1 4 6", "1 5", "2 7", "1"] {
        add_path_in_connection(&mut connection, path).unwrap();
    }
    let path_ids: Vec<_> = refresh_paths(&connection)
        .unwrap()
        .iter()
        .map(|path| path.id)
        .collect();
    move_tasks_in_connection(&mut connection, &[5, 4], Some(2), 0).unwrap();
    assert!(column(&connection, Some(1)).is_empty());
    assert_eq!(column(&connection, Some(2)), vec![(4, 0), (5, 1), (7, 2)]);
    assert_eq!(column(&connection, Some(4)), vec![(6, 0)]);
    let paths = refresh_paths(&connection).unwrap();
    assert_eq!(
        paths.iter().map(|path| path.id).collect::<Vec<_>>(),
        path_ids
    );
    assert_eq!(
        paths
            .iter()
            .map(|path| path.value.clone())
            .collect::<Vec<_>>(),
        vec![vec![2, 4, 6], vec![2, 5], vec![2, 7], vec![1]]
    );

    move_tasks_in_connection(&mut connection, &[5, 4], None, 1).unwrap();
    assert_eq!(
        column(&connection, None),
        vec![(1, 0), (4, 1), (5, 2), (2, 3), (3, 4)]
    );
    assert_eq!(column(&connection, Some(2)), vec![(7, 0)]);
    assert_eq!(refresh_paths(&connection).unwrap()[0].value, vec![4, 6]);
}

#[test]
fn batch_moves_read_current_positions_and_compact_existing_gaps() {
    let mut connection = database();
    connection
        .execute_batch(
            "update tasks set position = 30 where id = 4;
         update tasks set position = 10 where id = 5;
         update tasks set position = 12 where id = 7;",
        )
        .unwrap();
    move_tasks_in_connection(&mut connection, &[4, 5], Some(2), 1).unwrap();
    assert!(column(&connection, Some(1)).is_empty());
    assert_eq!(column(&connection, Some(2)), vec![(7, 0), (5, 1), (4, 2)]);
}

#[test]
fn batch_operations_reject_invalid_selections_and_destinations_without_writes() {
    let mut connection = database();
    let before = task_snapshot(&connection);
    for ids in [
        vec![],
        vec![4, 4],
        vec![99],
        vec![4, 99],
        vec![4, 7],
        vec![1, 4],
    ] {
        assert!(move_tasks_in_connection(&mut connection, &ids, Some(3), 0).is_err());
        assert_eq!(task_snapshot(&connection), before);
        assert!(delete_tasks_in_connection(&mut connection, &ids).is_err());
        assert_eq!(task_snapshot(&connection), before);
    }
    for (ids, parent_id, position) in [
        (vec![1, 2], Some(1), 0),
        (vec![1, 2], Some(6), 0),
        (vec![4, 5], Some(5), 0),
        (vec![4, 5], Some(6), 0),
        (vec![4, 5], Some(99), 0),
        (vec![4, 5], Some(2), -1),
        (vec![4, 5], Some(2), 2),
        (vec![1, 3], None, 2),
    ] {
        assert!(move_tasks_in_connection(&mut connection, &ids, parent_id, position).is_err());
        assert_eq!(task_snapshot(&connection), before);
    }
}

#[test]
fn batch_deletion_cascades_all_selected_subtrees_and_removes_deleted_saved_paths() {
    let mut connection = database();
    connection.execute_batch(
        "INSERT INTO task_groups(id, name, name_key, position) VALUES (1, 'Work', 'work', 0);
         INSERT INTO task_group_memberships(group_id, task_id, position) VALUES (1, 6, 0), (1, 3, 1), (1, 7, 2);"
    ).unwrap();
    for path in ["", "1", "1 4 6", "1 5", "3", "2 7"] {
        add_path_in_connection(&mut connection, path).unwrap();
    }
    let surviving_path_id = refresh_paths(&connection).unwrap()[5].id;
    delete_tasks_in_connection(&mut connection, &[3, 1]).unwrap();
    assert_eq!(
        task_snapshot(&connection),
        vec![(2, None, 0), (7, Some(2), 0)]
    );
    assert_eq!(
        connection
            .query_row("SELECT task_id FROM task_group_memberships", [], |row| row
                .get::<_, i64>(
                0
            ))
            .unwrap(),
        7
    );
    let paths = refresh_paths(&connection).unwrap();
    assert_eq!(paths.len(), 2);
    assert!(paths[0].value.is_empty());
    assert_eq!(paths[1].id, surviving_path_id);
    assert_eq!(paths[1].value, vec![2, 7]);

    delete_tasks_in_connection(&mut connection, &[2]).unwrap();
    assert!(task_snapshot(&connection).is_empty());
    assert_eq!(refresh_paths(&connection).unwrap().len(), 1);
}

#[test]
fn batch_database_failures_roll_back_every_move_and_delete() {
    let mut connection = database();
    add_path_in_connection(&mut connection, "1 4 6").unwrap();
    let before = task_snapshot(&connection);
    connection
        .execute_batch(
            "create trigger reject_selected_move before update on tasks when old.id = 5
             begin select raise(abort, 'Cannot move second selected task'); end;",
        )
        .unwrap();
    assert!(move_tasks_in_connection(&mut connection, &[4, 5], Some(2), 1).is_err());
    assert_eq!(task_snapshot(&connection), before);
    assert_eq!(refresh_paths(&connection).unwrap()[0].value, vec![1, 4, 6]);
    connection
        .execute_batch(
            "drop trigger reject_selected_move;
         create trigger reject_selected_delete before delete on tasks when old.id = 5
             begin select raise(abort, 'Cannot delete second selected task'); end;",
        )
        .unwrap();
    assert!(delete_tasks_in_connection(&mut connection, &[4, 5]).is_err());
    assert_eq!(task_snapshot(&connection), before);
    assert_eq!(refresh_paths(&connection).unwrap()[0].value, vec![1, 4, 6]);
}

#[test]
fn failed_batch_path_refresh_rolls_back_moves_deletions_and_position_compaction() {
    let mut connection = database();
    connection
        .execute("insert into paths(value) values ('invalid')", [])
        .unwrap();
    let before = task_snapshot(&connection);
    assert!(move_tasks_in_connection(&mut connection, &[4, 5], Some(2), 0).is_err());
    assert_eq!(task_snapshot(&connection), before);
    assert!(delete_tasks_in_connection(&mut connection, &[1, 3]).is_err());
    assert_eq!(task_snapshot(&connection), before);
    assert_eq!(
        connection
            .query_row("select value from paths", [], |row| row.get::<_, String>(0))
            .unwrap(),
        "invalid"
    );
}

#[test]
fn task_text_round_trips_long_multiline_unicode_and_search_escapes_wildcards() {
    let mut connection = database();
    let text = format!(
        "A long note\n\nПервая мысль\n{}\n50%_done\\notes",
        "detail ".repeat(2000)
    );
    let task = insert_task(&connection, &text, Some(1)).unwrap();
    assert_eq!(find_task(&connection, task.id).unwrap().name, text);
    assert_eq!(
        children(&connection, Some(1)).unwrap().last().unwrap().id,
        task.id
    );
    assert_eq!(
        search(&connection, "50%_done\\notes").unwrap()[0].id,
        task.id
    );
    assert_eq!(search(&connection, "%").unwrap().len(), 1);
    assert!(search(&connection, "").unwrap().is_empty());
    let updated = "A new first line\n\nAnd a new paragraph.";
    update_name(&connection, task.id, updated).unwrap();
    assert_eq!(find_task(&connection, task.id).unwrap().name, updated);
    assert!(update_name(&connection, task.id, " \n\t").is_err());
    assert!(update_name(&connection, 99, "Missing").is_err());
    assert!(insert_task(&connection, " \n", None).is_err());
    assert!(insert_task(&connection, "Child", Some(99)).is_err());
    let before = task_snapshot(&connection);
    delete_tasks_in_connection(&mut connection, &[task.id]).unwrap();
    assert_eq!(task_snapshot(&connection).len(), before.len() - 1);
}

#[test]
fn batch_add_appends_nonblank_names_in_order_to_the_parent_or_root() {
    let mut connection = database();
    let before = task_snapshot(&connection);
    let blank_names = ["", " \t "].map(String::from);
    assert!(insert_tasks(&mut connection, &blank_names, Some(1)).is_err());
    assert_eq!(task_snapshot(&connection), before);

    let names = ["  Plan work  ", "", " \t", "Check notes"].map(String::from);
    for (parent_id, start_position) in [(Some(1), 2), (None, 3)] {
        insert_tasks(&mut connection, &names, parent_id).unwrap();
        let tasks = children(&connection, parent_id).unwrap();
        let added: Vec<_> = tasks[start_position as usize..]
            .iter()
            .map(|task| (task.name.as_str(), task.parent_id, task.position))
            .collect();
        assert_eq!(
            added,
            [
                ("Plan work", parent_id, start_position),
                ("Check notes", parent_id, start_position + 1),
            ]
        );
    }
}

#[test]
fn batch_add_rolls_back_when_a_later_task_cannot_be_inserted() {
    let mut connection = database();
    let before = task_snapshot(&connection);
    connection
        .execute_batch(
            "create trigger reject_batch_task before insert on tasks when new.name = 'Second task'
             begin select raise(abort, 'Cannot insert second task'); end;",
        )
        .unwrap();

    let names = ["First task", "Second task"].map(String::from);
    let error = insert_tasks(&mut connection, &names, Some(1)).unwrap_err();
    assert!(error.contains("Cannot insert second task"));
    assert_eq!(task_snapshot(&connection), before);
}

#[test]
fn task_path_rejects_cycles_and_missing_tasks() {
    let connection = database();
    assert_eq!(task_path(&connection, 6).unwrap(), vec![1, 4, 6]);
    assert!(task_path(&connection, 99).is_err());
    connection
        .execute("UPDATE tasks SET parent_id = 6 WHERE id = 1", [])
        .unwrap();
    assert!(task_path(&connection, 6).is_err());
}

#[test]
fn random_task_handles_an_empty_database_and_returns_the_full_task() {
    let mut connection = Connection::open_in_memory().unwrap();
    crate::schema::initialize_database(&mut connection, false).unwrap();
    assert!(random_task(&connection).unwrap().is_none());

    let text = "Only task\n\nWith a second paragraph.";
    let inserted = insert_task(&connection, text, None).unwrap();
    let task = random_task(&connection).unwrap().unwrap();
    assert_eq!(task.id, inserted.id);
    assert_eq!(task.name, text);
    assert_eq!(task.parent_id, None);
    assert_eq!(task.position, 0);
    assert!(!task.has_children);
}

#[test]
fn random_task_returns_current_hierarchy_details_without_changing_tasks() {
    let connection = database();
    let before = task_snapshot(&connection);
    for _ in 0..20 {
        let task = random_task(&connection).unwrap().unwrap();
        let stored = find_task(&connection, task.id).unwrap();
        assert_eq!(task.name, stored.name);
        assert_eq!(task.parent_id, stored.parent_id);
        assert_eq!(task.position, stored.position);
        assert_eq!(task.has_children, stored.has_children);
        assert_eq!(
            task_path(&connection, task.id).unwrap().last(),
            Some(&task.id)
        );
    }
    assert_eq!(task_snapshot(&connection), before);
}
