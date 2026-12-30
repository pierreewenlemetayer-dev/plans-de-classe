use crate::{classes::clean_name,storage::StorageResult};
use rusqlite::{params,Connection,OptionalExtension,TransactionBehavior};
use serde::{Deserialize,Serialize};
use std::collections::{HashMap,HashSet};

pub const SCHEMA:&str="
CREATE TABLE rooms(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    layout TEXT NOT NULL
);";

// A room owns its furniture IDs; a seat identity is (room ID, furniture ID, seat index).
// The layout is updated atomically as one document. The counter never goes backwards.
#[derive(Clone,Copy,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase")]
pub enum Kind{Single,Double,Board,Desk,Obstacle}
impl Kind{
    pub fn size(self,rotation:u8)->(u16,u16){
        let (w,h)=match self{Self::Single=>(2,2),Self::Double|Self::Desk=>(4,2),Self::Board=>(8,1),Self::Obstacle=>(2,2)};
        if rotation%2==1{(h,w)}else{(w,h)}
    }
    fn capacity(self)->usize{match self{Self::Single=>1,Self::Double=>2,_=>0}}
}
#[derive(Clone,Copy,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase")]
pub enum Zone{Auto,First,Front,Rest}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Seat{pub blocked:bool,pub zone:Zone}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Item{pub id:u32,pub kind:Kind,pub x:u16,pub y:u16,pub rotation:u8,pub seats:Vec<Seat>}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Layout{pub width:u16,pub height:u16,pub next_item_id:u32,pub items:Vec<Item>}
#[derive(Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub struct Room{pub id:i64,pub name:String,pub layout:Layout,pub can_undo:bool,pub can_redo:bool}
impl Layout{
    pub fn validate(&self)->StorageResult<()>{
        if !(12..=80).contains(&self.width)||!(12..=80).contains(&self.height){return Err("Dimensions de salle invalides (12 à 80 cases).".into());}
        if self.items.len()>400||self.next_item_id==0||self.next_item_id>1_000_000_000{return Err("Configuration de salle trop volumineuse ou invalide.".into());}
        let mut ids=HashSet::new();
        for item in &self.items{
            if item.id==0||item.id>=self.next_item_id||!ids.insert(item.id){return Err("Identifiant de mobilier invalide ou dupliqué.".into());}
            if item.rotation>3||item.seats.len()!=item.kind.capacity(){return Err("Mobilier ou places invalides.".into());}
            let (w,h)=item.kind.size(item.rotation);
            if u32::from(item.x)+u32::from(w)>u32::from(self.width)||u32::from(item.y)+u32::from(h)>u32::from(self.height){return Err("Un élément dépasse les limites de la salle.".into());}
        }
        // Overlaps may be saved while editing, but are reported before generation.
        Ok(())
    }
}
fn decode(raw:&str)->StorageResult<Layout>{
    let layout:Layout=serde_json::from_str(raw)?;
    layout.validate()?;
    Ok(layout)
}
fn room_rows(conn:&Connection)->StorageResult<Vec<Room>>{
    let mut stmt=conn.prepare("SELECT id,name,layout FROM rooms ORDER BY name_key,id")?;
    let mut rows=stmt.query([])?;
    let mut result=Vec::new();
    while let Some(row)=rows.next()?{
        let id:i64=row.get(0)?;let name:String=row.get(1)?;let raw:String=row.get(2)?;
        result.push(Room{id,name,layout:decode(&raw)?,can_undo:false,can_redo:false});
    }
    Ok(result)
}
pub fn list_rooms(conn:&Connection)->StorageResult<Vec<Room>>{room_rows(conn)}
pub fn validate_all(conn:&Connection)->StorageResult<()>{
    let mut stmt=conn.prepare("SELECT id,name,name_key,layout FROM rooms")?;
    let mut rows=stmt.query([])?;
    while let Some(row)=rows.next()?{
        let id:i64=row.get(0)?;let name:String=row.get(1)?;let key:String=row.get(2)?;let raw:String=row.get(3)?;
        if id<=0||clean_name(&name)?!=name||name.to_lowercase()!=key{return Err("Nom de salle invalide dans la sauvegarde.".into());}
        decode(&raw)?;
    }
    Ok(())
}
pub fn create_room(conn:&mut Connection,name:&str,layout:Layout)->StorageResult<Room>{
    let name=clean_name(name)?;layout.validate()?;
    let raw=serde_json::to_string(&layout)?;
    let tx=conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let key=name.to_lowercase();
    let exists:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM rooms WHERE name_key=?1)",[&key],|r|r.get(0))?;
    if exists{return Err("Une salle porte déjà ce nom.".into());}
    tx.execute("INSERT INTO rooms(name,name_key,layout) VALUES(?1,?2,?3)",params![name,key,raw])?;
    let id=tx.last_insert_rowid();tx.commit()?;
    Ok(Room{id,name,layout,can_undo:false,can_redo:false})
}
pub fn save_room(conn:&mut Connection,id:i64,name:&str,layout:Layout)->StorageResult<Room>{
    let name=clean_name(name)?;layout.validate()?;
    let tx=conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let previous:String=tx.query_row("SELECT layout FROM rooms WHERE id=?1",[id],|r|r.get(0)).optional()?.ok_or("Salle introuvable.")?;
    let old=decode(&previous)?;
    let existing:HashMap<u32,Kind>=old.items.iter().map(|i|(i.id,i.kind)).collect();
    if layout.next_item_id<old.next_item_id{return Err("Compteur de mobilier invalide.".into());}
    for i in &layout.items{
        match existing.get(&i.id){
            Some(kind) if *kind!=i.kind=>return Err("Le type d'un mobilier existant ne peut pas être remplacé.".into()),
            None if i.id<old.next_item_id=>return Err("Un identifiant de mobilier supprimé ne peut pas être réutilisé.".into()),
            _=>{}
        }
    }
    let key=name.to_lowercase();
    let exists:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM rooms WHERE name_key=?1 AND id<>?2)",params![key,id],|r|r.get(0))?;
    if exists{return Err("Une autre salle porte déjà ce nom.".into());}
    tx.execute("UPDATE rooms SET name=?1,name_key=?2,layout=?3 WHERE id=?4",params![name,key,serde_json::to_string(&layout)?,id])?;
    tx.commit()?;
    Ok(Room{id,name,layout,can_undo:false,can_redo:false})
}
pub fn delete_room(conn:&Connection,id:i64)->StorageResult<()>{
    if conn.execute("DELETE FROM rooms WHERE id=?1",[id])?!=1{return Err("Salle introuvable.".into());}
    Ok(())
}

// Trusted, session-local edit history. Only snapshots actually saved by the
// application can restore an old furniture identity; normal writes still reject reuse.
const HISTORY_LIMIT:usize=50;
#[derive(Default)]
struct Timeline{undo:Vec<Layout>,redo:Vec<Layout>}
#[derive(Default)]
pub struct History{rooms:HashMap<i64,Timeline>}
impl History{
    pub fn clear(&mut self){self.rooms.clear();}
    pub fn forget(&mut self,id:i64){self.rooms.remove(&id);}
    pub fn annotate(&self,room:&mut Room){
        if let Some(t)=self.rooms.get(&room.id){room.can_undo=!t.undo.is_empty();room.can_redo=!t.redo.is_empty();}
    }
    fn push(stack:&mut Vec<Layout>,layout:Layout){
        if stack.len()>=HISTORY_LIMIT{stack.remove(0);}
        stack.push(layout);
    }
    pub fn edit(&mut self,conn:&mut Connection,id:i64,name:&str,layout:Layout)->StorageResult<Room>{
        let old=current_room(conn,id)?;
        let mut saved=save_room(conn,id,name,layout)?;
        if old.layout!=saved.layout{
            let t=self.rooms.entry(id).or_default();
            Self::push(&mut t.undo,old.layout);t.redo.clear();
        }
        self.annotate(&mut saved);
        Ok(saved)
    }
    pub fn step(&mut self,conn:&mut Connection,id:i64,redo:bool)->StorageResult<Room>{
        let old=current_room(conn,id)?;
        let t=self.rooms.get_mut(&id).ok_or("Aucune manipulation à annuler ou rétablir.")?;
        let source=if redo{&mut t.redo}else{&mut t.undo};
        let mut target=source.last().cloned().ok_or("Aucune manipulation à annuler ou rétablir.")?;
        // Never reuse an ID on a divergent editing branch, even after undoing an addition.
        target.next_item_id=target.next_item_id.max(old.layout.next_item_id);
        target.validate()?;
        let tx=conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if tx.execute("UPDATE rooms SET layout=?1 WHERE id=?2",params![serde_json::to_string(&target)?,id])?!=1{return Err("Salle introuvable.".into());}
        tx.commit()?;
        // Mutate the history only after commit; a disk error leaves it intact.
        source.pop();
        let other=if redo{&mut t.undo}else{&mut t.redo};
        Self::push(other,old.layout);
        Ok(Room{id,name:old.name,layout:target,can_undo:!t.undo.is_empty(),can_redo:!t.redo.is_empty()})
    }
}
pub(crate) fn current_room(conn:&Connection,id:i64)->StorageResult<Room>{
    let (name,raw):(String,String)=conn.query_row("SELECT name,layout FROM rooms WHERE id=?1",[id],|r|Ok((r.get(0)?,r.get(1)?))).optional()?.ok_or("Salle introuvable.")?;
    Ok(Room{id,name,layout:decode(&raw)?,can_undo:false,can_redo:false})
}

#[cfg(test)]
mod tests{
    use super::*;
    use crate::{storage,backups,classes};
    fn fixture()->Layout{Layout{width:32,height:24,next_item_id:3,items:vec![
        Item{id:1,kind:Kind::Board,x:12,y:1,rotation:0,seats:vec![]},
        Item{id:2,kind:Kind::Double,x:4,y:5,rotation:0,seats:vec![Seat{blocked:false,zone:Zone::First},Seat{blocked:true,zone:Zone::Auto}]}
    ]}}
    #[test]
    fn history_restores_identity_without_reusing_counter_or_renaming(){
        let mut c=Connection::open_in_memory().unwrap();storage::apply_schema(&c,0,storage::SCHEMA_VERSION).unwrap();
        let room=create_room(&mut c,"Salle",fixture()).unwrap();
        let mut history=History::default();
        let mut removed=room.layout.clone();removed.items.pop();
        let saved=history.edit(&mut c,room.id,"Salle",removed).unwrap();assert!(saved.can_undo);
        let restored=history.step(&mut c,room.id,false).unwrap();
        assert_eq!(restored.layout,room.layout);assert!(restored.can_redo);
        let again=history.step(&mut c,room.id,true).unwrap();assert_eq!(again.layout.items.len(),1);
        let mut added=again.layout.clone();added.items.push(Item{id:3,kind:Kind::Single,x:2,y:2,rotation:0,seats:vec![Seat{blocked:false,zone:Zone::Auto}]});added.next_item_id=4;
        history.edit(&mut c,room.id,"Salle renommée",added).unwrap();
        let undo=history.step(&mut c,room.id,false).unwrap();assert_eq!(undo.layout.next_item_id,4);assert_eq!(undo.name,"Salle renommée");
        let mut branch=undo.layout.clone();branch.items.push(Item{id:4,kind:Kind::Single,x:3,y:3,rotation:0,seats:vec![Seat{blocked:false,zone:Zone::Auto}]});branch.next_item_id=5;
        let branch=history.edit(&mut c,room.id,"Salle renommée",branch).unwrap();assert!(!branch.can_redo);
        assert!(history.step(&mut c,room.id,true).is_err());
        assert_eq!(list_rooms(&c).unwrap()[0].layout,branch.layout);
    }
    #[test]
    fn history_is_independent_and_failed_write_does_not_consume_action(){
        let mut c=Connection::open_in_memory().unwrap();storage::apply_schema(&c,0,storage::SCHEMA_VERSION).unwrap();
        let a=create_room(&mut c,"A",fixture()).unwrap();let b=create_room(&mut c,"B",fixture()).unwrap();
        let mut h=History::default();let mut changed=a.layout.clone();changed.items[1].x+=1;
        h.edit(&mut c,a.id,"A",changed.clone()).unwrap();
        assert!(h.step(&mut c,b.id,false).is_err());
        c.execute_batch("PRAGMA query_only=ON").unwrap();
        assert!(h.step(&mut c,a.id,false).is_err());
        c.execute_batch("PRAGMA query_only=OFF").unwrap();
        assert_eq!(h.step(&mut c,a.id,false).unwrap().layout,a.layout);
        h.clear();assert!(h.step(&mut c,a.id,true).is_err());
        assert_eq!(current_room(&c,b.id).unwrap().layout,b.layout);
    }
    #[test]
    fn stable_identifiers_round_trip_duplicate_and_delete(){
        let d=tempfile::tempdir().unwrap();let path=d.path().join("live.sqlite3");
        let mut c=Connection::open(&path).unwrap();storage::initialize(&mut c,&d.path().join("backups")).unwrap();
        let a=create_room(&mut c," 204 ",fixture()).unwrap();assert_eq!(a.name,"204");
        assert!(create_room(&mut c,"204",fixture()).is_err());
        let mut changed=a.layout.clone();changed.items[1].rotation=1;changed.items[1].x=6;
        let a=save_room(&mut c,a.id,"Salle 204",changed.clone()).unwrap();
        let b=create_room(&mut c,"Copie",a.layout.clone()).unwrap();assert_ne!(a.id,b.id);
        delete_room(&c,b.id).unwrap();drop(c);
        let c=Connection::open(&path).unwrap();let rooms=list_rooms(&c).unwrap();
        assert_eq!(rooms.len(),1);assert_eq!(rooms[0].layout,changed);assert_eq!(rooms[0].id,a.id);
    }
    #[test]
    fn validation_and_counter_prevent_reuse_and_corruption(){
        let mut c=Connection::open_in_memory().unwrap();storage::apply_schema(&c,0,storage::SCHEMA_VERSION).unwrap();
        let a=create_room(&mut c,"Salle",fixture()).unwrap();
        let mut incorrect=fixture();incorrect.items[1].seats.pop();assert!(save_room(&mut c,a.id,"Salle",incorrect).is_err());
        let mut incorrect=fixture();incorrect.items[1].x=31;assert!(save_room(&mut c,a.id,"Salle",incorrect).is_err());
        let mut incorrect=fixture();incorrect.items[1].id=1;assert!(save_room(&mut c,a.id,"Salle",incorrect).is_err());
        let mut removed=fixture();removed.items.pop();save_room(&mut c,a.id,"Salle",removed.clone()).unwrap();
        assert!(save_room(&mut c,a.id,"Salle",fixture()).is_err());
        removed.next_item_id=2;assert!(save_room(&mut c,a.id,"Salle",removed).is_err());
        assert_eq!(list_rooms(&c).unwrap()[0].layout.items.len(),1);
    }
    #[test]
    fn migration_from_v4_and_backup_restore_keep_rooms_and_pupils(){
        let d=tempfile::tempdir().unwrap();let path=d.path().join("live.sqlite3");let dir=d.path().join("backups");
        let mut c=Connection::open(&path).unwrap();storage::apply_schema(&c,0,4).unwrap();
        let class=classes::create_class(&mut c,"5e A").unwrap();
        storage::initialize(&mut c,&dir).unwrap();assert!(list_rooms(&c).unwrap().is_empty());
        assert_eq!(classes::list_classes(&c).unwrap().len(),1);
        let room=create_room(&mut c,"Salle 306",fixture()).unwrap();
        let p=d.path().join("test.plcbackup");storage::snapshot(&c,&p).unwrap();
        let staged=backups::prepare(&p).unwrap();assert_eq!(staged.preview.rooms,1);
        delete_room(&c,room.id).unwrap();
        backups::restore(&mut c,&dir,&staged).unwrap();
        assert_eq!(list_rooms(&c).unwrap()[0].layout,fixture());
        assert!(classes::list_students(&c,class).unwrap().is_empty());
        let old=backups::list_managed(&dir).unwrap().into_iter().find(|b|b.kind=="migration").unwrap();
        assert_eq!(backups::prepare(&dir.join(old.id)).unwrap().preview.rooms,0);
        c.execute("UPDATE rooms SET layout='{}'",[]).unwrap();
        let bad=d.path().join("bad.sqlite3");storage::snapshot(&c,&bad).unwrap();
        assert!(backups::prepare(&bad).is_err());
    }
}
