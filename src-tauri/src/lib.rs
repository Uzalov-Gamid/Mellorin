mod account;
mod assistant;
mod custom_meeting;
mod files;
mod links;
mod mail;
mod mail_image;
mod mail_link;
mod meeting;
mod providers;
mod recovery;
#[cfg(test)]
mod volume;
#[cfg(target_os = "macos")]
mod window_chrome;
mod windows;
use rusqlite::{params, Connection, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Emitter, Manager, State};

struct CalendarDb(Mutex<Connection>);

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Row {
    bucket: String,
    id: String,
    data: Value,
}

#[derive(Debug, Serialize)]
struct Snapshot {
    revision: i64,
    rows: Vec<Row>,
}

const SCHEMA_VERSION: u32 = 3;

fn check_version(conn: &Connection) -> rusqlite::Result<()> {
    let version: u32 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if version > SCHEMA_VERSION {
        return Err(rusqlite::Error::InvalidQuery);
    }
    Ok(())
}

fn init(conn: &Connection) -> rusqlite::Result<()> {
    check_version(conn)?;
    conn.busy_timeout(Duration::from_secs(3))?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA synchronous=FULL;",
    )?;
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    // Another process may have upgraded the database before we acquired the lock.
    check_version(&tx)?;
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS meta (
            singleton INTEGER PRIMARY KEY CHECK(singleton=1),
            revision INTEGER NOT NULL
         );
         INSERT OR IGNORE INTO meta VALUES (1,0);
         CREATE TABLE IF NOT EXISTS calendar (
            bucket TEXT NOT NULL CHECK(bucket IN ('lists','tasks','blocks','sources','settings')),
            id TEXT NOT NULL,
            data TEXT NOT NULL CHECK(json_valid(data)),
            PRIMARY KEY(bucket, id)
         ) WITHOUT ROWID;
         CREATE TABLE IF NOT EXISTS workspace (
            bucket TEXT NOT NULL CHECK(bucket IN ('templates','countdowns','sessions','journal','markers')),
            id TEXT NOT NULL,
            data TEXT NOT NULL CHECK(json_valid(data)),
            PRIMARY KEY(bucket, id)
         ) WITHOUT ROWID;
         CREATE TABLE IF NOT EXISTS trash (
            bucket TEXT NOT NULL CHECK(bucket = 'trash'),
            id TEXT NOT NULL,
            data TEXT NOT NULL CHECK(json_valid(data)),
            PRIMARY KEY(bucket, id)
         ) WITHOUT ROWID;",
    )?;
    tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    tx.commit()
}

fn revision(c: &Connection) -> rusqlite::Result<i64> {
    c.query_row("SELECT revision FROM meta WHERE singleton=1", [], |row| {
        row.get(0)
    })
}

fn read_all(c: &mut Connection) -> Result<Snapshot, String> {
    let tx = c.transaction().map_err(db_error)?;
    check_version(&tx).map_err(db_error)?;
    let revision = revision(&tx).map_err(db_error)?;
    let mut rows = vec![];
    {
        let mut stmt = tx
            .prepare(
                "SELECT bucket,id,data FROM calendar
                      UNION ALL SELECT bucket,id,data FROM workspace
                      UNION ALL SELECT bucket,id,data FROM trash",
            )
            .map_err(db_error)?;
        let mut cursor = stmt.query([]).map_err(db_error)?;
        while let Some(row) = cursor.next().map_err(db_error)? {
            let text: String = row.get(2).map_err(db_error)?;
            rows.push(Row {
                bucket: row.get(0).map_err(db_error)?,
                id: row.get(1).map_err(db_error)?,
                data: serde_json::from_str(&text).map_err(|_| "invalid-record")?,
            });
        }
    }
    tx.commit().map_err(db_error)?;
    Ok(Snapshot { revision, rows })
}

fn db_error(_: rusqlite::Error) -> String {
    "storage-failed".into()
}

// A move involving multiple tasks and their block is one revision. A stale
// window must reload, never overwrite edits it has not seen.
fn commit(c: &mut Connection, expected: i64, changes: Vec<Row>) -> Result<i64, String> {
    let tx = c
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    check_version(&tx).map_err(db_error)?;
    if revision(&tx).map_err(db_error)? != expected {
        return Err("stale".into());
    }
    // A restore can both delete the previous rows and insert the full replacement.
    // Validate each record inside the transaction, independent of collection size.
    {
        let mut save = tx
            .prepare_cached(
                "INSERT INTO calendar(bucket,id,data) VALUES (?1,?2,?3)
             ON CONFLICT(bucket,id) DO UPDATE SET data=excluded.data",
            )
            .map_err(db_error)?;
        let mut remove = tx
            .prepare_cached("DELETE FROM calendar WHERE bucket=?1 AND id=?2")
            .map_err(db_error)?;
        let mut save_other = tx
            .prepare_cached(
                "INSERT INTO workspace(bucket,id,data) VALUES (?1,?2,?3)
             ON CONFLICT(bucket,id) DO UPDATE SET data=excluded.data",
            )
            .map_err(db_error)?;
        let mut remove_other = tx
            .prepare_cached("DELETE FROM workspace WHERE bucket=?1 AND id=?2")
            .map_err(db_error)?;
        let mut save_trash = tx
            .prepare_cached(
                "INSERT INTO trash(bucket,id,data) VALUES (?1,?2,?3)
             ON CONFLICT(bucket,id) DO UPDATE SET data=excluded.data",
            )
            .map_err(db_error)?;
        let mut remove_trash = tx
            .prepare_cached("DELETE FROM trash WHERE bucket=?1 AND id=?2")
            .map_err(db_error)?;
        for row in changes {
            if row.id.is_empty() || row.id.len() > 512 {
                return Err("invalid-key".into());
            }
            let (save, remove) = match row.bucket.as_str() {
                "tasks" | "lists" | "blocks" | "sources" | "settings" => (&mut save, &mut remove),
                "templates" | "countdowns" | "sessions" | "journal" | "markers" => {
                    (&mut save_other, &mut remove_other)
                }
                "trash" => (&mut save_trash, &mut remove_trash),
                _ => return Err("invalid-key".into()),
            };
            if row.data.is_null() {
                remove
                    .execute(params![row.bucket, row.id])
                    .map_err(db_error)?;
            } else {
                if row.data.get("id").and_then(Value::as_str) != Some(row.id.as_str()) {
                    return Err("invalid-record".into());
                }
                let text = row.data.to_string();
                if text.len() > 4_194_304 {
                    return Err("record-too-large".into());
                }
                save.execute(params![row.bucket, row.id, text])
                    .map_err(db_error)?;
            }
        }
    }
    tx.execute("UPDATE meta SET revision=revision+1 WHERE singleton=1", [])
        .map_err(db_error)?;
    tx.commit().map_err(db_error)?;
    Ok(expected + 1)
}

#[tauri::command]
async fn read_calendar(db: State<'_, CalendarDb>) -> Result<Snapshot, String> {
    let mut conn = db.0.lock().map_err(|_| "db-locked")?;
    read_all(&mut conn)
}

#[tauri::command]
async fn commit_calendar(
    window: tauri::WebviewWindow,
    db: State<'_, CalendarDb>,
    expected: i64,
    changes: Vec<Row>,
) -> Result<i64, String> {
    let revision = {
        let mut conn = db.0.lock().map_err(|_| "db-locked")?;
        commit(&mut conn, expected, changes)?
    };
    for (name, other) in window.app_handle().webview_windows() {
        if name != window.label() {
            let _ = other.emit_to(name.as_str(), "calendar-revision", revision);
        }
    }
    Ok(revision)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let (builder, context) = window_chrome::install(builder, context);
    // Windows and Linux launch a second process for each link. Forward its
    // arguments before initializing other plugins. macOS sends an Opened event.
    #[cfg(any(windows, target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _| {
        // The plugin forwards deep links separately. A normal second launch
        // should also bring the existing workspace to the foreground.
        if args.len() == 1 {
            links::show_main(app);
        }
    }));
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_deep_link::init());
    builder
        .manage(links::TaskLinks::default())
        .manage(account::Startup::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            #[cfg(desktop)]
            links::install(app)?;
            Ok(())
        })
        .invoke_handler(|invoke: tauri::ipc::Invoke<tauri::Wry>| {
            // Validate native access before reading a calendar, opening a second
            // window or touching a mail / agent credential.
            let view = invoke.message.webview();
            let command = invoke.message.command();
            if command == "account_logout" && view.app_handle().webview_windows().len() > 1 {
                invoke.resolver.reject("account-windows");
                return true;
            }
            if command != "account_status"
                && !view.try_state::<account::Account>().is_some_and(|account| {
                    matches!(command, "account_register" | "account_login")
                        || account::allowed(&account)
                })
            {
                invoke.resolver.reject("account-locked");
                return true;
            }
            let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                account::account_status,
                account::account_register,
                account::account_login,
                account::account_logout,
                providers::agents_status,
                providers::agent_check_cli,
                providers::agent_sign_in_codex,
                providers::agent_open_terminal,
                providers::agent_check_api,
                providers::agent_connect,
                providers::agent_disconnect,
                providers::agent_ask,
                mail::mail_import_google_client,
                mail::mail_open_provider_setup,
                read_calendar,
                commit_calendar,
                links::take_task_links,
                assistant::local_models,
                assistant::local_answer,
                mail::mail_status,
                mail::mail_connect_imap,
                mail::mail_enable_sending,
                mail::mail_connect_oauth,
                mail::mail_inbox,
                mail::mail_page,
                mail::mail_detail,
                mail_image::mail_fetch_image,
                mail_link::mail_open_link,
                mail::mail_send,
                mail::mail_disconnect,
                meeting::open_meeting,
                custom_meeting::confirm_meeting,
                windows::open_workspace_window,
                files::export_file,
                recovery::save_safety_copy,
                recovery::list_safety_copies,
                recovery::read_safety_copy,
                files::read_feed
            ];
            handler(invoke)
        })
        .run(context)
        .expect("Mellorin failed to start");
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn db() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        init(&c).unwrap();
        c
    }
    fn task(id: &str) -> Row {
        Row {
            bucket: "tasks".into(),
            id: id.into(),
            data: json!({"id":id,"title":"Закончить макет"}),
        }
    }
    #[test]
    fn read_and_undo() {
        let mut c = db();
        assert_eq!(commit(&mut c, 0, vec![task("a"), task("b")]), Ok(1));
        init(&c).unwrap();
        let data = read_all(&mut c).unwrap();
        assert_eq!(data.rows.len(), 2);
        assert_eq!(data.rows[0].data["title"], "Закончить макет");
        assert_eq!(
            commit(
                &mut c,
                1,
                vec![Row {
                    data: Value::Null,
                    ..task("a")
                }]
            ),
            Ok(2)
        );
        assert_eq!(read_all(&mut c).unwrap().rows[0].id, "b");
    }
    #[test]
    fn transaction_is_atomic() {
        let mut c = db();
        assert!(commit(&mut c, 0, vec![task("a"), task("")]).is_err());
        let data = read_all(&mut c).unwrap();
        assert_eq!((data.revision, data.rows.len()), (0, 0));
    }
    #[test]
    fn stale_write_rejected() {
        let mut c = db();
        commit(&mut c, 0, vec![task("a")]).unwrap();
        assert_eq!(commit(&mut c, 0, vec![task("b")]), Err("stale".into()));
        assert_eq!(read_all(&mut c).unwrap().rows.len(), 1);
    }
    #[test]
    fn file_survives_reopen_and_conflicting_windows() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("calendar.sqlite3");
        let open = || {
            let c = Connection::open(&path).unwrap();
            init(&c).unwrap();
            c
        };
        let row = |bucket: &str, id: &str, value: i64| Row {
            bucket: bucket.into(),
            id: id.into(),
            data: json!({"id":id,"start":value}),
        };
        {
            let mut first = open();
            let mut other = open();
            commit(
                &mut first,
                0,
                vec![
                    row("blocks", "group", 540),
                    row("tasks", "first", 540),
                    row("tasks", "second", 555),
                    row("lists", "work", 0),
                    row("sources", "source", 0),
                    row("settings", "ui", 0),
                ],
            )
            .unwrap();
            let revision = read_all(&mut other).unwrap().revision;
            assert_eq!(revision, 1);
            commit(
                &mut first,
                1,
                vec![
                    row("blocks", "group", 600),
                    row("tasks", "first", 600),
                    row("tasks", "second", 615),
                ],
            )
            .unwrap();
            assert_eq!(
                commit(&mut other, revision, vec![row("tasks", "first", 610)]),
                Err("stale".into())
            );
            assert!(commit(
                &mut first,
                2,
                vec![row("blocks", "group", 1200), row("no-such-bucket", "a", 9)]
            )
            .is_err());
        }
        let mut restarted = open();
        let stored = read_all(&mut restarted).unwrap();
        assert_eq!((stored.revision, stored.rows.len()), (2, 6));
        for (id, start) in [("group", 600), ("first", 600), ("second", 615)] {
            assert_eq!(
                stored.rows.iter().find(|r| r.id == id).unwrap().data["start"],
                start
            );
        }
        let mode: String = restarted
            .pragma_query_value(None, "journal_mode", |r| r.get(0))
            .unwrap();
        assert_eq!(mode, "wal");
    }

    #[test]
    fn refuses_a_newer_database_without_downgrading() {
        let mut c = db();
        commit(&mut c, 0, vec![task("keep")]).unwrap();
        c.pragma_update(None, "user_version", 4).unwrap();
        assert!(init(&c).is_err());
        assert!(read_all(&mut c).is_err());
        assert!(commit(&mut c, 1, vec![task("lost")]).is_err());
        let version: i64 = c
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(version, 4);
        assert_eq!(revision(&c).unwrap(), 1);
        let id: String = c
            .query_row("SELECT id FROM calendar", [], |row| row.get(0))
            .unwrap();
        assert_eq!(id, "keep");
    }
    #[test]
    fn migration_from_empty_storage_is_idempotent() {
        let c = db();
        init(&c).unwrap();
        let version: i64 = c
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(version, 3);
        assert_eq!(revision(&c).unwrap(), 0);
    }
    #[test]
    fn upgrades_version_one_without_replacing_calendar_rows_or_revision() {
        let mut c = Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE meta (singleton INTEGER PRIMARY KEY,revision INTEGER NOT NULL);
        INSERT INTO meta VALUES (1,42);
        CREATE TABLE calendar (bucket TEXT, id TEXT, data TEXT, PRIMARY KEY(bucket,id)) WITHOUT ROWID;
        INSERT INTO calendar VALUES('tasks','old','{\"id\":\"old\",\"title\":\"Original\"}');
        PRAGMA user_version=1;").unwrap();
        init(&c).unwrap();
        let data = read_all(&mut c).unwrap();
        assert_eq!(data.revision, 42);
        assert_eq!(data.rows[0].data["title"], "Original");
        let extra = |name: &str| Row {
            bucket: name.into(),
            ..task(name)
        };
        let batch = ["templates", "countdowns", "sessions", "journal", "markers"]
            .into_iter()
            .map(extra)
            .collect();
        assert_eq!(commit(&mut c, 42, batch), Ok(43));
        init(&c).unwrap();
        assert_eq!(read_all(&mut c).unwrap().rows.len(), 6);
        assert!(commit(&mut c, 43, vec![task("x"), extra("unknown")]).is_err());
        assert_eq!(revision(&c).unwrap(), 43);
        assert_eq!(read_all(&mut c).unwrap().rows.len(), 6);
        assert_eq!(
            commit(
                &mut c,
                43,
                vec![Row {
                    data: Value::Null,
                    ..extra("templates")
                }]
            ),
            Ok(44)
        );
        assert_eq!(read_all(&mut c).unwrap().rows.len(), 5);
    }
    #[test]
    fn version_two_moves_to_trash_and_back_in_one_revision_per_action() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("calendar.sqlite3");
        let open = || {
            let c = Connection::open(&path).unwrap();
            init(&c).unwrap();
            c
        };
        let item = || Row {
            bucket: "trash".into(),
            id: "removed".into(),
            data: json!({"id":"removed","task":task("a").data,"scope":"all","deletedAt":123}),
        };
        let remove = |row: Row| Row {
            data: Value::Null,
            ..row
        };
        {
            let mut first = Connection::open(&path).unwrap();
            first.execute_batch(
                "CREATE TABLE meta (singleton INTEGER PRIMARY KEY, revision INTEGER NOT NULL);
                 INSERT INTO meta VALUES (1,42);
                 CREATE TABLE calendar (bucket TEXT, id TEXT, data TEXT, PRIMARY KEY(bucket,id)) WITHOUT ROWID;
                 INSERT INTO calendar VALUES('tasks','a','{\"id\":\"a\",\"title\":\"Закончить макет\"}');
                 CREATE TABLE workspace (bucket TEXT, id TEXT, data TEXT, PRIMARY KEY(bucket,id)) WITHOUT ROWID;
                 INSERT INTO workspace VALUES('templates','keep','{\"id\":\"keep\"}');
                 PRAGMA user_version=2;",
            ).unwrap();
            init(&first).unwrap();
            let mut other = open();
            let before = read_all(&mut other).unwrap();
            assert_eq!((before.revision, before.rows.len()), (42, 2));
            let invalid = Row {
                id: "mismatch".into(),
                ..item()
            };
            assert!(commit(&mut first, 42, vec![remove(task("a")), invalid]).is_err());
            let unchanged = read_all(&mut other).unwrap();
            assert_eq!(unchanged.revision, 42);
            assert_eq!(unchanged.rows[0].data, task("a").data);
            assert_eq!(
                commit(&mut first, 42, vec![remove(task("a")), item()]),
                Ok(43)
            );
            assert_eq!(commit(&mut other, 42, vec![task("a")]), Err("stale".into()));
            let deleted = read_all(&mut other).unwrap();
            assert_eq!((deleted.revision, deleted.rows.len()), (43, 2));
            assert!(deleted.rows.iter().all(|r| r.bucket != "tasks"));
        }
        {
            let mut restarted = open();
            let snapshot = read_all(&mut restarted).unwrap();
            assert_eq!(
                snapshot
                    .rows
                    .iter()
                    .find(|r| r.bucket == "trash")
                    .unwrap()
                    .data,
                item().data
            );
            assert!(commit(&mut restarted, 43, vec![remove(item()), task("")]).is_err());
            assert_eq!(revision(&restarted).unwrap(), 43);
            assert_eq!(read_all(&mut restarted).unwrap().rows.len(), 2);
            assert_eq!(
                commit(&mut restarted, 43, vec![task("a"), remove(item())]),
                Ok(44)
            );
        }
        let mut verified = open();
        let restored = read_all(&mut verified).unwrap();
        assert_eq!((restored.revision, restored.rows.len()), (44, 2));
        assert_eq!(restored.rows[0].data, task("a").data);
        assert_eq!(restored.rows[1].data, json!({"id":"keep"}));
        assert!(restored.rows.iter().all(|r| r.bucket != "trash"));
        let integrity: String = verified
            .pragma_query_value(None, "integrity_check", |r| r.get(0))
            .unwrap();
        assert_eq!(integrity, "ok");
    }

    #[test]
    fn record_identity_must_match() {
        let mut c = db();
        assert!(commit(
            &mut c,
            0,
            vec![Row {
                id: "b".into(),
                ..task("a")
            }]
        )
        .is_err());
        assert_eq!(read_all(&mut c).unwrap().revision, 0);
    }
}
