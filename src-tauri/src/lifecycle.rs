use crate::{backups, storage::{self,StorageResult}};
use rusqlite::{params,Connection,OptionalExtension,TransactionBehavior};
use serde::Serialize;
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
    let mut warnings=Vec::new();
    if conn.execute_batch("VACUUM").is_err(){
        warnings.push("La suppression est enregistrée, mais la base n'a pas pu être compactée.");
    }
    if storage::backup_daily(conn,dir,chrono::Local::now().date_naive()).is_err(){
        warnings.push("La suppression est enregistrée, mais la nouvelle sauvegarde de sécurité n'a pas pu être créée.");
    }
    Ok(Deletion{removed_backups:removed,warning:if warnings.is_empty(){None}else{Some(warnings.join(" "))}})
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
}
