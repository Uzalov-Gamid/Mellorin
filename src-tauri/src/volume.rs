//! Explicit opt-in stress check. No access to installed application profiles.
use super::{commit, init, read_all, Connection, Row};
use serde_json::json;
use std::time::Instant;

fn entry(i: usize, start: usize) -> Row {
    let id = format!("t{i}");
    let data = json!({
        "id": id, "list": "work", "kind": "task", "title": format!("Record {i}"),
        "notes": "", "date": "2030-04-15", "start": start, "duration": 30, "layer": 1,
        "done": false, "priority": 0, "tags": [], "checks": [], "reminder": false,
        "rule": "", "skip": {}, "created": 10000 + i
    });
    Row {
        bucket: "tasks".into(),
        id,
        data,
    }
}

#[test]
#[ignore = "npm run test:large:native"]
fn large_database_round_trip() {
    const TASKS: usize = 50_001;
    const EDITS: usize = 100;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("calendar.sqlite3");
    let open = || {
        let c = Connection::open(&path).unwrap();
        init(&c).unwrap();
        c
    };

    let mut rows: Vec<_> = (0..TASKS).map(|i| entry(i, 600)).collect();
    rows.push(Row {
        bucket: "lists".into(),
        id: "work".into(),
        data: json!({"id":"work","title":"Work","role":"regular","mark":"solid"}),
    });
    let mut write_us = Vec::new();
    {
        let mut c = open();
        let now = Instant::now();
        let mut rev = commit(&mut c, 0, rows).unwrap();
        println!("insert_us={}", now.elapsed().as_micros());
        for i in 0..EDITS {
            let change = vec![entry(i, 660 + i)];
            let now = Instant::now();
            rev = commit(&mut c, rev, change).unwrap();
            write_us.push(now.elapsed().as_micros());
        }
        assert_eq!(rev, 1 + EDITS as i64);
    }
    write_us.sort_unstable();
    println!(
        "single_edit_median_us={} p95_us={}",
        write_us[EDITS / 2],
        write_us[94]
    );
    let mut reads = Vec::new();
    let mut with_json = Vec::new();
    for _ in 0..5 {
        let now = Instant::now();
        let mut c = open();
        let snapshot = read_all(&mut c).unwrap();
        reads.push(now.elapsed().as_micros());
        let serialized = serde_json::to_vec(&snapshot).unwrap();
        with_json.push(now.elapsed().as_micros());
        assert!(!serialized.is_empty());
        assert_eq!(snapshot.revision, 1 + EDITS as i64);
        assert_eq!(snapshot.rows.len(), TASKS + 1);
        let mut verified = 0;
        for row in snapshot.rows.iter().filter(|row| row.bucket == "tasks") {
            let n: usize = row.id.strip_prefix('t').unwrap().parse().unwrap();
            assert_eq!(row.data["start"], if n < EDITS { 660 + n } else { 600 });
            verified += 1;
        }
        assert_eq!(verified, TASKS);
    }
    let integrity: String = open()
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .unwrap();
    assert_eq!(integrity, "ok");
    println!("reopen_read_us={reads:?} including_json_us={with_json:?} integrity={integrity}");
}
