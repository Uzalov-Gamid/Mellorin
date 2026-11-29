from pathlib import Path
from unittest.mock import patch
from zoneinfo import ZoneInfo
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from dashboard.occurrences import local, occurrences


class CalendarRecurrences(unittest.TestCase):
    @patch("dashboard.occurrences.MOSCOW", ZoneInfo("Europe/Moscow"))
    def test_dst_exception_and_date_only_end(self):
        task = dict(startDate="2026-10-23T09:00:00+02:00", dueDate="2026-10-23T09:30:00+02:00",
                    status=0, timeZone="Europe/Berlin", repeatFlag="RRULE:FREQ=DAILY;UNTIL=20261026",
                    exDates=["2026-10-24"])
        days = list(occurrences(task, local("2026-10-20T00:00Z"), local("2026-10-28T00:00Z")))
        self.assertEqual([(a.day, a.hour, b.minute) for a, b, _ in days], [(23, 10, 30), (25, 11, 30), (26, 11, 30)])

    def test_completion_based_series_has_one_actual_due_date(self):
        task = dict(startDate="2026-10-23T09:00:00Z", status=0, repeatFrom="1", repeatFlag="RRULE:FREQ=DAILY")
        self.assertEqual(len(list(occurrences(task, local("2026-10-20T00:00Z"), local("2026-10-28T00:00Z")))), 1)
