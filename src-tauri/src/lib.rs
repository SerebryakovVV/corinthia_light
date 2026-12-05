pub mod db;
mod schema;
pub mod task_groups;
use std::{ffi::OsStr, path::PathBuf, sync::Mutex};

/// Development keeps its mock data in the project; release builds use the
/// current Windows user's Local AppData, regardless of where the EXE is moved.
pub fn database_path() -> Result<PathBuf, String> {
    database_path_for(
        cfg!(debug_assertions),
        std::env::var_os("LOCALAPPDATA").as_deref(),
    )
}

fn database_path_for(development: bool, local_app_data: Option<&OsStr>) -> Result<PathBuf, String> {
    if development {
        return Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("The app source directory has a parent")
            .join("db.db"));
    }
    let directory = local_app_data
        .filter(|value| !value.is_empty())
        .ok_or("LOCALAPPDATA is missing or empty; cannot locate Corinthia Light's database")?;
    let directory = PathBuf::from(directory);
    if !directory.is_absolute() {
        return Err("LOCALAPPDATA must be an absolute directory path".into());
    }
    let installed_database = directory.join("Corinthia Light").join("db.db");
    let legacy_database = directory.join("corinthia_light").join("db.db");
    if !installed_database.exists() && legacy_database.is_file() {
        return Ok(legacy_database);
    }
    Ok(installed_database)
}

pub fn run() {
    let path = database_path().expect("Failed to locate Corinthia Light database");
    std::fs::create_dir_all(path.parent().expect("The database path has a parent"))
        .expect("Failed to create Corinthia Light data directory");
    let mut connection =
        rusqlite::Connection::open(path).expect("Failed to open Corinthia Light database");
    schema::initialize_database(&mut connection, cfg!(debug_assertions))
        .expect("Failed to initialize Corinthia Light database");
    tauri::Builder::default()
        .manage(db::DbConnection(Mutex::new(connection)))
        .invoke_handler(tauri::generate_handler![
            db::move_task,
            db::move_tasks,
            db::delete_task,
            db::delete_tasks,
            db::get_tasks_by_parent_id,
            db::search_tasks,
            db::add_task,
            db::add_tasks,
            db::get_task,
            db::get_random_task,
            db::get_task_path,
            db::rename_task,
            db::get_paths,
            db::add_path,
            db::delete_path,
            task_groups::get_unsorted_tasks,
            task_groups::add_unsorted_tasks,
            task_groups::rename_unsorted_task,
            task_groups::delete_unsorted_task,
            task_groups::file_unsorted_task,
            task_groups::get_task_groups,
            task_groups::create_task_group,
            task_groups::rename_task_group,
            task_groups::delete_task_group,
            task_groups::set_task_group_collapsed,
            task_groups::get_task_group_ids,
            task_groups::set_task_group_membership,
            task_groups::reorder_task_groups,
            task_groups::reorder_group_tasks,
        ])
        .run(tauri::generate_context!())
        .expect("Error while running Corinthia Light");
}

#[cfg(test)]
mod tests {
    #[test]
    fn development_uses_the_project_database_without_local_app_data() {
        let path = super::database_path_for(true, None).unwrap();
        assert_eq!(
            path,
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .unwrap()
                .join("db.db")
        );
    }

    #[test]
    fn release_uses_the_supplied_local_app_data_directory() {
        let local_app_data = std::env::temp_dir().join("corinthia-light-path-test");
        let path = super::database_path_for(false, Some(local_app_data.as_os_str())).unwrap();
        assert_eq!(path, local_app_data.join("Corinthia Light").join("db.db"));
        assert_ne!(path, super::database_path_for(true, None).unwrap());
    }

    #[test]
    fn release_rejects_missing_empty_or_relative_local_app_data() {
        assert!(super::database_path_for(false, None).is_err());
        assert!(super::database_path_for(false, Some(std::ffi::OsStr::new(""))).is_err());
        assert!(super::database_path_for(false, Some(std::ffi::OsStr::new("relative"))).is_err());
    }
}
