use crate::{backups, storage::{self,StorageResult}};
use rusqlite::{params,Connection,OptionalExtension,Transaction,TransactionBehavior};
use serde::{Deserialize,Serialize};
use std::path::Path;

pub fn transfer_student(conn:&mut Connection,id:i64,target:i64)->StorageResult<()>{
    let tx=conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let source:i64=tx.query_row("SELECT class_id FROM students WHERE id=?1",[id],|r|r.get(0))
        .optional()?.ok_or("Élève introuvable.")?;
    if source==target{return Err("Choisis une autre classe.".into());}
    let exists:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM classes WHERE id=?1)",[target],|r|r.get(0))?;
    if !exists{return Err("Classe de destination introuvable.".into());}
    tx.execute("DELETE FROM group_members WHERE student_id=?1",[id])?;
    tx.execute("DELETE FROM student_relations WHERE student_a=?1 OR student_b=?1",[id])?;
    tx.execute("UPDATE students SET class_id=?1 WHERE id=?2",params![target,id])?;
    tx.commit()?;
    Ok(())
}

#[derive(Clone,Copy)]
pub enum DeleteTarget{Student(i64),Class(i64)}
#[derive(Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub struct Deletion{
    pub removed_backups:usize,
    pub warning:Option<String>,
}

// All old managed snapshots are discarded before committing the deletion:
// a pupil may occur in old classes or prior schemas, making selective purging unsafe.
pub fn permanently_delete(conn:&mut Connection,dir:&Path,target:DeleteTarget)->StorageResult<Deletion>{
    conn.pragma_update(None,"secure_delete","ON")?;
    let tx=conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    match target{
        DeleteTarget::Student(id)=>{
            if tx.execute("DELETE FROM students WHERE id=?1",[id])?!=1{return Err("Élève introuvable.".into());}
        }
        DeleteTarget::Class(id)=>{
            tx.execute("DELETE FROM plans WHERE class_id=?1",[id])?;
            tx.execute("DELETE FROM class_groups WHERE class_id=?1",[id])?;
            tx.execute("DELETE FROM students WHERE class_id=?1",[id])?;
            if tx.execute("DELETE FROM classes WHERE id=?1",[id])?!=1{return Err("Classe introuvable.".into());}
        }
    }
    let removed=purge_and_commit(tx,dir)?;
    Ok(after_deletion(conn,dir,removed))
}

fn purge_and_commit(tx:Transaction<'_>,dir:&Path)->StorageResult<usize>{
    let invalid:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM pragma_foreign_key_check)",[],|r|r.get(0))?;
    if invalid{return Err("Suppression annulée : références incohérentes.".into());}
    let removed=match backups::purge_managed(dir){
        Ok(count)=>count,
        Err(error)=>{
            tx.rollback()?;
            return Err(format!("Suppression annulée : impossible de supprimer toutes les anciennes sauvegardes. Certaines copies ont peut-être déjà été effacées. {error}").into());
        }
    };
    if let Err(error)=tx.commit(){
        return Err(format!("Suppression non confirmée : {error}. Les anciennes sauvegardes internes ont été effacées. Vérifie les données avant de recommencer.").into());
    }
    Ok(removed)
}

fn after_deletion(conn:&Connection,dir:&Path,removed:usize)->Deletion{
    let mut warnings=Vec::new();
    if conn.execute_batch("VACUUM").is_err(){
        warnings.push("La suppression est enregistrée, mais la base n'a pas pu être compactée.");
    }
    if storage::backup_daily(conn,dir,chrono::Local::now().date_naive()).is_err(){
        warnings.push("La suppression est enregistrée, mais la nouvelle sauvegarde de sécurité n'a pas pu être créée.");
    }
    Deletion{removed_backups:removed,warning:if warnings.is_empty(){None}else{Some(warnings.join(" "))}}
}


// One active academic year. No pupil data is copied into a new year.
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct YearOverview{
    pub year:Option<i64>,
    pub classes:i64,
    pub active:i64,
    pub retired:i64,
    pub groups:i64,
    pub relations:i64,
    pub plans:i64,
    pub rooms:i64,
}
pub fn read_school_year(conn:&Connection)->StorageResult<Option<i64>>{
    let value:i64=conn.query_row("SELECT value FROM settings WHERE key='school_year'",[],|r|r.get(0))?;
    if value==0{return Ok(None);}
    validate_year(value)?;
    Ok(Some(value))
}
fn validate_year(year:i64)->StorageResult<()>{
    if !(1900..=9998).contains(&year){return Err("Année scolaire invalide.".into());}
    Ok(())
}
pub fn year_overview(conn:&Connection)->StorageResult<YearOverview>{
    let year=read_school_year(conn)?;
    Ok(conn.query_row("SELECT (SELECT count(*) FROM classes),(SELECT count(*) FROM students WHERE active=1),
        (SELECT count(*) FROM students WHERE active=0),(SELECT count(*) FROM class_groups),
        (SELECT count(*) FROM student_relations),(SELECT count(*) FROM plans),(SELECT count(*) FROM rooms)",[],|r|Ok(YearOverview{
        year,classes:r.get(0)?,active:r.get(1)?,retired:r.get(2)?,groups:r.get(3)?,relations:r.get(4)?,plans:r.get(5)?,rooms:r.get(6)?
    }))?)
}
// Explicit correction of the label only; no class or plan is altered.
pub fn set_school_year(conn:&Connection,expected:Option<i64>,year:i64)->StorageResult<()>{
    validate_year(year)?;
    if conn.execute("UPDATE settings SET value=?1 WHERE key='school_year' AND value=?2",params![year,expected.unwrap_or(0)])?!=1{
        return Err("L'année affichée a changé. Actualise les paramètres.".into());
    }
    Ok(())
}
#[derive(Clone,Copy)]
pub enum ResetAction{NewYear(i64),Factory}
pub fn reset_year(conn:&mut Connection,dir:&Path,expected:&YearOverview,action:ResetAction,confirmation:&str)->StorageResult<Deletion>{
    match action{
        ResetAction::NewYear(year)=>{
            validate_year(year)?;
            if confirmation!="SUPPRIMER"{return Err("Confirmation de suppression incorrecte.".into());}
            if expected.year.is_some_and(|current|year<=current){return Err("Choisis une année postérieure à l'année actuelle.".into());}
        },
        ResetAction::Factory=>if confirmation!="EFFACER"{return Err("Confirmation de réinitialisation incorrecte.".into());},
    }
    conn.pragma_update(None,"secure_delete","ON")?;
    let tx=conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if &year_overview(&tx)?!=expected{return Err("Les données ont changé depuis l'aperçu. Vérifie les effectifs et confirme à nouveau.".into());}
    // Cascades clear assignments and group memberships, and both active and
    // retired identities. Remove all plans first (including drafts).
    tx.execute_batch("DELETE FROM plans; DELETE FROM class_groups; DELETE FROM students; DELETE FROM classes;")?;
    match action{
        ResetAction::NewYear(year)=>{
            tx.execute("UPDATE settings SET value=?1 WHERE key='school_year'",[year])?;
        },
        ResetAction::Factory=>{
            tx.execute_batch("DELETE FROM rooms; DELETE FROM settings;
                INSERT INTO settings(key,value) VALUES('dark',0),('school_year',0);")?;
        },
    }
    // Never rewind sqlite_sequence: stale IDs cannot accidentally address new pupils.
    let removed=purge_and_commit(tx,dir)?;
    Ok(after_deletion(conn,dir,removed))
}

#[cfg(test)]
mod tests{
    use super::*;
    use crate::{classes,grouping};
    use std::{fs,path::PathBuf};
    fn setup()->(tempfile::TempDir,Connection,PathBuf,i64,i64,i64,i64){
        let dir=tempfile::tempdir().unwrap();
        let backup=dir.path().join("backups");
        let mut c=Connection::open(dir.path().join("live.sqlite3")).unwrap();
        storage::initialize(&mut c,&backup).unwrap();
        let a=classes::create_class(&mut c,"Classe A").unwrap();
        let b=classes::create_class(&mut c,"Classe B").unwrap();
        classes::add_students(&mut c,a,vec![
            classes::StudentName{last_name:"IDENTITE_TEST_A".into(),first_name:"Camille".into()},
            classes::StudentName{last_name:"IDENTITE_TEST_B".into(),first_name:"Alex".into()}
        ]).unwrap();
        let mut stmt=c.prepare("SELECT id FROM students ORDER BY id").unwrap();
        let ids=stmt.query_map([],|r|r.get::<_,i64>(0)).unwrap().collect::<rusqlite::Result<Vec<_>>>().unwrap();
        drop(stmt);
        grouping::save_group(&mut c,a,None,"Groupe",ids.clone()).unwrap();
        grouping::set_relation(&mut c,a,ids[0],ids[1],"avoid_near","required").unwrap();
        (dir,c,backup,a,b,ids[0],ids[1])
    }
    fn count(c:&Connection,table:&str)->i64{c.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get(0)).unwrap()}
    #[test]
    fn transfer_preserves_identity_and_characteristics_without_stale_links(){
        let (_dir,mut c,_backup,a,b,p,q)=setup();
        classes::update_student(&c,p,"placement","first_required").unwrap();
        classes::update_student(&c,p,"active","0").unwrap();
        assert!(transfer_student(&mut c,p,a).is_err());
        assert!(transfer_student(&mut c,p,9999).is_err());
        assert_eq!(count(&c,"group_members"),2);
        assert_eq!(count(&c,"student_relations"),1);
        transfer_student(&mut c,p,b).unwrap();
        let row:(i64,String,i64,String)=c.query_row("SELECT class_id,placement,active,last_name FROM students WHERE id=?1",[p],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).unwrap();
        assert_eq!(row,(b,"first_required".into(),0,"IDENTITE_TEST_A".into()));
        assert_eq!(grouping::list_groups(&c,a).unwrap()[0].member_ids,vec![q]);
        assert_eq!(count(&c,"student_relations"),0);
    }
    #[test]
    fn permanence_replaces_all_managed_copies_and_preserves_external_copy(){
        let (dir,mut c,backup,a,b,p,q)=setup();
        let old=chrono::NaiveDate::from_ymd_opt(2025,1,1).unwrap();
        storage::backup_daily(&c,&backup,old).unwrap();
        storage::snapshot(&c,&backup.join("migration-v3-20250101-010203-123456789.sqlite3")).unwrap();
        storage::snapshot(&c,&backup.join("before-restore-20250101-010203-123456789.sqlite3")).unwrap();
        fs::write(backup.join(".pdc-orphan.tmp"),b"IDENTITE_TEST_A").unwrap();
        fs::write(backup.join("daily-2025-01-01.sqlite3.7.tmp"),b"IDENTITE_TEST_A").unwrap();
        fs::write(backup.join("notes.txt"),b"not managed").unwrap();
        let external=dir.path().join("export.plcbackup");storage::snapshot(&c,&external).unwrap();
        let result=permanently_delete(&mut c,&backup,DeleteTarget::Student(p)).unwrap();
        assert_eq!(result.removed_backups,5);
        assert!(result.warning.is_none());
        assert_eq!(count(&c,"students"),1);
        assert_eq!(count(&c,"student_relations"),0);
        assert_eq!(grouping::list_groups(&c,a).unwrap()[0].member_ids,vec![q]);
        assert!(backup.join("notes.txt").exists());
        assert_eq!(count(&backups::prepare(&external).unwrap().connection,"students"),2);
        let all=backups::list_managed(&backup).unwrap();assert_eq!(all.len(),1);
        let path=backup.join(&all[0].id);
        assert_eq!(count(&backups::prepare(&path).unwrap().connection,"students"),1);
        for file in [path,dir.path().join("live.sqlite3")]{
            assert!(!fs::read(file).unwrap().windows(b"IDENTITE_TEST_A".len()).any(|w|w==b"IDENTITE_TEST_A"));
        }
        classes::add_students(&mut c,b,vec![classes::StudentName{last_name:"Autre".into(),first_name:"Élève".into()}]).unwrap();
        permanently_delete(&mut c,&backup,DeleteTarget::Class(a)).unwrap();
        assert_eq!(count(&c,"classes"),1);
        assert_eq!(count(&c,"students"),1);
        assert_eq!(count(&c,"class_groups"),0);
        assert_eq!(count(&c,"group_members"),0);
        assert_eq!(count(&c,"student_relations"),0);
    }
    #[test]
    fn class_deletion_removes_active_and_retired_students_and_relations(){
        let (_dir,mut c,backup,a,b,p,_q)=setup();
        classes::update_student(&c,p,"active","0").unwrap();
        classes::add_students(&mut c,b,vec![classes::StudentName{last_name:"Conservé".into(),first_name:"Élève".into()}]).unwrap();
        storage::backup_daily(&c,&backup,chrono::NaiveDate::from_ymd_opt(2025,1,1).unwrap()).unwrap();
        let outcome=permanently_delete(&mut c,&backup,DeleteTarget::Class(a)).unwrap();
        assert_eq!(outcome.removed_backups,1);
        assert!(outcome.warning.is_none());
        assert_eq!(count(&c,"classes"),1);
        assert_eq!(count(&c,"students"),1);
        assert_eq!(count(&c,"class_groups"),0);
        assert_eq!(count(&c,"group_members"),0);
        assert_eq!(count(&c,"student_relations"),0);
        assert_eq!(c.query_row("SELECT class_id FROM students",[],|r|r.get::<_,i64>(0)).unwrap(),b);
        let all=backups::list_managed(&backup).unwrap();
        assert_eq!(all.len(),1);
        assert_eq!(count(&backups::prepare(&backup.join(&all[0].id)).unwrap().connection,"students"),1);
    }
    #[test]
    fn purge_failure_rolls_back_and_unknown_target_does_not_purge(){
        let (_dir,mut c,backup,a,_b,p,_q)=setup();
        storage::backup_daily(&c,&backup,chrono::NaiveDate::from_ymd_opt(2025,1,1).unwrap()).unwrap();
        assert!(permanently_delete(&mut c,&backup,DeleteTarget::Student(9999)).is_err());
        assert_eq!(backups::list_managed(&backup).unwrap().len(),1);
        fs::create_dir(backup.join("daily-2025-01-02.sqlite3")).unwrap();
        assert!(permanently_delete(&mut c,&backup,DeleteTarget::Student(p)).is_err());
        assert!(permanently_delete(&mut c,&backup,DeleteTarget::Class(a)).is_err());
        assert_eq!(count(&c,"students"),2);
        assert_eq!(count(&c,"student_relations"),1);
        assert_eq!(count(&c,"group_members"),2);
        assert_eq!(backups::list_managed(&backup).unwrap().len(),1);
    }

    fn setup_year()->(tempfile::TempDir,Connection,PathBuf,i64,i64,i64,crate::rooms::Layout){
        use crate::{rooms::{self,Layout,Item,Kind,Seat,Zone},plans};
        let (dir,mut c,backup,a,_b,p,q)=setup();
        assert_eq!(read_school_year(&c).unwrap(),None);
        set_school_year(&c,None,2026).unwrap();
        storage::write_theme(&c,true).unwrap();
        let layout=Layout{width:24,height:24,next_item_id:3,items:vec![
            Item{id:1,kind:Kind::Board,x:8,y:1,rotation:0,seats:vec![]},
            Item{id:2,kind:Kind::Double,x:8,y:8,rotation:0,seats:vec![Seat{blocked:false,zone:Zone::First},Seat{blocked:false,zone:Zone::Auto}]}
        ]};
        let room=rooms::create_room(&mut c,"Salle 204",layout.clone()).unwrap().id;
        let group=grouping::list_groups(&c,a).unwrap()[0].id;
        let draft=plans::create(&mut c,a,Some(group),room,None).unwrap();
        let plan=draft.summary.id;
        let entries=vec![plans::Entry{student_id:p,seat_key:Some("2:0".into()),locked:false},plans::Entry{student_id:q,seat_key:Some("2:1".into()),locked:false}];
        plans::save(&mut c,plan,"PLAN_IDENTIFIANT_TEST",entries,plans::Settings::default(),true,false).unwrap();
        plans::create(&mut c,a,Some(group),room,Some(plan)).unwrap();
        classes::update_student(&c,q,"active","0").unwrap();
        storage::backup_daily(&c,&backup,chrono::NaiveDate::from_ymd_opt(2026,12,1).unwrap()).unwrap();
        storage::snapshot(&c,&backup.join("migration-v7-20261201-010203-123456789.sqlite3")).unwrap();
        storage::snapshot(&c,&backup.join("before-restore-20261201-010203-123456789.sqlite3")).unwrap();
        (dir,c,backup,a,p,room,layout)
    }

    #[test]
    fn new_year_deletes_roster_and_all_history_but_keeps_room_and_theme(){
        use crate::{rooms,plans};
        let (dir,mut c,backup,a,p,room,layout)=setup_year();
        let before=year_overview(&c).unwrap();
        assert_eq!(before,YearOverview{year:Some(2026),classes:2,active:1,retired:1,groups:1,relations:1,plans:2,rooms:1});
        let external=dir.path().join("archive.plcbackup");storage::snapshot(&c,&external).unwrap();
        let external_before=fs::read(&external).unwrap();
        fs::write(backup.join(".pdc-orphan.tmp"),b"IDENTITE_TEST_A").unwrap();
        fs::write(backup.join("notes.txt"),b"unrelated file").unwrap();
        let result=reset_year(&mut c,&backup,&before,ResetAction::NewYear(2027),"SUPPRIMER").unwrap();
        assert_eq!(result.removed_backups,4);
        assert!(result.warning.is_none());
        for table in ["students","classes","class_groups","group_members","student_relations","plans","plan_entries"]{assert_eq!(count(&c,table),0, "{table}");}
        assert_eq!(year_overview(&c).unwrap(),YearOverview{year:Some(2027),classes:0,active:0,retired:0,groups:0,relations:0,plans:0,rooms:1});
        assert!(storage::read_theme(&c).unwrap());
        let retained=rooms::list_rooms(&c).unwrap();assert_eq!(retained[0].id,room);assert_eq!(retained[0].layout,layout);
        assert!(backup.join("notes.txt").exists());
        assert_eq!(fs::read(&external).unwrap(),external_before);
        assert_eq!(backups::prepare(&external).unwrap().preview.school_year,Some(2026));
        let copies=backups::list_managed(&backup).unwrap();assert_eq!(copies.len(),1);
        let fresh=backup.join(&copies[0].id);
        assert_eq!(backups::prepare(&fresh).unwrap().preview.school_year,Some(2027));
        for file in [fresh,dir.path().join("live.sqlite3")]{
            let bytes=fs::read(file).unwrap();assert!(!bytes.windows(b"IDENTITE_TEST_A".len()).any(|w|w==b"IDENTITE_TEST_A"));
            assert!(!bytes.windows(b"PLAN_IDENTIFIANT_TEST".len()).any(|w|w==b"PLAN_IDENTIFIANT_TEST"));
        }
        let new_class=classes::create_class(&mut c,"Classe A").unwrap();
        assert!(new_class>a);
        classes::add_students(&mut c,new_class,vec![classes::StudentName{last_name:"Nouveau".into(),first_name:"Élève".into()}]).unwrap();
        let new_pupil:i64=c.query_row("SELECT id FROM students WHERE class_id=?1",[new_class],|r|r.get(0)).unwrap();
        assert!(new_pupil>p);
        assert!(plans::history(&c,new_class).unwrap().is_empty());
        assert_eq!(plans::create(&mut c,new_class,None,room,None).unwrap().summary.name,"P1");
        drop(c);
        let mut reopened=Connection::open(dir.path().join("live.sqlite3")).unwrap();storage::initialize(&mut reopened,&backup).unwrap();
        assert_eq!(read_school_year(&reopened).unwrap(),Some(2027));assert_eq!(rooms::list_rooms(&reopened).unwrap()[0].layout,layout);
    }

    #[test]
    fn reset_rejects_stale_preview_invalid_year_and_bad_confirmation_before_purge(){
        let (_dir,mut c,backup,_a,_p,_room,_layout)=setup_year();
        let before=year_overview(&c).unwrap();
        let copies=backups::list_managed(&backup).unwrap().len();
        assert!(reset_year(&mut c,&backup,&before,ResetAction::NewYear(2026),"SUPPRIMER").is_err());
        assert!(reset_year(&mut c,&backup,&before,ResetAction::NewYear(10000),"SUPPRIMER").is_err());
        assert!(reset_year(&mut c,&backup,&before,ResetAction::NewYear(2027),"").is_err());
        assert!(reset_year(&mut c,&backup,&before,ResetAction::Factory,"SUPPRIMER").is_err());
        assert_eq!(year_overview(&c).unwrap(),before);
        classes::create_class(&mut c,"Nouvelle classe").unwrap();
        assert!(reset_year(&mut c,&backup,&before,ResetAction::NewYear(2027),"SUPPRIMER").is_err());
        assert_eq!(backups::list_managed(&backup).unwrap().len(),copies);
        assert_eq!(count(&c,"classes"),3);
    }

    #[test]
    fn purge_failure_rolls_back_whole_year_including_label_and_settings(){
        let (_dir,mut c,backup,_a,_p,room,_layout)=setup_year();
        let before=year_overview(&c).unwrap();
        fs::create_dir(backup.join("daily-2026-12-02.sqlite3")).unwrap();
        assert!(reset_year(&mut c,&backup,&before,ResetAction::NewYear(2027),"SUPPRIMER").is_err());
        assert!(reset_year(&mut c,&backup,&before,ResetAction::Factory,"EFFACER").is_err());
        assert_eq!(year_overview(&c).unwrap(),before);
        assert!(storage::read_theme(&c).unwrap());
        assert_eq!(count(&c,"plan_entries"),4);
        assert_eq!(crate::rooms::list_rooms(&c).unwrap()[0].id,room);
    }

    #[test]
    fn factory_reset_clears_room_theme_and_label_no_external_file_touched(){
        let (dir,mut c,backup,_a,_p,room,_layout)=setup_year();
        let archive=dir.path().join("external.plcbackup");storage::snapshot(&c,&archive).unwrap();
        let before=year_overview(&c).unwrap();
        reset_year(&mut c,&backup,&before,ResetAction::Factory,"EFFACER").unwrap();
        assert_eq!(year_overview(&c).unwrap(),YearOverview{year:None,classes:0,active:0,retired:0,groups:0,relations:0,plans:0,rooms:0});
        assert!(!storage::read_theme(&c).unwrap());
        assert_eq!(count(&c,"settings"),2);
        assert_eq!(count(&c,"plan_entries"),0);assert_eq!(count(&c,"group_members"),0);
        let files=backups::list_managed(&backup).unwrap();assert_eq!(files.len(),1);
        assert_eq!(backups::prepare(&backup.join(&files[0].id)).unwrap().preview.school_year,None);
        assert_eq!(backups::prepare(&archive).unwrap().preview.school_year,Some(2026));
        let layout=crate::rooms::Layout{width:24,height:24,next_item_id:1,items:vec![]};
        assert!(crate::rooms::create_room(&mut c,"Nouvelle salle",layout).unwrap().id>room);
    }

    #[test]
    fn correcting_label_never_changes_existing_data_or_backup(){
        let (_dir,c,backup,_a,_p,_room,_layout)=setup_year();
        let before=year_overview(&c).unwrap();
        let copies=backups::list_managed(&backup).unwrap().len();
        assert!(set_school_year(&c,None,2025).is_err());
        assert!(set_school_year(&c,Some(2026),1899).is_err());
        set_school_year(&c,Some(2026),2025).unwrap();
        let mut corrected=before;corrected.year=Some(2025);
        assert_eq!(year_overview(&c).unwrap(),corrected);
        assert_eq!(backups::list_managed(&backup).unwrap().len(),copies);
        assert!(storage::read_theme(&c).unwrap());
    }

}
