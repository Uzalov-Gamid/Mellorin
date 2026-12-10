import copy
from datetime import datetime
import runpy
import subprocess
from pathlib import Path
import sys
import tempfile
import unittest
import uuid
from unittest.mock import patch
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from dashboard import calendar_edit


class MetadataTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        patcher = patch.object(calendar_edit, "STORE", Path(directory.name))
        patcher.start()
        self.addCleanup(patcher.stop)
        self.rows = {"a": {"id":"a","projectId":"p","status":0,"title":"Task","tags":["phone"]},
                     "parent": {"id":"parent","projectId":"p","status":0,"title":"Parent"}}
        self.writes = []
        self.drop = False
        self.ignore = False

    def read(self, *args):
        if args[:2] == ("task","get"):
            return copy.deepcopy(self.rows[args[3]])
        if args[:2] == ("project","data"):
            return {"tasks": list(self.rows.values())}
        if args[:2] == ("task", "complete"):
            self.writes.append(args)
            task = self.rows[args[3]]
            if task.get("repeatFlag"):
                task["startDate"] = "2026-03-02T09:00:00+00:00"
            else:
                task["status"] = 2
            if self.drop:
                self.drop = False
                raise TimeoutError("Connection lost after completion")
            return
        self.assertEqual(args[:2], ("task","update"))
        self.writes.append(args)
        row = self.rows[args[2]]
        if not self.ignore:
            if "--tags" in args:
                row["tags"] = list(filter(None,args[args.index("--tags")+1].split(",")))
            elif "--parent-id" in args:
                parent = args[args.index("--parent-id")+1]
                row["parentId"] = None if parent=="null" else parent
            elif "--start-date" in args and "--due-date" in args:
                row["startDate"] = args[args.index("--start-date")+1]
                row["dueDate"] = args[args.index("--due-date")+1]
                row["isAllDay"] = "--all-day" in args
                if "--time-zone" in args:
                    row["timeZone"] = args[args.index("--time-zone")+1]
            else:
                row["status"] = int(args[-1].split("=")[1])
        if self.drop:
            self.drop = False
            raise TimeoutError("Connection lost after write")
        return copy.deepcopy(row)

    def req(self, action):
        return {"id":"a","pid":"p","request":str(uuid.uuid4()),"action":action,
                "before":{"parent":None,"title":"Task","status":self.rows["a"]["status"]},
                "rule":self.rows["a"].get("repeatFlag",""),"series":bool(self.rows["a"].get("repeatFlag"))}

    def apply(self, req):
        return calendar_edit.calendar_edit("metadata",req,self.read,"ticktick",ZoneInfo("Europe/Moscow"))

    def test_tags_retry_and_merge(self):
        req = self.req({"type":"tags","add":["new"],"remove":["old"]})
        self.rows["a"]["tags"].append("old")
        self.drop = True
        with self.assertRaises(TimeoutError): self.apply(req)
        self.assertEqual(self.rows["a"]["tags"], ["phone","new"])
        self.apply(req)
        self.apply(req)
        self.assertEqual(len(self.writes), 1)
        self.rows["a"]["tags"].append("later")
        self.apply(req)
        self.assertEqual(self.rows["a"]["tags"], ["phone","new","later"])

    def test_tag_edit_does_not_modify_a_task_completed_on_another_device(self):
        req = self.req({"type":"tags","add":["mac"],"remove":[]})
        self.rows["a"]["status"] = 2
        with self.assertRaisesRegex(ValueError,"status"): self.apply(req)
        self.assertEqual(self.writes, [])

    def test_parent_cycle_and_concurrent_change(self):
        req = self.req({"type":"parent","value":"parent"})
        self.rows["parent"]["parentId"] = "a"
        with self.assertRaisesRegex(ValueError,"ancestor"): self.apply(req)
        del self.rows["parent"]["parentId"]
        self.rows["a"]["parentId"] = "other"
        with self.assertRaisesRegex(ValueError,"changed"): self.apply(req)
        del self.rows["a"]["parentId"]
        self.apply(req)
        self.assertEqual(self.rows["a"]["parentId"], "parent")
        self.assertEqual(len(self.writes),1)

    def test_abandon_reopen_and_protect_descendants(self):
        req = self.req({"type":"abandon"})
        with self.assertRaisesRegex(ValueError,"Confirm"): self.apply(req)
        req["confirmedId"] = "a"
        self.rows["parent"]["parentId"] = "a"
        with self.assertRaisesRegex(ValueError,"subtasks"): self.apply(req)
        del self.rows["parent"]["parentId"]
        self.apply(req)
        self.assertEqual(-1,self.rows["a"]["status"])
        req = self.req({"type":"reopen"}) | {"confirmedId":"a"}
        self.apply(req)
        self.assertEqual(0,self.rows["a"]["status"])
        self.rows["a"]["status"]=2
        req=self.req({"type":"reopen"}) | {"confirmedId":"a"}
        self.apply(req)
        self.assertEqual(0,self.rows["a"]["status"])

    def test_complete_cli_accepts_plain_text_and_verifies_with_json_get(self):
        bridge = runpy.run_path(str(Path(__file__).resolve().parents[2] / "refresh-dashboard.command"))
        cli = bridge["CLI"]
        commands = []
        def run(command, **kwargs):
            commands.append(command)
            if command == [cli, "task", "complete", "p", "a"]:
                return subprocess.CompletedProcess(command, 0, stdout="Task completed")
            self.assertEqual(command, [cli, "task", "get", "p", "a", "--json"])
            return subprocess.CompletedProcess(command, 0, stdout='{"id":"a","status":2}')
        with patch.object(subprocess, "run", side_effect=run):
            self.assertIsNone(bridge["read_cli"]("task", "complete", "p", "a"))
            self.assertEqual(bridge["read_cli"]("task", "get", "p", "a")["status"], 2)
        self.assertEqual(len(commands), 2)

    def test_completion_of_undated_task_replays_once(self):
        req = self.req({"type":"complete", "at":None}) | {"confirmedId":"a"}
        self.apply(req)
        self.apply(req)
        self.assertEqual(self.rows["a"]["status"], 2)
        self.assertEqual(self.writes, [("task", "complete", "p", "a")])

    def arrange_request(self):
        return self.req({"type": "complete", "at": None, "arrangeDay": "2026-03-01",
                         "timeZone": "Europe/Moscow"}) | {"confirmedId": "a"}

    def test_arrange_completion_resumes_after_lost_schedule_response_and_keeps_click_day(self):
        req = self.arrange_request()
        self.drop = True
        with self.assertRaises(TimeoutError):
            self.apply(req)
        task = self.rows["a"]
        expected = datetime.fromisoformat("2026-02-28T21:00:00+00:00")
        for field in ("startDate", "dueDate"):
            self.assertEqual(datetime.fromisoformat(task[field]), expected)
        self.assertTrue(task["isAllDay"])
        self.assertEqual(task["status"], 0)
        self.apply(req)
        self.apply(req)
        self.assertEqual(task["status"], 2)
        self.assertEqual([call[:2] for call in self.writes], [("task","update"), ("task","complete")])
        self.assertEqual(task["tags"], ["phone"])

    def test_arrange_completion_does_not_replace_a_schedule_set_on_the_phone(self):
        req = self.arrange_request()
        self.rows["a"]["dueDate"] = "2026-03-04T10:00:00+00:00"
        with self.assertRaises(ValueError):
            self.apply(req)
        self.assertEqual(self.rows["a"]["status"], 0)
        self.assertFalse(self.writes)

    def test_arrange_completion_replays_when_the_complete_reply_was_lost(self):
        req = self.arrange_request()
        read = self.read
        def drop_only_complete(*args):
            self.drop = args[:2] == ("task", "complete")
            return read(*args)
        self.read = drop_only_complete
        with self.assertRaises(TimeoutError):
            self.apply(req)
        self.read = read
        self.apply(req)
        self.apply(req)
        self.assertEqual([call[:2] for call in self.writes], [("task","update"), ("task","complete")])
        self.assertEqual(self.rows["a"]["status"], 2)

    def test_recurring_completion_requires_selected_live_date_and_never_completes_next(self):
        self.rows["a"].update(repeatFlag="RRULE:FREQ=DAILY", startDate="2026-03-01T09:00:00+00:00")
        req = self.req({"type":"complete", "at":1772355600}) | {"confirmedId":"a"}
        future = {**req, "action":{"type":"complete", "at":1772442000}}
        with self.assertRaisesRegex(ValueError, "occurrence changed"):
            self.apply(future)
        self.assertFalse(self.writes)
        self.drop = True
        with self.assertRaises(TimeoutError):
            self.apply(req)
        with self.assertRaisesRegex(ValueError, "occurrence changed"):
            self.apply(req)
        self.assertEqual(self.writes, [("task", "complete", "p", "a")])
        self.assertEqual(self.rows["a"]["status"], 0)

    def test_undo_reopens_confirmed_task_and_retries_after_lost_reply(self):
        complete=self.req({"type":"complete", "at":None}) | {"confirmedId":"a"}
        self.apply(complete)
        undo=self.req({"type":"undo-complete","at":None,"completionRequest":complete["request"]}) | {"confirmedId":"a"}
        self.drop=True
        with self.assertRaises(TimeoutError): self.apply(undo)
        self.assertEqual(self.rows["a"]["status"],0)
        self.apply(undo)
        self.apply(undo)
        self.assertEqual(len(self.writes),2)

    def test_undo_completed_history_requires_same_date_and_completion(self):
        task=self.rows["a"]
        task.update(status=2,completedTime="2026-03-01T10:00:00+00:00",startDate="2026-03-01T09:00:00+00:00")
        undo=self.req({"type":"undo-complete","at":1772355600}) | {"confirmedId":"a"}
        undo["before"]["completedTime"]=task["completedTime"]
        task["completedTime"]="2026-03-01T11:00:00+00:00"
        with self.assertRaisesRegex(ValueError,"completion time changed"): self.apply(undo)
        self.assertFalse(self.writes)
        undo["before"]["completedTime"]=task["completedTime"]
        self.apply(undo)
        self.assertEqual(task["status"],0)
        self.assertEqual(len(self.writes),1)

    def test_undo_compensates_only_the_completed_occurrence(self):
        self.rows["a"].update(repeatFlag="RRULE:FREQ=DAILY",startDate="2026-03-01T09:00:00+00:00")
        complete=self.req({"type":"complete","at":1772355600}) | {"confirmedId":"a"}
        self.apply(complete)
        advanced=copy.deepcopy(self.rows["a"])
        undo=self.req({"type":"undo-complete","at":1772355600,"completionRequest":complete["request"]}) | {"confirmedId":"a"}
        undo["before"]["status"]=2
        with self.assertRaisesRegex(ValueError,"advanced beyond this occurrence"): self.apply(undo)
        self.assertEqual(self.rows["a"],advanced)
        self.assertEqual(len(self.writes),1)

    def test_offline_completion_cannot_close_a_rescheduled_task_or_its_subtasks(self):
        req = self.req({"type":"complete", "at":None}) | {"confirmedId":"a"}
        self.rows["a"]["startDate"]="2026-03-01T09:00:00+00:00"
        with self.assertRaisesRegex(ValueError,"changed"):
            self.apply(req)
        del self.rows["a"]["startDate"]
        self.rows["parent"]["parentId"]="a"
        with self.assertRaisesRegex(ValueError,"subtasks"):
            self.apply(req)
        self.assertFalse(self.writes)

    def test_server_rejection_and_unconfirmed_series(self):
        self.rows["a"]["repeatFlag"]="RRULE:FREQ=DAILY"
        req = self.req({"type":"abandon"}) | {"confirmedId":"a","series":False}
        with self.assertRaisesRegex(ValueError,"occurrences"): self.apply(req)
        req["series"]=True
        self.ignore=True
        with self.assertRaisesRegex(ValueError,"did not confirm"): self.apply(req)
        self.ignore=False
        self.apply(req)
        self.assertEqual(-1,self.rows["a"]["status"])
