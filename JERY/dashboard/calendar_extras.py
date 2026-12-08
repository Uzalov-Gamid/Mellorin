"""Read-only, account-scoped Countdown and Focus history from TickTick for Mac."""
import json
import math
import os
import plistlib
import re
import sqlite3
import tempfile
from contextlib import closing
from datetime import datetime
from pathlib import Path

from .calendar_history import COCOA_EPOCH, DESKTOP
from .local_settings import ZONE


def text(value):
    return value if isinstance(value, str) and value.strip() and value != "$null" else None


def milliseconds(cocoa_time):
    if not isinstance(cocoa_time, (int, float)) or not math.isfinite(cocoa_time):
        return None
    ms = round((cocoa_time + COCOA_EPOCH) * 1000)
    return ms if abs(ms) < 8640000000000000 else None


def countdowns(db, owner, zone):
    records = []
    query = """SELECT ZENTITYID, ZNAME, ZTYPE, ZDATESTAMP, ZTARGETDATE, ZIGNOREYEAR, ZSHOWAGE, ZPINNEDTIME
               FROM ZTTCOUNTDOWN WHERE ZACCOUNTID=? AND ZSTATUS=0 AND ZARCHIVEDTIME IS NULL
               ORDER BY ZSORTORDER, ZENTITYID"""
    for uid, title, kind, stamp, target, yearless, show_age, pinned in db.execute(query, (owner,)):
        if not text(uid) or not text(title) or kind not in (2, 4):
            continue
        try:
            target_day = datetime.fromtimestamp(milliseconds(target) / 1000, zone).date()
        except (ValueError, TypeError, OverflowError, OSError):
            continue
        date = target_day.isoformat()
        if kind == 2:
            # The target is the observed annual occasion. In particular its month/day
            # can differ from the date stamp for birthdays configured to ignore the year.
            date = date[5:]
            if not yearless and len(str(stamp)) == 8:
                try:
                    birthday = datetime.strptime(str(stamp), "%Y%m%d").date()
                    date = birthday.isoformat()
                except ValueError:
                    pass
        row = dict(id=uid, title=title, kind="birthday" if kind == 2 else "countdown",
                   date=date, pinned=pinned is not None)
        if kind == 2:
            row["showAge"] = bool(show_age)
        records.append(row)
    return records


def focus_slices(blob):
    """Decode only arrays, UID references, and NSDate fields; never instantiate archived classes."""
    if not isinstance(blob, bytes) or len(blob) > 4000000:
        return []
    try:
        archive = plistlib.loads(blob)
        objects = archive["$objects"]

        def resolve(value):
            if isinstance(value, plistlib.UID):
                return objects[value.data]
            return value

        refs = resolve(archive["$top"]["root"])["NS.objects"]
        result = []
        for ref in refs:
            row = resolve(ref)
            if not isinstance(row, dict):
                continue
            start = resolve(row.get("startDate"))
            end = resolve(row.get("endDate"))
            first = milliseconds(start.get("NS.time")) if isinstance(start, dict) else None
            last = milliseconds(end.get("NS.time")) if isinstance(end, dict) else None
            if first is not None and last is not None and last > first:
                result.append((first, last, text(resolve(row.get("taskID"))), text(resolve(row.get("title")))))
        return sorted(result, key=lambda section: section[0])
    except (ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError, plistlib.InvalidFileException):
        return []


def focus_history(db, owner):
    rows = []
    query = """SELECT ZENTITYID,ZTYPE,ZPOMOSTATUS,ZSTARTDATE,ZENDDATE,ZPAUSEDURATION,
                      ZADJUSTEDFOCUSDURATION,ZTASKID,ZSLICES FROM ZTTPOMODORO WHERE ZACCOUNTID=?
               AND ZSTARTDATE IS NOT NULL AND ZENDDATE IS NOT NULL ORDER BY ZSTARTDATE DESC, ZENTITYID"""
    for uid, kind, status, first, last, paused, adjusted, task_id, blob in db.execute(query, (owner,)):
        start, end = milliseconds(first), milliseconds(last)
        if not text(uid) or kind not in (0, 1) or start is None or end is None or end <= start:
            continue
        if not all(isinstance(v, (int, float)) and math.isfinite(v) and v >= 0 for v in (paused or 0, adjusted or 0)):
            continue
        slices = focus_slices(blob)
        segments = []
        for left, right, _, _ in slices:
            left, right = max(start, left), min(end, right)
            if right > left:
                if segments and left <= segments[-1][1]:
                    segments[-1][1] = max(right, segments[-1][1])
                else:
                    segments.append([left, right])
        duration = round(adjusted * 1000) if adjusted else end - start - round((paused or 0) * 1000)
        if duration <= 0:
            continue
        if adjusted or not segments:
            # A manual adjustment in TickTick also changes the displayed finish time.
            segments = [[start, start + duration]]
        # TickTick's overview adds the displayed whole minutes of each focus record.
        overview_duration = duration // 60000 * 60000
        task = next((dict(id=linked_id, pid=None, title=title)
                     for _, _, linked_id, title in slices if title), None)
        if not task and text(task_id):
            task = dict(id=task_id, pid=None, title=None)
        rows.append(dict(id="ticktick:" + uid, mode="pomo" if kind == 0 else "stopwatch",
                         task=task, startedAt=segments[0][0], endedAt=segments[-1][1], durationMs=duration,
                         overviewDurationMs=overview_duration,
                         targetMs=duration if kind == 0 else None, pomoCount=int(kind == 0 and status == 1),
                         segments=segments))
    linked = {row["task"]["id"] for row in rows if row["task"] and row["task"]["id"]}
    catalogue = {}
    ids = sorted(linked)
    for offset in range(0, len(ids), 400):
        group = ids[offset:offset+400]
        marks = ",".join("?" for _ in group)
        try:
            result = db.execute(f"""SELECT ZENTITYID,ZPROJECTID,ZTITLE FROM ZTTTASK WHERE ZACCOUNTID=?
                                    AND ZENTITYID IN ({marks}) AND ZDELETIONSTATUS=0""", [owner, *group])
            catalogue.update((uid, (pid, title)) for uid, pid, title in result)
        except sqlite3.Error:
            break  # Slices with a saved title still describe historical or removed tasks.
    for row in rows:
        task = row["task"]
        if task and task["id"] in catalogue:
            task["pid"], title = catalogue[task["id"]]
            task["title"] = task["title"] or title
        if task and not task["title"]:
            row["task"] = None
    return rows


def read_calendar_extras(inbox, database=DESKTOP, zone=ZONE, cache_dir=None):
    """Keep the last successful result per section and per verified Inbox if a later read fails."""
    result = {"countdown": [], "focusHistory": []}
    if not isinstance(inbox, str) or not re.fullmatch(r"inbox[0-9]+", inbox):
        return result
    cache = Path(cache_dir) / (inbox + ".json") if cache_dir is not None else None
    if cache:
        try:
            cached = json.loads(cache.read_text(encoding="utf-8"))
            if cached.get("version") == 1 and cached.get("inbox") == inbox:
                for key in result:
                    if isinstance(cached.get(key), list):
                        result[key] = cached[key]
        except (OSError, ValueError, AttributeError):
            pass
    changed = False
    try:
        with closing(sqlite3.connect(Path(database).resolve().as_uri() + "?mode=ro", uri=True, timeout=.15)) as db:
            db.execute("PRAGMA query_only=ON")
            db.execute("BEGIN")
            owners = db.execute("""SELECT DISTINCT ZACCOUNTID FROM ZTTPROJECT
                                WHERE ZENTITYID=? AND ZISINBOX=1""", (inbox,)).fetchall()
            if len(owners) != 1 or not text(owners[0][0]):
                return result
            owner = owners[0][0]
            for key, reader in (("countdown", lambda: countdowns(db, owner, zone)),
                                ("focusHistory", lambda: focus_history(db, owner))):
                try:
                    rows = reader()
                except sqlite3.Error:
                    continue
                changed |= rows != result[key]
                result[key] = rows
    except (OSError, sqlite3.Error):
        return result
    if cache and changed:
        tmp = None
        try:
            cache.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=cache.parent, delete=False) as out:
                tmp = Path(out.name)
                json.dump({"version":1, "inbox":inbox, **result}, out, ensure_ascii=False)
            os.replace(tmp, cache)
        except OSError:
            pass  # The current desktop data is usable even on a read-only vault.
        finally:
            if tmp:
                try:
                    tmp.unlink(missing_ok=True)
                except OSError:
                    pass
    return result
