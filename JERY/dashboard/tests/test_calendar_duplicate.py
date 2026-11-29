import copy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4
from test_calendar_series import FakeTickTick, TZ, calendar


class DuplicateTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(calendar, "STORE", Path(self.enterContext(tempfile.TemporaryDirectory()))))

    def request(self, row):
        return {**calendar.form(row,TZ), "request":str(uuid4()),
                "duplicateOf":{"id":row["id"],"version":calendar.version(row),"sourceStatus":row["status"]}}

    def duplicate(self, req, fake):
        return calendar.calendar_edit("create", req, fake.read, "offline", TZ)

    def test_checklist_and_recurrence_survive_lost_create_or_update_ack(self):
        for lose in (1,2,None):
            with self.subTest(lose=lose):
                fake=FakeTickTick()
                source=fake.tasks["first"]
                source.update(kind="CHECKLIST",desc="Description",items=[{"id":"old","title":"Step","status":1}])
                original=copy.deepcopy(source)
                req=self.request(source)
                fake.lose_ack=lose
                if lose:
                    with self.assertRaises(TimeoutError):
                        self.duplicate(req, fake)
                result=self.duplicate(req, fake)
                duplicate=fake.tasks[result["id"]]
                self.assertEqual(source, original)
                self.assertNotEqual(duplicate["id"],source["id"])
                self.assertNotEqual(duplicate["items"][0]["id"],source["items"][0]["id"])
                self.assertEqual(duplicate["items"][0]["status"],1)
                for key in ("title","priority","kind","content","desc","tags","columnId","timeZone",
                            "startDate","dueDate","repeatFlag","repeatFrom","reminders"):
                    self.assertEqual(duplicate[key],source[key],key)
                self.assertEqual(self.duplicate(req,fake),result)
                self.assertEqual((len(fake.tasks), fake.writes), (2,2))

    def test_two_intentional_copies_keep_the_parent_and_independent_task_ids(self):
        fake=FakeTickTick()
        row=fake.tasks["first"]
        row.update(parentId="outer", estimatedDuration=1800)
        transport=fake.read
        def with_parent(*args):
            result=transport(*args)
            if args[:2]==("task","update"):
                for key,flag in (("parentId","--parent-id"),("estimatedDuration","--estimated-duration")):
                    if flag in args:
                        value=args[args.index(flag)+1]
                        fake.tasks[result["id"]][key]=int(value) if key=="estimatedDuration" else value
            return result
        fake.read=with_parent
        ids=[self.duplicate(self.request(row), fake)["id"] for _ in range(2)]
        self.assertEqual(len(set(ids)),2)
        self.assertTrue(all(fake.tasks[rid]["parentId"]=="outer" and
                            fake.tasks[rid]["estimatedDuration"]==1800 for rid in ids))

    def test_completed_history_stays_closed_and_the_copy_is_open(self):
        fake=FakeTickTick()
        fake.tasks["first"].update(status=2,completedTime="2026-11-11T10:30:00Z",focusSummaries=[{"duration":60}])
        result=self.duplicate(self.request(fake.tasks["first"]),fake)
        self.assertEqual(fake.tasks["first"]["status"],2)
        self.assertEqual(fake.tasks[result["id"]]["status"],0)
        self.assertNotIn("completedTime",fake.tasks[result["id"]])

    def test_unsupported_or_stale_source_refused_before_first_write(self):
        for extra in ({"childIds":["kid"]},{"attachments":["file"]},{"exDates":["2026-11-12"]}):
            fake=FakeTickTick()
            fake.tasks["first"].update(extra)
            with self.assertRaisesRegex(ValueError,"Open in TickTick"):
                self.duplicate(self.request(fake.tasks["first"]),fake)
            self.assertEqual(fake.writes,0)
        fake=FakeTickTick()
        req=self.request(fake.tasks["first"])
        fake.tasks["first"]["priority"]=5
        with self.assertRaisesRegex(ValueError,"changed"):
            self.duplicate(req,fake)
        self.assertEqual(fake.writes,0)

    def test_child_link_discovered_only_in_project_data_prevents_any_copy(self):
        fake=FakeTickTick()
        source=fake.tasks["first"]
        fake.tasks["unlisted-child"]={**source, "id":"unlisted-child", "parentId":source["id"]}
        with self.assertRaisesRegex(ValueError,"subtasks"):
            self.duplicate(self.request(source),fake)
        self.assertEqual(fake.writes,0)
