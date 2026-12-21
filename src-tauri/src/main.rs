#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use tauri::{Manager, State};
use rusqlite::Connection;
use std::sync::Mutex;
struct Db(Mutex<Connection>);
#[tauri::command]
fn read_theme(db: State<'_, Db>) -> Result<bool,String> {
 let conn=db.0.lock().map_err(|e|e.to_string())?;
 conn.query_row("SELECT value FROM settings WHERE key='dark'",[],|r|r.get::<_,i64>(0)).map(|v|v!=0).map_err(|e|e.to_string())
}
#[tauri::command]
fn write_theme(db: State<'_, Db>,dark:bool)->Result<(),String>{
 let conn=db.0.lock().map_err(|e|e.to_string())?;
 conn.execute("UPDATE settings SET value=?1 WHERE key='dark'",[if dark {1} else {0}]).map(|_|()).map_err(|e|e.to_string())
}
fn main(){
 tauri::Builder::default().setup(|app|{
 let dir=app.path().app_local_data_dir()?;
 std::fs::create_dir_all(&dir)?;
 let conn=Connection::open(dir.join("plans-de-classe.sqlite3"))?;
 conn.execute_batch("PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value INTEGER NOT NULL); INSERT OR IGNORE INTO settings VALUES('dark',0);")?;
 app.manage(Db(Mutex::new(conn)));
 Ok(())
 }).invoke_handler(tauri::generate_handler![read_theme,write_theme]).run(tauri::generate_context!()).expect("Impossible de lancer Plans de classe");
}
