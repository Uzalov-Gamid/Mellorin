import copy
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

from test_calendar_series import FakeTickTick, TZ, DATE, END, calendar


class CardDetails(unittest.TestCase):
    def setUp(self):
        self.fake = FakeTickTick()
        self.enterContext(patch.object(calendar, "STORE", Path(self.enterContext(tempfile.TemporaryDirectory()))))

    def send(self, op, req):
        return calendar.calendar_edit(op, req, self.fake.read, "offline", TZ)

    def test_checklist_with_section_tags_and_repeat_survives_retry_and_edit(self):
        item = dict(id="item-a", title="Read", status=0, timeZone="Europe/Moscow", futureField={"keep": True})
        req = dict(pid="A", title="Study", body="Description", priority=3, start=DATE, end=END,
                   allDay=False, request=str(uuid4()), tags=["study"], columnId="studies",
                   checklist=[item], repeatFlag="RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE")
        self.fake.lose_ack = 2
        with self.assertRaisesRegex(ValueError, "creation started"):
            self.send("create", req)
        result = self.send("create", req)
        self.assertEqual(self.send("create", req), result)
        rid = result["id"]
        self.assertEqual(len(self.fake.tasks), 2)
        live = self.fake.tasks[rid]
        self.assertEqual((live["kind"],live["desc"],live["columnId"],live["items"],live["repeatFlag"]),
                         ("CHECKLIST","Description","studies",[item],req["repeatFlag"]))
        live["futureTaskField"] = 42
        data = self.send("inspect", dict(id=rid, pid="A"))
        base = {key:copy.deepcopy(data[key]) for key in ("tags","columnId","checklist")}
        next_item = dict(item, title="Read again", status=1)
        edit = dict(req, request=str(uuid4()), id=rid, version=data["version"], series=True,
                    tags=["home"], columnId="other", checklist=[next_item], detailsBefore=base)
        self.send("update", edit)
        self.assertEqual((live["tags"],live["columnId"],live["items"],live["futureTaskField"]),
                         (["home"],"other",[next_item],42))
        live["tags"] = ["phone"]
        with self.assertRaisesRegex(ValueError, "details changed"):
            self.send("update", dict(edit, request=str(uuid4()), version=calendar.version(live)))
        self.assertEqual(live["tags"], ["phone"])

    def test_converting_plain_text_moves_description_and_preserves_opaque_fields(self):
        row=self.fake.tasks["first"]
        row.pop("repeatFlag")
        row["other"] = "untouched"
        req = dict(calendar.form(row,TZ), request=str(uuid4()),checklist=[dict(id="new",title="A",status=0)])
        self.send("update", req)
        self.assertEqual((row["kind"],row["content"],row["desc"],row["other"]), ("CHECKLIST","","practice","untouched"))
        req=dict(calendar.form(row,TZ), request=str(uuid4()), checklist=[])
        self.send("update", req)
        self.assertEqual((row["kind"],row["desc"],row["items"]), ("CHECKLIST","practice",[]))

    def test_scoped_checklist_gets_distinct_ids_and_keeps_source(self):
        row=self.fake.tasks["first"]
        req=self.fake.request(changes={"checklist":[dict(id="new",title="New step",status=0)],"tags":["changed"],"columnId":"work"})
        req["base"].update(calendar.card_details(row))
        self.send("series-edit",req)
        changed=[r for r in self.fake.tasks.values() if r.get("kind")=="CHECKLIST"]
        self.assertEqual(len(changed),1)
        self.assertEqual((changed[0]["tags"],changed[0]["columnId"],changed[0]["desc"]),(["changed"],"work","practice"))
        self.assertEqual(changed[0]["items"][0]["title"],"New step")
        self.assertNotEqual(changed[0]["items"][0]["id"],"new")
        self.assertEqual(row["kind"],"TEXT")

    def test_invalid_item_or_tags_are_rejected_before_staging(self):
        req=dict(pid="A",title="Test",body="",priority=0,start=None,end=None,allDay=False)
        for details in (dict(checklist=[{"title":"  "}]),dict(tags=["a,b"]),dict(kind="NOTE",checklist=[])):
            with self.assertRaises(ValueError):
                self.send("create",dict(req,**details,request=str(uuid4())))
        self.assertEqual(self.fake.writes,0)

    def test_completion_based_repeat_roundtrips_and_scope_updates_existing_series(self):
        req=dict(pid="A",title="Review",body="",priority=0,start=DATE,end=END,allDay=False,
                 request=str(uuid4()),repeatFlag="RRULE:FREQ=DAILY",repeatFrom="1")
        result=self.send("create",req)
        rid=result["id"]
        live=self.fake.tasks[rid]
        self.assertEqual(self.send("inspect",dict(pid="A",id=rid))["repeatFrom"],"1")
        from dashboard.occurrences import occurrences
        from datetime import datetime, timedelta
        first=datetime.fromisoformat(DATE)
        self.assertEqual(len(list(occurrences(live, first, first+timedelta(days=4)))),1)
        edit=dict(pid="A",id=rid,at=str(int(first.timestamp())),scope="future",request=str(uuid4()),
                  base=dict(calendar.form(live,TZ),repeatFrom="1"),changes={"repeatFrom":"0"})
        self.send("series-edit",edit)
        self.assertEqual(live["repeatFrom"],"0")
        self.assertEqual(len(list(occurrences(live, first, first+timedelta(days=4)))),4)
        stale=dict(edit,request=str(uuid4()),changes={"repeatFrom":"2"})
        with self.assertRaisesRegex(ValueError,"changed"):
            self.send("series-edit",stale)
        self.assertEqual(live["repeatFrom"],"0")

    def test_setting_first_repeat_on_one_off_and_recovering_lost_ack(self):
        live=self.fake.tasks["first"]
        live.pop("repeatFlag")
        live.pop("repeatFrom")
        current=calendar.form(live,TZ)
        req=dict(current,request=str(uuid4()),repeatFlag="RRULE:FREQ=DAILY",repeatFrom="1",
                 basisBefore={"rule":"","value":""})
        self.fake.lose_ack=1
        with self.assertRaises(TimeoutError): self.send("update",req)
        r=self.send("update",req)
        self.assertEqual((r["id"],live["repeatFlag"],live["repeatFrom"],self.fake.writes),("first","RRULE:FREQ=DAILY","1",1))
        live["repeatFrom"]="0"
        stale=dict(calendar.form(live,TZ),request=str(uuid4()),repeatFrom="2",series=True,
                   basisBefore={"rule":"RRULE:FREQ=DAILY","value":"1"})
        with self.assertRaisesRegex(ValueError,"Conflict"): self.send("update",stale)
        self.assertEqual(live["repeatFrom"],"0")
