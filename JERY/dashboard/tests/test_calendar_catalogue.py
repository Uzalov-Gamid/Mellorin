import runpy
import subprocess
import unittest
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest.mock import patch


class CatalogueTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        script = Path(__file__).resolve().parents[2] / "refresh-dashboard.command"
        cls.calendar = staticmethod(runpy.run_path(str(script))["calendar"])

    def test_archived_lists_keep_only_completed_history(self):
        old = dict(id="old", name="Former", closed=True, viewMode="kanban", groupId="g")
        dated = dict(id="open", projectId="old", status=0, title="Hidden", startDate="2026-12-01T10:00:00Z")
        done = dict(dated, id="done", status=2, title="Completed")
        def read(*args, optional=False):
            if args == ("project", "list"):
                return [dict(id="work", name="Work"), old]
            if args == ("project", "data", "work"):
                return {"tasks":[dict(id="current", projectId="work", status=0, title="Current")]}
            if args[:3] == ("task", "filter", "--start-date"):
                return [dated.copy(), done.copy()]
            if args in (("tag", "list"), ("project", "group", "list")):
                return []
            self.fail(args)
        pickers = {}
        ctx = self.calendar.__globals__
        with patch.dict(ctx, {"read_cli": read, "read_inbox": lambda _: (None, None)}):
            projects, tasks, _, _ = self.calendar(datetime(2026, 12, 1, tzinfo=ctx["MOSCOW"]), pickers=pickers)
            week = ctx["read_week"]("2026-12-01")
        self.assertEqual(projects, {"work": "Work"})
        self.assertEqual(pickers["projectOrder"], ["work"])
        for key in ("sections", "listViews", "projectFolders"):
            self.assertNotIn("old", pickers[key])
        self.assertEqual(pickers["archivedProjects"], {"old": "Former"})
        self.assertEqual(set(tasks), {"current", "done"})
        self.assertEqual(week["projects"], projects)
        self.assertEqual(set(week["tasks"]), {"done"})
        record = week["tasks"]["done"]
        self.assertEqual((record["status"], record["project"], record["historyOnly"]), (2, "Former", True))
        self.assertEqual(record["ticktickSnapshot"], done)
        self.assertEqual([e["id"] for e in week["days"][0]["entries"]], ["done"])

    def test_partial_history_uses_archived_labels_but_excludes_archived_open_tasks(self):
        import json
        ctx = self.calendar.__globals__
        saved = {"week":{"projects":{"work":"Work"}, "colors":{}}, "tasks":{},
                 "calendarPickers":{"archivedProjects":{"old":"Former"}}}
        done = dict(id="done", projectId="old", title="Historic", status=2, startDate="2026-12-01T10:00:00Z")
        with patch.object(ctx["study"], "MODEL") as model, \
                patch("dashboard.calendar_history.completed_rows", return_value=[done]) as completed, \
                patch("dashboard.calendar_history.desktop_rows", return_value=[dict(done, id="open", status=0)]):
            model.read_text.return_value = json.dumps(saved)
            week = ctx["historical_preview"]("2026-12-01")
        self.assertIn("old", completed.call_args.args[0])
        self.assertEqual(week["projects"], {"work":"Work"})
        self.assertEqual(set(week["tasks"]), {"done"})
        self.assertEqual(week["tasks"]["done"]["project"], "Former")
        self.assertTrue(week["tasks"]["done"]["historyOnly"])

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


class CollegeBlockBoundaries(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        script = Path(__file__).resolve().parents[2] / "refresh-dashboard.command"
        cls.backend = runpy.run_path(str(script))

    def test_calendar_snapshot_uses_member_times_and_the_commute_only_separates_visits(self):
        day = date(2030, 5, 4)
        midnight = self.backend["midnight"](day)
        college = self.backend["study"].COLLEGE
        projects = {college: "College", "routine": "Routine", "other": "Tech"}
        def event(rid, pid, title, start, end, status=0):
            return (midnight + timedelta(minutes=start), midnight + timedelta(minutes=end),
                    dict(id=rid, projectId=pid, title=title, status=status))
        events = [
            event("in", "routine", "Дорога", 480, 540),
            event("lesson", college, "Seminar", 600, 645),
            event("transfer", "routine", "Commute", 720, 780),
            event("c", college, "Step 1. C #1", 1185, 1200, status=2),
            event("out", "routine", "Driveway", 1260, 1320),
        ]
        grid = self.backend["week_grid"](day, midnight, projects, events, {}, 1)["days"][0]
        self.assertEqual([(z["start"], z["end"], [rid for rid, _ in z["members"]]) for z in grid["zones"]],
                         [(600,645,["lesson"]), (1185,1200,["c"])])
        self.assertTrue(any(start <= 1200 and end >= 1260 for start, end in grid["gaps"]))
