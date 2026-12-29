use crate::{classes::clean_name, storage::StorageResult};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::Serialize;

pub const SCHEMA: &str = "
CREATE UNIQUE INDEX students_id_class_idx ON students(id,class_id);
CREATE TABLE class_groups(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    class_id INTEGER NOT NULL REFERENCES classes(id),
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    UNIQUE(class_id,name_key),
    UNIQUE(id,class_id)
);
CREATE TABLE group_members(
    group_id INTEGER NOT NULL,
    class_id INTEGER NOT NULL,
    student_id INTEGER NOT NULL,
    PRIMARY KEY(group_id,student_id),
    FOREIGN KEY(group_id,class_id) REFERENCES class_groups(id,class_id) ON DELETE CASCADE,
    FOREIGN KEY(student_id,class_id) REFERENCES students(id,class_id) ON DELETE CASCADE
);
CREATE INDEX group_members_student_idx ON group_members(student_id);
CREATE TABLE student_relations(
    class_id INTEGER NOT NULL REFERENCES classes(id),
    student_a INTEGER NOT NULL,
    student_b INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('avoid_pair','avoid_near','pair')),
    strength TEXT NOT NULL CHECK(strength IN ('preferred','required')),
    CHECK(student_a < student_b),
    PRIMARY KEY(student_a,student_b,kind),
    FOREIGN KEY(student_a,class_id) REFERENCES students(id,class_id) ON DELETE CASCADE,
    FOREIGN KEY(student_b,class_id) REFERENCES students(id,class_id) ON DELETE CASCADE
);
CREATE INDEX relations_class_idx ON student_relations(class_id);
CREATE INDEX relations_student_b_idx ON student_relations(student_b);
";

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub id: i64,
    pub class_id: i64,
    pub name: String,
    pub member_ids: Vec<i64>,
}
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Relation {
    pub student_a: i64,
    pub student_b: i64,
    pub kind: String,
    pub strength: String,
}

pub fn list_groups(conn: &Connection, class_id: i64) -> StorageResult<Vec<Group>> {
    let mut stmt=conn.prepare("SELECT id,class_id,name FROM class_groups WHERE class_id=?1 ORDER BY name_key,id")?;
    let rows=stmt.query_map([class_id],|r|Ok(Group{id:r.get(0)?,class_id:r.get(1)?,name:r.get(2)?,member_ids:Vec::new()}))?;
    let mut groups=rows.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut members=conn.prepare("SELECT student_id FROM group_members WHERE group_id=?1 ORDER BY student_id")?;
    for group in &mut groups {
        group.member_ids=members.query_map([group.id],|r|r.get(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
    }
    Ok(groups)
}

pub fn save_group(conn:&mut Connection,class_id:i64,group_id:Option<i64>,name:&str,mut members:Vec<i64>) -> StorageResult<i64> {
    let name=clean_name(name)?;
    let key=name.to_lowercase();
    members.sort_unstable();
    members.dedup();
    let tx=conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let class_exists:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM classes WHERE id=?1)",[class_id],|r|r.get(0))?;
    if !class_exists{return Err("Classe introuvable.".into());}
    let duplicate:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM class_groups WHERE class_id=?1 AND name_key=?2 AND id<>?3)",params![class_id,key,group_id.unwrap_or(-1)],|r|r.get(0))?;
    if duplicate{return Err("Un groupe porte déjà ce nom dans cette classe.".into());}
    for id in &members{
        let valid:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM students WHERE id=?1 AND class_id=?2)",params![id,class_id],|r|r.get(0))?;
        if !valid{return Err("Tous les élèves doivent appartenir à la classe du groupe.".into());}
    }
    let id=match group_id {
        Some(id)=>{
            if tx.execute("UPDATE class_groups SET name=?1,name_key=?2 WHERE id=?3 AND class_id=?4",params![name,key,id,class_id])?!=1{
                return Err("Groupe introuvable.".into());
            }
            tx.execute("DELETE FROM group_members WHERE group_id=?1",[id])?;
            id
        }
        None=>{
            tx.execute("INSERT INTO class_groups(class_id,name,name_key) VALUES(?1,?2,?3)",params![class_id,name,key])?;
            tx.last_insert_rowid()
        }
    };
    for student in members{
        tx.execute("INSERT INTO group_members(group_id,class_id,student_id) VALUES(?1,?2,?3)",params![id,class_id,student])?;
    }
    tx.commit()?;
    Ok(id)
}

pub fn delete_group(conn:&Connection,class_id:i64,id:i64)->StorageResult<()>{
    if conn.execute("DELETE FROM class_groups WHERE id=?1 AND class_id=?2",params![id,class_id])?!=1{return Err("Groupe introuvable.".into());}
    Ok(())
}

pub fn list_relations(conn:&Connection,class_id:i64)->StorageResult<Vec<Relation>>{
    let mut stmt=conn.prepare("SELECT student_a,student_b,kind,strength FROM student_relations WHERE class_id=?1 ORDER BY student_a,student_b,kind")?;
    let rows=stmt.query_map([class_id],|r|Ok(Relation{student_a:r.get(0)?,student_b:r.get(1)?,kind:r.get(2)?,strength:r.get(3)?}))?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn set_relation(conn:&mut Connection,class_id:i64,first:i64,second:i64,kind:&str,strength:&str)->StorageResult<()>{
    if first==second{return Err("Un élève ne peut pas être associé à lui-même.".into());}
    if !["avoid_pair","avoid_near","pair"].contains(&kind)||!["preferred","required"].contains(&strength){return Err("Relation invalide.".into());}
    let (a,b)=(first.min(second),first.max(second));
    let tx=conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let count:i64=tx.query_row("SELECT count(*) FROM students WHERE class_id=?1 AND id IN (?2,?3)",params![class_id,a,b],|r|r.get(0))?;
    if count!=2{return Err("Les deux élèves doivent appartenir à la même classe.".into());}
    tx.execute("INSERT INTO student_relations(class_id,student_a,student_b,kind,strength) VALUES(?1,?2,?3,?4,?5)
                ON CONFLICT(student_a,student_b,kind) DO UPDATE SET strength=excluded.strength",params![class_id,a,b,kind,strength])?;
    tx.commit()?;
    Ok(())
}

pub fn delete_relation(conn:&Connection,class_id:i64,first:i64,second:i64,kind:&str)->StorageResult<()>{
    let (a,b)=(first.min(second),first.max(second));
    if conn.execute("DELETE FROM student_relations WHERE class_id=?1 AND student_a=?2 AND student_b=?3 AND kind=?4",params![class_id,a,b,kind])?!=1{
        return Err("Relation introuvable.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests{
    use super::*;
    use crate::classes::{self,StudentName};
    fn setup()->(Connection,i64,i64,Vec<i64>){
        let mut c=Connection::open_in_memory().unwrap();
        c.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        c.execute_batch(classes::SCHEMA).unwrap();
        c.execute_batch(SCHEMA).unwrap();
        let a=classes::create_class(&mut c,"Classe A").unwrap();
        let b=classes::create_class(&mut c,"Classe B").unwrap();
        for (id,count) in [(a,3),(b,1)]{
            classes::add_students(&mut c,id,(0..count).map(|i|StudentName{last_name:"Fictif".into(),first_name:format!("Exemple {i}")}).collect()).unwrap();
        }
        let ids=c.prepare("SELECT id FROM students ORDER BY id").unwrap().query_map([],|r|r.get(0)).unwrap().collect::<rusqlite::Result<Vec<i64>>>().unwrap();
        (c,a,b,ids)
    }

    #[test]
    fn groups_can_overlap_edit_and_delete_without_deleting_students(){
        let (mut c,a,_,ids)=setup();
        let g=save_group(&mut c,a,None,"Groupe 1",vec![ids[0],ids[1],ids[0]]).unwrap();
        save_group(&mut c,a,None,"Groupe 2",vec![ids[1],ids[2]]).unwrap();
        assert_eq!(list_groups(&c,a).unwrap()[0].member_ids,vec![ids[0],ids[1]]);
        assert!(save_group(&mut c,a,Some(g),"Groupe 2",vec![]).is_err());
        assert!(save_group(&mut c,a,Some(g),"Autre",vec![ids[3]]).is_err());
        assert_eq!(list_groups(&c,a).unwrap()[0].name,"Groupe 1");
        save_group(&mut c,a,Some(g),"Groupe A",vec![ids[2]]).unwrap();
        assert_eq!(list_groups(&c,a).unwrap().iter().find(|x|x.id==g).unwrap().member_ids,vec![ids[2]]);
        delete_group(&c,a,g).unwrap();
        assert_eq!(classes::list_students(&c,a).unwrap().len(),3);
        assert_eq!(list_groups(&c,a).unwrap().len(),1);
    }

    #[test]
    fn group_foreign_keys_and_atomicity(){
        let(mut c,a,b,ids)=setup();
        assert!(save_group(&mut c,a,None,"Invalide",vec![ids[0],ids[3]]).is_err());
        assert!(list_groups(&c,a).unwrap().is_empty());
        let g=save_group(&mut c,b,None,"Autre",vec![ids[3]]).unwrap();
        assert!(save_group(&mut c,a,Some(g),"Invalide",vec![ids[0]]).is_err());
        assert!(delete_group(&c,a,g).is_err());
        assert_eq!(list_groups(&c,b).unwrap()[0].member_ids,vec![ids[3]]);
    }

    #[test]
    fn reciprocal_relations_and_conflicts_are_preserved(){
        let(mut c,a,b,ids)=setup();
        set_relation(&mut c,a,ids[0],ids[1],"avoid_near","required").unwrap();
        set_relation(&mut c,a,ids[1],ids[0],"avoid_near","preferred").unwrap();
        let rows=list_relations(&c,a).unwrap();
        assert_eq!(rows.len(),1);
        assert_eq!(rows[0].student_a,ids[0]);
        assert_eq!(rows[0].student_b,ids[1]);
        assert_eq!(rows[0].strength,"preferred");
        set_relation(&mut c,a,ids[1],ids[0],"pair","required").unwrap();
        assert_eq!(list_relations(&c,a).unwrap().len(),2);
        assert!(set_relation(&mut c,a,ids[0],ids[0],"pair","required").is_err());
        assert!(set_relation(&mut c,a,ids[0],ids[3],"pair","required").is_err());
        assert!(set_relation(&mut c,a,ids[0],ids[1],"unknown","required").is_err());
        assert!(list_relations(&c,b).unwrap().is_empty());
        classes::update_student(&c,ids[1],"active","0").unwrap();
        assert_eq!(list_relations(&c,a).unwrap().len(),2);
        delete_relation(&c,a,ids[1],ids[0],"avoid_near").unwrap();
        assert_eq!(list_relations(&c,a).unwrap().len(),1);
    }
}
