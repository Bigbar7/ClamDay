use rusqlite::{params, Connection, TransactionBehavior};
use serde::Serialize;
use serde_json::{json, Value};
use std::{path::Path, time::Duration};

pub type Result<T> = std::result::Result<T, String>;

#[derive(Debug, Serialize)]
pub struct Snapshot {
    pub rev: i64,
    pub data: Value,
}

fn sql(e: rusqlite::Error) -> String {
    format!("本机数据库错误：{e}")
}

pub fn open(dir: &Path) -> Result<Connection> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut db = Connection::open(dir.join("clamday.sqlite")).map_err(sql)?;
    db.busy_timeout(Duration::from_secs(5)).map_err(sql)?;
    let archive = dir.join("backups.sqlite");
    db.execute(
        "ATTACH DATABASE ?1 AS vault",
        [archive.to_str().ok_or("数据路径无效")?],
    )
    .map_err(sql)?;
    // Rollback journals allow atomic commits across both attached files.
    db.execute_batch(
        "PRAGMA main.journal_mode=DELETE;
        PRAGMA vault.journal_mode=DELETE;
        PRAGMA main.synchronous=FULL;
        PRAGMA vault.synchronous=FULL;",
    )
    .map_err(sql)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(sql)?;
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS current(
        id INTEGER PRIMARY KEY CHECK(id=1), rev INTEGER NOT NULL, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS vault.copies(
        kind TEXT NOT NULL, key TEXT NOT NULL, stamp TEXT NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY(kind,key));",
    )
    .map_err(sql)?;
    tx.execute(
        "INSERT OR IGNORE INTO current VALUES(1,0,?1)",
        [json!({
        "version":3,"capacity":330,"items":[],"inbox":[],"tasks":[],"history":[]})
        .to_string()],
    )
    .map_err(sql)?;
    tx.commit().map_err(sql)?;
    Ok(db)
}

fn decode(body: &str) -> Result<Value> {
    serde_json::from_str(body).map_err(|_| "无法读取数据，已停止写入".into())
}

pub fn read(db: &Connection) -> Result<Snapshot> {
    let (rev, body): (i64, String) = db
        .query_row("SELECT rev,data FROM current WHERE id=1", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .map_err(sql)?;
    Ok(Snapshot {
        rev,
        data: decode(&body)?,
    })
}

pub fn save(
    db: &mut Connection,
    expected: i64,
    data: Value,
    restore: bool,
    day: &str,
    stamp: &str,
) -> Result<i64> {
    if data["version"] != 3
        || !["items", "inbox", "tasks", "history"]
            .iter()
            .all(|k| data[k].is_array())
    {
        return Err("备份结构不完整".into());
    }
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(sql)?;
    let old = read(&tx)?;
    if old.rev != expected {
        return Err("CONFLICT".into());
    }
    if old.data == data {
        return Ok(expected);
    }
    let rev = expected.checked_add(1).ok_or("版本号超出范围")?;
    let body = data.to_string();
    if restore {
        tx.execute(
            "INSERT INTO vault.copies VALUES('before',?1,?2,?3)",
            params![rev.to_string(), stamp, old.data.to_string()],
        )
        .map_err(sql)?;
    }
    tx.execute(
        "UPDATE current SET rev=?1,data=?2 WHERE id=1",
        params![rev, body],
    )
    .map_err(sql)?;
    tx.execute(
        "INSERT OR REPLACE INTO vault.copies VALUES('daily',?1,?2,?3)",
        params![day, stamp, body],
    )
    .map_err(sql)?;
    for kind in ["before", "daily"] {
        tx.execute(
            "DELETE FROM vault.copies WHERE kind=?1 AND rowid NOT IN
         (SELECT rowid FROM vault.copies WHERE kind=?1 ORDER BY rowid DESC LIMIT 7)",
            [kind],
        )
        .map_err(sql)?;
    }
    tx.commit().map_err(sql)?;
    Ok(rev)
}

pub fn list(db: &Connection) -> Result<Vec<Value>> {
    let mut q = db
        .prepare("SELECT kind,key,stamp FROM vault.copies ORDER BY rowid DESC")
        .map_err(sql)?;
    let rows = q
        .query_map([], |r| {
            let kind: String = r.get(0)?;
            let key: String = r.get(1)?;
            let stamp: String = r.get(2)?;
            Ok(json!({"kind":kind,"key":key,"stamp":stamp}))
        })
        .map_err(sql)?;
    rows.collect::<rusqlite::Result<_>>().map_err(sql)
}

pub fn preview(db: &Connection, kind: &str, key: &str, stamp: &str) -> Result<Value> {
    let body: String = db
        .query_row(
            "SELECT data FROM vault.copies WHERE kind=?1 AND key=?2 AND stamp=?3",
            params![kind, key, stamp],
            |r| r.get(0),
        )
        .map_err(sql)?;
    decode(&body)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn change(db: &mut Connection, rev: i64, n: i64, restore: bool) -> Result<i64> {
        let mut data = read(db)?.data;
        data["capacity"] = json!(330 + n);
        let date = format!("2026-12-{n:02}");
        save(db, rev, data, restore, &date, &date)
    }

    #[test]
    fn empty_restart_and_stale_connection() {
        let dir = tempdir().unwrap();
        let mut a = open(dir.path()).unwrap();
        let mut b = open(dir.path()).unwrap();
        assert_eq!(read(&b).unwrap().data["items"], json!([]));
        assert!(list(&a).unwrap().is_empty());
        change(&mut a, 0, 1, false).unwrap();
        assert_eq!(change(&mut b, 0, 2, true).unwrap_err(), "CONFLICT");
        drop((a, b));
        let db = open(dir.path()).unwrap();
        assert_eq!(read(&db).unwrap().data["capacity"], 331);
        assert_eq!(list(&db).unwrap().len(), 1);
    }

    #[test]
    fn concurrent_changes_have_one_winner() {
        use std::{
            sync::{Arc, Barrier},
            thread,
        };
        let dir = tempdir().unwrap();
        let gate = Arc::new(Barrier::new(2));
        let handles: Vec<_> = (1..=2)
            .map(|n| {
                let mut db = open(dir.path()).unwrap();
                let barrier = gate.clone();
                thread::spawn(move || {
                    let expected = read(&db).unwrap().rev;
                    barrier.wait();
                    change(&mut db, expected, n, false)
                })
            })
            .collect();
        let results: Vec<_> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        assert!(results.contains(&Ok(1)));
        assert!(results.contains(&Err("CONFLICT".to_owned())));
        let db = open(dir.path()).unwrap();
        assert_eq!(list(&db).unwrap().len(), 1);
        assert_eq!(read(&db).unwrap().rev, 1);
    }

    #[test]
    fn no_op_and_multiple_edits_same_day() {
        let dir = tempdir().unwrap();
        let mut db = open(dir.path()).unwrap();
        let data = read(&db).unwrap().data;
        assert_eq!(
            save(&mut db, 0, data, false, "2026-12-31", "unchanged").unwrap(),
            0
        );
        assert!(list(&db).unwrap().is_empty());
        for rev in 0..10 {
            let mut data = read(&db).unwrap().data;
            data["capacity"] = json!(rev + 1);
            save(&mut db, rev, data, true, "2026-12-31", &rev.to_string()).unwrap();
        }
        assert_eq!(list(&db).unwrap().len(), 8);
        assert_eq!(
            preview(&db, "daily", "2026-12-31", "9").unwrap()["capacity"],
            10
        );
        assert!(preview(&db, "daily", "2026-12-31", "8").is_err());
    }

    #[test]
    fn daily_rotation_and_protected_restore() {
        let dir = tempdir().unwrap();
        let mut db = open(dir.path()).unwrap();
        for n in 1..=9 {
            change(&mut db, n - 1, n, false).unwrap();
        }
        assert_eq!(list(&db).unwrap().len(), 7);
        assert!(preview(&db, "daily", "2026-12-02", "2026-12-02").is_err());
        let previous = preview(&db, "daily", "2026-12-03", "2026-12-03").unwrap();
        save(&mut db, 9, previous, true, "2026-12-09", "later").unwrap();
        let old = preview(&db, "before", "10", "later").unwrap();
        assert_eq!(old["capacity"], 339);
        assert_eq!(read(&db).unwrap().data["capacity"], 333);
        assert_eq!(list(&db).unwrap().len(), 8);
        save(&mut db, 10, old, true, "2026-12-09", "last").unwrap();
        assert_eq!(read(&db).unwrap().data["capacity"], 339);
    }

    #[test]
    fn abort_after_update_rolls_back_both_files() {
        let dir = tempdir().unwrap();
        let mut db = open(dir.path()).unwrap();
        change(&mut db, 0, 1, false).unwrap();
        db.execute_batch(
            "CREATE TRIGGER vault.fail BEFORE INSERT ON copies WHEN NEW.kind='daily'
        BEGIN SELECT RAISE(ABORT,'injected failure'); END;",
        )
        .unwrap();
        assert!(change(&mut db, 1, 2, true)
            .unwrap_err()
            .contains("injected failure"));
        drop(db);
        let db = open(dir.path()).unwrap();
        assert_eq!(read(&db).unwrap().rev, 1);
        assert_eq!(read(&db).unwrap().data["capacity"], 331);
        assert_eq!(list(&db).unwrap().len(), 1);
    }
}
