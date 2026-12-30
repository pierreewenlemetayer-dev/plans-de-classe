#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod storage;
mod classes;
mod grouping;
mod backups;
mod lifecycle;
mod rooms;
mod plans;
mod documents;
mod recovery;
use fs2::FileExt;
use tauri_plugin_dialog::DialogExt;
use serde::Serialize;

use rusqlite::Connection;
use std::{path::{Path,PathBuf},ops::{Deref,DerefMut},sync::{Mutex,MutexGuard,atomic::{AtomicU64,Ordering}}};
use tauri::{Manager, State};

struct Db {
    session: Mutex<Session>,
    room_history: Mutex<rooms::History>,
    backup_dir: PathBuf,
    app_dir: PathBuf,
    pending_restore: Mutex<Option<(u64,backups::Prepared)>>,
    next_ticket: AtomicU64,
}


// A broken database must not abort Tauri setup. Ordinary commands can only
// obtain a connection when the current session is fully initialized.
struct Session{
    live:Option<Connection>,
    instance_lock:Option<std::fs::File>,
    problem:Option<recovery::Problem>,
}
impl Session{
    fn new()->Self{Self{live:None,instance_lock:None,problem:None}}
    fn retry(&mut self,dir:&Path,backup_dir:&Path){
        if self.live.is_some(){return;}
        if self.instance_lock.is_none(){
            let locked=(||->std::io::Result<std::fs::File>{
                std::fs::create_dir_all(dir)?;
                let lock=std::fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(dir.join("app.lock"))?;
                FileExt::try_lock_exclusive(&lock).map_err(|_|std::io::Error::new(std::io::ErrorKind::AlreadyExists,"Plans de classe est déjà ouvert ou ses données sont verrouillées."))?;
                Ok(lock)
            })();
            match locked{
                Ok(lock)=>self.instance_lock=Some(lock),
                Err(e)=>{self.problem=Some(recovery::Problem{message:format!("Accès aux données impossible : {e}. Ferme l'autre instance ou vérifie les droits d'accès, puis réessaie."),can_recover:false});return;}
            }
        }
        match recovery::open_live(dir,backup_dir){
            Ok(conn)=>{self.live=Some(conn);self.problem=None;},
            Err(problem)=>self.problem=Some(problem),
        }
    }
    fn can_recover(&self)->bool{self.live.is_none()&&self.instance_lock.is_some()&&self.problem.as_ref().is_some_and(|p|p.can_recover)}
    fn require_recovery(&self)->Result<(),String>{if self.can_recover(){Ok(())}else{Err("La récupération d'urgence n'est pas disponible dans cet état.".into())}}
}
struct Active<'a>(MutexGuard<'a,Session>);
impl Deref for Active<'_>{
    type Target=Connection;
    fn deref(&self)->&Connection{self.0.live.as_ref().expect("active connection checked")}
}
impl DerefMut for Active<'_>{
    fn deref_mut(&mut self)->&mut Connection{self.0.live.as_mut().expect("active connection checked")}
}
impl Db{
    fn active(&self)->Result<Active<'_>,String>{
        let guard=self.session.lock().map_err(|e|e.to_string())?;
        if guard.live.is_none(){return Err("Base indisponible : utilise l'écran de récupération.".into());}
        Ok(Active(guard))
    }
    fn allow_backups(&self)->Result<(),String>{
        let state=self.session.lock().map_err(|e|e.to_string())?;
        if state.live.is_some()||state.can_recover(){Ok(())}else{Err("Accès aux sauvegardes indisponible : vérifie que le logiciel n'est pas déjà ouvert.".into())}
    }
}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
struct StartupStatus{ready:bool,dark:bool,can_recover:bool,message:String}
fn status_of(state:&Session)->StartupStatus{
    if let Some(conn)=state.live.as_ref(){
        if let Ok(dark)=storage::read_theme(conn){return StartupStatus{ready:true,dark,can_recover:false,message:"Données ouvertes.".into()};}
    }
    StartupStatus{ready:false,dark:false,can_recover:state.can_recover(),message:state.problem.as_ref().map(|p|p.message.clone()).unwrap_or_else(||"Stockage indisponible.".into())}
}
#[tauri::command]
fn recovery_status(window:tauri::WebviewWindow,db:State<'_,Db>)->Result<StartupStatus,String>{
    if window.label()!="main"{return Err("Commande réservée à la fenêtre principale.".into());}
    let state=db.session.lock().map_err(|e|e.to_string())?;
    Ok(status_of(&state))
}
#[tauri::command]
async fn retry_startup(window:tauri::WebviewWindow,db:State<'_,Db>)->Result<StartupStatus,String>{
    if window.label()!="main"{return Err("Commande réservée à la fenêtre principale.".into());}
    let mut pending=db.pending_restore.lock().map_err(|e|e.to_string())?;
    *pending=None;
    let mut state=db.session.lock().map_err(|e|e.to_string())?;
    state.retry(&db.app_dir,&db.backup_dir);
    Ok(status_of(&state))
}

#[derive(Serialize)]
#[serde(rename_all="camelCase")]
struct EmergencyResult{dark:bool,original_archive:Option<String>}
fn activate_recovered(state:&mut Session,installed:recovery::Installed)->Result<EmergencyResult,String>{
    let dark=storage::read_theme(&installed.connection).map_err(|e|e.to_string())?;
    state.live=Some(installed.connection);state.problem=None;
    Ok(EmergencyResult{dark,original_archive:installed.original_archive})
}
#[tauri::command]
async fn recover_from_backup(window:tauri::WebviewWindow,db:State<'_,Db>,ticket:u64,confirmed:bool)->Result<EmergencyResult,String>{
    if window.label()!="main"||!confirmed{return Err("Confirmation de récupération requise.".into());}
    let mut pending=db.pending_restore.lock().map_err(|e|e.to_string())?;
    let prepared=match pending.as_ref(){Some((actual,p)) if *actual==ticket=>p,_=>return Err("L'aperçu a expiré. Sélectionne à nouveau la sauvegarde.".into())};
    let mut state=db.session.lock().map_err(|e|e.to_string())?;
    state.require_recovery()?;
    let installed=recovery::install(&db.app_dir,&db.backup_dir,&prepared.connection)
        .map_err(|e|format!("Récupération non terminée : {e}. Les fichiers originaux éventuellement copiés sont conservés dans le dossier des sauvegardes."))?;
    let result=activate_recovered(&mut state,installed)?;
    *pending=None;
    Ok(result)
}
#[tauri::command]
async fn recover_empty(window:tauri::WebviewWindow,db:State<'_,Db>,confirmation:String)->Result<EmergencyResult,String>{
    if window.label()!="main"||confirmation!="VIDE"{return Err("Confirmation de nouveau départ incorrecte.".into());}
    let pending=db.pending_restore.lock().map_err(|e|e.to_string())?;
    if pending.is_some(){return Err("Annule d'abord l'aperçu de la sauvegarde.".into());}
    let mut state=db.session.lock().map_err(|e|e.to_string())?;
    state.require_recovery()?;
    let blank=recovery::empty_database(&db.backup_dir).map_err(|e|e.to_string())?;
    let installed=recovery::install(&db.app_dir,&db.backup_dir,&blank)
        .map_err(|e|format!("Nouveau départ non terminé : {e}. Les fichiers originaux éventuellement copiés sont conservés dans le dossier des sauvegardes."))?;
    activate_recovered(&mut state,installed)
}

#[tauri::command]
fn read_theme(db: State<'_, Db>) -> Result<bool, String> {
    let conn = db.active()?;
    storage::read_theme(&conn).map_err(|error| error.to_string())
}

#[tauri::command]
fn write_theme(db: State<'_, Db>, dark: bool) -> Result<Option<String>, String> {
    let conn = db.active()?;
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
fn school_year_overview(window:tauri::WebviewWindow,db:State<'_,Db>)->Result<lifecycle::YearOverview,String>{
    if window.label()!="main"{return Err("Commande réservée à la fenêtre principale.".into());}
    let conn=db.active()?;
    lifecycle::year_overview(&conn).map_err(|e|e.to_string())
}
#[tauri::command]
fn set_school_year(window:tauri::WebviewWindow,db:State<'_,Db>,expected:Option<i64>,year:i64)->Result<Mutation<lifecycle::YearOverview>,String>{
    if window.label()!="main"{return Err("Commande réservée à la fenêtre principale.".into());}
    let conn=db.active()?;
    lifecycle::set_school_year(&conn,expected,year).map_err(|e|e.to_string())?;
    let overview=lifecycle::year_overview(&conn).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,overview))
}

#[derive(Serialize)]
#[serde(rename_all="camelCase")]
struct YearResetResult{
    overview:lifecycle::YearOverview,
    dark:bool,
    removed_backups:usize,
    warning:Option<String>,
}
fn reset_year_data(app:&tauri::AppHandle,db:&Db,expected:lifecycle::YearOverview,action:lifecycle::ResetAction,confirmation:&str)->Result<YearResetResult,String>{
    let pending=db.pending_restore.lock().map_err(|e|e.to_string())?;
    if pending.is_some(){return Err("Annule d'abord la restauration préparée.".into());}
    let mut conn=db.active()?;
    let mut history=db.room_history.lock().map_err(|e|e.to_string())?;
    let previous_dark=storage::read_theme(&conn).map_err(|e|e.to_string())?;
    let result=lifecycle::reset_year(&mut conn,&db.backup_dir,&expected,action,confirmation).map_err(|e|e.to_string())?;
    history.clear();
    drop(history);drop(conn);drop(pending);
    // The projected snapshot is memory-only, but may still contain old names.
    let projection_warning=invalidate_projection(app);
    let mut overview=expected;
    overview.classes=0;overview.active=0;overview.retired=0;overview.groups=0;overview.relations=0;overview.plans=0;
    let dark=match action{
        lifecycle::ResetAction::NewYear(year)=>{overview.year=Some(year);previous_dark},
        lifecycle::ResetAction::Factory=>{overview.year=None;overview.rooms=0;false},
    };
    Ok(YearResetResult{overview,dark,removed_backups:result.removed_backups,warning:combine_warning(result.warning,projection_warning)})
}
#[tauri::command]
async fn begin_school_year(app:tauri::AppHandle,window:tauri::WebviewWindow,db:State<'_,Db>,expected:lifecycle::YearOverview,year:i64,confirmation:String)->Result<YearResetResult,String>{
    if window.label()!="main"{return Err("Commande réservée à la fenêtre principale.".into());}
    reset_year_data(&app,&db,expected,lifecycle::ResetAction::NewYear(year),&confirmation)
}
#[tauri::command]
async fn reset_application_data(app:tauri::AppHandle,window:tauri::WebviewWindow,db:State<'_,Db>,expected:lifecycle::YearOverview,confirmation:String)->Result<YearResetResult,String>{
    if window.label()!="main"{return Err("Commande réservée à la fenêtre principale.".into());}
    reset_year_data(&app,&db,expected,lifecycle::ResetAction::Factory,&confirmation)
}

#[tauri::command]
fn list_classes(db: State<'_, Db>) -> Result<Vec<classes::ClassSummary>, String> {
    let conn = db.active()?;
    classes::list_classes(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn create_class(db: State<'_, Db>, name: String) -> Result<Mutation<i64>, String> {
    let mut conn = db.active()?;
    let id = classes::create_class(&mut conn, &name).map_err(|e| e.to_string())?;
    Ok(saved(&db, &conn, id))
}

#[tauri::command]
fn rename_class(db: State<'_, Db>, id: i64, name: String) -> Result<Mutation<()>, String> {
    let mut conn = db.active()?;
    classes::rename_class(&mut conn, id, &name).map_err(|e| e.to_string())?;
    Ok(saved(&db, &conn, ()))
}

#[tauri::command]
fn list_students(db: State<'_, Db>, class_id: i64) -> Result<Vec<classes::Student>, String> {
    let conn = db.active()?;
    classes::list_students(&conn, class_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn add_students(db: State<'_, Db>, class_id: i64, names: Vec<classes::StudentName>) -> Result<Mutation<()>, String> {
    let mut conn = db.active()?;
    classes::add_students(&mut conn, class_id, names).map_err(|e| e.to_string())?;
    Ok(saved(&db, &conn, ()))
}

#[tauri::command]
fn update_student(db: State<'_, Db>, id: i64, field: String, value: String) -> Result<Mutation<classes::Student>, String> {
    let conn = db.active()?;
    let student = classes::update_student(&conn, id, &field, &value).map_err(|e| e.to_string())?;
    Ok(saved(&db, &conn, student))
}


#[tauri::command]
fn list_groups(db: State<'_, Db>, class_id:i64) -> Result<Vec<grouping::Group>,String>{
    let conn=db.active()?;
    grouping::list_groups(&conn,class_id).map_err(|e|e.to_string())
}
#[tauri::command]
fn save_group(db: State<'_,Db>,class_id:i64,group_id:Option<i64>,name:String,member_ids:Vec<i64>)->Result<Mutation<i64>,String>{
    let mut conn=db.active()?;
    let id=grouping::save_group(&mut conn,class_id,group_id,&name,member_ids).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,id))
}
#[tauri::command]
fn delete_group(db:State<'_,Db>,class_id:i64,id:i64)->Result<Mutation<()>,String>{
    let conn=db.active()?;
    let used:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM plans WHERE group_id=?1)",[id],|r|r.get(0)).map_err(|e|e.to_string())?;
    if used{return Err("Ce groupe contient des plans. Supprime les plans concernés avant de supprimer le groupe.".into());}
    grouping::delete_group(&conn,class_id,id).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,()))
}
#[tauri::command]
fn list_relations(db:State<'_,Db>,class_id:i64)->Result<Vec<grouping::Relation>,String>{
    let conn=db.active()?;
    grouping::list_relations(&conn,class_id).map_err(|e|e.to_string())
}
#[tauri::command]
fn set_relation(db:State<'_,Db>,class_id:i64,first:i64,second:i64,kind:String,strength:String)->Result<Mutation<()>,String>{
    let mut conn=db.active()?;
    grouping::set_relation(&mut conn,class_id,first,second,&kind,&strength).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,()))
}
#[tauri::command]
fn delete_relation(db:State<'_,Db>,class_id:i64,first:i64,second:i64,kind:String)->Result<Mutation<()>,String>{
    let conn=db.active()?;
    grouping::delete_relation(&conn,class_id,first,second,&kind).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,()))
}


#[tauri::command]
fn transfer_student(db:State<'_,Db>,id:i64,target:i64)->Result<Mutation<()>,String>{
    let mut conn=db.active()?;
    lifecycle::transfer_student(&mut conn,id,target).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,()))
}

fn delete_permanently(app:&tauri::AppHandle,db:&Db,target:lifecycle::DeleteTarget)->Result<Mutation<usize>,String>{
    let mut pending=db.pending_restore.lock().map_err(|e|e.to_string())?;
    *pending=None;
    let mut conn=db.active()?;
    let result=lifecycle::permanently_delete(&mut conn,&db.backup_dir,target).map_err(|e|e.to_string())?;
    drop(conn);drop(pending);
    Ok(Mutation{value:result.removed_backups,warning:combine_warning(result.warning,invalidate_projection(app))})
}
#[tauri::command]
fn permanently_delete_student(app:tauri::AppHandle,db:State<'_,Db>,id:i64)->Result<Mutation<usize>,String>{
    delete_permanently(&app,&db,lifecycle::DeleteTarget::Student(id))
}
#[tauri::command]
fn permanently_delete_class(app:tauri::AppHandle,db:State<'_,Db>,id:i64)->Result<Mutation<usize>,String>{
    delete_permanently(&app,&db,lifecycle::DeleteTarget::Class(id))
}

#[tauri::command]
fn list_plans(db:State<'_,Db>)->Result<Vec<plans::Summary>,String>{
    let conn=db.active()?;
    plans::list(&conn).map_err(|e|e.to_string())
}
#[tauri::command]
fn list_plan_history(db:State<'_,Db>,class_id:i64)->Result<Vec<plans::HistoryPlan>,String>{
    let conn=db.active()?;
    plans::history(&conn,class_id).map_err(|e|e.to_string())
}
#[tauri::command]
fn get_plan(db:State<'_,Db>,id:i64)->Result<plans::Plan,String>{
    let conn=db.active()?;
    plans::get(&conn,id).map_err(|e|e.to_string())
}
#[tauri::command]
fn create_plan(db:State<'_,Db>,class_id:i64,group_id:Option<i64>,room_id:i64,source:Option<i64>)->Result<Mutation<plans::Plan>,String>{
    let mut conn=db.active()?;
    let plan=plans::create(&mut conn,class_id,group_id,room_id,source).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,plan))
}
#[tauri::command]
fn save_plan(db:State<'_,Db>,id:i64,name:String,entries:Vec<plans::Entry>,settings:plans::Settings,validate:bool,accept_partial:bool)->Result<Mutation<plans::Plan>,String>{
    let mut conn=db.active()?;
    let plan=plans::save(&mut conn,id,&name,entries,settings,validate,accept_partial).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,plan))
}
#[tauri::command]
fn refresh_plan(db:State<'_,Db>,id:i64)->Result<Mutation<plans::Plan>,String>{
    let mut conn=db.active()?;
    let plan=plans::refresh(&mut conn,id).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,plan))
}
#[tauri::command]
fn delete_plan(db:State<'_,Db>,id:i64)->Result<Mutation<()>,String>{
    let conn=db.active()?;
    plans::delete(&conn,id).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,()))
}

#[tauri::command]
fn list_rooms(db:State<'_,Db>)->Result<Vec<rooms::Room>,String>{
    let conn=db.active()?;
    let history=db.room_history.lock().map_err(|e|e.to_string())?;
    let mut list=rooms::list_rooms(&conn).map_err(|e|e.to_string())?;
    for room in &mut list{history.annotate(room);}
    Ok(list)
}
#[tauri::command]
fn create_room(db:State<'_,Db>,name:String,layout:rooms::Layout)->Result<Mutation<rooms::Room>,String>{
    let mut conn=db.active()?;
    let room=rooms::create_room(&mut conn,&name,layout).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,room))
}
#[tauri::command]
fn save_room(db:State<'_,Db>,id:i64,name:String,layout:rooms::Layout)->Result<Mutation<rooms::Room>,String>{
    let mut conn=db.active()?;
    let mut history=db.room_history.lock().map_err(|e|e.to_string())?;
    let room=history.edit(&mut conn,id,&name,layout).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,room))
}
#[tauri::command]
fn delete_room(db:State<'_,Db>,id:i64)->Result<Mutation<()>,String>{
    let conn=db.active()?;
    let mut history=db.room_history.lock().map_err(|e|e.to_string())?;
    let used:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM plans WHERE room_id=?1)",[id],|r|r.get(0)).map_err(|e|e.to_string())?;
    if used{return Err("Cette salle est utilisée dans des plans. Supprime les plans concernés avant de supprimer la salle.".into());}
    rooms::delete_room(&conn,id).map_err(|e|e.to_string())?;
    history.forget(id);
    Ok(saved(&db,&conn,()))
}

#[tauri::command]
fn step_room_history(db:State<'_,Db>,id:i64,redo:bool)->Result<Mutation<rooms::Room>,String>{
    let mut conn=db.active()?;
    let mut history=db.room_history.lock().map_err(|e|e.to_string())?;
    let room=history.step(&mut conn,id,redo).map_err(|e|e.to_string())?;
    Ok(saved(&db,&conn,room))
}

#[derive(Serialize)]
#[serde(rename_all="camelCase")]
struct RestorePreview {
    ticket: u64,
    preview: backups::Preview,
}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
struct RestoreResult {
    dark: bool,
    safety: backups::BackupInfo,
    warning: Option<String>,
}

fn stage_backup(db:&Db,path:&std::path::Path)->Result<RestorePreview,String>{
    let mut pending=db.pending_restore.lock().map_err(|e|e.to_string())?;
    *pending=None;
    db.allow_backups()?;
    let ready=backups::prepare(path).map_err(|e|e.to_string())?;
    let ticket=db.next_ticket.fetch_add(1,Ordering::Relaxed);
    let preview=ready.preview.clone();
    *pending=Some((ticket,ready));
    Ok(RestorePreview{ticket,preview})
}

#[tauri::command]
fn list_backups(db:State<'_,Db>)->Result<Vec<backups::BackupInfo>,String>{
    db.allow_backups()?;
    backups::list_managed(&db.backup_dir).map_err(|e|e.to_string())
}

#[tauri::command]
async fn export_backup(app:tauri::AppHandle,db:State<'_,Db>)->Result<Option<String>,String>{
    let suggestion=format!("Plans-de-classe-{}.plcbackup",chrono::Local::now().format("%Y-%m-%d-%H%M"));
    let chosen=app.dialog().file().set_title("Enregistrer une sauvegarde").set_file_name(suggestion)
        .add_filter("Sauvegarde Plans de classe",&["plcbackup"]).blocking_save_file();
    let Some(chosen)=chosen else{return Ok(None);};
    let path=chosen.into_path().map_err(|e|e.to_string())?;
    let conn=db.active()?;
    let exported=backups::export(&conn,&db.app_dir,&path).map_err(|e|e.to_string())?;
    Ok(Some(exported.file_name().unwrap_or_default().to_string_lossy().into_owned()))
}

#[tauri::command]
async fn preview_external_backup(app:tauri::AppHandle,db:State<'_,Db>)->Result<Option<RestorePreview>,String>{
    db.allow_backups()?;
    *db.pending_restore.lock().map_err(|e|e.to_string())?=None;
    let chosen=app.dialog().file().set_title("Choisir une sauvegarde Plans de classe")
        .add_filter("Sauvegardes Plans de classe",&["plcbackup","sqlite3"]).blocking_pick_file();
    let Some(chosen)=chosen else{return Ok(None);};
    let path=chosen.into_path().map_err(|e|e.to_string())?;
    stage_backup(&db,&path).map(Some)
}
#[tauri::command]
async fn preview_local_backup(db:State<'_,Db>,id:String)->Result<RestorePreview,String>{
    db.allow_backups()?;
    *db.pending_restore.lock().map_err(|e|e.to_string())?=None;
    let path=backups::managed_path(&db.backup_dir,&id).map_err(|e|e.to_string())?;
    stage_backup(&db,&path)
}
#[tauri::command]
fn cancel_restore(db:State<'_,Db>)->Result<(),String>{
    *db.pending_restore.lock().map_err(|e|e.to_string())?=None;
    Ok(())
}
#[tauri::command]
async fn restore_backup(app:tauri::AppHandle,db:State<'_,Db>,ticket:u64)->Result<RestoreResult,String>{
    let mut pending=db.pending_restore.lock().map_err(|e|e.to_string())?;
    let prepared=match pending.as_ref(){
        Some((actual,backup)) if *actual==ticket=>backup,
        _=>return Err("L'aperçu a expiré. Sélectionne à nouveau la sauvegarde.".into()),
    };
    let dark=storage::read_theme(&prepared.connection).map_err(|e|e.to_string())?;
    let mut conn=db.active()?;
    let mut history=db.room_history.lock().map_err(|e|e.to_string())?;
    let safety=backups::restore(&mut conn,&db.backup_dir,prepared).map_err(|e|e.to_string())?;
    history.clear();
    *pending=None;
    let warning=storage::backup_daily(&conn,&db.backup_dir,chrono::Local::now().date_naive()).err()
        .map(|_|"Restauration réussie, mais la copie quotidienne n'a pas pu être actualisée.".to_string());
    drop(history);drop(conn);drop(pending);
    Ok(RestoreResult{dark,safety,warning:combine_warning(warning,invalidate_projection(&app))})
}


// Only the sanitized public drawing crosses into the projection window.
// No database access is involved in refreshing this snapshot.
#[derive(Default)]
struct Projection { scene: Mutex<Option<serde_json::Value>> }

fn combine_warning(a:Option<String>,b:Option<String>)->Option<String>{
    match (a,b){(Some(a),Some(b))=>Some(format!("{a} {b}")),(Some(a),None)|(None,Some(a))=>Some(a),(None,None)=>None}
}
fn invalidate_projection(app:&tauri::AppHandle)->Option<String>{
    let state=app.state::<Projection>();
    let cleared=match state.scene.lock(){Ok(mut scene)=>{*scene=None;true},Err(poisoned)=>{*poisoned.into_inner()=None;false}};
    let closed=app.get_webview_window("projection").map_or(true,|w|w.close().is_ok());
    if !cleared||!closed{Some("L'ancienne projection a été invalidée ; si sa fenêtre reste ouverte, ferme-la.".into())}else{None}
}


#[tauri::command]
async fn export_document(app:tauri::AppHandle,window:tauri::WebviewWindow,format:String,suggestion:String,bytes:Vec<u8>)->Result<Option<String>,String>{
    if window.label()!="main"{return Err("Commande réservée à la fenêtre principale.".into());}
    documents::validate(&format,&bytes)?;
    let chosen=app.dialog().file().set_title("Enregistrer le document").set_file_name(suggestion)
        .add_filter(if format=="pdf"{"Document PDF"}else{"Image PNG"},&[format.as_str()]).blocking_save_file();
    let Some(chosen)=chosen else{return Ok(None);};
    let path=chosen.into_path().map_err(|e|e.to_string())?;
    let path=documents::save(&path,&format,&bytes)?;
    Ok(Some(path.file_name().unwrap_or_default().to_string_lossy().into_owned()))
}

#[tauri::command]
async fn open_projection(app:tauri::AppHandle,window:tauri::WebviewWindow,state:State<'_,Projection>,scene:serde_json::Value)->Result<(),String>{
    if window.label()!="main"{return Err("Commande réservée à la fenêtre principale.".into());}
    if scene.to_string().len()>2_000_000||scene.get("elements").and_then(|v|v.as_array()).is_none(){
        return Err("Dessin de projection invalide.".into());
    }
    *state.scene.lock().map_err(|e|e.to_string())?=Some(scene);
    if app.get_webview_window("projection").is_none(){
        let secondary=window.current_monitor().ok().flatten().and_then(|current|
            window.available_monitors().ok().and_then(|monitors|monitors.into_iter().find(|m|m.position()!=current.position())));
        let result=tauri::WebviewWindowBuilder::new(&app,"projection",tauri::WebviewUrl::App("index.html".into()))
            .title("Projection — Plans de classe").visible(false).build();
        match result{
            Ok(projector)=>{
                if let Some(monitor)=secondary{
                    let pos=*monitor.position();
                    if let Err(e)=projector.set_position(pos){let _=projector.close();return Err(format!("Impossible de déplacer la projection : {e}"));}
                }
                if let Err(e)=projector.show().and_then(|_|projector.set_fullscreen(true)){
                    let _=projector.close();return Err(format!("Impossible d’ouvrir la projection : {e}"));
                }
            },
            Err(e)=>{*state.scene.lock().map_err(|e|e.to_string())?=None;return Err(e.to_string());}
        }
    }
    Ok(())
}
#[tauri::command]
fn read_projection(window:tauri::WebviewWindow,state:State<'_,Projection>)->Result<Option<serde_json::Value>,String>{
    if window.label()!="projection"{return Err("Commande réservée à la projection.".into());}
    Ok(state.scene.lock().map_err(|e|e.to_string())?.clone())
}
#[tauri::command]
async fn close_projection(window:tauri::WebviewWindow,state:State<'_,Projection>)->Result<(),String>{
    if window.label()!="projection"{return Err("Commande réservée à la projection.".into());}
    *state.scene.lock().map_err(|e|e.to_string())?=None;
    window.close().map_err(|e|e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_local_data_dir()?;
            let backup_dir = dir.join("sauvegardes");
            let mut session=Session::new();session.retry(&dir,&backup_dir);
            app.manage(Db { session:Mutex::new(session), room_history:Mutex::new(rooms::History::default()), backup_dir, app_dir:dir, pending_restore:Mutex::new(None), next_ticket:AtomicU64::new(1) });
            Ok(())
        })
        .manage(Projection::default())
        .on_window_event(|window,event|{
            if matches!(event,tauri::WindowEvent::Destroyed){
                if window.label()=="projection"{let state=window.state::<Projection>();if let Ok(mut scene)=state.scene.lock(){*scene=None;};}
                if window.label()=="main"{if let Some(projection)=window.app_handle().get_webview_window("projection"){let _=projection.close();}}
            }
        })
        .invoke_handler(tauri::generate_handler![recovery_status, retry_startup, recover_from_backup, recover_empty, school_year_overview, set_school_year, begin_school_year, reset_application_data, export_document, open_projection, read_projection, close_projection, read_theme, write_theme, list_classes, create_class, rename_class, list_students, add_students, update_student, list_groups, save_group, delete_group, list_relations, set_relation, delete_relation, transfer_student, permanently_delete_student, permanently_delete_class, list_rooms, create_room, save_room, delete_room, step_room_history, list_plans, list_plan_history, get_plan, create_plan, save_plan, refresh_plan, delete_plan, list_backups, export_backup, preview_external_backup, preview_local_backup, cancel_restore, restore_backup])
        .run(tauri::generate_context!())
        .expect("Impossible de lancer Plans de classe");
}
