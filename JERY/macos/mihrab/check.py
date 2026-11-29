"""Read the Moscow mosque's dated timetable once per day, retry on failure."""
import fcntl
import json
import os
import re
import tempfile
import sys
from datetime import datetime
from html import unescape
from pathlib import Path
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from dashboard.local_settings import setting, local_path

MOSCOW = ZoneInfo(setting("prayers.timeZone", "Europe/Moscow"))
SOURCE = setting("prayers.sourceUrl", "https://www.mihrab.ru/")
CACHE = local_path("paths.prayerCache", "JERY/macos/mihrab/today.json")
NAMES = ("Фаджр", "Зухр", "Аср", "Магриб", "Иша")
MONTHS = "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split()


def parse(html, today):
    header = re.search(r'<div\s+class\s*=\s*"head-calendar"[^>]*>(.*?)</div>', html, re.S | re.I)
    if not header:
        raise ValueError("Missing calendar date")
    date_text = " ".join(unescape(re.sub("<[^>]+>", " ", header[1])).casefold().split())
    if not re.match(rf"^0?{today.day} {MONTHS[today.month-1]} {today.year}\b", date_text):
        raise ValueError("Different calendar date")
    block = re.search(r'<ul\s+class\s*=\s*"modiptultimer"[^>]*>(.*?)</ul>', html, re.S | re.I)
    if not block:
        raise ValueError("Missing timetable")
    times = {}
    for li in re.findall(r"<li\b[^>]*>(.*?)</li>", block[1], re.S | re.I):
        row = " ".join(unescape(re.sub("<[^>]+>", " ", li)).split())
        name, _, time = row.partition(" ")
        if name not in NAMES:
            continue
        if name in times or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", time):
            raise ValueError("Invalid time")
        times[name] = time
    if tuple(times) != NAMES or sorted(set(times.values())) != list(times.values()):
        raise ValueError("Incomplete or inconsistent timetable")
    return times


def main(manual=False):
    now = datetime.now(MOSCOW)
    date = now.date().isoformat()
    if not manual and now.hour < 1:
        return
    previous = {}
    try:
        previous = json.loads(CACHE.read_text())
        if not isinstance(previous, dict):
            previous = {}
        if previous.get("date") == date:
            times = previous.get("times") or {}
            confirmed = (isinstance(times, dict)
                         and all(re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", str(times.get(n, ""))) for n in NAMES)
                         and [times[n] for n in NAMES] == sorted(set(times.values())))
            first_check = now.replace(hour=1, minute=0, second=0, microsecond=0)
            last_attempt = previous.get("attempt", 0)
            if confirmed or (not manual and last_attempt >= first_check.timestamp()
                             and int(now.timestamp() // 60) - int(last_attempt // 60) < 15):
                return
    except (OSError, KeyError, ValueError, TypeError):
        pass
    record = dict(date=date, attempt=now.timestamp(), times={})
    try:
        request = Request(SOURCE, headers={"User-Agent": "Mozilla/5.0 (compatible; Mellorin/1.0)", "Cache-Control": "no-cache"})
        with urlopen(request, timeout=15) as response:
            record["times"] = parse(response.read(1048576).decode("utf-8"), now.date())
    except (OSError, ValueError):
        pass
    history = list(previous.get("history", []))
    if previous.get("attempt") and not history:
        history.append({"at": previous["attempt"], "ok": bool(previous.get("times"))})
    history.append({"at": record["attempt"], "ok": bool(record["times"]),
                    "origin": "manual" if manual else "auto"})
    record["history"] = [h for h in history if h["at"] >= now.timestamp()-7*86400]
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=CACHE.parent, delete=False) as out:
        json.dump(record, out, ensure_ascii=False)
    os.replace(out.name, CACHE)


if __name__ == "__main__":
    from reminders import arm, read_record, todays_times
    manual = sys.argv[1:] == ["--manual"]
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    with CACHE.with_suffix(".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        main(manual)
        record = read_record(CACHE)
        now = datetime.now(MOSCOW)
        if setting("prayers.enableNotifications", False):
            arm(record, now)
        if manual:
            print(json.dumps({"confirmed": bool(todays_times(record, now))}))
