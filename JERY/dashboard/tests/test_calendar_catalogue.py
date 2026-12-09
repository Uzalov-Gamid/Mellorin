import runpy
import subprocess
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch


class CatalogueTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        script = Path(__file__).resolve().parents[2] / "refresh-dashboard.command"
        cls.calendar = staticmethod(runpy.run_path(str(script))["calendar"])

    def snapshot(self, projects, inbox, fail_inbox=False):
        requests = []
        def read(*args, optional=False):
            requests.append(args)
            if args == ("project", "list"):
                return [{"id": key, "name": key, "viewMode": "kanban" if key=="work" else "list"} for key in projects]
            if args == ("project", "data", "work"):
                return {"tasks":[{"id":"one","projectId":"work","status":0,"title":"Test"}],
                        "columns":[None, {"name":"Missing ID"}, {"id":"last","name":"Two","sortOrder":20}, {"id":"ok","name":"One","sortOrder":10}]}
            if args[:2] == ("project","members"):
                return [{"self": False, "username":"other@example.test"},
                        {"self": True, "username":"user@example.test"}]
            if args == ("project","data","inbox2") and not fail_inbox:
                return {"tasks":[]}
            if args[:3] == ("task","filter","--start-date"):
                return []
            self.assertTrue(optional, args)
            raise subprocess.TimeoutExpired("catalogue", 8)
        pickers={}
        with patch.dict(self.calendar.__globals__, {"read_cli": read, "desktop_inbox": inbox,
                        "DESKTOP": Path(__file__), "occurrences": lambda *args: []}):
            projects, tasks, _, _ = self.calendar(datetime.now(self.calendar.__globals__["MOSCOW"]), pickers=pickers)
        return projects,tasks,pickers,requests

    def test_optional_directory_and_discovery_failures_preserve_other_lists(self):
        projects,tasks,pickers,_=self.snapshot(["work"],lambda identity: None)
        self.assertIn("work",projects)
        self.assertIn("one",tasks)
        self.assertEqual(list(pickers["sections"]["work"].items()), [("ok","One"), ("last","Two")])
        self.assertEqual(pickers["listViews"], {"work":"board"})
        self.assertEqual(pickers["projectOrder"], ["work"])
        self.assertEqual((pickers["folders"],pickers["tags"]), ({},{}))
        self.assertFalse(pickers["inboxComplete"])
        self.assertIsNone(pickers["inbox"])

    def test_failed_inbox_data_is_distinct_from_verified_empty_inbox(self):
        used=[]
        def inbox(identity):
            used.append(identity)
            return "inbox2"
        for fails in [True,False]:
            proj,tasks,pickers,_=self.snapshot(["work"],inbox,fail_inbox=fails)
            self.assertEqual(pickers["inboxComplete"], not fails)
            self.assertEqual(proj["inbox2"],"Inbox")
            self.assertIn("one",tasks)
        self.assertEqual(used,["user@example.test"]*2)

    def test_empty_account_never_selects_another_desktop_account(self):
        proj,rows,pickers,requests=self.snapshot([],lambda _: self.fail("unscoped desktop lookup"))
        self.assertEqual((proj,rows),({},{}))
        self.assertIsNone(pickers["inbox"])
        self.assertFalse(any(args[:2]==("project","members") for args in requests))

    def test_phone_updates_within_a_list_use_the_freshest_row_without_resurrecting_old_membership(self):
        resolve = self.calendar.__globals__["current_task_rows"]
        listed = {"id":"one","projectId":"work","status":0,"title":"Previous","modifiedTime":"2026-12-01T10:00:00Z"}
        phone = dict(listed,title="Changed on phone",startDate="2026-12-02T10:00:00Z",modifiedTime="2026-12-01T10:01:00Z")
        lists = {"work":[listed], "other":[]}
        self.assertEqual(resolve(lists,[phone]), {"one":phone})
        self.assertEqual(resolve(lists,[dict(phone,projectId="other")]), {"one":listed})
        self.assertEqual(resolve({"work":[]},[phone]), {})
        self.assertEqual(resolve(lists,[dict(phone,deleted=True),dict(listed,status=2)]), {})
