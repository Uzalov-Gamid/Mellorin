"""Completed one-offs must remain historical records throughout a calendar edit."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

from test_calendar_series import FakeTickTick, TZ, calendar


class CompletedEdits(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(calendar, "STORE", Path(self.enterContext(tempfile.TemporaryDirectory()))))
        self.fake = FakeTickTick()
        self.row = self.fake.tasks["first"]
        self.row.update(status=2, repeatFlag="", completedTime="2026-11-02T09:32:12.345+0300")

    def request(self, **changes):
        return dict(calendar.form(self.row,TZ), request=str(uuid4()),
                    history={"completedTime":self.row["completedTime"]}, **changes)

    def edit(self, req, op="update"):
        return calendar.calendar_edit(op,req,self.fake.read,"fake",TZ)

    def test_completed_priority_date_and_list(self):
        req=self.request(priority=5)
        self.fake.lose_ack=1
        with self.assertRaises(TimeoutError):
            self.edit(req)
        self.assertEqual(self.edit(req),self.edit(req))
        self.assertEqual(self.fake.writes,1)
        self.edit(self.request(start="2026-11-04T15:00:00+03:00",end="2026-11-04T15:40:00+03:00"))
        self.edit(self.request(targetPid="B"))
        self.assertEqual((self.row["id"],self.row["projectId"],self.row["priority"]),("first","B",5))
        self.assertEqual((self.row["status"],self.row["completedTime"]),(2,"2026-11-02T09:32:12.345+0300"))
        self.edit(self.request(),"unschedule")
        self.assertEqual((self.row["status"],self.row["completedTime"],self.row["dueDate"]),(2,"2026-11-02T09:32:12.345+0300",None))

    def test_active_intent_never_edits_closed_task_and_archived_edit_requires_unchanged_history(self):
        req=self.request(priority=5)
        for stale in [dict(req, version="old"),dict(req,history={"completedTime":None}),dict(req,repeatFlag="RRULE:FREQ=DAILY")]:
            with self.assertRaises(ValueError): self.edit(stale)
        del req["history"]
        with self.assertRaisesRegex(ValueError,"closed"): self.edit(req)
        self.row["repeatFlag"]="RRULE:FREQ=DAILY"
        with self.assertRaisesRegex(ValueError,"history"): self.edit(self.request(priority=5))
        self.assertEqual(self.fake.writes,0)

    def test_reopened_during_lost_ack_is_never_moved(self):
        req=self.request(priority=5,targetPid="B")
        self.fake.lose_ack=1
        with self.assertRaises(TimeoutError): self.edit(req)
        self.row["status"]=0
        with self.assertRaisesRegex(ValueError,"history"): self.edit(req)
        self.assertEqual((self.fake.writes,self.row["projectId"]),(1,"A"))

    def test_completed_deletion_requires_confirmation_and_preserves_backup(self):
        req=self.request()
        with self.assertRaisesRegex(ValueError,"Confirm"): self.edit(req,"delete")
        req["confirmedId"]="first"
        def delete(args,**options):
            self.assertEqual(args,["fake","task","delete","A","first"])
            self.row["deleted"]=True
        with patch.object(calendar.subprocess,"run",side_effect=delete) as command:
            self.assertEqual(self.edit(req,"delete"),self.edit(req,"delete"))
            self.assertEqual(command.call_count,1)
        self.assertIn(self.row["completedTime"],(calendar.STORE/(req["request"]+"-before-delete.json")).read_text())

    def test_check_uncertain_delete_never_repeats_the_write(self):
        req = self.request()
        req["confirmedId"] = req["id"]
        with patch.object(calendar.subprocess, "run", side_effect=TimeoutError) as command:
            with self.assertRaises(TimeoutError):
                self.edit(req, "delete")
            with self.assertRaisesRegex(ValueError, "unconfirmed"):
                self.edit(req, "check-delete")
            with self.assertRaisesRegex(ValueError, "receipt"):
                self.edit(dict(req, title="Different request"), "check-delete")
            self.row["deleted"] = True
            read_task = self.fake.read
            def read(*args):
                if args[:2] == ("task", "filter"):
                    return []
                if args == ("project", "list"):
                    return [{"id": "A"}]
                return read_task(*args)
            self.fake.read = read
            self.assertEqual(self.edit(req, "check-delete"), self.edit(req, "delete"))
            self.assertEqual(command.call_count, 1)
