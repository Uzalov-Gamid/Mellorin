import copy
import json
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

    def normalized_items(self, existing, *, lose_ack=True):
        """Exercise the CLI boundary: accept the JSON payload, then canonicalize GET."""
        old_read = self.fake.read
        def read(*args):
            if args[:2] != ("task", "update") or "--items" not in args:
                return old_read(*args)
            sent = json.loads(args[args.index("--items") + 1])
            self.assertEqual(len(sent), len({item.get("id") for item in sent}))
            ranks = [item["sortOrder"] for item in sent]
            self.assertEqual(ranks, sorted(set(ranks)))
            result = old_read(*args)
            canonical = []
            for index, item in enumerate(sent):
                canonical.append(dict(item, id=item["id"] if item["id"] in existing else f"remote-{index}",
                                      sortOrder=(index-5)*10, timeZone=item.get("timeZone", "Europe/Moscow")))
            self.fake.tasks[result["id"]]["items"] = canonical[::-1]
            if lose_ack:
                raise TimeoutError("lost write response")
            return result
        self.fake.read = read

    def test_replayed_append_reconciles_server_ids_and_ranks_without_repeating_write(self):
        old = [dict(id="a", title="Build", status=0, sortOrder=-33),
               dict(id="b", title="Build", status=1, sortOrder=99, completedTime=DATE)]
        row = self.fake.tasks["first"]
        row.update(items=copy.deepcopy(old), kind="CHECKLIST", repeatFlag="")
        wanted = [*old, dict(id="client", title="Build", status=0)]
        req = dict(calendar.form(row,TZ), request=str(uuid4()), checklist=wanted, detailsBefore={"checklist": old})
        self.normalized_items({"a", "b"})
        with self.assertRaises(TimeoutError):
            self.send("update", req)
        result = self.send("update", req)
        self.assertEqual(result["checklistAliases"], {"client":"remote-2"})
        self.assertEqual([x["id"] for x in result["checklist"]], ["a", "b", "remote-2"])
        self.assertEqual(self.send("update", req), result)
        self.assertEqual(self.fake.writes, 1)
        self.assertEqual(self.send("inspect", {"id":"first", "pid":"A"})["checklist"], result["checklist"])

    def test_lost_create_ack_returns_verified_canonical_ids_and_visual_order(self):
        req = dict(pid="A", title="New checklist", body="Text", priority=1, start=None, end=None,
                   allDay=False, request=str(uuid4()), checklist=[dict(id="c1", title="One"), dict(id="c2", title="Two")])
        self.normalized_items(set())
        with self.assertRaisesRegex(ValueError, "creation started"):
            self.send("create", req)
        result = self.send("create", req)
        self.assertEqual(result["checklistAliases"], {"c1":"remote-0", "c2":"remote-1"})
        self.assertEqual([x["title"] for x in result["checklist"]], ["One", "Two"])
        self.assertEqual(self.send("create", req), result)
        self.assertEqual((self.fake.writes,len(self.fake.tasks)), (2,2))

    def test_legacy_create_receipt_recovers_aliases_only_from_identical_revision(self):
        req = dict(pid="A", title="Legacy", body="", priority=0, start=None, end=None, allDay=False,
                   request=str(uuid4()), checklist=[dict(id="c1", title="One"),dict(id="c2", title="Two")])
        self.normalized_items(set(), lose_ack=False)
        result = self.send("create", req)
        path = calendar.STORE / ("list-item-" + req["request"] + ".json")
        old = json.loads(path.read_text())
        del old["result"]["checklistAliases"], old["result"]["checklist"]
        calendar.write_json(path, old)
        self.assertEqual(self.send("create", req), result)
        calendar.write_json(path, old)
        self.fake.tasks[result["id"]]["title"] = "Changed on phone"
        self.assertEqual(self.send("create", req), old["result"])
        self.assertEqual(self.fake.writes, 2)

    def test_lost_update_ack_rejects_replaced_known_items_and_phone_changes(self):
        old = [dict(id="a", title="Test", status=0, startDate=DATE, timeZone="Europe/Moscow"),
               dict(id="b", title="Test", status=1, completedTime=DATE)]
        wanted = [*old, dict(id="client", title="Test", status=0)]
        row = self.fake.tasks["first"]
        row.update(items=copy.deepcopy(old), kind="CHECKLIST", repeatFlag="")
        req = dict(calendar.form(row,TZ), request=str(uuid4()), checklist=wanted, detailsBefore={"checklist": old})
        self.normalized_items({"a","b"})
        with self.assertRaises(TimeoutError):
            self.send("update", req)
        confirmed = copy.deepcopy(row["items"])
        for change in ({"id":"unknown"}, {"status":1}, {"startDate":END}, {"timeZone":"UTC"},
                       {"sortOrder":60}, {"title":"Phone"}, {"id":"remote-2"}):
            row["items"] = copy.deepcopy(confirmed)
            row["items"][-1].update(change)
            with self.subTest(change=change), self.assertRaisesRegex(ValueError,"awaiting confirmation"):
                self.send("update", req)
        row["items"] = confirmed[:-1]
        with self.assertRaisesRegex(ValueError, "awaiting confirmation"):
            self.send("update", req)
        self.assertEqual(self.fake.writes, 1)

    def test_preflight_separates_raw_order_from_competing_edits(self):
        old = [dict(id="a",title="One",sortOrder=1),dict(id="b",title="Two",sortOrder=2)]
        row=self.fake.tasks["first"]
        row.update(items=old[::-1],kind="CHECKLIST",repeatFlag="")
        req=dict(calendar.form(row,TZ),request=str(uuid4()),checklist=[*old,dict(id="c",title="Three")],
                 detailsBefore={"checklist":old})
        row["items"] = [dict(old[0],title="Phone"),old[1]]
        # A refreshed form hash is not permission to overwrite an independently changed field.
        with self.assertRaisesRegex(ValueError,"details changed"):
            self.send("update",dict(req,version=calendar.version(row)))
        row["items"] = old[:1]
        with self.assertRaisesRegex(ValueError,"details changed"):
            self.send("update",dict(req,version=calendar.version(row)))
        self.assertEqual(self.fake.writes,0)
        row["items"] = old
        self.send("update", req)
        self.assertEqual(self.fake.writes,1)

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
