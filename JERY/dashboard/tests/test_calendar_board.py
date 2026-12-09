import copy
import subprocess
import sys
import tempfile
import unittest
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from dashboard.calendar_board import board_action


class BoardTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.store = Path(directory.name)
        self.sections = {"a": {"id": "a", "projectId": "p", "name": "Inbox"}}
        self.task = {"id": "t", "projectId": "p", "columnId": None, "status": 0,
                     "title": "Keep", "parentId": "parent", "sortOrder": 35, "items": [{"title": "Step"}]}
        self.writes = []
        self.timeout = self.refused = self.ignore = False

    def cli(self, *args):
        if args[:3] == ("project", "column", "list"):
            return copy.deepcopy(list(self.sections.values()))
        if args[:2] == ("task", "get"):
            return copy.deepcopy(self.task)
        self.writes.append(args)
        if self.refused:
            self.refused = False
            raise subprocess.CalledProcessError(1, args, stderr="HTTP 429")
        if args[:3] == ("project", "column", "create"):
            cid = str(len(self.sections) + 1)
            result = self.sections[cid] = {"id": cid, "projectId": args[3], "name": args[-1]}
        elif args[:3] == ("project", "column", "update"):
            result = self.sections[args[4]]
            if not self.ignore:
                result["name"] = args[-1]
        else:
            self.assertEqual(args[:2], ("task", "update"))
            self.assertEqual(args[2:7], ("t", "--id", "t", "--project", "p"))
            result = self.task
            if not self.ignore:
                if "--column-id" in args:
                    result["columnId"] = args[args.index("--column-id") + 1]
                for arg in args:
                    if arg.startswith("--sort-order="):
                        result["sortOrder"] = int(arg.split("=")[1])
        if self.timeout:
            self.timeout = False
            raise TimeoutError("Lost acknowledgement")
        return copy.deepcopy(result)

    def run_action(self, action, **args):
        return board_action({"action": action, "projectId": "p", **args}, self.cli, self.store)

    def test_create_recovers_after_lost_post_and_supports_intentionally_identical_names(self):
        request = str(uuid.uuid4())
        self.timeout = True
        with self.assertRaises(TimeoutError):
            self.run_action("createSection", name="Inbox", request=request)
        result = self.run_action("createSection", name="Inbox", request=request)
        self.assertEqual(result, {"id": "2", "name": "Inbox"})
        self.assertEqual(self.run_action("createSection", name="Inbox", request=request), result)
        with self.assertRaisesRegex(ValueError, "conflict"):
            self.run_action("createSection", name="Another", request=request)
        self.assertEqual(len(self.writes), 2)
        self.assertEqual([col["name"] for col in self.sections.values()], ["Inbox", "Inbox"])

    def test_definite_rejection_can_retry_and_unknown_outcome_never_reposts(self):
        request = str(uuid.uuid4())
        self.refused = True
        with self.assertRaises(subprocess.CalledProcessError):
            self.run_action("createSection", name="New", request=request)
        self.timeout = True
        with self.assertRaises(TimeoutError):
            self.run_action("createSection", name="New", request=request)
        self.sections.pop("2")
        with self.assertRaisesRegex(ValueError, "not confirmed"):
            self.run_action("createSection", name="New", request=request)
        self.assertEqual(len(self.writes), 2)

    def test_rename_checks_current_name_and_verifies_persistence(self):
        args = {"columnId": "a", "before": "Inbox", "name": "Review"}
        self.sections["a"]["name"] = "Changed outside"
        with self.assertRaisesRegex(ValueError, "changed"):
            self.run_action("renameSection", **args)
        self.sections["a"]["name"] = "Inbox"
        self.ignore = True
        with self.assertRaisesRegex(ValueError, "not confirmed"):
            self.run_action("renameSection", **args)
        self.ignore, self.timeout = False, True
        with self.assertRaises(TimeoutError):
            self.run_action("renameSection", **args)
        self.assertEqual(self.run_action("renameSection", **args), {"id": "a", "name": "Review"})
        self.assertEqual(len(self.writes), 2)

    def test_move_preserves_nested_task_and_supports_zero_and_negative_rank_in_same_section(self):
        before = copy.deepcopy(self.task)
        args = {"taskId": "t", "columnId": "a"}
        self.timeout = True
        with self.assertRaises(TimeoutError):
            self.run_action("moveCard", **args)
        self.assertEqual(self.run_action("moveCard", **args), {"id": "t", "columnId": "a"})
        for rank in [0, -8192]:
            self.assertEqual(self.run_action("moveCard", **args, sortOrder=rank)["sortOrder"], rank)
        self.assertEqual(self.task, {**before, "columnId": "a", "sortOrder": -8192})
        self.assertEqual(len(self.writes), 3)
        self.assertEqual(self.writes[1][-1], "--sort-order=0")

    def test_inactive_moved_and_unknown_targets_cannot_change(self):
        for key, value in [("status", 2), ("deleted", True), ("projectId", "other")]:
            with self.subTest(key=key):
                task = self.task
                self.task = {**task, key: value}
                with self.assertRaisesRegex(ValueError, "no longer active"):
                    self.run_action("moveCard", taskId="t", columnId="a")
                self.task = task
        for req in [dict(columnId="missing"), dict(columnId="a", sortOrder=True),
                    dict(columnId="a", sortOrder=2**53), dict(columnId="a", before="other")]:
            with self.assertRaises(ValueError):
                self.run_action("moveCard", taskId="t", **req)
        self.assertEqual(self.writes, [])
        self.ignore = True
        with self.assertRaisesRegex(ValueError, "not confirmed"):
            self.run_action("moveCard", taskId="t", columnId="a")

    def test_calendar_commands_apply_local_placement_and_rename_only_once(self):
        rename = dict(columnId="a", name="Local name", before="Inbox", request=str(uuid.uuid4()))
        self.sections["a"]["name"] = "Mobile rename"
        self.assertEqual(self.run_action("renameSection", **rename)["name"], "Local name")
        self.sections["a"]["name"] = "Later mobile rename"
        self.run_action("renameSection", **rename)
        self.assertEqual(self.sections["a"]["name"], "Later mobile rename")

        move = dict(taskId="t", columnId="a", sortOrder=7, before="", request=str(uuid.uuid4()))
        self.task["columnId"] = "phone"
        self.timeout = True
        with self.assertRaises(TimeoutError):
            self.run_action("moveCard", **move)
        self.run_action("moveCard", **move)
        self.assertEqual((self.task["columnId"],self.task["sortOrder"]), ("a",7))
        self.task["sortOrder"] = 99
        self.run_action("moveCard", **move)
        self.assertEqual(self.task["sortOrder"],99)
        self.assertEqual(len(self.writes),2)
        with self.assertRaisesRegex(ValueError, "conflict"):
            self.run_action("moveCard", **dict(move,sortOrder=42))

    def test_unassigned_rank_update_then_move_back_to_unassigned(self):
        result = self.run_action("moveCard", columnId="", taskId="t", sortOrder=0, request=str(uuid.uuid4()))
        self.assertEqual(result["sortOrder"], 0)
        self.assertNotIn("--column-id", self.writes[0])
        self.task["columnId"] = "a"
        self.run_action("moveCard", columnId="", taskId="t", request=str(uuid.uuid4()))
        self.assertEqual(self.task["columnId"], "")
