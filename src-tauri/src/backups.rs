use crate::{classes, storage::{self,StorageResult,SCHEMA_VERSION,APPLICATION_ID}};
use chrono::{DateTime,Local,NaiveDate};
use rusqlite::{Connection,OpenFlags};
use serde::Serialize;
use std::{fs,path::{Path,PathBuf},time::Duration};

// A generous guard against mistakenly importing a huge unrelated database.
// Real seating plans need far less; revisit when the complete data model is implemented.
const MAX_IMPORT_BYTES:u64=256*1024*1024;

#[derive(Serialize,Debug)]
#[serde(rename_all="camelCase")]
pub struct BackupInfo {
    pub id:String,
    pub kind:String,
    pub modified:String,
    pub size:u64,
}
#[derive(Serialize,Debug,Clone)]
#[serde(rename_all="camelCase")]
pub struct PreviewClass {
    pub name:String,
    pub active:i64,
    pub retired:i64,
}
#[derive(Serialize,Debug,Clone)]
#[serde(rename_all="camelCase")]
pub struct Preview {
    pub source:String,
    pub schema_version:i64,
    pub school_year:Option<i64>,
    pub classes:Vec<PreviewClass>,
    pub groups:i64,
    pub relations:i64,
    pub rooms:i64,
    pub plans:i64,
}
pub struct Prepared {
    pub connection:Connection,
    pub preview:Preview,
}

fn backup_kind(name:&str)->Option<&'static str>{
    let base=name.strip_suffix(".sqlite3")?;
    if let Some(date)=base.strip_prefix("daily-"){
        if NaiveDate::parse_from_str(date,"%Y-%m-%d").ok()?.format("%Y-%m-%d").to_string()==date{return Some("daily");}
    }
    for (prefix,kind) in [("before-restore-","beforeRestore"),("migration-v","migration")]{
        if let Some(suffix)=base.strip_prefix(prefix){
            let stamp=if kind=="migration" {let (version,stamp)=suffix.split_once('-')?;version.parse::<i64>().ok()?;stamp} else {suffix};
            if chrono::NaiveDateTime::parse_from_str(stamp,"%Y%m%d-%H%M%S-%f").is_ok(){return Some(kind);}
        }
    }
    None
}

fn raw_archive_name(name:&str)->bool{
    name.strip_prefix("recovery-original-").is_some_and(|stamp|chrono::NaiveDateTime::parse_from_str(stamp,"%Y%m%d-%H%M%S-%f").is_ok())
}
fn raw_archive_files(path:&Path)->StorageResult<Vec<PathBuf>>{
    let mut files=Vec::new();
    for entry in fs::read_dir(path)?{
        let entry=entry?;
        let name=entry.file_name();let name=name.to_string_lossy();let name:&str=name.as_ref();
        if !(crate::recovery::ORIGINAL_FILES.contains(&name)||(name.starts_with(".pdc-")&&name.ends_with(".tmp")))||!entry.file_type()?.is_file(){
            return Err("Une copie brute contient un élément non reconnu.".into());
        }
        files.push(entry.path());
    }
    Ok(files)
}

// Includes SQLite sidecars and temporary snapshots left after an interrupted write.
fn managed_file(name:&str)->bool{
    let name=["-journal","-wal","-shm"].iter().find_map(|suffix|name.strip_suffix(*suffix)).unwrap_or(name);
    if backup_kind(name).is_some(){return true;}
    if name.starts_with(".pdc-")&&name.ends_with(".tmp"){return true;}
    if let Some((base,pid))=name.strip_suffix(".tmp").and_then(|n|n.rsplit_once('.')){
        return pid.parse::<u32>().is_ok()&&backup_kind(base).is_some();
    }
    false
}

fn managed_directory(dir:&Path)->StorageResult<bool>{
    match fs::symlink_metadata(dir){
        Ok(meta) if meta.file_type().is_dir()=>Ok(true),
        Ok(_)=>Err("Le dossier des sauvegardes n'est pas un dossier ordinaire.".into()),
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(false),
        Err(e)=>Err(e.into()),
    }
}

pub fn purge_managed(dir:&Path)->StorageResult<usize>{
    if !managed_directory(dir)?{return Ok(0);}
    let entries=match fs::read_dir(dir){
        Ok(entries)=>entries,
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>return Ok(0),
        Err(e)=>return Err(e.into()),
    };
    let mut paths=Vec::new();
    let mut archives=Vec::new();
    for entry in entries{
        let entry=entry?;
        if managed_file(&entry.file_name().to_string_lossy()){
            let kind=entry.file_type()?;
            if !kind.is_file()&&!kind.is_symlink(){return Err("Une sauvegarde gérée n'est pas un fichier.".into());}
            paths.push(entry.path());
        }else if raw_archive_name(&entry.file_name().to_string_lossy()){
            if !entry.file_type()?.is_dir(){return Err("Une copie brute gérée n'est pas un dossier.".into());}
            archives.push((entry.path(),raw_archive_files(&entry.path())?));
        }
    }
    for path in &paths{fs::remove_file(path)?;}
    for (archive,files) in &archives{for file in files{fs::remove_file(file)?;}fs::remove_dir(archive)?;}
    #[cfg(unix)]
    {fs::File::open(dir)?.sync_all()?;}
    Ok(paths.len()+archives.len())
}

pub fn list_managed(dir:&Path)->StorageResult<Vec<BackupInfo>>{
    if !managed_directory(dir)?{return Ok(vec![]);}
    let mut entries=Vec::new();
    for entry in fs::read_dir(dir)?{
        let entry=entry?;
        let name=entry.file_name().to_string_lossy().into_owned();
        if entry.file_type()?.is_dir()&&raw_archive_name(&name){
            let mut size=0u64;for file in raw_archive_files(&entry.path())?{size=size.saturating_add(fs::metadata(file)?.len());}
            let modified:DateTime<Local>=entry.metadata()?.modified()?.into();
            let formatted=modified.to_rfc3339();
            entries.push((modified,BackupInfo{id:name,kind:"recoveryOriginal".into(),modified:formatted,size}));
        }else if entry.file_type()?.is_file(){if let Some(kind)=backup_kind(&name){
            let metadata=entry.metadata()?;
            let modified:DateTime<Local>=metadata.modified()?.into();
            let formatted=modified.to_rfc3339();
            entries.push((modified,BackupInfo{id:name,kind:kind.into(),modified:formatted,size:metadata.len()}));
        }}
    }
    entries.sort_by(|a,b|b.0.cmp(&a.0).then_with(||b.1.id.cmp(&a.1.id)));
    Ok(entries.into_iter().map(|(_,info)|info).collect())
}

pub fn managed_path(dir:&Path,id:&str)->StorageResult<PathBuf>{
    if !managed_directory(dir)?{return Err("Sauvegarde introuvable.".into());}
    if id.contains('/')||id.contains('\\')||backup_kind(id).is_none(){
        return Err("Sauvegarde introuvable.".into());
    }
    let path=dir.join(id);
    if !fs::symlink_metadata(&path)?.file_type().is_file(){return Err("Sauvegarde introuvable.".into());}
    Ok(path)
}

type SchemaEntry=(String,String,String,Option<String>);
fn schema(conn:&Connection)->StorageResult<Vec<SchemaEntry>>{
    let mut statement=conn.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE substr(name,1,7)<>'sqlite_' ORDER BY type,name")?;
    let rows=statement.query_map([],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)))?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

fn check_names(conn:&Connection,table:&str,keyed:bool)->StorageResult<()>{
    // Table names passed exclusively by this module, never by file contents or frontend.
    let sql=if keyed{format!("SELECT id,name,name_key FROM {table}")}else{"SELECT id,last_name,first_name FROM students".into()};
    let mut stmt=conn.prepare(&sql)?;
    let mut rows=stmt.query([])?;
    while let Some(row)=rows.next()?{
        let id:i64=row.get(0)?;
        let name:String=row.get(1)?;
        let other:String=row.get(2)?;
        if id<=0||classes::clean_name(&name)?!=name{return Err("Identité invalide dans la sauvegarde.".into());}
        if keyed {
            if name.to_lowercase()!=other{return Err("Nom de classe ou de groupe invalide.".into());}
        }else if classes::clean_name(&other)?!=other{return Err("Prénom invalide dans la sauvegarde.".into());}
    }
    Ok(())
}

pub(crate) fn validate(conn:&Connection,version:i64)->StorageResult<()>{
    if !(0..=SCHEMA_VERSION).contains(&version){return Err("Version de sauvegarde incompatible avec ce logiciel.".into());}
    let marker:i64=conn.pragma_query_value(None,"application_id",|r|r.get(0))?;
    if (version>=4&&marker!=APPLICATION_ID)||(version<4&&marker!=0){return Err("Ce fichier n'est pas une sauvegarde Plans de classe reconnue.".into());}
    let expected=Connection::open_in_memory()?;
    storage::apply_schema(&expected,0,version)?;
    if schema(conn)?!=schema(&expected)?{return Err("Structure de sauvegarde non reconnue.".into());}
    if conn.pragma_query_value(None,"integrity_check",|r|r.get::<_,String>(0))?!="ok"{return Err("La sauvegarde est endommagée.".into());}
    let mut foreign=conn.prepare("PRAGMA foreign_key_check")?;
    if foreign.query([])?.next()?.is_some(){return Err("La sauvegarde contient des références invalides.".into());}
    if conn.query_row("SELECT count(*) FROM settings WHERE key='dark' AND typeof(value)='integer' AND value IN (0,1)",[],|r|r.get::<_,i64>(0))?!=1{
        return Err("Réglages invalides dans la sauvegarde.".into());
    }
    if version>=8{
        if conn.query_row("SELECT count(*) FROM settings WHERE key='school_year' AND typeof(value)='integer' AND (value=0 OR value BETWEEN 1900 AND 9998)",[],|r|r.get::<_,i64>(0))?!=1{
            return Err("Année scolaire invalide dans la sauvegarde.".into());
        }
    }
    if version>=2{
        if conn.query_row("SELECT count(*) FROM classes",[],|r|r.get::<_,i64>(0))?>20{return Err("La sauvegarde dépasse la limite de vingt classes.".into());}
        check_names(conn,"classes",true)?;
        check_names(conn,"students",false)?;
    }
    if version>=3{check_names(conn,"class_groups",true)?;}
    if version>=5{crate::rooms::validate_all(conn)?;}
    if version>=6{crate::plans::validate_all(conn)?;}
    Ok(())
}

fn describe(conn:&Connection,source:String,version:i64)->StorageResult<Preview>{
    let mut stmt=conn.prepare("SELECT c.name,(SELECT count(*) FROM students s WHERE s.class_id=c.id AND s.active=1),
                    (SELECT count(*) FROM students s WHERE s.class_id=c.id AND s.active=0) FROM classes c ORDER BY c.name_key")?;
    let rows=stmt.query_map([],|r|Ok(PreviewClass{name:r.get(0)?,active:r.get(1)?,retired:r.get(2)?}))?;
    Ok(Preview{source,schema_version:version,school_year:crate::lifecycle::read_school_year(conn)?,classes:rows.collect::<rusqlite::Result<Vec<_>>>()?,
        groups:conn.query_row("SELECT count(*) FROM class_groups",[],|r|r.get(0))?,
        relations:conn.query_row("SELECT count(*) FROM student_relations",[],|r|r.get(0))?,
        rooms:conn.query_row("SELECT count(*) FROM rooms",[],|r|r.get(0))?,
        plans:conn.query_row("SELECT count(*) FROM plans",[],|r|r.get(0))?})
}

pub fn prepare(path:&Path)->StorageResult<Prepared>{
    let metadata=fs::metadata(path)?;
    if !metadata.is_file()||metadata.len()<100||metadata.len()>MAX_IMPORT_BYTES{return Err("Fichier de sauvegarde vide, invalide ou trop volumineux (256 Mio maximum).".into());}
    let input=Connection::open_with_flags(path,OpenFlags::SQLITE_OPEN_READ_ONLY|OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    input.pragma_update(None,"trusted_schema","OFF")?;
    input.busy_timeout(Duration::from_secs(3))?;
    let page_count:i64=input.pragma_query_value(None,"page_count",|r|r.get(0))?;
    let page_size:i64=input.pragma_query_value(None,"page_size",|r|r.get(0))?;
    if page_count<=0||page_size<=0||(page_count as u64).saturating_mul(page_size as u64)>MAX_IMPORT_BYTES{
        return Err("Sauvegarde trop volumineuse (256 Mio maximum).".into());
    }
    // Snapshot once into memory; the confirmed data cannot change if the selected file is replaced.
    let mut staged=Connection::open_in_memory()?;
    storage::configure(&staged)?;
    storage::copy_database(&input,&mut staged)?;
    let version:i64=staged.pragma_query_value(None,"user_version",|r|r.get(0))?;
    validate(&staged,version)?;
    if version<SCHEMA_VERSION{
        let tx=staged.transaction()?;
        storage::apply_schema(&tx,version,SCHEMA_VERSION)?;
        tx.commit()?;
    }
    validate(&staged,SCHEMA_VERSION)?;
    let source=path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let preview=describe(&staged,source,version)?;
    Ok(Prepared{connection:staged,preview})
}

pub fn export(conn:&Connection,app_dir:&Path,path:&Path)->StorageResult<PathBuf>{
    let path=if path.extension().is_none(){path.with_extension("plcbackup")}else{path.to_path_buf()};
    if path.extension().and_then(|x|x.to_str()).map(|x|x.eq_ignore_ascii_case("plcbackup"))!=Some(true){
        return Err("Choisis un fichier portant l'extension .plcbackup.".into());
    }
    let parent=path.parent().ok_or("Emplacement invalide.")?.canonicalize()?;
    if parent.starts_with(app_dir.canonicalize()?){return Err("Choisis un dossier extérieur aux données gérées par le logiciel.".into());}
    let destination=parent.join(path.file_name().ok_or("Nom de fichier invalide.")?);
    if destination.exists(){return Err("Ce fichier existe déjà. Choisis un nouveau nom pour ne pas écraser une sauvegarde.".into());}
    storage::snapshot_file(conn,&destination,false)?;
    Ok(destination)
}

pub fn restore(live:&mut Connection,dir:&Path,prepared:&Prepared)->StorageResult<BackupInfo>{
    // This must succeed BEFORE starting the replacement.
    fs::create_dir_all(dir)?;
    let stamp=Local::now().format("%Y%m%d-%H%M%S-%f").to_string();
    let name=format!("before-restore-{stamp}.sqlite3");
    let path=dir.join(&name);
    storage::snapshot_file(live,&path,false)?;
    let metadata=fs::metadata(&path)?;
    let modified:DateTime<Local>=metadata.modified()?.into();
    let safety=BackupInfo{id:name,kind:"beforeRestore".into(),modified:modified.to_rfc3339(),size:metadata.len()};
    // SQLite's backup API replaces the live database in one destination transaction.
    storage::copy_database(&prepared.connection,live)?;
    Ok(safety)
}

#[cfg(test)]
mod tests{
    use super::*;
    fn setup()->(tempfile::TempDir,Connection,PathBuf){
        let dir=tempfile::tempdir().unwrap();
        let data=dir.path().join("data");
        fs::create_dir_all(&data).unwrap();
        let mut c=Connection::open(data.join("live.sqlite3")).unwrap();
        storage::initialize(&mut c,&data.join("backups")).unwrap();
        (dir,c,data)
    }
    fn add(c:&mut Connection,name:&str){
        let id=classes::create_class(c,name).unwrap();
        classes::add_students(c,id,vec![classes::StudentName{last_name:"FICTIF".into(),first_name:"Exemple".into()}]).unwrap();
    }
    fn count(c:&Connection)->i64{c.query_row("SELECT count(*) FROM classes",[],|r|r.get(0)).unwrap()}

    #[test]
    fn complete_backup_restore_and_safety_copy(){
        let(dir,mut live,data)=setup();
        add(&mut live,"Ancienne");
        let class:i64=live.query_row("SELECT id FROM classes",[],|r|r.get(0)).unwrap();
        classes::add_students(&mut live,class,vec![classes::StudentName{last_name:"FICTIF".into(),first_name:"Autre".into()}]).unwrap();
        let ids=live.prepare("SELECT id FROM students ORDER BY id").unwrap().query_map([],|r|r.get(0)).unwrap().collect::<rusqlite::Result<Vec<i64>>>().unwrap();
        crate::grouping::save_group(&mut live,class,None,"Groupe fictif",ids.clone()).unwrap();
        crate::grouping::set_relation(&mut live,class,ids[0],ids[1],"avoid_near","required").unwrap();
        classes::update_student(&live,ids[1],"active","0").unwrap();
        storage::write_theme(&live,true).unwrap();
        let export_path=export(&live,&data,&dir.path().join("test")).unwrap();
        let staged=prepare(&export_path).unwrap();
        assert_eq!(staged.preview.classes[0].name,"Ancienne");
        assert_eq!(staged.preview.classes[0].active,1);
        assert_eq!(staged.preview.classes[0].retired,1);
        assert_eq!(staged.preview.groups,1);
        assert_eq!(staged.preview.relations,1);
        assert!(export(&live,&data,&export_path).is_err());
        assert!(export(&live,&data,&data.join("rejet.plcbackup")).is_err());
        add(&mut live,"Nouvelle");
        storage::write_theme(&live,false).unwrap();
        // Replacement of the chosen external file cannot change the confirmed snapshot.
        fs::remove_file(&export_path).unwrap();
        export(&live,&data,&export_path).unwrap();
        let safety=restore(&mut live,&data.join("backups"),&staged).unwrap();
        assert_eq!(count(&live),1);
        assert!(storage::read_theme(&live).unwrap());
        assert_eq!(crate::grouping::list_groups(&live,class).unwrap()[0].member_ids,ids);
        assert_eq!(crate::grouping::list_relations(&live,class).unwrap()[0].kind,"avoid_near");
        assert!(list_managed(&data.join("backups")).unwrap().iter().any(|entry|entry.id==safety.id&&entry.kind=="beforeRestore"));
        assert_eq!(count(&prepare(&managed_path(&data.join("backups"),&safety.id).unwrap()).unwrap().connection),2);
        // Persistence on disk, not only in the open connection.
        drop(live);
        assert_eq!(count(&Connection::open(data.join("live.sqlite3")).unwrap()),1);
    }

    #[test]
    fn refuses_unrelated_database_invalid_data_new_version_and_traversal(){
        let(dir,mut live,data)=setup();
        add(&mut live,"Test");
        let p=dir.path().join("other.sqlite3");
        let other=Connection::open(&p).unwrap();other.execute_batch("CREATE TABLE suspicious(x);").unwrap();drop(other);
        assert!(prepare(&p).is_err());
        let invalid=dir.path().join("corrupt.plcbackup");
        fs::write(&invalid,vec![0u8;500]).unwrap();
        assert!(prepare(&invalid).is_err());
        let p=dir.path().join("future.sqlite3");
        storage::snapshot_file(&live,&p,false).unwrap();
        let future=Connection::open(&p).unwrap();future.pragma_update(None,"user_version",SCHEMA_VERSION+1).unwrap();drop(future);
        assert!(prepare(&p).is_err());
        assert!(managed_path(&data,"../live.sqlite3").is_err());
        assert_eq!(count(&live),1);
    }

    #[test]
    fn old_schema_is_migrated_without_editing_original(){
        let(dir,_live,_data)=setup();
        let path=dir.path().join("old.sqlite3");
        let mut old=Connection::open(&path).unwrap();
        storage::apply_schema(&old,0,2).unwrap();
        add(&mut old,"Fictive");
        drop(old);
        let prepared=prepare(&path).unwrap();
        assert_eq!(prepared.preview.schema_version,2);
        assert_eq!(prepared.preview.classes.len(),1);
        assert_eq!(prepared.preview.groups,0);
        let original=Connection::open(&path).unwrap();
        assert_eq!(original.pragma_query_value(None,"user_version",|r|r.get::<_,i64>(0)).unwrap(),2);
    }

    #[test]
    fn unavailable_safety_location_leaves_live_database_unchanged(){
        let(dir,mut live,data)=setup();
        add(&mut live,"A");
        let p=export(&live,&data,&dir.path().join("old")).unwrap();
        let staged=prepare(&p).unwrap();
        add(&mut live,"B");
        let not_dir=dir.path().join("not-directory");
        fs::write(&not_dir,b"blocked").unwrap();
        assert!(restore(&mut live,&not_dir,&staged).is_err());
        assert_eq!(count(&live),2);
    }

    #[test]
    fn managed_listing_recognizes_only_expected_filenames_and_rotates_daily(){
        let(dir,live,data)=setup();
        let backup_dir=data.join("backups");
        for day in 1..=8{
            storage::backup_daily(&live,&backup_dir,NaiveDate::from_ymd_opt(2026,12,day).unwrap()).unwrap();
        }
        let stamp="20261229-100000-000000000";
        storage::snapshot_file(&live,&backup_dir.join(format!("migration-v3-{stamp}.sqlite3")),false).unwrap();
        storage::snapshot_file(&live,&backup_dir.join(format!("before-restore-{stamp}.sqlite3")),false).unwrap();
        fs::write(backup_dir.join("unrelated.sqlite3"),b"not a managed backup").unwrap();
        let all=list_managed(&backup_dir).unwrap();
        assert_eq!(all.iter().filter(|x|x.kind=="daily").count(),7);
        assert_eq!(all.iter().filter(|x|x.kind=="migration").count(),1);
        assert_eq!(all.iter().filter(|x|x.kind=="beforeRestore").count(),1);
        assert!(!all.iter().any(|x|x.id=="daily-2026-12-01.sqlite3"));
        assert!(managed_path(&backup_dir,"unrelated.sqlite3").is_err());
        #[cfg(unix)]{
            let target=dir.path().join("target");fs::write(&target,b"outside").unwrap();
            std::os::unix::fs::symlink(&target,backup_dir.join("daily-2026-12-29.sqlite3")).unwrap();
            assert!(managed_path(&backup_dir,"daily-2026-12-29.sqlite3").is_err());
        }
    }

    #[test]
    fn foreign_key_violations_and_extra_schema_are_rejected(){
        let(dir,live,_data)=setup();
        let path=dir.path().join("invalid.sqlite3");
        storage::snapshot_file(&live,&path,false).unwrap();
        let c=Connection::open(&path).unwrap();
        c.execute_batch("PRAGMA foreign_keys=OFF; INSERT INTO students(class_id,last_name,first_name) VALUES(999,'FICTIF','Alex');").unwrap();
        drop(c);
        assert!(prepare(&path).is_err());
        let path=dir.path().join("extra.sqlite3");
        storage::snapshot_file(&live,&path,false).unwrap();
        let c=Connection::open(&path).unwrap();c.execute_batch("CREATE TABLE extra(x);").unwrap();drop(c);
        assert!(prepare(&path).is_err());
    }

    #[test]
    fn year_metadata_migrates_v7_without_guessing_and_restores_correctly(){
        let (dir,mut live,data)=setup();
        let path=dir.path().join("v7.plcbackup");
        let mut old=Connection::open(&path).unwrap();
        storage::apply_schema(&old,0,7).unwrap();add(&mut old,"Fictive");
        drop(old);
        let before=fs::read(&path).unwrap();let prepared=prepare(&path).unwrap();
        assert_eq!(prepared.preview.schema_version,7);assert_eq!(prepared.preview.school_year,None);
        assert_eq!(prepared.preview.classes.len(),1);assert_eq!(fs::read(&path).unwrap(),before);
        crate::lifecycle::set_school_year(&live,None,2026).unwrap();
        let archived=export(&live,&data,&dir.path().join("archive")).unwrap();let snapshot=prepare(&archived).unwrap();
        assert_eq!(snapshot.preview.school_year,Some(2026));
        crate::lifecycle::set_school_year(&live,Some(2026),2027).unwrap();
        restore(&mut live,&data.join("backups"),&snapshot).unwrap();
        assert_eq!(crate::lifecycle::read_school_year(&live).unwrap(),Some(2026));
        let invalid=dir.path().join("invalid-year.plcbackup");storage::snapshot(&live,&invalid).unwrap();
        let copy=Connection::open(&invalid).unwrap();copy.execute("UPDATE settings SET value=123 WHERE key='school_year'",[]).unwrap();drop(copy);
        assert!(prepare(&invalid).is_err());
    }

}
