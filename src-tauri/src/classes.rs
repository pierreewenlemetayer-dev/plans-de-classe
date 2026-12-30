use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use crate::storage::StorageResult;

pub const SCHEMA: &str = "
CREATE TABLE classes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE
);
CREATE TABLE students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    class_id INTEGER NOT NULL REFERENCES classes(id),
    last_name TEXT NOT NULL,
    first_name TEXT NOT NULL,
    sex TEXT NOT NULL DEFAULT 'unknown' CHECK(sex IN ('unknown','boy','girl')),
    placement TEXT NOT NULL DEFAULT 'free' CHECK(placement IN ('free','front_preferred','front_required','first_preferred','first_required')),
    talk TEXT NOT NULL DEFAULT 'ordinary' CHECK(talk IN ('ordinary','high','very_high')),
    solo TEXT NOT NULL DEFAULT 'free' CHECK(solo IN ('free','preferred','required')),
    active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
);
CREATE INDEX students_class_idx ON students(class_id,active);
";

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ClassSummary {
    id: i64,
    name: String,
    active_count: i64,
}
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Student {
    id: i64,
    class_id: i64,
    last_name: String,
    first_name: String,
    sex: String,
    placement: String,
    talk: String,
    solo: String,
    active: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudentName {
    pub last_name: String,
    pub first_name: String,
}

pub(crate) fn clean_name(value: &str) -> StorageResult<String> {
    let name = value.trim();
    if name.is_empty() || name.chars().count() > 200 || name.chars().any(|c| c.is_control()) {
        return Err("Indique un nom non vide, sans caractère de contrôle (200 caractères maximum).".into());
    }
    Ok(name.to_string())
}

pub fn list_classes(conn: &Connection) -> StorageResult<Vec<ClassSummary>> {
    let mut statement = conn.prepare(
        "SELECT c.id,c.name,(SELECT count(*) FROM students s WHERE s.class_id=c.id AND s.active=1)
         FROM classes c ORDER BY c.name_key,c.id"
    )?;
    let rows = statement.query_map([], |r| Ok(ClassSummary {id:r.get(0)?,name:r.get(1)?,active_count:r.get(2)?}))?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn create_class(conn: &mut Connection, name: &str) -> StorageResult<i64> {
    let name = clean_name(name)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let count: i64 = tx.query_row("SELECT count(*) FROM classes", [], |r| r.get(0))?;
    if count >= 20 { return Err("Le maximum de 20 classes est atteint.".into()); }
    let key = name.to_lowercase();
    let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM classes WHERE name_key=?1)", [&key], |r| r.get(0))?;
    if exists { return Err("Une classe porte déjà ce nom.".into()); }
    tx.execute("INSERT INTO classes(name,name_key) VALUES(?1,?2)", params![name,key])?;
    let id = tx.last_insert_rowid();
    tx.commit()?;
    Ok(id)
}

pub fn rename_class(conn: &mut Connection, id: i64, name: &str) -> StorageResult<()> {
    let name = clean_name(name)?;
    let key = name.to_lowercase();
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM classes WHERE name_key=?1 AND id<>?2)", params![key,id], |r| r.get(0))?;
    if exists { return Err("Une autre classe porte déjà ce nom.".into()); }
    if tx.execute("UPDATE classes SET name=?1,name_key=?2 WHERE id=?3", params![name,key,id])? != 1 {
        return Err("Classe introuvable.".into());
    }
    tx.commit()?;
    Ok(())
}

fn student_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Student> {
    Ok(Student {id:r.get(0)?,class_id:r.get(1)?,last_name:r.get(2)?,first_name:r.get(3)?,
        sex:r.get(4)?,placement:r.get(5)?,talk:r.get(6)?,solo:r.get(7)?,active:r.get(8)?})
}
const SELECT_STUDENTS: &str = "SELECT id,class_id,last_name,first_name,sex,placement,talk,solo,active FROM students";

pub fn list_students(conn: &Connection, class_id: i64) -> StorageResult<Vec<Student>> {
    let mut stmt = conn.prepare(&format!("{SELECT_STUDENTS} WHERE class_id=?1 ORDER BY id"))?;
    let rows = stmt.query_map([class_id], student_row)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn plan_students(conn:&Connection,id:i64)->StorageResult<Vec<Student>> {
    let mut stmt=conn.prepare(&format!("{SELECT_STUDENTS} WHERE id IN (SELECT student_id FROM plan_entries WHERE plan_id=?1) ORDER BY id"))?;
    let rows=stmt.query_map([id],student_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

pub fn add_students(conn: &mut Connection, class_id: i64, names: Vec<StudentName>) -> StorageResult<()> {
    if names.is_empty() { return Err("Aucun élève à ajouter.".into()); }
    let cleaned = names.into_iter().map(|n| Ok((clean_name(&n.last_name)?,clean_name(&n.first_name)?)))
        .collect::<StorageResult<Vec<_>>>()?;
    let tx = conn.transaction()?;
    for (last,first) in cleaned {
        tx.execute("INSERT INTO students(class_id,last_name,first_name) VALUES(?1,?2,?3)", params![class_id,last,first])?;
    }
    tx.commit()?;
    Ok(())
}

pub fn update_student(conn: &Connection, id: i64, field: &str, value: &str) -> StorageResult<Student> {
    let (column, value) = match field {
        "lastName" => ("last_name", clean_name(value)?),
        "firstName" => ("first_name", clean_name(value)?),
        "sex" if ["unknown","boy","girl"].contains(&value) => ("sex", value.to_string()),
        "placement" if ["free","front_preferred","front_required","first_preferred","first_required"].contains(&value) => ("placement", value.to_string()),
        "talk" if ["ordinary","high","very_high"].contains(&value) => ("talk", value.to_string()),
        "solo" if ["free","preferred","required"].contains(&value) => ("solo", value.to_string()),
        "active" if ["0","1"].contains(&value) => ("active", value.to_string()),
        _ => return Err("Caractéristique invalide.".into()),
    };
    if conn.execute(&format!("UPDATE students SET {column}=?1 WHERE id=?2"), params![value,id])? != 1 {
        return Err("Élève introuvable.".into());
    }
    Ok(conn.query_row(&format!("{SELECT_STUDENTS} WHERE id=?1"), [id], student_row)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn db() -> Connection {
        let c=Connection::open_in_memory().unwrap();
        c.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        c.execute_batch(SCHEMA).unwrap();
        c
    }
    fn name(last:&str,first:&str)->StudentName {
        StudentName{last_name:last.into(),first_name:first.into()}
    }
    #[test]
    fn class_limit_rename_and_duplicate() {
        let mut c=db();
        let id=create_class(&mut c," 6e A ").unwrap();
        assert!(create_class(&mut c,"6E a").is_err());
        rename_class(&mut c,id,"6e B").unwrap();
        assert_eq!(list_classes(&c).unwrap()[0].name,"6e B");
        for i in 1..20 { create_class(&mut c,&format!("Classe {i}")).unwrap(); }
        assert!(create_class(&mut c,"Une de trop").is_err());
        assert_eq!(list_classes(&c).unwrap().len(),20);
    }
    #[test]
    fn import_is_atomic_and_homonyms_are_distinct() {
        let mut c=db();
        let id=create_class(&mut c,"Test").unwrap();
        assert!(add_students(&mut c,id,vec![name("Exemple","A"),name("","B")]).is_err());
        assert!(list_students(&c,id).unwrap().is_empty());
        assert!(add_students(&mut c,id+999,vec![name("Exemple","A")]).is_err());
        add_students(&mut c,id,vec![name("Exemple","A"),name("Exemple","A")]).unwrap();
        let rows=list_students(&c,id).unwrap();
        assert_ne!(rows[0].id,rows[1].id);
        assert_eq!(rows[0].sex,"unknown");
        assert_eq!(rows[0].placement,"free");
    }
    #[test]
    fn roster_survives_reopen_and_backup() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("test.sqlite3");
        let backups = dir.path().join("backups");
        let mut c = Connection::open(&db_path).unwrap();
        crate::storage::initialize(&mut c, &backups).unwrap();
        let id = create_class(&mut c, "Test").unwrap();
        add_students(&mut c, id, vec![name("Nom fictif", "Prénom composé")]).unwrap();
        let sid = list_students(&c,id).unwrap()[0].id;
        update_student(&c,sid,"placement","front_required").unwrap();
        let date = chrono::NaiveDate::from_ymd_opt(2026,12,29).unwrap();
        crate::storage::backup_daily(&c,&backups,date).unwrap();
        drop(c);
        let mut reopened = Connection::open(&db_path).unwrap();
        crate::storage::initialize(&mut reopened,&backups).unwrap();
        let persisted = list_students(&reopened,id).unwrap().remove(0);
        assert_eq!(persisted.id,sid);
        assert_eq!(persisted.first_name,"Prénom composé");
        assert_eq!(persisted.placement,"front_required");
        let snapshot = Connection::open(backups.join("daily-2026-12-29.sqlite3")).unwrap();
        assert_eq!(list_students(&snapshot,id).unwrap()[0].placement,"front_required");
    }
    #[test]
    fn characteristics_and_reactivation() {
        let mut c=db();
        let id=create_class(&mut c,"Test").unwrap();
        add_students(&mut c,id,vec![name("Fictif","Exemple")]).unwrap();
        let s=list_students(&c,id).unwrap().remove(0);
        let sid=s.id;
        assert!(update_student(&c,sid,"placement","invalid").is_err());
        assert!(update_student(&c,sid,"class_id","99").is_err());
        assert_eq!(update_student(&c,sid,"placement","first_required").unwrap().placement,"first_required");
        assert_eq!(update_student(&c,sid,"talk","very_high").unwrap().talk,"very_high");
        assert_eq!(update_student(&c,sid,"solo","required").unwrap().solo,"required");
        assert_eq!(update_student(&c,sid,"sex","girl").unwrap().sex,"girl");
        assert!(!update_student(&c,sid,"active","0").unwrap().active);
        assert_eq!(list_classes(&c).unwrap()[0].active_count,0);
        let restored=update_student(&c,sid,"active","1").unwrap();
        assert!(restored.active);
        assert_eq!(restored.id,sid);
        assert_eq!(restored.placement,"first_required");
    }
}
