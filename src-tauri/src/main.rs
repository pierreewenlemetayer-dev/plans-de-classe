#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod storage;
mod classes;
mod grouping;
use serde::Serialize;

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


#[derive(Serialize)]
struct Mutation<T> {
    value: T,
    warning: Option<String>,
}

fn saved<T>(db: &Db, conn: &Connection, value: T) -> Mutation<T> {
    let warning = storage::backup_daily(conn, &db.backup_dir, chrono::Local::now().date_naive())
        .err().map(|_| "Données enregistrées, mais sauvegarde de sécurité impossible".to_string());
    Mutation { value, warning }
}

#[tauri::command]
fn list_classes(db: State<'_, Db>) -> Result<Vec<classes::ClassSummary>, String> {
    let conn = db.connection.lock().map_err(|e| e.to_string())?;
    classes::list_classes(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn create_class(db: State<'_, Db>, name: String) -> Result<Mutation<i64>, String> {
    let mut conn = db.connection.lock().map_err(|e| e.to_string())?;
    let id = classes::create_class(&mut conn, &name).map_err(|e| e.to_string())?;
    Ok(saved(&db, &conn, id))
}

#[tauri::command]
fn rename_class(db: State<'_, Db>, id: i64, name: String) -> Result<Mutation<()>, String> {
    let mut conn = db.connection.lock().map_err(|e| e.to_string())?;
    classes::rename_class(&mut conn, id, &name).map_err(|e| e.to_string())?;
    Ok(saved(&db, &conn, ()))
}

#[tauri::command]
fn list_students(db: State<'_, Db>, class_id: i64) -> Result<Vec<classes::Student>, String> {
    let conn = db.connection.lock().map_err(|e| e.to_string())?;
    classes::list_students(&conn, class_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn add_students(db: State<'_, Db>, class_id: i64, names: Vec<classes::StudentName>) -> Result<Mutation<()>, String> {
    let mut conn = db.connection.lock().map_err(|e| e.to_string())?;
    classes::add_students(&mut conn, class_id, names).map_err(|e| e.to_string())?;
    Ok(saved(&db, &conn, ()))
}

#[tauri::command]
fn update_student(db: State<'_, Db>, id: i64, field: String, value: String) -> Result<Mutation<classes::Student>, String> {
    let conn = db.connection.lock().map_err(|e| e.to_string())?;
    let student = classes::update_student(&conn, id, &field, &value).map_err(|e| e.to_string())?;
    Ok(saved(&db, &conn, student))
}


#[tauri::command]
fn list_groups(db: State<'_, Db>, class_id:i64) -> Result<Vec<grouping::Group>,String>{
    let conn=db.connection.lock().map_err(|e|e.to_string())?;
    grouping::list_groups(&conn,class_id).map_err(|e|e.to_string())
}
#[tauri::command]
fn save_group(db: State<'_,Db>,class_id:i64,group_id:Option<i64>,name:String,member_ids:Vec<i64>)->Result<Mutation<i64>,String>{
    let mut conn=db.connection.lock().map_err(|e|e.to_string())?;
    let id=grouping::save_group(&mut conn,class_id,group_id,&name,member_ids).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,id))
}
#[tauri::command]
fn delete_group(db:State<'_,Db>,class_id:i64,id:i64)->Result<Mutation<()>,String>{
    let conn=db.connection.lock().map_err(|e|e.to_string())?;
    grouping::delete_group(&conn,class_id,id).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,()))
}
#[tauri::command]
fn list_relations(db:State<'_,Db>,class_id:i64)->Result<Vec<grouping::Relation>,String>{
    let conn=db.connection.lock().map_err(|e|e.to_string())?;
    grouping::list_relations(&conn,class_id).map_err(|e|e.to_string())
}
#[tauri::command]
fn set_relation(db:State<'_,Db>,class_id:i64,first:i64,second:i64,kind:String,strength:String)->Result<Mutation<()>,String>{
    let mut conn=db.connection.lock().map_err(|e|e.to_string())?;
    grouping::set_relation(&mut conn,class_id,first,second,&kind,&strength).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,()))
}
#[tauri::command]
fn delete_relation(db:State<'_,Db>,class_id:i64,first:i64,second:i64,kind:String)->Result<Mutation<()>,String>{
    let conn=db.connection.lock().map_err(|e|e.to_string())?;
    grouping::delete_relation(&conn,class_id,first,second,&kind).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,()))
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
        .invoke_handler(tauri::generate_handler![read_theme, write_theme, list_classes, create_class, rename_class, list_students, add_students, update_student, list_groups, save_group, delete_group, list_relations, set_relation, delete_relation])
        .run(tauri::generate_context!())
        .expect("Impossible de lancer Plans de classe");
}
