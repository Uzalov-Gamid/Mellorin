"""Selected occurrences use a single recoverable split for the entire master."""
import copy
from datetime import datetime, timedelta
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zoneinfo import ZoneInfo

from test_calendar_series import FakeTickTick, calendar, TZ


def instant(value):
    return int(datetime.fromisoformat(value).timestamp())


class SelectedOccurrencesTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(calendar, "STORE", Path(self.enterContext(tempfile.TemporaryDirectory()))))

    def weekly_request(self, fake, days, anchor=None):
        anchor = anchor or days[0]
        payload = fake.request(anchor, "selected", {
            "start":f"2026-11-{anchor+1:02d}T10:00:00+03:00",
            "end":f"2026-11-{anchor+1:02d}T11:30:00+03:00", "allDay":False})
        payload["ats"] = [instant(f"2026-11-{day:02d}T08:00:00+03:00") for day in days]
        return payload

    def test_separate_picks_recover_at_every_write_and_retain_unselected_gaps(self):
        for fail in (*range(1,10), None):
            with self.subTest(fail=fail):
                fake = FakeTickTick()
                row = fake.tasks["first"]
                row.update(kind="CHECKLIST", desc="notes", items=[{"id":"index", "title":"One","status":1}])
                req = self.weekly_request(fake, [23,9], anchor=23)
                fake.lose_ack = fail
                if fail:
                    with self.assertRaises(TimeoutError):
                        fake.edit(req)
                result = fake.edit(req)
                self.assertEqual(result, fake.edit(req))
                self.assertEqual(fake.writes, 9)
                self.assertEqual([day for day,_ in fake.dates()], [f"2026-11-{d:02d}" for d in (2,10,16,24,30)])
                parts = result["expected"]
                self.assertEqual([p["selected"] for p in parts], [False,True,False,True,False])
                self.assertEqual(parts[0]["role"],"original")
                self.assertEqual(parts[-1]["role"],"tail")
                self.assertEqual(parts[-1]["id"],result["tailId"])
                self.assertEqual(parts[3]["id"],result["branchId"])
                self.assertEqual([p["untilAt"] for p in parts[:-1]], [p["fromAt"] for p in parts[1:]])
                self.assertIsNone(parts[-1]["untilAt"])
                self.assertEqual(result["branches"],[{"at":str(p["fromAt"]),"id":p["id"]} for p in parts if p["selected"]])
                self.assertEqual(len({r["items"][0]["id"] for r in fake.tasks.values()}),5)
                self.assertEqual(row["items"][0]["id"], "index")

    def test_first_and_last_selected_preserve_middle_and_closed_history(self):
        fake = FakeTickTick()
        fake.tasks["first"]["repeatFlag"]="RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20261130T050000Z"
        fake.tasks["done"]={**fake.tasks["first"], "id":"done", "status":2}
        initial=copy.deepcopy(fake.tasks["done"])
        req=self.weekly_request(fake, [2,30], anchor=2)
        changes={"start":"2026-12-01T10:00:00+03:00","end":"2026-12-01T11:30:00+03:00","allDay":False}
        req["occurrences"]=[{"at":str(req["ats"][1]),"changes":changes},{"at":str(req["ats"][0]),"changes":req["changes"]}]
        result=fake.edit(req)
        self.assertEqual(result["branchId"],"first")
        self.assertNotIn("tailId",result)
        self.assertEqual(len(result["expected"]),3)
        self.assertEqual(fake.tasks["done"],initial)
        self.assertEqual([day for day,_ in fake.dates() if day!="2026-11-02"],
                         ["2026-11-03","2026-11-09","2026-11-16","2026-11-23","2026-12-01"])

    def test_absolute_bulk_drag_preserves_each_duration_across_daylight_saving(self):
        fake=FakeTickTick()
        row=fake.tasks["first"]
        zone=ZoneInfo("America/New_York")
        row.update(timeZone=str(zone),startDate="2026-10-30T00:30:00-04:00",dueDate="2026-10-30T02:30:00-04:00",
                   repeatFlag="RRULE:FREQ=DAILY")
        first=datetime(2026,10,31,0,30,tzinfo=zone)
        second=first+timedelta(days=1)
        req=fake.request(2,"selected",dict(start="2026-11-01T00:30:00-04:00",
                                          end="2026-11-01T01:30:00-05:00",allDay=False))
        req.update(at=int(first.timestamp()),ats=[str(int(x.timestamp())) for x in (first,second)])
        result=fake.edit(req)
        for branch,expected_seconds in zip(result["branches"],(7200,10800)):
            record=fake.tasks[branch["id"]]
            self.assertEqual(instant(record["startDate"]),int(branch["at"])+86400)
            self.assertEqual(instant(record["dueDate"])-instant(record["startDate"]),expected_seconds)
        self.assertEqual(fake.tasks[result["tailId"]]["repeatFlag"],"RRULE:FREQ=DAILY")

    def test_all_day_drag_crosses_dst_by_calendar_dates(self):
        fake=FakeTickTick()
        row=fake.tasks["first"]
        row.update(isAllDay=True,timeZone="America/New_York",startDate="2026-10-30T00:00:00-04:00",
                   dueDate="2026-10-30T00:00:00-04:00",repeatFlag="RRULE:FREQ=DAILY;COUNT=5")
        req=fake.request(2,"selected",dict(start="2026-11-02T00:00:00-05:00",end="2026-11-02T00:00:00-05:00",allDay=True))
        req["ats"]=[instant("2026-11-01T00:00:00-04:00"),instant("2026-11-02T00:00:00-05:00")]
        req["at"]=req["ats"][0]
        result=fake.edit(req)
        self.assertEqual([fake.tasks[b["id"]]["startDate"] for b in result["branches"]],
                         ["2026-11-02T00:00:00-05:00","2026-11-03T00:00:00-05:00"])

    def test_nothing_written_if_selection_or_source_is_invalid(self):
        for defect in ("attachments","exception","subtask","miss","repeat","offset","short","anchor","duration","explicit"):
            with self.subTest(defect=defect):
                fake=FakeTickTick()
                row=fake.tasks["first"]
                req=self.weekly_request(fake, [9,23])
                if defect=="attachments": row["attachments"]=[{"id":"x"}]
                if defect=="exception": row["exDates"]=["2026-11-16"]
                if defect=="subtask": row["childIds"]=["child"]
                if defect=="miss": req["ats"][-1]+=3600
                if defect=="repeat": req["ats"][1]=req["at"]
                if defect=="offset": req["ats"][1]=True
                if defect=="short": req["ats"].pop()
                if defect=="anchor": req["at"]+=1
                if defect=="duration": req["changes"]["end"]="2026-11-10T15:30:00+03:00"
                if defect=="explicit": req["occurrences"]=[{"at":req["at"],"changes":req["changes"]}]
                with self.assertRaises(ValueError): fake.edit(req)
                self.assertEqual(fake.writes,0)

    def test_missing_local_hour_cannot_move_untouched_tail_to_a_different_hour(self):
        fake=FakeTickTick()
        fake.tasks["first"].update(timeZone="America/New_York", startDate="2026-03-06T02:30:00-05:00",
                                   dueDate="2026-03-06T03:30:00-05:00", repeatFlag="RRULE:FREQ=DAILY")
        req=fake.request(2,"selected",dict(start="2026-03-06T03:30:00-05:00",
                                          end="2026-03-06T04:30:00-05:00",allDay=False))
        req["ats"]=[instant(f"2026-03-{day:02d}T02:30:00-05:00") for day in (6,7)]
        req["at"]=req["ats"][0]
        with self.assertRaisesRegex(ValueError,"local time"):
            fake.edit(req)
        self.assertEqual(fake.writes,0)
