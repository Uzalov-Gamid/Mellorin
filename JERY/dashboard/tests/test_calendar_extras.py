import json
import plistlib
import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from dashboard.calendar_extras import read_calendar_extras
from dashboard.calendar_history import COCOA_EPOCH


def cocoa(date):
    return datetime.fromisoformat(date).timestamp() - COCOA_EPOCH


def slices(parts):
    objects = ["$null", {"NS.objects":[]}]
    for start, end, uid, title in parts:
        row = {}
        for key, value in [("startDate", {"NS.time":start}), ("endDate", {"NS.time":end}),
                           ("taskID", uid), ("title", title)]:
            if value is not None:
                row[key] = plistlib.UID(len(objects))
                objects.append(value)
        objects[1]["NS.objects"].append(plistlib.UID(len(objects)))
        objects.append(row)
    return plistlib.dumps({"$objects":objects, "$top":{"root":plistlib.UID(1)}}, fmt=plistlib.FMT_BINARY)


class ExtrasTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.db = self.root / "desktop"
        self.cache = self.root / "cache"
        self.begin = cocoa("2027-01-01T22:00:00+00:00")
        with closing(sqlite3.connect(self.db)) as db, db:
            db.executescript("""
                CREATE TABLE ZTTPROJECT(ZENTITYID,ZISINBOX,ZACCOUNTID);
                CREATE TABLE ZTTCOUNTDOWN(ZENTITYID,ZNAME,ZTYPE,ZDATESTAMP,ZTARGETDATE,ZIGNOREYEAR,
                    ZSHOWAGE,ZPINNEDTIME,ZACCOUNTID,ZSTATUS,ZARCHIVEDTIME,ZSORTORDER);
                CREATE TABLE ZTTPOMODORO(ZENTITYID,ZTYPE,ZPOMOSTATUS,ZSTARTDATE,ZENDDATE,ZPAUSEDURATION,
                    ZADJUSTEDFOCUSDURATION,ZTASKID,ZSLICES,ZACCOUNTID);
                CREATE TABLE ZTTTASK(ZENTITYID,ZPROJECTID,ZTITLE,ZACCOUNTID,ZDELETIONSTATUS);
            """)
            db.executemany("INSERT INTO ZTTPROJECT VALUES(?,?,?)",
                           [("inbox1",1,"a"), ("inbox2",1,"b"), ("shared",0,"b")])
            for owner in ("a", "b"):
                db.execute("INSERT INTO ZTTCOUNTDOWN VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                           (owner, "Practice " + owner, 4, 20270102, self.begin, 0, 0, self.begin,
                            owner, 0, None, 1))
            for uid, stamp, ignored, age, status, archived in [
                ("birthday",20070102,0,1,0,None), ("yearless",19870403,1,0,0,None),
                ("hiddenAge",19940102,0,0,0,None), ("archived",20000101,0,1,1,self.begin),
                ("withoutRealYear",None,0,1,0,None)
            ]:
                db.execute("INSERT INTO ZTTCOUNTDOWN VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                           (uid, uid, 2, stamp, self.begin, ignored, age, None, "a", status, archived, 2))
            db.executemany("INSERT INTO ZTTTASK VALUES(?,?,?,?,?)",
                           [("task","project-a","Current title","a",0),("task","project-b","Other account","b",0)])
            for uid, owner, mode, state, pause, adjust, parts in [
                ("paused","a",1,0,95,0,[(0,20,"task","Old title"),(90,122,None,None)]),
                ("corrected","a",0,1,0,360,[(0,120,None,None)]),
                ("other","b",0,1,0,0,[(0,120,None,None)])
            ]:
                blob = slices([(self.begin + left, self.begin + right, task, title)
                               for left, right, task, title in parts])
                db.execute("INSERT INTO ZTTPOMODORO VALUES(?,?,?,?,?,?,?,?,?,?)",
                           (uid, mode, state, self.begin, self.begin + 150, pause, adjust, None, blob, owner))

    def read(self, inbox="inbox1", database=None):
        return read_calendar_extras(inbox, database or self.db, ZoneInfo("Europe/Moscow"), self.cache)

    def test_scopes_to_the_authenticated_inbox_and_excludes_archives(self):
        data = self.read()
        events = {row["id"]: row for row in data["countdown"]}
        self.assertEqual(set(events), {"a","birthday","yearless","hiddenAge","withoutRealYear"})
        self.assertEqual((events["a"]["date"], events["a"]["pinned"]), ("2027-01-02",True))
        self.assertEqual(events["birthday"]["date"], "2007-01-02")
        self.assertEqual(events["yearless"]["date"], "01-02")
        self.assertEqual(events["withoutRealYear"]["date"], "01-02")
        self.assertFalse(events["hiddenAge"]["showAge"])
        self.assertEqual([r["id"] for r in self.read("inbox2")["countdown"]], ["b"])
        self.assertFalse(self.read("shared")["countdown"])
        self.assertEqual({r["id"] for r in data["focusHistory"]}, {"ticktick:paused","ticktick:corrected"})

    def test_duration_segments_and_manual_adjustment_match_desktop_units(self):
        records = {row["id"]:row for row in self.read()["focusHistory"]}
        start = round((self.begin + COCOA_EPOCH) * 1000)
        paused = records["ticktick:paused"]
        self.assertEqual(paused["task"], {"id":"task","pid":"project-a","title":"Old title"})
        self.assertEqual(paused["segments"], [[start,start+20000],[start+90000,start+122000]])
        self.assertEqual(paused["endedAt"], start + 122000)
        self.assertEqual((paused["durationMs"], paused["overviewDurationMs"], paused["pomoCount"]), (55000,0,0))
        adjusted = records["ticktick:corrected"]
        self.assertEqual(adjusted["mode"],"pomo")
        self.assertEqual((adjusted["durationMs"],adjusted["pomoCount"]),(360000,1))
        self.assertEqual(adjusted["segments"],[[start,start+360000]])
        self.assertEqual(adjusted["endedAt"],start+360000)

    def test_an_ambiguous_mapping_and_unavailable_database_never_leak_other_accounts(self):
        missing = self.root / "missing"
        self.assertEqual(self.read("inbox1",missing), {"countdown":[],"focusHistory":[]})
        self.assertFalse(missing.exists())
        saved = self.read()
        self.assertEqual(self.read("inbox1",missing), saved)
        self.assertEqual(self.read("inbox2",missing), {"countdown":[],"focusHistory":[]})
        self.assertEqual(self.read(None,missing), {"countdown":[],"focusHistory":[]})
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("INSERT INTO ZTTPROJECT VALUES('inbox2',1,'a')")
        self.assertEqual(self.read("inbox2"), {"countdown":[],"focusHistory":[]})

    def test_one_missing_table_preserves_its_cache_while_a_successfully_empty_section_clears(self):
        saved = self.read()
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("DROP TABLE ZTTPOMODORO")
            db.execute("DELETE FROM ZTTCOUNTDOWN WHERE ZACCOUNTID='a'")
        self.assertEqual(self.read(), {"countdown":[], "focusHistory":saved["focusHistory"]})
        self.assertEqual(self.read(database=self.root/"missing"), {"countdown":[], "focusHistory":saved["focusHistory"]})

    def test_bad_optional_blob_and_a_changed_task_table_dont_hide_an_entire_screen(self):
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("UPDATE ZTTPOMODORO SET ZSLICES=? WHERE ZENTITYID='paused'", (b"not an archive",))
            db.execute("DROP TABLE ZTTTASK")
        records = self.read()["focusHistory"]
        self.assertEqual(len(records), 2)
        paused = next(r for r in records if r["id"]=="ticktick:paused")
        self.assertIsNone(paused["task"])
        self.assertEqual(len(paused["segments"]), 1)

    def test_ignores_corrupted_or_mislabeled_cache_and_does_not_change_source(self):
        before = self.db.read_bytes()
        self.read()
        self.assertEqual(self.db.read_bytes(), before)
        cache = self.cache / "inbox1.json"
        saved = json.loads(cache.read_text())
        cache.write_text(json.dumps({**saved, "inbox":"inbox2"}))
        self.assertEqual(self.read(database=self.root/"missing"), {"countdown":[],"focusHistory":[]})
        cache.write_text("invalid")
        self.assertEqual(self.read(database=self.root/"missing"), {"countdown":[],"focusHistory":[]})


if __name__ == "__main__":
    unittest.main()
