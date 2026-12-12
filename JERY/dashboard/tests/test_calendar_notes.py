"""Exercise the same create/update routes used by the calendar popover."""
from pathlib import Path
import tempfile
import unittest
import subprocess
from unittest.mock import patch
from uuid import uuid4

from test_calendar_series import FakeTickTick, TZ, DATE, END, calendar


class CalendarNotes(unittest.TestCase):
    def test_checklist_verification_accepts_server_defaults_but_checks_identity_and_order(self):
        desired = [{"title": "Build", "status": 0}, {"title": "Test", "status": 0, "id": "known"}]
        saved = [dict(item, id=item.get("id", "new"), sortOrder=i, timeZone="Europe/Moscow")
                 for i, item in enumerate(desired)]
        def matches(items):
            return calendar.card_details_match({"kind": "CHECKLIST", "items": items}, {"checklist": desired})
        self.assertTrue(matches(saved))
        self.assertTrue(matches(list(reversed(saved))))  # Transport sequence changed, visible order did not.
        self.assertFalse(matches([dict(saved[0], sortOrder=2), saved[1]]))
        self.assertFalse(matches([saved[0], dict(saved[1], id="different")]))
        self.assertFalse(matches([dict(saved[0], status=1), saved[1]]))

    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(calendar, "STORE", Path(directory)))
        self.fake = FakeTickTick()

    def create(self, **fields):
        return dict({"pid":"A", "title":"Untitled example", "body":"Text", "kind":"NOTE", "priority":0,
                     "allDay":False, "start":None, "end":None, "request":str(uuid4())}, **fields)

    def send(self, req, op="create"):
        return calendar.calendar_edit(op, req, self.fake.read, "offline", TZ)

    def test_create_resumes_after_uncertain_create_and_kind_update(self):
        for write in (1, 2):
            self.fake = FakeTickTick()
            self.fake.lose_ack = write
            req = self.create()
            with self.assertRaisesRegex(ValueError, "List item creation started"):
                self.send(req)
            result = self.send(req)
            live = self.fake.tasks[result["id"]]
            self.assertEqual((live["kind"],live["title"],live["content"]),("NOTE",req["title"],req["body"]))
            self.assertFalse(live.get("startDate") or live.get("dueDate"))
            self.assertEqual(self.fake.writes, 2)
            self.assertEqual(self.send(req), result)
            self.assertEqual(len(self.fake.tasks), 2)

    def test_definite_rejection_before_the_marker_does_not_lock_the_request(self):
        req = self.create()
        def denied(*args):
            if args[:2] == ("task", "create"):
                raise subprocess.CalledProcessError(1, ["ticktick"], stderr="403")
            return self.fake.read(*args)
        with self.assertRaisesRegex(ValueError, "List item was not created"):
            calendar.calendar_edit("create", req, denied, "offline", TZ)
        self.assertEqual(self.fake.writes, 0)
        self.assertTrue(self.send(req)["id"])

    def test_removed_list_distinguishes_a_rejected_create_from_a_lost_receipt(self):
        for accepted in (False, True):
            with self.subTest(accepted=accepted):
                self.fake = FakeTickTick()
                req = self.create(start=DATE, end=END)
                del req["kind"]
                if accepted:
                    self.fake.lose_ack = 1
                    with self.assertRaisesRegex(ValueError, "creation started"):
                        self.send(req)

                def missing(*args):
                    if args == ("project", "data", "A"):
                        raise subprocess.CalledProcessError(1, args, stderr="API error 404")
                    if args == ("project", "list"):
                        return [{"id": "B"}]
                    self.fail("A missing list must not be written to")

                prefix = "creation started" if accepted else "was not created"
                with self.assertRaisesRegex(ValueError, prefix + r"\. Conflict: the original list is unavailable"):
                    calendar.calendar_edit("create", req, missing, "offline", TZ)
                # When the original list returns, use its existing marker, if any.
                self.assertEqual(self.send(req)["id"], "c1")
                self.assertEqual(self.fake.writes, 2)

    def test_missing_list_requires_a_verified_directory_and_excludes_inbox(self):
        for pid, directory in (("A", []), ("A", [{}]), ("A", [{"id": "A"}]),
                               ("A", None), ("inbox123", [{"id": "B"}])):
            def unavailable(*args):
                if args == ("project", "list"):
                    if directory is None:
                        raise TimeoutError()
                    return directory
                raise subprocess.CalledProcessError(1, args, stderr="HTTP 404")
            with self.subTest(pid=pid, directory=directory), self.assertRaisesRegex(
                    ValueError, "List item was not created. TickTick did not confirm"):
                calendar.calendar_edit("create", self.create(pid=pid), unavailable, "offline", TZ)

    def test_lost_final_ack_and_later_phone_edit_preserves_the_phone_text_and_identifies_item(self):
        self.fake.lose_ack = 2
        req = self.create()
        with self.assertRaisesRegex(ValueError, "TickTick ID c1"):
            self.send(req)
        self.fake.tasks["c1"]["content"] = "New phone edit"
        with self.assertRaisesRegex(ValueError, "List item creation started.*TickTick ID c1"):
            self.send(req)
        self.assertEqual(self.fake.tasks["c1"]["content"], "New phone edit")
        self.assertEqual(self.fake.writes, 2)

    def test_undated_task_stays_distinct_from_a_note_with_the_same_title(self):
        note = self.send(self.create())
        task_req = self.create()
        del task_req["kind"]
        task = self.send(task_req)
        self.assertNotEqual(note["id"], task["id"])
        self.assertEqual(self.fake.tasks[task["id"]]["kind"], "TEXT")
        self.assertIsNone(self.fake.tasks[task["id"]].get("dueDate"))

    def test_uncertain_legacy_scheduled_create_is_reconciled_without_another_post(self):
        req = self.create(start=DATE, end=END, repeatFlag="RRULE:FREQ=DAILY", reminders=["TRIGGER:-PT15M"])
        del req["kind"]
        row = dict(id="note", projectId="A", title=req["title"], content=req["body"], priority=0,
                   startDate=DATE, dueDate=END, repeatFlag=req["repeatFlag"], reminders=req["reminders"], status=0)
        self.fake.tasks["note"] = {**row, "kind":"NOTE"}
        # Legacy versions checkpointed before a direct POST with no client-supplied ID.
        calendar.write_json(calendar.STORE / (req["request"] + ".json"),
                            dict(pending=True, op="create", pid="A", id=None))
        def read(*args):
            if args[:2] == ("task", "search"):
                return [item for item in self.fake.tasks.values() if item["title"] == req["title"]]
            self.assertNotEqual(args[:2], ("task", "create"))
            return self.fake.read(*args)
        def send():
            return calendar.calendar_edit("create", req, read, "offline", TZ)
        with self.assertRaisesRegex(ValueError, "awaiting confirmation"):
            send()
        # Older TickTick records omit kind on regular text tasks.
        self.fake.tasks["task"] = {**row, "id":"task"}
        self.assertEqual(send()["id"], "task")
        self.assertEqual(self.fake.writes, 0)

    def test_same_title_and_date_create_distinct_tasks_and_lost_ack_recovers_by_id(self):
        req = self.create(start=DATE, end=END)
        del req["kind"]
        first = self.send(req)
        second_req = dict(req, request=str(uuid4()))
        self.fake.lose_ack = self.fake.writes + 1
        with self.assertRaisesRegex(ValueError, "creation started"):
            self.send(second_req)
        second = self.send(second_req)
        self.assertNotEqual(first["id"], second["id"])
        self.assertEqual(self.send(second_req), second)
        self.assertEqual(self.fake.tasks[second["id"]]["reminders"], ["TRIGGER:PT0S"])
        self.assertEqual(self.fake.writes, 4)

    def test_scheduled_note_keeps_its_interval_and_other_fields_after_edit(self):
        req = self.create(start=DATE, end=END, priority=3, reminders=["TRIGGER:-PT15M"])
        result = self.send(req)
        live = self.fake.tasks[result["id"]]
        live["tags"] = ["keep"]
        update = dict(req, id=result["id"], request=str(uuid4()), body="Edited", version=calendar.version(live))
        self.send(update, "update")
        self.assertEqual([live[k] for k in ("kind","startDate","dueDate","reminders","tags","content")],
                         ["NOTE",DATE,END,["TRIGGER:-PT15M"],["keep"],"Edited"])

    def test_note_guard_after_phone_converts_a_record(self):
        result = self.send(self.create())
        rid = result["id"]
        live = self.fake.tasks[rid]
        task = self.create(id=rid, version=calendar.version(live), body="Mac text")
        live["kind"] = "TEXT"
        with self.assertRaisesRegex(ValueError, "changed type"):
            self.send(task, "update")
        self.assertEqual(live["content"], "Text")

    def test_old_task_editor_cannot_write_after_the_phone_converts_to_a_note(self):
        rid = self.send(self.create())["id"]
        row = self.fake.tasks[rid]
        req = self.create(id=rid, version=calendar.version(row), body="Stale task edit")
        del req["kind"]
        with self.assertRaisesRegex(ValueError, "now a note"):
            self.send(req, "update")
        self.assertEqual(row["content"], "Text")

    def test_server_rejects_task_completion_even_if_opened_from_a_stale_task_card(self):
        rid = self.send(self.create())["id"]
        with self.assertRaisesRegex(ValueError, "notes have no completion"):
            self.send(dict(pid="A", id=rid, confirmedId=rid, rule="", request=str(uuid4()),
                           before={"status":0,"title":"Untitled example"},action={"type":"complete","at":None}), "metadata")
        self.assertEqual(self.fake.tasks[rid]["status"], 0)
