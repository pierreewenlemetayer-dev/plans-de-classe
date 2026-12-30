// Startup and emergency replacement, independent of an open live database.
// The desktop caller must hold the exclusive application lock throughout.
use crate::{backups,storage::{self,StorageResult,SCHEMA_VERSION}};
use rusqlite::{Connection,OpenFlags};
use std::{fs,io::{Read,Write},path::Path};

pub const LIVE_NAME:&str="plans-de-classe.sqlite3";
pub const ORIGINAL_FILES:[&str;4]=[LIVE_NAME,"plans-de-classe.sqlite3-journal","plans-de-classe.sqlite3-wal","plans-de-classe.sqlite3-shm"];
const MARKER:&str=".pdc-recovery-in-progress";

#[derive(Debug,Clone)]
pub struct Problem{pub message:String,pub can_recover:bool}
impl Problem{
    fn blocked(message:impl Into<String>)->Self{Self{message:message.into(),can_recover:false}}
    fn recover(message:impl Into<String>)->Self{Self{message:message.into(),can_recover:true}}
}

fn regular(path:&Path)->StorageResult<bool>{
    match fs::symlink_metadata(path){
        Ok(meta) if meta.file_type().is_file()=>Ok(true),
        Ok(_)=>Err("Un fichier de données attendu n'est pas un fichier ordinaire.".into()),
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(false),
        Err(e)=>Err(e.into()),
    }
}
fn check_directory(path:&Path)->StorageResult<()>{
    if !fs::symlink_metadata(path)?.file_type().is_dir(){return Err("Le dossier de sauvegardes n'est pas un dossier ordinaire.".into());}
    Ok(())
}
fn sync_dir(path:&Path)->StorageResult<()>{
    #[cfg(unix)] {fs::File::open(path)?.sync_all()?;}
    #[cfg(not(unix))] {let _=path;}
    Ok(())
}
fn backup_traces(dir:&Path)->StorageResult<bool>{
    match fs::symlink_metadata(dir){
        Ok(_)=>{check_directory(dir)?;Ok(fs::read_dir(dir)?.next().transpose()?.is_some())},
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(false),
        Err(e)=>Err(e.into()),
    }
}
fn is_access_error(err:&(dyn std::error::Error+'static))->bool{
    if let Some(rusqlite::Error::SqliteFailure(code,_))=err.downcast_ref::<rusqlite::Error>(){
        return matches!(code.code,rusqlite::ErrorCode::DatabaseBusy|rusqlite::ErrorCode::DatabaseLocked|rusqlite::ErrorCode::ReadOnly|rusqlite::ErrorCode::CannotOpen|rusqlite::ErrorCode::PermissionDenied);
    }
    err.downcast_ref::<std::io::Error>().is_some_and(|e|matches!(e.kind(),std::io::ErrorKind::PermissionDenied|std::io::ErrorKind::WouldBlock))
}
fn classify(context:&str,err:Box<dyn std::error::Error>)->Problem{
    let message=format!("{context} : {err}");
    if is_access_error(err.as_ref()){Problem::blocked(message)}else{Problem::recover(message)}
}
fn open_writable(path:&Path)->rusqlite::Result<Connection>{
    Connection::open_with_flags(path,OpenFlags::SQLITE_OPEN_READ_WRITE|OpenFlags::SQLITE_OPEN_NO_MUTEX)
}
fn fresh(backup_dir:&Path)->StorageResult<Connection>{
    let mut conn=Connection::open_in_memory()?;
    storage::initialize(&mut conn,backup_dir)?;
    backups::validate(&conn,SCHEMA_VERSION)?;
    Ok(conn)
}
pub fn empty_database(backup_dir:&Path)->StorageResult<Connection>{fresh(backup_dir)}

pub fn open_live(app_dir:&Path,backup_dir:&Path)->Result<Connection,Problem>{
    let live=app_dir.join(LIVE_NAME);
    if regular(&app_dir.join(MARKER)).map_err(|e|Problem::blocked(e.to_string()))?{
        return Err(Problem::recover("Une tentative de récupération a été interrompue. Choisis une sauvegarde et confirme une nouvelle récupération."));
    }
    let exists=regular(&live).map_err(|e|Problem::blocked(e.to_string()))?;
    let mut sidecars=false;
    for name in &ORIGINAL_FILES[1..]{sidecars|=regular(&app_dir.join(name)).map_err(|e|Problem::blocked(e.to_string()))?;}
    // Never let SQLite silently create a new database when old data may exist.
    // A genuinely fresh installation has neither a database nor recovery traces.
    if !exists{
        let traces=backup_traces(backup_dir).map_err(|e|Problem::blocked(e.to_string()))?;
        if traces||sidecars{return Err(Problem::recover("La base principale est absente, mais des traces de données existent."));}
        let blank=fresh(backup_dir).map_err(|e|Problem::blocked(format!("Impossible d'initialiser une nouvelle base : {e}")))?;
        storage::snapshot_file(&blank,&live,false).map_err(|e|Problem::blocked(format!("Impossible de créer la base : {e}")))?;
    }else if fs::metadata(&live).map_err(|e|Problem::blocked(e.to_string()))?.len()==0{
        return Err(Problem::recover("Le fichier de la base principale est vide."));
    }
    // Read-write, without CREATE: SQLite can replay a valid hot rollback journal
    // after an interrupted transaction. No migration until the old schema is verified.
    let mut conn=open_writable(&live).map_err(|e|{
        if matches!(&e,rusqlite::Error::SqliteFailure(code,_) if matches!(code.code,rusqlite::ErrorCode::DatabaseCorrupt|rusqlite::ErrorCode::NotADatabase)){
            Problem::recover(format!("Base illisible : {e}"))
        }else{Problem::blocked(format!("Impossible d'ouvrir la base : {e}"))}
    })?;
    storage::configure(&conn).map_err(|e|classify("Base illisible",e))?;
    let version:i64=conn.pragma_query_value(None,"user_version",|r|r.get(0)).map_err(|e|classify("Base illisible",Box::new(e)))?;
    if version>SCHEMA_VERSION{return Err(Problem::blocked("Cette base provient d'une version plus récente de Plans de classe. Utilise une version compatible."));}
    backups::validate(&conn,version).map_err(|e|classify("La base n'a pas passé le contrôle d'intégrité",e))?;
    storage::initialize(&mut conn,backup_dir).map_err(|e|classify("Impossible d'ouvrir ou de mettre à jour la base",e))?;
    backups::validate(&conn,SCHEMA_VERSION).map_err(|e|classify("La base n'a pas passé le contrôle final",e))?;
    Ok(conn)
}

// Copy each original byte, including journal/WAL/SHM, BEFORE changing any
// original path. These are raw preservation files, not validated backups.
fn preserve_original(app_dir:&Path,backup_dir:&Path)->StorageResult<Option<String>>{
    let mut files=Vec::new();
    for name in ORIGINAL_FILES{
        let path=app_dir.join(name);
        if regular(&path)?{files.push((name,path));}
    }
    if files.is_empty(){return Ok(None);}
    let name=format!("recovery-original-{}",chrono::Local::now().format("%Y%m%d-%H%M%S-%f"));
    let archive=backup_dir.join(&name);
    let mut builder=fs::DirBuilder::new();
    #[cfg(unix)] {use std::os::unix::fs::DirBuilderExt;builder.mode(0o700);}
    builder.create(&archive)?;
    for (name,path) in files{
        let mut original=fs::File::open(&path)?;
        let before=original.metadata()?;
        let mut tmp=tempfile::Builder::new().prefix(".pdc-").suffix(".tmp").tempfile_in(&archive)?;
        let copied=std::io::copy(&mut original,tmp.as_file_mut())?;
        let after=original.metadata()?;
        if copied!=before.len()||after.len()!=before.len()||after.modified()?!=before.modified()?{
            return Err("La base originale a changé pendant la copie. Ferme les autres programmes qui pourraient l'utiliser.".into());
        }
        tmp.as_file().sync_all()?;
        tmp.persist_noclobber(archive.join(name)).map_err(|e|e.error)?;
        // Compare the raw copy against the source before granting permission
        // to replace anything, in bounded chunks (even a very large damaged file).
        let mut a=fs::File::open(path)?;let mut b=fs::File::open(archive.join(name))?;
        let mut ab=[0u8;65536];let mut bb=[0u8;65536];let mut remaining=copied;
        while remaining>0{
            let n=remaining.min(ab.len() as u64) as usize;
            a.read_exact(&mut ab[..n])?;b.read_exact(&mut bb[..n])?;
            if ab[..n]!=bb[..n]{return Err("La copie brute de sécurité ne correspond pas à l'original.".into());}
            remaining-=n as u64;
        }
        if a.read(&mut ab[..1])?!=0||b.read(&mut bb[..1])?!=0{return Err("La taille de la copie a changé.".into());}
    }
    sync_dir(&archive)?;sync_dir(backup_dir)?;
    Ok(Some(name))
}

fn mark(app_dir:&Path)->StorageResult<()>{
    let path=app_dir.join(MARKER);
    if !regular(&path)?{
        let mut file=fs::OpenOptions::new().write(true).create_new(true).open(&path)?;
        file.write_all(b"Plans de classe : recuperation en cours\n")?;
        file.sync_all()?;
    }
    sync_dir(app_dir)
}
pub struct Installed{pub connection:Connection,pub original_archive:Option<String>}

pub fn install(app_dir:&Path,backup_dir:&Path,source:&Connection)->StorageResult<Installed>{
    // No original is touched until the new database is fully prepared and
    // independently validated, and every original file has been preserved.
    backups::validate(source,SCHEMA_VERSION)?;
    fs::create_dir_all(backup_dir)?;
    check_directory(backup_dir)?;
    let temp=tempfile::Builder::new().prefix(".pdc-recovery-").suffix(".tmp").tempfile_in(backup_dir)?;
    let mut staged=Connection::open(temp.path())?;
    storage::copy_database(source,&mut staged)?;
    storage::configure(&staged)?;
    staged.pragma_update(None,"journal_mode","DELETE")?;
    backups::validate(&staged,SCHEMA_VERSION)?;
    staged.close().map_err(|(_,err)|err)?;
    temp.as_file().sync_all()?;
    let original_archive=preserve_original(app_dir,backup_dir)?;
    mark(app_dir)?;
    // The marker prevents a normal startup after an interruption here.
    // Never attach an old WAL/journal to the newly installed database.
    for name in &ORIGINAL_FILES[1..]{
        let path=app_dir.join(name);
        if regular(&path)?{fs::remove_file(path)?;}
    }
    sync_dir(app_dir)?;
    let live=app_dir.join(LIVE_NAME);
    temp.persist(&live).map_err(|e|e.error)?;
    sync_dir(app_dir)?;sync_dir(backup_dir)?;
    let conn=open_writable(&live)?;
    storage::configure(&conn)?;
    backups::validate(&conn,SCHEMA_VERSION)?;
    fs::remove_file(app_dir.join(MARKER))?;
    sync_dir(app_dir)?;
    // Do NOT replace any existing daily backup as a side effect of recovery.
    Ok(Installed{connection:conn,original_archive})
}

#[cfg(test)]
mod tests{
    use super::*;
    use crate::{classes,lifecycle};
    use std::path::PathBuf;
    fn setup()->(tempfile::TempDir,PathBuf,PathBuf){
        let dir=tempfile::tempdir().unwrap();
        let data=dir.path().join("data");fs::create_dir(&data).unwrap();
        let backup=data.join("sauvegardes");
        (dir,data,backup)
    }
    fn sample(backup:&Path)->Connection{
        let mut c=fresh(backup).unwrap();
        let class=classes::create_class(&mut c,"Classe fictive").unwrap();
        classes::add_students(&mut c,class,vec![classes::StudentName{last_name:"IDENTITE_TEST_RECUPERATION".into(),first_name:"Élève".into()}]).unwrap();
        lifecycle::set_school_year(&c,None,2026).unwrap();storage::write_theme(&c,true).unwrap();
        c
    }
    fn problem(value:Result<Connection,Problem>)->Problem{match value{Ok(_)=>panic!("Base inattendue ouverte"),Err(p)=>p}}
    fn assert_sample(c:&Connection){
        assert_eq!(lifecycle::read_school_year(c).unwrap(),Some(2026));
        assert!(storage::read_theme(c).unwrap());
        assert_eq!(classes::list_classes(c).unwrap().len(),1);
        assert_eq!(c.query_row("SELECT last_name FROM students",[],|r|r.get::<_,String>(0)).unwrap(),"IDENTITE_TEST_RECUPERATION");
    }
    #[test]
    fn fresh_start_and_ordinary_reopen_are_unchanged(){
        let (_dir,data,backup)=setup();
        let mut live=open_live(&data,&backup).unwrap();
        assert_eq!(lifecycle::read_school_year(&live).unwrap(),None);
        let id=classes::create_class(&mut live,"Fictive").unwrap();
        classes::add_students(&mut live,id,vec![classes::StudentName{last_name:"Test".into(),first_name:"Exemple".into()}]).unwrap();
        drop(live);
        let live=open_live(&data,&backup).unwrap();
        assert_eq!(classes::list_classes(&live).unwrap().len(),1);
        assert!(!data.join(MARKER).exists());
    }
    #[test]
    fn corrupted_database_and_all_sidecars_are_preserved_byte_for_byte(){
        let (dir,data,backup)=setup();fs::create_dir(&backup).unwrap();
        let source=sample(&backup);
        let external=dir.path().join("externe.plcbackup");storage::snapshot(&source,&external).unwrap();
        let external_before=fs::read(&external).unwrap();
        let daily=backup.join("daily-2026-12-30.sqlite3");storage::snapshot(&source,&daily).unwrap();let daily_before=fs::read(&daily).unwrap();
        let bad=b"BASE FICTIVE CORROMPUE 1234567890";
        fs::write(data.join(LIVE_NAME),bad).unwrap();
        let problem=problem(open_live(&data,&backup));assert!(problem.can_recover);assert_eq!(fs::read(data.join(LIVE_NAME)).unwrap(),bad);
        for name in &ORIGINAL_FILES[1..]{fs::write(data.join(name),name.as_bytes()).unwrap();}
        let prepared=backups::prepare(&external).unwrap();
        let installed=install(&data,&backup,&prepared.connection).unwrap();
        assert_sample(&installed.connection);assert!(!data.join(MARKER).exists());
        let archive=backup.join(installed.original_archive.unwrap());
        assert_eq!(fs::read(archive.join(LIVE_NAME)).unwrap(),bad);
        for name in &ORIGINAL_FILES[1..]{assert_eq!(fs::read(archive.join(name)).unwrap(),name.as_bytes());assert!(!data.join(name).exists());}
        assert_eq!(fs::read(&external).unwrap(),external_before);assert_eq!(fs::read(&daily).unwrap(),daily_before);
        assert!(backups::list_managed(&backup).unwrap().iter().any(|b|b.kind=="recoveryOriginal"));
        assert!(backups::managed_path(&backup,archive.file_name().unwrap().to_str().unwrap()).is_err());
        drop(installed.connection);
        assert_sample(&open_live(&data,&backup).unwrap());
    }
    #[test]
    fn missing_database_with_backups_never_creates_empty_implicitly(){
        let (_dir,data,backup)=setup();fs::create_dir(&backup).unwrap();
        let source=sample(&backup);let daily=backup.join("daily-2026-12-30.sqlite3");storage::snapshot(&source,&daily).unwrap();
        assert!(problem(open_live(&data,&backup)).can_recover);
        assert!(!data.join(LIVE_NAME).exists());
        let prepared=backups::prepare(&daily).unwrap();
        let installed=install(&data,&backup,&prepared.connection).unwrap();
        assert!(installed.original_archive.is_none());assert_sample(&installed.connection);
        assert!(daily.exists());
    }
    #[test]
    fn invalid_source_or_failed_original_preservation_leaves_original_unchanged(){
        let (_dir,data,backup)=setup();let bad=b"original corrompu";
        let live=data.join(LIVE_NAME);fs::write(&live,bad).unwrap();
        let unrecognized=Connection::open_in_memory().unwrap();
        assert!(install(&data,&backup,&unrecognized).is_err());
        assert_eq!(fs::read(&live).unwrap(),bad);assert!(!data.join(MARKER).exists());
        let source=sample(&backup);
        fs::create_dir(data.join(ORIGINAL_FILES[1])).unwrap();
        assert!(install(&data,&backup,&source).is_err());
        assert_eq!(fs::read(&live).unwrap(),bad);assert!(!data.join(MARKER).exists());
    }
    #[test]
    fn interrupted_marker_blocks_normal_start_even_if_main_is_readable(){
        let (_dir,data,backup)=setup();
        let source=sample(&backup);
        storage::snapshot(&source,&data.join(LIVE_NAME)).unwrap();
        mark(&data).unwrap();
        assert!(problem(open_live(&data,&backup)).can_recover);
        let installed=install(&data,&backup,&source).unwrap();
        assert_sample(&installed.connection);assert!(!data.join(MARKER).exists());
    }
    #[test]
    fn newer_database_cannot_be_replaced_through_startup_recovery(){
        let (_dir,data,backup)=setup();
        let live=open_live(&data,&backup).unwrap();
        live.pragma_update(None,"user_version",SCHEMA_VERSION+1).unwrap();drop(live);
        let problem=problem(open_live(&data,&backup));assert!(!problem.can_recover);
        assert_eq!(Connection::open(data.join(LIVE_NAME)).unwrap().pragma_query_value(None,"user_version",|r|r.get::<_,i64>(0)).unwrap(),SCHEMA_VERSION+1);
    }
    #[test]
    fn empty_restart_is_explicit_and_raw_archives_participate_in_year_purge(){
        let (dir,data,backup)=setup();fs::create_dir(&backup).unwrap();
        let source=sample(&backup);let external=dir.path().join("externe.plcbackup");storage::snapshot(&source,&external).unwrap();
        storage::snapshot(&source,&backup.join("daily-2026-12-30.sqlite3")).unwrap();
        fs::write(data.join(LIVE_NAME),b"DONNEES_FICTIVES_CORROMPUES").unwrap();
        let blank=empty_database(&backup).unwrap();
        let mut installed=install(&data,&backup,&blank).unwrap();
        assert!(classes::list_classes(&installed.connection).unwrap().is_empty());
        let archive=backup.join(installed.original_archive.unwrap());assert!(archive.exists());
        fs::write(backup.join("notes.txt"),b"unrelated").unwrap();
        let before=lifecycle::year_overview(&installed.connection).unwrap();
        let result=lifecycle::reset_year(&mut installed.connection,&backup,&before,lifecycle::ResetAction::NewYear(2027),"SUPPRIMER").unwrap();
        assert_eq!(result.removed_backups,2);assert!(!archive.exists());
        assert!(external.exists());assert!(backup.join("notes.txt").exists());
    }
    #[test]
    fn older_live_schema_migrates_and_keeps_data(){
        let (_dir,data,backup)=setup();
        let mut old=Connection::open(data.join(LIVE_NAME)).unwrap();
        storage::apply_schema(&old,0,7).unwrap();
        classes::create_class(&mut old,"Fictive").unwrap();drop(old);
        let live=open_live(&data,&backup).unwrap();
        assert_eq!(classes::list_classes(&live).unwrap().len(),1);
        assert_eq!(lifecycle::read_school_year(&live).unwrap(),None);
        assert!(backups::list_managed(&backup).unwrap().iter().any(|b|b.kind=="migration"));
    }
}
