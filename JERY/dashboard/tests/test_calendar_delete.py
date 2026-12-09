"""Calendar deletion uses stable IDs, durable receipts and the server's acknowledgement."""
import copy
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

from test_calendar_series import TZ, calendar


class CalendarDeleteTest(unittest.TestCase):
    def setUp(self):
        directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(calendar, "STORE", directory))
        self.rows = {"A": [{"id": "task", "projectId": "A", "title": "Original", "status": 0}], "B": []}
        self.hidden = set()
        self.req = {"id": "task", "pid": "A", "request": str(uuid4()), "confirmedId": "task"}
        self.receipt = directory / (self.req["request"] + ".json")
        self.backup = self.receipt.with_name(self.receipt.stem + "-before-delete.json")
        self.command = self.enterContext(patch.object(calendar.subprocess, "run"))

    def read(self, *args):
        if args[:2] == ("task", "get"):
            for row in self.rows[args[2]]:
                if row["id"] == args[3]:
                    return copy.deepcopy(row)
            raise subprocess.CalledProcessError(1, args, stderr="TickTick API error 404: not found")
        if args[:2] == ("project", "data"):
            return {"project": {"id": args[2]}, "tasks": [copy.deepcopy(row) for row in self.rows[args[2]]
                    if (args[2], row["id"]) not in self.hidden and not row.get("deleted")]}
        if args == ("project", "list"):
            return [{"id": pid} for pid in self.rows]
        if args[:2] == ("task", "filter"):
            return [row for pid in self.rows for row in self.read("project", "data", pid)["tasks"]]
        self.fail(args)

    def edit(self, req=None, op="delete", read=None):
        return calendar.calendar_edit(op, req or self.req, read or self.read, "fake", TZ)

    def test_explicit_delete_wins_over_remote_rename_and_ack_is_durable_despite_stale_get(self):
        self.req["version"] = "older-version"
        self.rows["A"][0]["title"] = "Changed on phone"
        self.hidden.add(("A", "task"))
        result = self.edit()
        self.assertEqual((result["id"], result["operation"], result["pid"]), ("task", "delete", "A"))
        self.assertEqual(self.edit(), result)
        self.assertEqual(self.edit(op="check-delete"), result)
        self.command.assert_called_once()
        self.assertEqual(self.command.call_args.args[0], ["fake", "task", "delete", "A", "task"])
        self.assertEqual(json.loads(self.backup.read_text())["task"]["title"], "Changed on phone")

    def test_replays_legacy_receipt_only_for_confirmed_id_retains_original_backup(self):
        self.hidden.add(("A", "task"))
        original = self.rows["A"][0]
        fingerprint = hashlib.sha256(json.dumps(self.req, sort_keys=True).encode()).hexdigest()
        self.receipt.write_text(json.dumps(dict(id="task", op="delete", pending=True, pid="A",
            activeBefore=False, beforeVersion=calendar.version(original), fingerprint=fingerprint)))
        self.backup.write_text(json.dumps(dict(task=original, project=self.read("project", "data", "A"))))
        original.update(title="Same ID, new name", etag="new-version")
        with self.assertRaisesRegex(ValueError, "receipt"):
            self.edit(dict(self.req, title="Another request"))
        self.assertEqual(self.edit()["operation"], "delete")
        self.assertEqual(self.edit()["operation"], "delete")
        self.command.assert_called_once()
        self.assertEqual(json.loads(self.backup.read_text())["task"]["title"], "Original")

    def test_project_move_follows_stable_id_and_an_absent_task_needs_no_delete(self):
        row = self.rows["A"].pop()
        row.update(projectId="B", status=2)
        self.rows["B"].append(row)
        self.hidden.add(("B", "task"))
        result = self.edit()
        self.assertEqual(result["pid"], "B")
        self.assertEqual(self.command.call_args.args[0], ["fake", "task", "delete", "B", "task"])
        self.rows["B"].clear()
        result = self.edit(dict(self.req, request=str(uuid4())))
        self.assertEqual(result["operation"], "delete")
        self.command.assert_called_once()

    def test_new_children_and_recreated_completion_block_replay(self):
        self.command.side_effect = TimeoutError
        with self.assertRaises(TimeoutError):
            self.edit()
        self.rows["A"].append(dict(id="new", projectId="A", parentId="task", status=0))
        with self.assertRaisesRegex(ValueError, "subtasks"):
            self.edit()
        self.command.assert_called_once()
        self.rows["A"][0].update(status=2, completedTime="now")
        req = dict(self.req, request=str(uuid4()), history={"completedTime": "earlier"}, version="old")
        with self.assertRaisesRegex(ValueError, "history changed"):
            self.edit(req)
        self.command.assert_called_once()

    def test_network_failure_does_not_confirm_deletion(self):
        def offline(*args):
            raise subprocess.CalledProcessError(1, args, stderr="TickTick API error 503")
        with self.assertRaises(subprocess.CalledProcessError):
            self.edit(read=offline)
        self.command.assert_not_called()
        self.assertFalse(self.receipt.exists())

    def test_explicit_delete_404_with_a_stale_get_requires_no_other_server_copy(self):
        self.hidden.add(("A", "task"))
        self.command.side_effect = subprocess.CalledProcessError(1, ["delete"], stderr=b"TickTick API error 404: task not found")
        def echoed(*args):
            if args == ("task", "get", "B", "task"):
                return dict(self.rows["A"][0])
            return self.read(*args)
        self.assertEqual(self.edit(read=echoed)["operation"], "delete")
        self.assertEqual(self.edit()["operation"], "delete")
        self.command.assert_called_once()

    def test_404_while_moving_preserves_intent_and_retries_current_address(self):
        def move_during_delete(*args, **kwargs):
            row = self.rows["A"].pop()
            row.update(projectId="B", status=2)
            self.rows["B"].append(row)
            self.hidden.add(("B", "task"))
            raise subprocess.CalledProcessError(1, ["delete"], stderr="404")
        self.command.side_effect = move_during_delete
        with self.assertRaisesRegex(ValueError, "not confirmed deletion"):
            self.edit()
        self.command.side_effect = None
        self.assertEqual(self.edit()["pid"], "B")
        self.assertEqual(self.command.call_args.args[0], ["fake", "task", "delete", "B", "task"])

    def test_inaccessible_source_list_never_masquerades_as_a_deleted_task(self):
        self.rows["A"].clear()
        def inaccessible(*args):
            if args == ("project", "data", "A"):
                raise subprocess.CalledProcessError(1, args, stderr="TickTick API error 404")
            if args[:2] == ("task", "filter"):
                return []
            return self.read(*args)
        with self.assertRaisesRegex(ValueError, "access to the original task list"):
            self.edit(read=inaccessible)
        self.command.assert_not_called()
        self.assertFalse(self.receipt.exists())
