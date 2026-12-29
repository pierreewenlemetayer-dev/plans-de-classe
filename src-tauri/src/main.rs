#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod storage;

use rusqlite::Connection;
use std::{path::PathBuf, sync::Mutex};
use tauri::{Manager, State};

struct Db {
    connection: Mutex<Connection>,
    backup_dir: PathBuf,
}

#[tauri::command]
fn read_theme(db: State<'_, Db>) -> Result<bool, String> {
    let conn = db.connection.lock().map_err(|error| error.to_string())?;
    storage::read_theme(&conn).map_err(|error| error.to_string())
}

#[tauri::command]
fn write_theme(db: State<'_, Db>, dark: bool) -> Result<Option<String>, String> {
    let conn = db.connection.lock().map_err(|error| error.to_string())?;
    storage::write_theme(&conn, dark).map_err(|error| error.to_string())?;
    let warning = storage::backup_daily(&conn, &db.backup_dir, chrono::Local::now().date_naive())
        .err()
        .map(|_| "Réglage enregistré, mais sauvegarde de sécurité impossible".to_string());
    Ok(warning)
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let backup_dir = dir.join("sauvegardes");
            let mut conn = Connection::open(dir.join("plans-de-classe.sqlite3"))?;
            storage::initialize(&mut conn, &backup_dir)?;
            app.manage(Db { connection: Mutex::new(conn), backup_dir });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![read_theme, write_theme])
        .run(tauri::generate_context!())
        .expect("Impossible de lancer Plans de classe");
}
