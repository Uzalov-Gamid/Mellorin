import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from dashboard.calendar_history import COCOA_EPOCH, completed_rows, desktop_rows, desktop_inbox


class HistoryTests(unittest.TestCase):
    def test_inbox_matches_only_the_authenticated_member_in_a_multi_account_store(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "desktop"
            self.assertIsNone(desktop_inbox("one@example.test", path))
            with closing(sqlite3.connect(path)) as db, db:
                db.execute("CREATE TABLE ZTTUSER(ZUSERNAME, ZSERVERID)")
                db.execute("CREATE TABLE ZTTPROJECT(ZENTITYID, ZISINBOX)")
                db.executemany("INSERT INTO ZTTUSER VALUES(?,?)",
                               [("one@example.test",1), ("two@example.test",2)])
                db.executemany("INSERT INTO ZTTPROJECT VALUES(?,?)",
                               [("shared",0), ("inbox1",1), ("inbox2",1)])
            self.assertEqual(desktop_inbox("TWO@example.test", path), "inbox2")
            self.assertIsNone(desktop_inbox("unknown@example.test", path))
            with closing(sqlite3.connect(path)) as db, db:
                db.execute("INSERT INTO ZTTUSER VALUES('two@example.test',1)")
            self.assertIsNone(desktop_inbox("two@example.test", path))

    def test_scoped_desktop_source_handles_overnight_and_other_accounts(self):
        day = datetime(2026, 11, 30, tzinfo=timezone.utc)
        stop = datetime(2026, 12, 7, tzinfo=timezone.utc)
        start = day.timestamp() - COCOA_EPOCH
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "desktop"
            db = sqlite3.connect(path)
            db.execute("create table ZTTTASK(ZENTITYID,ZPROJECTID,ZTITLE,ZSTARTDATE,ZENDDATE,ZALLDAY,"
                       "ZSTATUS,ZPRIORITY,ZCONTENT,ZACCOUNTID,ZDELETIONSTATUS)")
            data = [("a","list","Overnight",start-60,start+60,0,2,0,"","account",0),
                    ("b","other","Unrelated",start,start+60,0,0,0,"","else",0),
                    ("c","list","Deleted",start,start+60,0,0,0,"","account",1),
                    ("d","list","No schedule",None,None,0,0,0,"","account",0)]
            db.executemany("insert into ZTTTASK values(?,?,?,?,?,?,?,?,?,?,?)",data)
            db.commit()
            rows = list(desktop_rows(["list"],day,stop,path))
            self.assertEqual([(r["id"],r["status"]) for r in rows],[("a",2)])
            self.assertEqual(list(desktop_rows(["list","other"],day,stop,path)),[])
            self.assertEqual(list(desktop_rows(["list"],day,stop,Path(folder)/"missing")),[])
            self.assertEqual(db.execute("select count(*) from ZTTTASK").fetchone()[0],4)
            db.close()

    def test_completed_cache_is_partial_and_only_contains_known_projects(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "completed.json"
            path.write_text(json.dumps({"schema": 2, "periods":{"period":[
                {"id":"a","projectId":"p","title":"A"},{"id":"b","projectId":"other","title":"B"},{}]}}))
            self.assertEqual([r["id"] for r in completed_rows(["p"],path)],["a"])
            path.write_text("invalid")
            self.assertEqual(list(completed_rows(["p"],path)),[])
