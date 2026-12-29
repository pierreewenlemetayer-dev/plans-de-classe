use rusqlite::{backup::Backup, Connection};
use std::{error::Error, fs, path::Path, time::Duration};

pub type StorageResult<T> = Result<T, Box<dyn Error>>;
const SCHEMA_VERSION: i64 = 3;

pub fn initialize(conn: &mut Connection, backup_dir: &Path) -> StorageResult<()> {
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.busy_timeout(Duration::from_secs(5))?;
    let version: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if version > SCHEMA_VERSION {
        return Err("Base créée par une version plus récente du logiciel".into());
    }
    if version < SCHEMA_VERSION {
        let exists: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='settings')",
            [], |row| row.get(0),
        )?;
        if version > 0 || exists {
            fs::create_dir_all(backup_dir)?;
            let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S-%f");
            snapshot(conn, &backup_dir.join(format!("migration-v{version}-{stamp}.sqlite3")))?;
        }
        let tx = conn.transaction()?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value INTEGER NOT NULL);
             INSERT OR IGNORE INTO settings VALUES('dark',0);",
        )?;
        if version < 2 { tx.execute_batch(crate::classes::SCHEMA)?; }
        if version < 3 { tx.execute_batch(crate::grouping::SCHEMA)?; }
        tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        tx.commit()?;
    }
    Ok(())
}

pub fn read_theme(conn: &Connection) -> rusqlite::Result<bool> {
    conn.query_row("SELECT value FROM settings WHERE key='dark'", [], |row| row.get::<_, i64>(0))
        .map(|value| value != 0)
}

pub fn write_theme(conn: &Connection, dark: bool) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO settings(key,value) VALUES('dark',?1)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [i64::from(dark)],
    )?;
    Ok(())
}

fn snapshot(conn: &Connection, destination: &Path) -> StorageResult<()> {
    let temporary = destination.with_extension(format!("sqlite3.{}.tmp", std::process::id()));
    let result = (|| -> StorageResult<()> {
        let mut target = Connection::open(&temporary)?;
        {
            let backup = Backup::new(conn, &mut target)?;
            backup.run_to_completion(64, Duration::from_millis(10), None)?;
        }
        let integrity: String = target.pragma_query_value(None, "quick_check", |row| row.get(0))?;
        if integrity != "ok" {
            return Err("Copie SQLite invalide".into());
        }
        target.close().map_err(|(_, error)| error)?;
        fs::rename(&temporary, destination)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

pub fn backup_daily(conn: &Connection, dir: &Path, day: chrono::NaiveDate) -> StorageResult<()> {
    fs::create_dir_all(dir)?;
    snapshot(conn, &dir.join(format!("daily-{day}.sqlite3")))?;
    let mut copies = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if !entry.file_type()?.is_file() { continue; }
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if let Some(date) = name.strip_prefix("daily-").and_then(|s| s.strip_suffix(".sqlite3")) {
            if let Ok(date) = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d") {
                copies.push((date, entry.path()));
            }
        }
    }
    copies.sort_by_key(|(date, _)| *date);
    let excess = copies.len().saturating_sub(7);
    for (_, path) in copies.into_iter().take(excess) { fs::remove_file(path)?; }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::NaiveDate;

    #[test]
    fn default_and_persisted_theme() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.sqlite3");
        let mut conn = Connection::open(&path).unwrap();
        initialize(&mut conn, dir.path()).unwrap();
        assert!(!read_theme(&conn).unwrap());
        write_theme(&conn, true).unwrap();
        drop(conn);
        let mut reopened = Connection::open(&path).unwrap();
        initialize(&mut reopened, dir.path()).unwrap();
        assert!(read_theme(&reopened).unwrap());
    }

    #[test]
    fn migration_keeps_preexisting_setting_and_makes_backup() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value INTEGER NOT NULL);
            INSERT INTO settings VALUES('dark',1);").unwrap();
        initialize(&mut conn, dir.path()).unwrap();
        assert!(read_theme(&conn).unwrap());
        let copy = fs::read_dir(dir.path()).unwrap().next().unwrap().unwrap().path();
        assert!(read_theme(&Connection::open(copy).unwrap()).unwrap());
        let version: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0)).unwrap();
        assert_eq!(version, SCHEMA_VERSION);
    }

    #[test]
    fn upgrade_from_01_preserves_theme_and_creates_roster() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value INTEGER NOT NULL);
            INSERT INTO settings VALUES('dark',1); PRAGMA user_version=1;").unwrap();
        initialize(&mut conn, dir.path()).unwrap();
        assert!(read_theme(&conn).unwrap());
        assert!(crate::classes::list_classes(&conn).unwrap().is_empty());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn upgrade_from_02_preserves_roster_and_creates_groups() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON; CREATE TABLE settings(key TEXT PRIMARY KEY,value INTEGER NOT NULL);
            INSERT INTO settings VALUES('dark',1);").unwrap();
        conn.execute_batch(crate::classes::SCHEMA).unwrap();
        conn.pragma_update(None,"user_version",2).unwrap();
        let id=crate::classes::create_class(&mut conn,"Classe fictive").unwrap();
        crate::classes::add_students(&mut conn,id,vec![crate::classes::StudentName{last_name:"Test".into(),first_name:"Exemple".into()}]).unwrap();
        let sid:i64=conn.query_row("SELECT id FROM students",[],|r|r.get(0)).unwrap();
        crate::classes::update_student(&conn,sid,"placement","first_required").unwrap();
        initialize(&mut conn,dir.path()).unwrap();
        assert!(read_theme(&conn).unwrap());
        assert_eq!(conn.query_row("SELECT placement FROM students WHERE id=?1",[sid],|r|r.get::<_,String>(0)).unwrap(),"first_required");
        assert_eq!(crate::grouping::list_groups(&conn,id).unwrap().len(),0);
        let copy=fs::read_dir(dir.path()).unwrap().next().unwrap().unwrap().path();
        let old=Connection::open(copy).unwrap();
        assert_eq!(old.query_row("SELECT count(*) FROM students",[],|r|r.get::<_,i64>(0)).unwrap(),1);
        assert_eq!(old.pragma_query_value(None,"user_version",|r|r.get::<_,i64>(0)).unwrap(),2);
    }

    #[test]
    fn daily_backup_is_current_and_keeps_seven_days() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = Connection::open_in_memory().unwrap();
        initialize(&mut conn, dir.path()).unwrap();
        let dates = |day| NaiveDate::from_ymd_opt(2026, 12, day).unwrap();
        for day in 1..=9 { backup_daily(&conn, dir.path(), dates(day)).unwrap(); }
        write_theme(&conn, true).unwrap();
        backup_daily(&conn, dir.path(), dates(9)).unwrap();
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 7);
        assert!(!dir.path().join("daily-2026-12-02.sqlite3").exists());
        let copy = Connection::open(dir.path().join("daily-2026-12-09.sqlite3")).unwrap();
        assert!(read_theme(&copy).unwrap());
    }

    #[test]
    fn newer_schema_is_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "user_version", SCHEMA_VERSION + 1).unwrap();
        assert!(initialize(&mut conn, dir.path()).is_err());
    }
}
