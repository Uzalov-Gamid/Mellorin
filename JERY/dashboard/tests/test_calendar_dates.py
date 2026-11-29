from datetime import datetime
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4
from zoneinfo import ZoneInfo

from test_calendar_series import FakeTickTick, TZ, calendar


class DatePickerSync(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(calendar,"STORE",Path(self.enterContext(tempfile.TemporaryDirectory()))))

    def test_interval_zone_repeat_and_alarm_are_persisted_together(self):
        fake=FakeTickTick()
        row=fake.tasks["first"]
        row.update(repeatFlag="",timeZone="Europe/Moscow")
        req=dict(calendar.form(row,TZ),id="first",pid="A",request=str(uuid4()),timeZone="America/New_York",
                 start="2026-11-02T14:00:00Z",end="2026-11-02T15:30:00Z",repeatFlag="RRULE:FREQ=DAILY",reminders=["TRIGGER:-PT15M"])
        result=calendar.calendar_edit("update",req,fake.read,"fake",TZ)
        self.assertEqual([result["id"],row["timeZone"],row["repeatFlag"],row["reminders"]],["first","America/New_York","RRULE:FREQ=DAILY",["TRIGGER:-PT15M"]])
        self.assertEqual(fake.writes,1)

    def test_scope_all_reanchors_in_new_local_zone(self):
        fake=FakeTickTick()
        req=fake.request(day=16,scope="all",changes={"start":"2026-11-16T13:00:00Z","end":"2026-11-16T14:30:00Z",
                                                   "timeZone":"America/New_York","allDay":False})
        fake.edit(req)
        row=fake.tasks["first"]
        self.assertEqual(row["timeZone"],"America/New_York")
        first=datetime.fromisoformat(row["startDate"]).astimezone(ZoneInfo(row["timeZone"]))
        self.assertEqual((first.day,first.hour),(2,8))
        self.assertIn("COUNT=5",row["repeatFlag"])
