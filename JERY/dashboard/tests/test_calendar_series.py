"""Offline tests. Run with python3 -m unittest discover -s JERY/dashboard/tests."""
import copy
import json
from datetime import datetime
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from dashboard import calendar_edit as calendar
from dashboard.occurrences import occurrences

TZ = ZoneInfo("Europe/Moscow")
DATE = "2026-11-02T08:00:00+03:00"
END = "2026-11-02T09:30:00+03:00"


class FakeTickTick:
    def __init__(self):
        self.tasks = {"first":dict(id="first", projectId="A", kind="TEXT", title="SQL", content="practice",
                                    startDate=DATE, dueDate=END, isAllDay=False, priority=1,
                                    columnId="studies", tags=["sql"], repeatFrom="2", timeZone=str(TZ),
                                    sortOrder=420, reminders=["TRIGGER:PT0S"], status=0,
                                    repeatFlag="RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;COUNT=5")}
        self.writes = 0
        self.lose_ack = None
        self.comments = []

    def read(self, *args):
        family, op, *rest = args
        if (family,op) == ("project","data"):
            return dict(tasks=copy.deepcopy([r for r in self.tasks.values() if r["projectId"] == rest[0]]))
        if (family,op) == ("task","comment"):
            return self.comments
        if op == "get":
            pid, rid = rest
            if rid not in self.tasks or self.tasks[rid]["projectId"] != pid:
                raise subprocess.CalledProcessError(1, args, stderr="404")
            return copy.deepcopy(self.tasks[rid])
        def arg(flag):
            return rest[rest.index(flag)+1]
        if op == "create":
            rid = "c" + str(len(self.tasks))
            self.tasks[rid] = dict(id=rid, projectId=arg("--project"), status=0, kind="TEXT",
                                   title=arg("--title"), timeZone=str(TZ))
        elif op == "update":
            rid = rest[0]
            row = self.tasks[rid]
            assert row["projectId"] == arg("--project")
            for key,flag in (("repeatFlag","repeat"),("sortOrder","sort-order"),("columnId","column-id"),
                             ("startDate","start-date"),("dueDate","due-date"),("content","content"),
                             ("repeatFrom","repeat-from"),("title","title"),("reminders","reminders"),
                             ("kind","kind"),("desc","desc"),("items","items"),
                             ("tags","tags"),("priority","priority"),("timeZone","time-zone")):
                if "--"+flag in rest:
                    v = arg("--"+flag)
                    if key in ("reminders","tags"):v = v.split(",") if v else []
                    if key in ("priority","sortOrder"):v = int(v)
                    if key == "items":v = json.loads(v)
                    row[key] = None if v == "null" else v
            if "--all-day" in rest:row["isAllDay"]=True
            if "--no-all-day" in rest:row["isAllDay"]=False
        elif op == "move":
            rid=arg("--task")
            assert self.tasks[rid]["projectId"]==arg("--from")
            self.tasks[rid]["projectId"]=arg("--to")
        else:
            raise AssertionError(args)
        self.writes+=1
        self.tasks[rid]["etag"] = str(self.writes)
        self.tasks[rid]["modifiedTime"] = "2026-11-01T10:01:%02dZ" % self.writes
        if self.writes == self.lose_ack:
            raise TimeoutError()
        return copy.deepcopy(self.tasks[rid])

    def request(self, day=16, scope="one", changes=None):
        at=datetime(2026,11,day,8,tzinfo=TZ)
        return dict(id="first",pid="A",request=str(uuid4()),scope=scope,at=int(at.timestamp()),
                    base=calendar.form(self.tasks["first"],TZ),changes=changes or {"title":"Exam"})

    def edit(self, req):
        return calendar.calendar_edit("series-edit", req, self.read, "fake", TZ)

    def dates(self):
        events = []
        for row in self.tasks.values():
            for start,_,_ in occurrences(row, datetime(2026,11,1,tzinfo=TZ), datetime(2026,12,10,tzinfo=TZ)):
                events.append((start.date().isoformat(), row["title"]))
        return sorted(events)


class SeriesTest(unittest.TestCase):
    def setUp(self):
        directory=self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(calendar,"STORE",Path(directory)))

    def test_inspect_hydrates_a_current_calendar_card_without_writing(self):
        fake = FakeTickTick()
        fake.tasks["first"]["title"] = "Updated on phone"
        req = {"id":"first", "pid":"A", "calendarRecord":True}
        live = calendar.calendar_edit("inspect", req, fake.read, "fake", TZ)
        self.assertEqual(live["id"], live["record"]["id"])
        self.assertEqual(live["version"], live["record"]["version"])
        self.assertEqual(live["record"]["title"], "Updated on phone")
        self.assertEqual(live["record"]["recurrence"]["timeZone"], str(TZ))
        self.assertEqual(fake.writes, 0)

    def test_reschedule_single_keeps_the_task_timezone(self):
        fake = FakeTickTick()
        row = fake.tasks["first"]
        row.update(repeatFlag="", timeZone="America/New_York")
        req = dict(calendar.form(row, TZ), id=row["id"], pid=row["projectId"], request=str(uuid4()),
                   start="2026-11-03T08:00:00+03:00", end="2026-11-03T09:30:00+03:00")
        calendar.calendar_edit("update", req, fake.read, "fake", TZ)
        self.assertEqual(row["timeZone"], "America/New_York")
        self.assertEqual(row["dueDate"], req["end"])

    def test_one_recovery_at_every_remote_write(self):
        for failure in (None,1,2,3,4,5):
            with self.subTest(failure=failure):
                fake=FakeTickTick()
                fake.lose_ack=failure
                req=fake.request()
                try:
                    result=fake.edit(req)
                except TimeoutError:
                    result=fake.edit(req)
                self.assertEqual(result, fake.edit(req))
                self.assertEqual(fake.writes, 5)
                self.assertEqual(len(result["expected"]),3)
                for part in result["expected"]:
                    record = part["record"]
                    self.assertEqual((record["id"], record["pid"], record["version"]),
                                     (part["id"], part["pid"], part["remoteVersion"]))
                    self.assertEqual(record["start"], fake.tasks[record["id"]]["startDate"])
                    self.assertEqual(record["repeatFlag"], fake.tasks[record["id"]].get("repeatFlag", ""))
                self.assertEqual(result["id"],"first")
                self.assertNotEqual(result["branchId"],result["tailId"])
                self.assertEqual(fake.dates(),[(f"2026-11-{d:02d}","Exam" if d==16 else "SQL") for d in (2,9,16,23,30)])
                for row in fake.tasks.values():
                    self.assertEqual(row["tags"],["sql"])
                    self.assertEqual(row["columnId"],"studies")
                    self.assertEqual(row["sortOrder"],420)
                    self.assertEqual(row["content"],"practice")
                    self.assertEqual(row["reminders"],["TRIGGER:PT0S"])

    def test_first_and_last(self):
        for day,scope,rows in ((2,"one",2),(2,"future",1),(30,"one",2),(30,"future",2)):
            fake=FakeTickTick()
            result=fake.edit(fake.request(day,scope))
            self.assertEqual(len(fake.tasks),rows)
            self.assertEqual(result["branchId"]=="first",day==2)
            self.assertEqual(len(fake.dates()),5)
            self.assertEqual(sum(t=="Exam" for _,t in fake.dates()),5 if day==2 and scope=="future" else 1)

    def test_until_weekday_and_hour_shift(self):
        fake=FakeTickTick()
        fake.tasks["first"]["repeatFlag"]="RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20261130T050000Z"
        fake.edit(fake.request(16,"future",{"start":"2026-11-17T12:00:00+03:00","end":"2026-11-17T13:30:00+03:00"}))
        self.assertEqual([d for d,_ in fake.dates()],["2026-11-02","2026-11-09","2026-11-17","2026-11-24","2026-12-01"])

    def test_moved_occurrence_uses_destination_section_and_preserves_rest(self):
        fake=FakeTickTick()
        result=fake.edit(fake.request(changes={"targetPid":"B"}))
        self.assertEqual(result["branchPid"],"B")
        self.assertEqual(result["tailPid"],"A")
        self.assertEqual(fake.tasks[result["tailId"]]["columnId"],"studies")
        self.assertNotIn("columnId",fake.tasks[result["branchId"]])
        self.assertEqual(len(fake.dates()),5)

    def test_resumes_moving_first_anchor_to_another_project(self):
        fake=FakeTickTick()
        fake.lose_ack=2
        req=fake.request(2,"future",{"targetPid":"B","title":"Renamed"})
        with self.assertRaises(TimeoutError):fake.edit(req)
        result=fake.edit(req)
        self.assertEqual(result["id"],result["branchId"])
        self.assertEqual(result["pid"],"B")
        self.assertEqual(fake.writes,2)
        self.assertEqual({title for _,title in fake.dates()},{"Renamed"})

    def test_all_day_original_and_single_selected_time(self):
        fake=FakeTickTick()
        fake.tasks["first"].update(isAllDay=True,startDate="2026-11-01T21:00:00Z",dueDate="2026-11-01T21:00:00Z")
        req=fake.request(changes={"start":"2026-11-16T15:00:00+03:00","end":"2026-11-16T16:00:00+03:00","allDay":False})
        req["at"]=int(datetime(2026,11,16,tzinfo=TZ).timestamp())
        r=fake.edit(req)
        self.assertEqual(fake.tasks[r["branchId"]]["startDate"],"2026-11-16T15:00:00+03:00")
        self.assertTrue(fake.tasks["first"]["isAllDay"])
        self.assertTrue(fake.tasks[r["tailId"]]["isAllDay"])

    def test_preserves_other_identically_named_tasks(self):
        fake=FakeTickTick()
        fake.tasks["unrelated"]={**fake.tasks["first"],"id":"unrelated","title":"Exam"}
        initial=copy.deepcopy(fake.tasks["unrelated"])
        fake.lose_ack=1
        req=fake.request()
        with self.assertRaises(TimeoutError):fake.edit(req)
        fake.edit(req)
        self.assertEqual(fake.tasks["unrelated"],initial)

    def test_checks_before_any_writes(self):
        for patch_row in (dict(childIds=["child"]),dict(attachments=[{"name":"document"}]),
                          dict(repeatFrom="1"),dict(exDates=["2026-11-09"]),dict(kind="NOTE"),
                          dict(kind="CHECKLIST",items=[{"title":"x","status":2}])):
            fake=FakeTickTick()
            fake.tasks["first"].update(patch_row)
            with self.assertRaisesRegex(ValueError,"Open in TickTick"):fake.edit(fake.request())
            self.assertEqual(fake.writes,0)
        fake=FakeTickTick()
        fake.comments=["A comment"]
        with self.assertRaisesRegex(ValueError,"Open in TickTick"):fake.edit(fake.request())
        self.assertEqual(fake.writes,0)

    def test_local_rename_wins_in_scope_and_concurrent_phone_fields_survive(self):
        for scope in ("one", "future", "all"):
            with self.subTest(scope=scope):
                fake = FakeTickTick()
                req = fake.request(scope=scope, changes={"title": "Local title"})
                fake.tasks["first"].update(title="Phone title", priority=3, content="Phone body")
                result = fake.edit(req)
                self.assertEqual(result, fake.edit(req))
                for date, title in fake.dates():
                    affected = scope == "all" or date == "2026-11-16" or scope == "future" and date >= "2026-11-16"
                    self.assertEqual(title, "Local title" if affected else "Phone title")
                self.assertTrue(all(row["priority"] == 3 and row["content"] == "Phone body" for row in fake.tasks.values()))

    def test_source_can_change_before_first_write_without_freezing_the_old_plan(self):
        fake = FakeTickTick()
        req = fake.request()
        original_read = fake.read
        reads = 0
        def intervening_phone(*args):
            nonlocal reads
            if args == ("task", "get", "A", "first"):
                reads += 1
                if reads == 2:
                    fake.tasks["first"].update(priority=5, title="External title")
            return original_read(*args)
        fake.read = intervening_phone
        with self.assertRaisesRegex(ValueError, "before the first write"):
            fake.edit(req)
        self.assertEqual(fake.writes, 0)
        result = fake.edit(req)
        self.assertEqual(fake.tasks[result["branchId"]]["title"], "Exam")
        self.assertEqual(fake.tasks["first"]["title"], "External title")
        self.assertTrue(all(row["priority"] == 5 for row in fake.tasks.values()))

    def test_scoped_edit_preserves_phone_tag_and_checklist_deltas(self):
        fake = FakeTickTick()
        row = fake.tasks["first"]
        row.update(kind="CHECKLIST", tags=["study", "remove"], content="", desc="body",
                   items=[dict(id="a", title="Step", status=0)])
        req = fake.request(scope="all", changes=dict(tags=["study", "local"],
            checklist=[dict(id="a", title="Local step", status=0)]))
        req["base"].update(copy.deepcopy(calendar.card_details(row)))
        row["tags"] = ["study", "remove", "phone"]
        row["items"] = [dict(id="a", title="Phone step", status=1), dict(id="b", title="New phone item", status=0)]
        result = fake.edit(req)
        self.assertEqual(result, fake.edit(req))
        self.assertEqual(set(row["tags"]), {"study", "local", "phone"})
        self.assertEqual([(i["id"], i["title"], i["status"]) for i in row["items"]],
                         [("a", "Local step", 1), ("b", "New phone item", 0)])

    def test_all_from_later_date_uses_original_anchor(self):
        for rule in ("RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=5","RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20261130T050000Z"):
            fake=FakeTickTick()
            fake.comments=["original"]
            fake.tasks["first"]["repeatFlag"]=rule
            fake.tasks["done"]={**fake.tasks["first"],"id":"done","status":2}
            done=copy.deepcopy(fake.tasks["done"])
            req=fake.request(16,"all",dict(start="2026-11-17T12:00:00+03:00",end="2026-11-17T12:30:00+03:00",priority=3))
            res=fake.edit(req)
            row=fake.tasks["first"]
            self.assertEqual(len(res["expected"]),1)
            self.assertEqual(res["id"],res["branchId"])
            self.assertEqual(done,fake.tasks["done"])
            self.assertEqual(row["priority"],3)
            self.assertEqual(row["startDate"],"2026-11-03T12:00:00+03:00")
            self.assertEqual(row["dueDate"],"2026-11-03T12:30:00+03:00")
            self.assertIn("BYDAY=TU",row["repeatFlag"])
            events=[s for s,_,_ in occurrences(row,datetime(2026,11,1,tzinfo=TZ),datetime(2026,12,10,tzinfo=TZ))]
            self.assertEqual(len(events),5)
            self.assertEqual(events[-1].day,1)
            self.assertEqual(fake.writes,1)

    def test_all_later_selection_honors_source_daylight_saving_time(self):
        fake=FakeTickTick()
        source=fake.tasks["first"]
        source.update(timeZone="America/New_York",startDate="2026-10-26T08:00:00-04:00",dueDate="2026-10-26T09:30:00-04:00")
        req=fake.request(16,"all",dict(start="2026-11-17T10:00:00-05:00",end="2026-11-17T11:30:00-05:00"))
        req["at"]=int(datetime.fromisoformat("2026-11-16T08:00:00-05:00").timestamp())
        fake.edit(req)
        self.assertEqual(source["startDate"],"2026-10-27T10:00:00-04:00")
        self.assertEqual(source["dueDate"],"2026-10-27T11:30:00-04:00")
        self.assertIn("BYDAY=TU",source["repeatFlag"])

    def test_all_metadata_keeps_exceptions_and_related_data(self):
        fake=FakeTickTick()
        fake.comments=["keep"]
        fake.tasks["first"].update(exDates=["2026-11-09"],childIds=["realChild"],attachments=[{"id":"attachment"}])
        result=fake.edit(fake.request(16,"all",dict(priority=5)))
        self.assertEqual(result["id"],"first")
        self.assertEqual(fake.tasks["first"]["attachments"],[{"id":"attachment"}])
        self.assertEqual(fake.tasks["first"]["exDates"],["2026-11-09"])
        self.assertEqual(fake.tasks["first"]["childIds"],["realChild"])

    def test_all_metadata_from_later_selection(self):
        fake=FakeTickTick()
        original=fake.tasks["first"].copy()
        fake.comments=["original"]
        result=fake.edit(fake.request(16,"all",dict(title="Updated",body="Details",priority=5)))
        self.assertEqual(result["branchId"],"first")
        self.assertEqual(len(fake.tasks),1)
        row=fake.tasks["first"]
        for field in ("repeatFlag","startDate","dueDate","columnId","tags"):
            self.assertEqual(row[field],original[field])
        self.assertEqual(row["content"],"Details")

    def test_checklist_rows_and_notes(self):
        fake=FakeTickTick()
        items=[{"id":"i1","title":"Done","status":1,"completedTime":DATE,"sortOrder":3},
               {"id":"i2","title":"Open","status":0,"timeZone":str(TZ),"isAllDay":False,"sortOrder":4}]
        fake.tasks["first"].update(kind="CHECKLIST",items=copy.deepcopy(items),desc="List notes",content="Secondary content")
        res=fake.edit(fake.request(changes={"body":"Changed description"}))
        self.assertEqual(fake.tasks["first"]["items"],items)
        ids=set()
        for role in ("id","branchId","tailId"):
            row=fake.tasks[res[role]]
            self.assertEqual(row["kind"],"CHECKLIST")
            self.assertEqual(row["content"],"Secondary content")
            self.assertEqual(row["desc"],"Changed description" if role=="branchId" else "List notes")
            self.assertEqual([{k:v for k,v in x.items() if k!="id"} for x in row["items"]],
                             [{k:v for k,v in x.items() if k!="id"} for x in items])
            for x in row["items"]:
                self.assertNotIn(x["id"],ids)
                ids.add(x["id"])

    def test_decimal_epoch_and_foreign_field_rebase(self):
        fake=FakeTickTick()
        req=fake.request()
        req["at"]=str(req["at"])
        fake.tasks["first"]["content"]="new remote notes"
        result=fake.edit(req)
        self.assertEqual(fake.tasks[result["branchId"]]["title"],"Exam")
        self.assertTrue(all(r["content"]=="new remote notes" for r in fake.tasks.values()))
        for invalid in (" 1800000000","1800000000.0",True,None):
            req=fake.request()
            req["at"]=invalid
            with self.assertRaisesRegex(ValueError,"time"):fake.edit(req)

    def test_concurrent_structural_changes_do_not_retarget_the_selection(self):
        for update in ({"startDate":END},{"repeatFrom":"1"},{"exDates":["2026-11-09"]},
                       {"timeZone":"UTC"},{"repeatFlag":"RRULE:FREQ=DAILY"}):
            fake=FakeTickTick()
            req=fake.request()
            fake.tasks["first"].update(update)
            with self.assertRaisesRegex(ValueError,"changed"):fake.edit(req)
            self.assertEqual(fake.writes,0)

    def test_unscheduled_temporary_row_not_recreated_after_uncertain_create(self):
        fake=FakeTickTick()
        req=fake.request()
        real=fake.read
        def offline_create(*args):
            if args[:2]==("task","create"):raise TimeoutError()
            return real(*args)
        with patch.object(fake,"read",offline_create):
            with self.assertRaises(TimeoutError):fake.edit(req)
        with self.assertRaisesRegex(ValueError,"has not confirmed"):fake.edit(req)
        self.assertEqual(fake.writes,0)

if __name__=="__main__":
    unittest.main()
