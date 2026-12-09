"""Partial, read-only day records for an uncached calendar range."""
import json
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

COCOA_EPOCH = 978307200
DESKTOP = Path.home() / "Library/Group Containers/75TY9UT8AY.com.TickTick.task.mac/OSXCoreDataObjC.storedata"


def desktop_inbox(username, database=DESKTOP):
    """Match the authenticated CLI member to an existing Inbox in the macOS catalogue."""
    if not username or not database.is_file():
        return None
    try:
        with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=0.15)) as db:
            matches = db.execute("""SELECT DISTINCT p.ZENTITYID
                FROM ZTTUSER AS u JOIN ZTTPROJECT AS p
                  ON p.ZENTITYID = 'inbox' || CAST(u.ZSERVERID AS TEXT)
                WHERE p.ZISINBOX=1 AND u.ZUSERNAME=? COLLATE NOCASE""", (username,)).fetchall()
            return matches[0][0] if len(matches) == 1 else None
    except (sqlite3.Error, OSError):
        return None


def desktop_rows(projects, start, end, database=DESKTOP):
    if not projects or not database.is_file():
        return
    marks = ",".join("?" for _ in projects)
    try:
        with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=0.15)) as db:
            # The desktop store can contain several accounts. Use only a single
            # account matching the authenticated dashboard's actual project IDs.
            accounts = db.execute(f"SELECT DISTINCT ZACCOUNTID FROM ZTTTASK WHERE ZPROJECTID IN ({marks})",
                                  list(projects)).fetchall()
            if len(accounts) != 1 or accounts[0][0] is None:
                return
            query = f"""SELECT ZENTITYID,ZPROJECTID,ZTITLE,ZSTARTDATE,ZENDDATE,ZALLDAY,
                               ZSTATUS,ZPRIORITY,ZCONTENT
                        FROM ZTTTASK WHERE ZPROJECTID IN ({marks}) AND ZACCOUNTID=?
                        AND ZDELETIONSTATUS=0 AND ZSTATUS IN (0,2)
                        AND COALESCE(ZSTARTDATE,ZENDDATE) < ?
                        AND COALESCE(ZENDDATE,ZSTARTDATE) >= ?"""
            params = [*projects, accounts[0][0], end.timestamp()-COCOA_EPOCH, start.timestamp()-COCOA_EPOCH]
            for rid, pid, title, first, last, all_day, status, priority, body in db.execute(query, params):
                if not rid or not title:
                    continue
                def stamp(value):
                    return datetime.fromtimestamp(value+COCOA_EPOCH, timezone.utc).isoformat() if value is not None else None
                yield dict(id=rid, projectId=pid, title=title, startDate=stamp(first), dueDate=stamp(last),
                           isAllDay=bool(all_day), status=status, priority=priority or 0, content=body or "")
    except (sqlite3.Error, OSError, ValueError, OverflowError):
        return


def completed_rows(projects, cache):
    try:
        data = json.loads(cache.read_text())
        if data.get("schema") != 2 or not isinstance(data.get("periods"), dict):
            return
        for rows in data["periods"].values():
            if not isinstance(rows, list):
                continue
            for row in rows:
                if isinstance(row, dict) and row.get("projectId") in projects and row.get("id") and row.get("title"):
                    yield {**row, "status": 2}
    except (OSError, ValueError):
        return
