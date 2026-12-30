use crate::{classes::{clean_name,Student},rooms::{self,Layout},storage::StorageResult};
use rusqlite::{params,Connection,OptionalExtension,TransactionBehavior};
use serde::{Deserialize,Serialize};
use std::collections::{HashSet,HashMap};

// No copies of names or pupil characteristics. Stable student IDs remain valid
// after transfer; definitive deletion cascades even through historical plans.
pub const SCHEMA:&str="
CREATE TABLE plans(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
 group_id INTEGER,
 room_id INTEGER NOT NULL REFERENCES rooms(id),
 number INTEGER NOT NULL CHECK(number>0),
 name TEXT NOT NULL,
 layout TEXT NOT NULL,
 settings TEXT NOT NULL,
 created_at TEXT NOT NULL,
 validated_at TEXT,
 FOREIGN KEY(group_id,class_id) REFERENCES class_groups(id,class_id)
);
CREATE UNIQUE INDEX plan_number_idx ON plans(class_id,ifnull(group_id,0),room_id,number);
CREATE TABLE plan_entries(
 plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
 student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
 seat_key TEXT,
 locked INTEGER NOT NULL CHECK(locked IN (0,1) AND (locked=0 OR seat_key IS NOT NULL)),
 PRIMARY KEY(plan_id,student_id), UNIQUE(plan_id,seat_key)
);
CREATE INDEX plan_entries_student_idx ON plan_entries(student_id);
";

#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Settings{pub occupation:String,pub talkative:bool,pub mixed_pairs:bool,pub general_mix:bool,#[serde(default="default_renewal")]pub renewal:bool}
fn default_renewal()->bool{true}
impl Default for Settings{fn default()->Self{Self{occupation:"spread".into(),talkative:true,mixed_pairs:false,general_mix:false,renewal:true}}}
impl Settings{fn validate(&self)->StorageResult<()>{if !["spread","front"].contains(&self.occupation.as_str()){return Err("Réglages de génération invalides.".into());}Ok(())}}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Entry{pub student_id:i64,pub seat_key:Option<String>,pub locked:bool}
#[derive(Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub struct Summary{pub id:i64,pub class_id:i64,pub group_id:Option<i64>,pub room_id:i64,pub number:i64,pub name:String,pub created_at:String,pub validated_at:Option<String>}
#[derive(Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub struct Plan{#[serde(flatten)]pub summary:Summary,pub layout:Layout,pub settings:Settings,pub entries:Vec<Entry>,pub students:Vec<Student>,pub stale:bool}
const SELECT:&str="SELECT id,class_id,group_id,room_id,number,name,created_at,validated_at";
fn summary(r:&rusqlite::Row<'_>)->rusqlite::Result<Summary>{Ok(Summary{id:r.get(0)?,class_id:r.get(1)?,group_id:r.get(2)?,room_id:r.get(3)?,number:r.get(4)?,name:r.get(5)?,created_at:r.get(6)?,validated_at:r.get(7)?})}
pub fn list(conn:&Connection)->StorageResult<Vec<Summary>>{
 let mut stmt=conn.prepare(&format!("{SELECT} FROM plans ORDER BY class_id,group_id,room_id,number DESC"))?;
 let rows=stmt.query_map([],summary)?.collect::<rusqlite::Result<Vec<_>>>()?;Ok(rows)
}
fn ids(conn:&Connection,class:i64,group:Option<i64>)->StorageResult<Vec<i64>>{
 let exists:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM classes WHERE id=?1)",[class],|r|r.get(0))?;
 if !exists{return Err("Classe introuvable.".into());}
 if let Some(g)=group {
  let exists:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM class_groups WHERE id=?1 AND class_id=?2)",params![g,class],|r|r.get(0))?;
  if !exists{return Err("Groupe introuvable dans cette classe.".into());}
 }
 let mut stmt=conn.prepare("SELECT id FROM students WHERE class_id=?1 AND active=1 AND (?2 IS NULL OR EXISTS(SELECT 1 FROM group_members m WHERE m.group_id=?2 AND m.student_id=students.id)) ORDER BY id")?;
 let rows=stmt.query_map(params![class,group],|r|r.get(0))?.collect::<rusqlite::Result<Vec<_>>>()?;Ok(rows)
}
fn valid_layout(layout:&Layout)->StorageResult<HashSet<String>>{
 layout.validate()?;
 for (i,a) in layout.items.iter().enumerate(){
  let (aw,ah)=a.kind.size(a.rotation);
  for b in &layout.items[..i] {
   let (bw,bh)=b.kind.size(b.rotation);
   if a.x<b.x+bw && b.x<a.x+aw && a.y<b.y+bh && b.y<a.y+ah{return Err("Des éléments de la salle se chevauchent.".into());}
  }
 }
 Ok(layout.items.iter().flat_map(|i|i.seats.iter().enumerate().filter(|(_,s)|!s.blocked).map(move |(j,_)|format!("{}:{}",i.id,j))).collect())
}
fn check_entries(layout:&Layout,entries:&[Entry])->StorageResult<()>{
 let available=valid_layout(layout)?;let mut pupils=HashSet::new();let mut occupied=HashSet::new();
 for e in entries {
  if e.student_id<=0||!pupils.insert(e.student_id){return Err("Élève invalide ou dupliqué.".into());}
  match &e.seat_key{
   Some(key) if !available.contains(key)||!occupied.insert(key)=>return Err("Place indisponible ou occupée deux fois.".into()),
   None if e.locked=>return Err("Impossible de verrouiller un élève sans place.".into()),
   _=>{}
  }
 }
 Ok(())
}
fn entry_rows(conn:&Connection,id:i64)->StorageResult<Vec<Entry>>{
 let mut stmt=conn.prepare("SELECT student_id,seat_key,locked FROM plan_entries WHERE plan_id=?1 ORDER BY student_id")?;
 let rows=stmt.query_map([id],|r|Ok(Entry{student_id:r.get(0)?,seat_key:r.get(1)?,locked:r.get(2)?}))?.collect::<rusqlite::Result<Vec<_>>>()?;Ok(rows)
}
pub fn get(conn:&Connection,id:i64)->StorageResult<Plan>{
 let (summary,l,s):(Summary,String,String)=conn.query_row(&format!("{SELECT},layout,settings FROM plans WHERE id=?1"),[id],|r|Ok((summary(r)?,r.get(8)?,r.get(9)?))).optional()?.ok_or("Plan introuvable.")?;
 let layout:Layout=serde_json::from_str(&l)?;let settings:Settings=serde_json::from_str(&s)?;settings.validate()?;
 let entries=entry_rows(conn,id)?;check_entries(&layout,&entries)?;
 let students=crate::classes::plan_students(conn,id)?;
 let stale=summary.validated_at.is_none()&&(rooms::current_room(conn,summary.room_id)?.layout!=layout||ids(conn,summary.class_id,summary.group_id)?!=entries.iter().map(|e|e.student_id).collect::<Vec<_>>());
 Ok(Plan{summary,layout,settings,entries,students,stale})
}
// Read only validated snapshots for the requested class; drafts and other
// classes never enter the optimizer. No names or current characteristics sent.
#[derive(Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub struct HistoryPlan{pub id:i64,pub class_id:i64,pub group_id:Option<i64>,pub room_id:i64,pub name:String,pub validated_at:String,pub layout:Layout,pub entries:Vec<Entry>}
pub fn history(conn:&Connection,class:i64)->StorageResult<Vec<HistoryPlan>>{
 let mut stmt=conn.prepare("SELECT id,class_id,group_id,room_id,name,validated_at,layout FROM plans WHERE class_id=?1 AND validated_at IS NOT NULL ORDER BY validated_at DESC,id DESC")?;
 let mut rows=stmt.query([class])?;let mut result=Vec::new();
 while let Some(r)=rows.next()?{
  let id:i64=r.get(0)?;let raw:String=r.get(6)?;let layout:Layout=serde_json::from_str(&raw)?;
  let entries=entry_rows(conn,id)?;check_entries(&layout,&entries)?;
  let validated_at:String=r.get(5)?;
  if chrono::DateTime::parse_from_rfc3339(&validated_at).is_err(){return Err("Date du plan invalide.".into());}
  result.push(HistoryPlan{id,class_id:r.get(1)?,group_id:r.get(2)?,room_id:r.get(3)?,name:r.get(4)?,validated_at,layout,entries});
 }
 Ok(result)
}
fn store_entries(conn:&Connection,id:i64,entries:&[Entry])->StorageResult<()>{
 conn.execute("DELETE FROM plan_entries WHERE plan_id=?1",[id])?;
 for e in entries {conn.execute("INSERT INTO plan_entries(plan_id,student_id,seat_key,locked) VALUES(?1,?2,?3,?4)",params![id,e.student_id,e.seat_key,e.locked])?;}Ok(())
}
fn now()->String{chrono::Utc::now().to_rfc3339()}
fn reconcile(layout:&Layout,pupils:Vec<i64>,old:&[Entry],keep_locks:bool)->StorageResult<Vec<Entry>>{
 let available=valid_layout(layout)?;
 let previous:HashMap<i64,&Entry>=old.iter().map(|e|(e.student_id,e)).collect();
 Ok(pupils.into_iter().map(|id|{
  let prior=previous.get(&id);let seat_key=prior.and_then(|e|e.seat_key.clone()).filter(|k|available.contains(k));
  let locked=keep_locks&&seat_key.is_some()&&prior.map_or(false,|e|e.locked);
  Entry{student_id:id,seat_key,locked}
 }).collect())
}
pub fn create(conn:&mut Connection,class:i64,group:Option<i64>,room:i64,source:Option<i64>)->StorageResult<Plan>{
 let tx=conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
 let layout=rooms::current_room(&tx,room)?.layout;valid_layout(&layout)?;
 let pupils=ids(&tx,class,group)?;if pupils.is_empty(){return Err("Aucun élève actif dans cette classe ou ce groupe.".into());}
 let source=source.map(|id|get(&tx,id)).transpose()?;
 if let Some(s)=&source {if s.summary.class_id!=class||s.summary.group_id!=group||s.summary.room_id!=room{return Err("La duplication doit conserver la classe, le groupe et la salle.".into());}}
 let entries=reconcile(&layout,pupils,source.as_ref().map_or(&[][..],|s|s.entries.as_slice()),false)?;
 let last:Option<String>=tx.query_row("SELECT settings FROM plans WHERE class_id=?1 AND group_id IS ?2 ORDER BY id DESC LIMIT 1",params![class,group],|r|r.get(0)).optional()?;
 let settings:Settings=if let Some(s)=source.as_ref(){s.settings.clone()}else if let Some(raw)=last{serde_json::from_str(&raw)?}else{Settings::default()};
 let number:i64=tx.query_row("SELECT coalesce(max(number),0)+1 FROM plans WHERE class_id=?1 AND group_id IS ?2 AND room_id=?3",params![class,group,room],|r|r.get(0))?;
 tx.execute("INSERT INTO plans(class_id,group_id,room_id,number,name,layout,settings,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",params![class,group,room,number,format!("P{number}"),serde_json::to_string(&layout)?,serde_json::to_string(&settings)?,now()])?;
 let id=tx.last_insert_rowid();store_entries(&tx,id,&entries)?;let plan=get(&tx,id)?;tx.commit()?;Ok(plan)
}
pub fn save(conn:&mut Connection,id:i64,name:&str,entries:Vec<Entry>,settings:Settings,validate:bool,accept_partial:bool)->StorageResult<Plan>{
 let name=clean_name(name)?;settings.validate()?;
 let tx=conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
 let old=get(&tx,id)?;
 if old.summary.validated_at.is_some(){return Err("Ce plan est validé. Duplique-le pour le modifier.".into());}
 if old.stale{return Err("La salle ou les élèves ont changé. Actualise le brouillon avant de le modifier.".into());}
 check_entries(&old.layout,&entries)?;
 let mut got=entries.iter().map(|e|e.student_id).collect::<Vec<_>>();got.sort_unstable();
 if got!=ids(&tx,old.summary.class_id,old.summary.group_id)?{return Err("La liste des élèves ne correspond plus au groupe.".into());}
 if validate&&entries.iter().any(|e|e.seat_key.is_none())&&!accept_partial{return Err("Confirme la validation avec des élèves non placés.".into());}
 let entries=if validate{entries.into_iter().map(|mut e|{e.locked=false;e}).collect()}else{entries};
 tx.execute("UPDATE plans SET name=?1,settings=?2,validated_at=?3 WHERE id=?4",params![name,serde_json::to_string(&settings)?,if validate{Some(now())}else{None},id])?;
 store_entries(&tx,id,&entries)?;let plan=get(&tx,id)?;tx.commit()?;Ok(plan)
}
pub fn refresh(conn:&mut Connection,id:i64)->StorageResult<Plan>{
 let tx=conn.transaction_with_behavior(TransactionBehavior::Immediate)?;let old=get(&tx,id)?;
 if old.summary.validated_at.is_some(){return Err("Un plan validé ne peut pas être actualisé.".into());}
 let layout=rooms::current_room(&tx,old.summary.room_id)?.layout;
 let entries=reconcile(&layout,ids(&tx,old.summary.class_id,old.summary.group_id)?,&old.entries,true)?;
 tx.execute("UPDATE plans SET layout=?1 WHERE id=?2",params![serde_json::to_string(&layout)?,id])?;
 store_entries(&tx,id,&entries)?;let plan=get(&tx,id)?;tx.commit()?;Ok(plan)
}
pub fn delete(conn:&Connection,id:i64)->StorageResult<()>{if conn.execute("DELETE FROM plans WHERE id=?1",[id])?!=1{return Err("Plan introuvable.".into());}Ok(())}
pub fn validate_all(conn:&Connection)->StorageResult<()>{
 for s in list(conn)? {
  if s.id<=0||s.number<=0||clean_name(&s.name)?!=s.name||chrono::DateTime::parse_from_rfc3339(&s.created_at).is_err()||s.validated_at.as_ref().map_or(false,|v|chrono::DateTime::parse_from_rfc3339(v).is_err()){return Err("Métadonnées de plan invalides.".into());}
  let plan=get(conn,s.id)?;
  if plan.summary.validated_at.is_some()&&plan.entries.iter().any(|e|e.locked){return Err("Verrous inattendus dans un plan validé.".into());}
 }Ok(())
}

#[cfg(test)]
mod tests{
 use super::*;
 use crate::{classes,grouping,storage,backups,lifecycle,rooms::{Item,Kind,Seat,Zone}};
 fn setup()->(tempfile::TempDir,Connection,i64,i64,i64,Vec<i64>){
  let dir=tempfile::tempdir().unwrap();let mut c=Connection::open(dir.path().join("live.sqlite3")).unwrap();
  storage::initialize(&mut c,&dir.path().join("backups")).unwrap();
  let class=classes::create_class(&mut c,"6e fictive").unwrap();
  classes::add_students(&mut c,class,(1..=3).map(|i|classes::StudentName{last_name:format!("Test {i}"),first_name:"Élève".into()}).collect()).unwrap();
  let pupils=ids(&c,class,None).unwrap();
  let layout=Layout{width:24,height:24,next_item_id:3,items:vec![
   Item{id:1,kind:Kind::Board,x:8,y:1,rotation:0,seats:vec![]},
   Item{id:2,kind:Kind::Double,x:8,y:8,rotation:0,seats:vec![Seat{blocked:false,zone:Zone::Auto},Seat{blocked:false,zone:Zone::Auto}]}
  ]};
  let room=rooms::create_room(&mut c,"204",layout).unwrap().id;
  let group=grouping::save_group(&mut c,class,None,"Groupe 1",pupils[..2].to_vec()).unwrap();
  (dir,c,class,group,room,pupils)
 }
 #[test]
 fn draft_validates_and_reopens_duplicate_keeps_original(){
  let (dir,mut c,class,group,room,p)=setup();
  let draft=create(&mut c,class,Some(group),room,None).unwrap();let id=draft.summary.id;
  assert_eq!(draft.summary.name,"P1");assert_eq!(draft.entries.len(),2);
  let entries=vec![Entry{student_id:p[0],seat_key:Some("2:0".into()),locked:true},Entry{student_id:p[1],seat_key:Some("2:1".into()),locked:false}];
  let saved=save(&mut c,id,"Essai",entries.clone(),Settings::default(),false,false).unwrap();assert_eq!(saved.entries,entries);
  drop(c);let mut c=Connection::open(dir.path().join("live.sqlite3")).unwrap();storage::initialize(&mut c,&dir.path().join("backups")).unwrap();
  assert_eq!(get(&c,id).unwrap().entries,entries);
  let validated=save(&mut c,id,"Essai",entries.clone(),Settings::default(),true,false).unwrap();
  assert!(validated.summary.validated_at.is_some());assert!(validated.entries.iter().all(|e|!e.locked));
  assert!(save(&mut c,id,"Autre",entries,Settings::default(),false,false).is_err());
  let copy=create(&mut c,class,Some(group),room,Some(id)).unwrap();
  assert_eq!(copy.summary.name,"P2");assert_eq!(copy.entries,validated.entries);assert!(copy.summary.validated_at.is_none());
  assert_eq!(get(&c,id).unwrap().summary.name,"Essai");
  storage::backup_daily(&c,&dir.path().join("backups"),chrono::Local::now().date_naive()).unwrap();
  let path=dir.path().join("backup.plcbackup");storage::snapshot(&c,&path).unwrap();
  let restored=backups::prepare(&path).unwrap();assert_eq!(restored.preview.plans,2);assert_eq!(get(&restored.connection,id).unwrap().entries,validated.entries);
 }
 #[test]
 fn rejects_duplicates_blocked_incorrect_roster_and_unconfirmed_partial_atomically(){
  let (_dir,mut c,class,group,room,p)=setup();let draft=create(&mut c,class,Some(group),room,None).unwrap();let id=draft.summary.id;
  let mut entries=draft.entries.clone();entries[0].seat_key=Some("2:0".into());entries[1].seat_key=Some("2:0".into());
  assert!(save(&mut c,id,"Non",entries.clone(),Settings::default(),false,false).is_err());
  entries[1].seat_key=Some("99:0".into());assert!(save(&mut c,id,"Non",entries.clone(),Settings::default(),false,false).is_err());
  entries[1].student_id=p[2];entries[1].seat_key=None;assert!(save(&mut c,id,"Non",entries.clone(),Settings::default(),false,false).is_err());
  assert!(save(&mut c,id,"Non",draft.entries.clone(),Settings::default(),true,false).is_err());
  assert_eq!(get(&c,id).unwrap().entries,draft.entries);assert_eq!(get(&c,id).unwrap().summary.name,"P1");
  assert!(save(&mut c,id,"Partiel",draft.entries,Settings::default(),true,true).is_ok());
 }
 #[test]
 fn room_and_roster_changes_preserve_validated_snapshot_and_refresh_only_draft(){
  let (_dir,mut c,class,group,room,p)=setup();
  let first=create(&mut c,class,Some(group),room,None).unwrap();
  let first=save(&mut c,first.summary.id,"P1",vec![Entry{student_id:p[0],seat_key:Some("2:0".into()),locked:false},Entry{student_id:p[1],seat_key:Some("2:1".into()),locked:false}],Settings::default(),true,false).unwrap();
  let second=create(&mut c,class,Some(group),room,Some(first.summary.id)).unwrap();
  let mut layout=first.layout.clone();layout.items[1].seats[0].blocked=true;rooms::save_room(&mut c,room,"204",layout.clone()).unwrap();
  grouping::save_group(&mut c,class,Some(group),"Groupe 1",vec![p[0],p[2]]).unwrap();
  let old=get(&c,first.summary.id).unwrap();assert_eq!(old.layout,first.layout);assert_eq!(old.entries,first.entries);assert!(!old.stale);
  assert!(get(&c,second.summary.id).unwrap().stale);
  assert!(save(&mut c,second.summary.id,"Non",second.entries.clone(),Settings::default(),false,false).is_err());
  let refreshed=refresh(&mut c,second.summary.id).unwrap();assert_eq!(refreshed.layout,layout);assert!(!refreshed.stale);
  assert_eq!(refreshed.entries.iter().map(|e|e.student_id).collect::<Vec<_>>(),vec![p[0],p[2]]);assert!(refreshed.entries.iter().all(|e|e.seat_key.is_none()));
  assert!(refresh(&mut c,first.summary.id).is_err());
  assert!(rooms::delete_room(&c,room).is_err());assert!(grouping::delete_group(&c,class,group).is_err());
 }
 #[test]
 fn transfer_keeps_history_and_permanent_deletion_cascades(){
  let (dir,mut c,class,group,room,p)=setup();
  let first=create(&mut c,class,Some(group),room,None).unwrap();
  let id=first.summary.id;save(&mut c,id,"P1",first.entries,Settings::default(),true,true).unwrap();
  let other=classes::create_class(&mut c,"Autre").unwrap();lifecycle::transfer_student(&mut c,p[0],other).unwrap();
  assert_eq!(get(&c,id).unwrap().entries.len(),2);
  lifecycle::permanently_delete(&mut c,&dir.path().join("backups"),lifecycle::DeleteTarget::Student(p[0])).unwrap();
  assert_eq!(get(&c,id).unwrap().entries.len(),1);
  lifecycle::permanently_delete(&mut c,&dir.path().join("backups"),lifecycle::DeleteTarget::Class(class)).unwrap();
  assert!(list(&c).unwrap().is_empty());assert_eq!(rooms::list_rooms(&c).unwrap().len(),1);
 }
 #[test]
 fn migration_from_v5_preserves_rooms_and_creates_plan_tables(){
  let dir=tempfile::tempdir().unwrap();let mut c=Connection::open_in_memory().unwrap();storage::configure(&c).unwrap();storage::apply_schema(&c,0,5).unwrap();
  let class=classes::create_class(&mut c,"5e").unwrap();
  let room=rooms::create_room(&mut c,"Salle",Layout{width:24,height:24,next_item_id:1,items:vec![]}).unwrap().id;
  storage::initialize(&mut c,dir.path()).unwrap();
  assert!(list(&c).unwrap().is_empty());assert_eq!(rooms::list_rooms(&c).unwrap()[0].id,room);assert!(ids(&c,class,None).unwrap().is_empty());
  assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(),1);
 }
 #[test]
 fn history_excludes_drafts_and_other_classes_and_preserves_old_geometry(){
  let (_dir,mut c,class,group,room,p)=setup();
  let first=create(&mut c,class,Some(group),room,None).unwrap();
  let id=first.summary.id;
  let entries=vec![Entry{student_id:p[0],seat_key:Some("2:0".into()),locked:false},Entry{student_id:p[1],seat_key:Some("2:1".into()),locked:false}];
  save(&mut c,id,"P1",entries.clone(),Settings::default(),true,false).unwrap();
  create(&mut c,class,None,room,None).unwrap(); // draft
  let other=classes::create_class(&mut c,"Autre").unwrap();
  classes::add_students(&mut c,other,vec![classes::StudentName{last_name:"Fictif".into(),first_name:"Autre".into()}]).unwrap();
  let second=create(&mut c,other,None,room,None).unwrap();save(&mut c,second.summary.id,"P1",second.entries,Settings::default(),true,true).unwrap();
  let mut changed=first.layout.clone();changed.items[1].seats[0].blocked=true;rooms::save_room(&mut c,room,"204",changed).unwrap();
  let found=history(&c,class).unwrap();assert_eq!(found.len(),1);assert_eq!(found[0].id,id);assert_eq!(found[0].layout,first.layout);assert_eq!(found[0].entries,entries);
  // A v0.9 settings document remains readable without a schema migration.
  let old:Settings=serde_json::from_str(r#"{"occupation":"spread","talkative":true,"mixedPairs":false,"generalMix":false}"#).unwrap();
  assert!(old.renewal);
  let mutated=Settings{renewal:false,..old};assert!(!serde_json::from_str::<Settings>(&serde_json::to_string(&mutated).unwrap()).unwrap().renewal);
 }

 #[test]
 fn v6_migration_keeps_validated_plans_and_defaults_renewal_to_true(){
  let (dir,mut c,class,group,room,p)=setup();
  let first=create(&mut c,class,Some(group),room,None).unwrap();
  let entries=vec![Entry{student_id:p[0],seat_key:Some("2:0".into()),locked:false},Entry{student_id:p[1],seat_key:Some("2:1".into()),locked:false}];
  let id=first.summary.id;
  save(&mut c,id,"P1",entries.clone(),Settings::default(),true,false).unwrap();
  c.execute("UPDATE plans SET settings=?1 WHERE id=?2",params![r#"{"occupation":"spread","talkative":true,"mixedPairs":false,"generalMix":false}"#,id]).unwrap();
  c.pragma_update(None,"user_version",6).unwrap();
  let backup=dir.path().join("migration-v6-test");
  storage::initialize(&mut c,&backup).unwrap();
  assert_eq!(c.pragma_query_value(None,"user_version",|r|r.get::<_,i64>(0)).unwrap(),storage::SCHEMA_VERSION);
  assert_eq!(get(&c,id).unwrap().entries,entries);assert!(get(&c,id).unwrap().settings.renewal);
  assert_eq!(history(&c,class).unwrap().len(),1);
  let file=std::fs::read_dir(&backup).unwrap().next().unwrap().unwrap().path();
  let original=Connection::open(file).unwrap();assert_eq!(original.pragma_query_value(None,"user_version",|r|r.get::<_,i64>(0)).unwrap(),6);
 }

}
