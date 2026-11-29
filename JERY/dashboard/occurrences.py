"""Expand a task in its own timezone, then display its intervals in Moscow."""
import re
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from dateutil.rrule import rrulestr

from .local_settings import ZONE as MOSCOW


def local(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(MOSCOW)


def occurrences(task, start, end):
    value = task.get("startDate") or task.get("dueDate")
    if not value:
        return
    try:
        zone = ZoneInfo(task.get("timeZone") or str(MOSCOW))
    except (ValueError, ZoneInfoNotFoundError):
        zone = MOSCOW
    first = local(value).astimezone(zone)
    last = local(task["dueDate"]).astimezone(zone) if task.get("dueDate") else first
    length = max(last - first, timedelta())
    dates = {first}
    raw = task.get("repeatFlag") or ""
    if raw and first < end and task.get("status") == 0 and str(task.get("repeatFrom")) != "1":
        # A date-only end includes the whole day in the series' timezone.
        def until(match):
            limit = datetime.strptime(match[1], "%Y%m%d").replace(hour=23, minute=59, second=59, tzinfo=zone)
            return "UNTIL=" + limit.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        try:
            raw = re.sub(r"(?<=;)UNTIL=(\d{8})(?=;|$)", until, raw)
            rule = rrulestr(raw, dtstart=first)
            dates.update(rule.between(start.astimezone(zone) - length, end.astimezone(zone), inc=True))
        except (ValueError, OverflowError):
            # Retain the server-scheduled occurrence for unsupported vendor rules.
            pass
    excluded = set()
    for key in ("exDate", "exDates"):
        values = task.get(key) or []
        for value in ([values] if isinstance(values, str) else values):
            try:
                date = datetime.fromisoformat(value)
            except (TypeError, ValueError):
                continue
            excluded.add((date.astimezone(zone) if date.tzinfo else date).date())
    for left in sorted(dates):
        right = left + length
        if left < end and right >= start and left.date() not in excluded:
            yield left.astimezone(MOSCOW), right.astimezone(MOSCOW), task
