"""Daily read-only comparison of the Moscow college timetable with TickTick."""
import json
import os
import re
import subprocess
import tempfile
from collections import defaultdict
from datetime import datetime, time, timedelta
from pathlib import Path
from urllib.request import urlopen

from . import sync_history
from .local_settings import executable, local_path, setting
from .ticktick_tasks import current_task_rows
from .occurrences import MOSCOW, occurrences

GROUP = setting("college.groupId", "")
GROUP_NAME = setting("college.groupName", "")
COLLEGE = setting("ticktick.lists.college")
SUBGROUP = setting("college.subgroup", "")
URL = setting("college.scheduleUrl", "").replace("{groupId}", GROUP)
DAYS = ("Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс")
CACHE = local_path("paths.collegeCache", "JERY/dashboard/.local/college/latest.json")


def saved():
    try:
        return json.loads(CACHE.read_text())
    except (OSError, ValueError):
        return {}


def english(text):
    return bool(re.search(r"иностранн\w*\s+язык|английск|\benglish\b", text, re.I))


def own_subject(row):
    subject = row["subject"].strip()
    if subject.casefold() in {name.casefold() for name in setting("college.excludedSubjects", [])}:
        return None
    if not english(subject):
        return subject
    for part in re.split(r"\s*/\s*", subject):
        if SUBGROUP and not re.search(re.escape(SUBGROUP), part, re.I):
            continue
        # The teacher field can list several teachers for a combined slot.
        teacher = re.search(r"\(([^()]*)\)", part)
        who = teacher[1] if teacher else row.get("teacher") or ""
        teacher_pattern = setting("college.teacherPattern", "")
        if teacher_pattern and who and not re.search(teacher_pattern, who, re.I):
            continue
        return part.strip()
    return None


def name_key(text):
    text = re.sub(r"\([^)]*\)", "", text.casefold().replace("ё", "е"))
    text = re.sub(r"^\s*(?:\d+[.\d]*\s+|зачет по\s+)", "", text)
    return "английский" if english(text) else " ".join(text.split())


def read_template():
    with urlopen(URL, timeout=12) as response:
        data = json.load(response)["data"]
    if (data["groupId"] != GROUP or " ".join(data["groupName"].split()) != GROUP_NAME
            or not data["versionId"] or not isinstance(data["schedule"], list)):
        raise ValueError("Группа или формат расписания не подтверждены")
    return data


def tick_events(now):
    start = datetime.combine(now.date(), time.min, MOSCOW)
    end = start + timedelta(days=7)

    def read(*args):
        result = subprocess.run([executable("ticktick"), *args, "--json"],
                                capture_output=True, text=True, check=True, timeout=45)
        return json.loads(result.stdout)

    active = read("project", "data", COLLEGE)["tasks"]
    dated = read("task", "filter", "--projects", COLLEGE, "--start-date", (start.date()-timedelta(days=1)).isoformat(),
                 "--end-date", (end.date()+timedelta(days=1)).isoformat(), "--status", "0,2")
    tasks = current_task_rows({COLLEGE: active}, dated)
    for t in tasks.values():
        if t["projectId"] == COLLEGE and not t.get("isAllDay"):
            yield from occurrences(t, start, end)


def compare(now, data, events):
    template = defaultdict(list)
    for row in data["schedule"]:
        subject = own_subject(row)
        if subject:
            template[row["dayOfWeek"]].append((row["timeStart"], row["timeEnd"], subject))
    dated = defaultdict(list)
    for start, end, task in events:
        if end > now and end > start:
            title = task["title"].strip()
            detail = f"{title} {task.get('content') or task.get('desc') or ''}"
            other_pattern = setting("college.otherSubgroupsPattern", "")
            other_group = (english(title) and other_pattern and re.search(other_pattern, detail, re.I)
                           and not (SUBGROUP and re.search(re.escape(SUBGROUP), detail, re.I)))
            dated[(start.date(), start.strftime("%H:%M"))].append((end.strftime("%H:%M"), title, bool(other_group)))
    differences = []
    for n in range(7):
        date = now.date()+timedelta(days=n)
        for start, end, subject in template[DAYS[date.weekday()]]:
            if date == now.date() and end <= now.strftime("%H:%M"):
                continue
            matches = dated.pop((date, start), [])
            if any(e == end and not other and name_key(s) == name_key(subject) for e,s,other in matches):
                continue
            differences.append(dict(date=date.isoformat(), start=start, end=end, official=subject,
                                    tick=" / ".join(f"{s} (до {e})" for e,s,_ in matches)))
    for (date,start), slots in dated.items():
        for end,title,_ in slots:
            differences.append(dict(date=date.isoformat(), start=start, end=end, official="", tick=title))
    return sorted(differences, key=lambda d:(d["date"], d["start"]))


def daily(now):
    date = now.date().isoformat()
    if not (GROUP and GROUP_NAME and COLLEGE and URL) or now.hour < 12 or saved().get("dailyDate") == date:
        return
    result = dict(checked=now.isoformat(), dailyDate=date, available=False, group=GROUP_NAME, subgroup=SUBGROUP)
    detail = "Не удалось подтвердить расписание группы"
    try:
        try:
            data = read_template()
        except OSError:
            data = read_template()
        detail = "Не удалось сверить пары с TickTick"
        diffs = compare(now, data, tick_events(now))
        result.update(available=True, published=data["uploadedAt"], version=data["versionId"], differences=diffs)
        detail = f"Расхождений · {len(diffs)}" if diffs else "Совпадает с TickTick"
    except (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.SubprocessError):
        result["message"] = detail
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=CACHE.parent, delete=False) as tmp:
        json.dump(result, tmp, ensure_ascii=False)
    os.replace(tmp.name, CACHE)
    sync_history.record("Колледж", "auto", "Проверка расписания", "ok" if result["available"] else "error", detail)


if __name__ == "__main__":
    daily(datetime.now(MOSCOW))
