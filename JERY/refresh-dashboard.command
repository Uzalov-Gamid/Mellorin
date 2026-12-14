#!/usr/bin/env python3
"""Refresh the TickTick snapshot embedded in dashboard.md. Run on request."""
import fcntl
import json
import os
import re
import subprocess
import tempfile
from time import sleep
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, time, timedelta, timezone
from collections import Counter
from pathlib import Path
from zoneinfo import ZoneInfo



import sys
# Linux installs dashboard dependencies in its user virtual environment.
if sys.platform.startswith("linux"):
    environment = Path.home() / ".local/share/jery-python"
    if (environment / "bin/python").is_file() and Path(sys.prefix) != environment:
        os.execv(environment / "bin/python", [str(environment / "bin/python"), *sys.argv])
sys.dont_write_bytecode = True
from dashboard.local_settings import setting, executable, local_path, ZONE
from dashboard.occurrences import local, occurrences
from dashboard.task_cards import catalogue, schedule, task as task_link
from dashboard.ticktick_tasks import current_task_rows
from dashboard.calendar_history import DESKTOP, desktop_inbox
from dashboard.calendar_extras import read_calendar_extras
from dashboard.widgets import widget_sections
from dashboard.overview import finance_card
from dashboard import study, calendar_plan, college_schedule, sync_history, sleep as sleep_log

ROOT = Path(__file__).resolve().parent
CLI = executable("ticktick")
# The CLI uses /usr/bin/env node. Finder-launched Obsidian has no Homebrew PATH.
os.environ["PATH"] = str(Path(CLI).parent) + os.pathsep + os.environ.get("PATH", os.defpath)
MOSCOW = ZONE
DAY = timedelta(days=1)
WEEKDAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")


def rejected_request(error):
    return bool(re.search(r"\b(?:400|401|403|404|422)\b|unauthorized|forbidden",
                          str(getattr(error, "stderr", "") or ""), re.I))


def read_cli(*args, optional=False):
    # TickTick requires the task ID both in the URL and in the update body.
    if args[:2] == ("task","update") and "--id" not in args[3:]:
        args = (*args, "--id", args[2])
    plain_completion = args[:2] == ("task", "complete")
    command = [CLI, *args] if plain_completion else [CLI, *args, "--json"]
    # Only idempotent reads are safe to replay. A lost write response is
    # reconciled by the calendar journal, never by launching the write again.
    retry_read = not optional and args[:2] in {
        ("project", "list"), ("project", "data"), ("task", "get"),
        ("task", "filter"), ("task", "completed"), ("task", "search")
    }
    for attempt in range(2):
        try:
            result = subprocess.run(command, capture_output=True, text=True, timeout=8 if optional else 45)
            result.check_returncode()
            return None if plain_completion else json.loads(result.stdout)
        except (subprocess.TimeoutExpired, subprocess.CalledProcessError, json.JSONDecodeError) as error:
            detail = str(getattr(error, "stderr", "") or "")
            if attempt or not retry_read or rejected_request(error):
                raise
            sleep(60 if re.search(r"\b429\b|rate limit|too many requests", detail, re.I) else 1)


def midnight(day):
    return datetime.combine(day, time.min, MOSCOW)


def stamp(moment):
    return moment.strftime("%H:%M")


def duration(span):
    minutes = int(span.total_seconds() // 60)
    hours, minutes = divmod(minutes, 60)
    return " ".join(filter(None, (f"{hours}h" if hours else "",
                                  f"{minutes}m" if minutes else ""))) or "0m"


def day_label(day):
    return f"{WEEKDAYS[day.weekday()]} {day:%d.%m}"


def free_intervals(start, end, occupied):
    cursor = start
    for left, right in sorted(occupied):
        if right <= cursor or left >= end:
            continue
        if left > cursor:
            yield cursor, left
        cursor = max(cursor, right)
    if cursor < end:
        yield cursor, end


def optional_catalogue(*args):
    try:
        return read_cli(*args, optional=True)
    except (subprocess.SubprocessError, OSError, ValueError):
        return None


def read_inbox(projects):
    inboxes = {pid for pid in projects if re.fullmatch(r"inbox\d+", pid)}
    if not inboxes and projects and DESKTOP.is_file():
        # A project may be shared by multiple locally stored accounts. Only the
        # service's explicit self marker identifies the current CLI account.
        members = optional_catalogue("project", "members", next(iter(projects)))
        members = members if isinstance(members, list) else []
        names = {m["username"] for m in members if isinstance(m, dict) and m.get("self") is True
                 and isinstance(m.get("username"), str) and m["username"]}
        if len(names) == 1:
            candidate = desktop_inbox(names.pop())
            if candidate:
                inboxes.add(candidate)
    if not inboxes:
        rows = optional_catalogue("task", "filter", "--status", "0")
        rows = rows if isinstance(rows, list) else []
        inboxes = {r["projectId"] for r in rows if isinstance(r, dict) and not r.get("deleted")
                   and re.fullmatch(r"inbox\d+", str(r.get("projectId") or ""))}
    if len(inboxes) != 1:
        return None, None
    inbox = inboxes.pop()
    result = optional_catalogue("project", "data", inbox)
    return inbox, result if isinstance(result, dict) and isinstance(result.get("tasks"), list) else None


def catalogue_labels(rows, key):
    return {r[key]: r.get("label") or r["name"] for r in (rows if isinstance(rows, list) else [])
            if isinstance(r, dict) and isinstance(r.get(key), str) and r[key]
            and isinstance(r.get("label") or r.get("name"), str)}


def calendar(now, list_colors=None, pickers=None, *, day_count=7, archived=None):
    today = now.date()
    last_day = today + timedelta(days=day_count-1)
    start, end = midnight(today), midnight(last_day + DAY)
    project_list = read_cli("project", "list")
    colors = {p['id']:p['color'] for p in project_list if re.fullmatch(r'#[0-9a-fA-F]{6}', p.get('color') or '')}
    # TickTick includes closed lists even in the current project directory.
    closed = {p["id"]: p["name"] for p in project_list if p.get("closed")}
    project_list = [p for p in project_list if p["id"] not in closed]
    if archived is not None:
        archived.update(closed)
    if pickers is not None:
        pickers["archivedProjects"] = closed
    if list_colors is not None:
        list_colors.update(colors)
    projects = {p["id"]: p["name"] for p in project_list}
    def project_data(pid):
        return read_cli("project", "data", pid)

    regular = [pid for pid in projects if not re.fullmatch(r"inbox\d+", pid)]
    with ThreadPoolExecutor(max_workers=5) as pool:
        inbox_result = pool.submit(read_inbox, projects)
        if pickers is not None:
            folders = pool.submit(optional_catalogue, "project", "group", "list")
            tags = pool.submit(optional_catalogue, "tag", "list")
        data = dict(zip(regular, pool.map(project_data, regular)))
        try:
            inbox, result = inbox_result.result()
        except (OSError, ValueError, subprocess.SubprocessError):
            inbox, result = None, None
        if inbox:
            projects.setdefault(inbox, "Inbox")
            if result is not None:
                data[inbox] = result
        if pickers is not None:
            pickers["inbox"] = inbox
            pickers["inboxComplete"] = result is not None
            def ordered(rows):
                return sorted((r for r in (rows or []) if isinstance(r, dict)), key=lambda r: r.get("sortOrder") or 0)
            def view_modes(rows):
                modes = {"list": "list", "kanban": "board", "timeline": "timeline"}
                return {r["id"]: modes[r["viewMode"]] for r in rows if r.get("id") and r.get("viewMode") in modes}
            groups = [g for g in ordered(folders.result()) if isinstance(g.get("id"), str) and g["id"]]
            pickers["sections"] = {pid: catalogue_labels(ordered(row.get("columns")), "id") for pid, row in data.items()}
            pickers["listViews"] = view_modes(project_list)
            pickers["folderViews"] = view_modes(groups)
            pickers["projectOrder"] = [p["id"] for p in ordered(project_list)]
            pickers["folderOrder"] = [g["id"] for g in groups]
            pickers["projectFolders"] = {p["id"]: p["groupId"] for p in project_list if p.get("groupId")}
            pickers["folders"] = catalogue_labels(groups, "id")
            pickers["tags"] = catalogue_labels(tags.result(), "name")
    dated = read_cli("task", "filter", "--start-date", (today-DAY).isoformat(),
                     "--end-date", (last_day+2*DAY).isoformat(), "--status", "0,2")
    # The date index can return open rows from lists omitted above.
    dated = [row for row in dated if row.get("projectId") not in closed or row.get("status") == 2]
    tasks = current_task_rows({pid: result["tasks"] for pid, result in data.items()}, dated)
    for task in tasks.values():
        task["listColor"] = colors.get(task["projectId"], "")
    events = [event for task in tasks.values() for event in occurrences(task, start, end)]
    events.sort(key=lambda event: (event[0], event[1], event[2]["title"]))

    return projects, tasks, events, last_day


def college_zones(day, timed, projects):
    # A journey separates visits, including a transfer between two campuses.
    begin, finish = midnight(day), midnight(day) + DAY
    trips = sorted((s,e) for s,e,t in timed if e>s and "Routine" in projects.get(t["projectId"], "")
                  and t["title"].strip().casefold() in ("дорога", "driveway", "commute"))
    lessons = sorted(((s,e,t) for s,e,t in timed if t["projectId"]==study.COLLEGE and e>s),
                     key=lambda event:(event[0],event[1]))
    groups = []
    for s,e,t in lessons:
        if not groups or any(groups[-1][1] <= a and b <= s for a,b in trips):
            groups.append([s,e,[]])
        groups[-1][1] = max(groups[-1][1],e)
        groups[-1][2].append((t["id"], str(int(s.timestamp()))))
    return [(max(begin, first), min(finish, last), members) for first, last, members in groups]


def day_data(now, day, projects, events):
    begin = midnight(day)
    finish = begin + DAY
    left = max(begin + timedelta(hours=8), now)
    day_events = [(s, e, t) for s, e, t in events
                  if s < finish and (e > begin or s >= begin)]
    timed = [(s,e,t) for s,e,t in day_events if not t.get("isAllDay")]
    occupied = [(s,e) for s,e,t in timed if e > s]
    occupied.extend((s,e) for s,e,_ in college_zones(day,timed,projects))
    gaps = list(free_intervals(left, finish, occupied))
    return finish, left, day_events, timed, gaps


def week_grid(first, now, projects, events, colors, day_count=7):
    days = []
    for offset in range(day_count):
        day = first + DAY * offset
        begin = midnight(day)
        finish, _, rows, timed, gaps = day_data(now, day, projects, events)
        entries = []
        for start, end, row in rows:
            entries.append(dict(id=row["id"], at=str(int(start.timestamp())),
                                allDay=bool(row.get("isAllDay")),
                                start=(max(begin, start)-begin).total_seconds()/60,
                                end=(min(finish, max(start, end))-begin).total_seconds()/60))
        zones = [dict(label="College", pid=study.COLLEGE, start=(s-begin).total_seconds()/60,
                      end=(e-begin).total_seconds()/60, members=members)
                 for s,e,members in college_zones(day,timed,projects)]
        days.append(dict(date=day.isoformat(), entries=entries, zones=zones,
                         gaps=[[int((s-begin).total_seconds()/60), int((e-begin).total_seconds()/60)]
                               for s,e in gaps]))
    return dict(days=days, colors=colors, projects=projects, updated=now.isoformat())


def calendar_catalogue(tasks, projects, events, model, archived):
    records = catalogue(tasks, {**archived, **projects}, events, model)
    for record in records.values():
        if record.get("pid") in archived:
            record["historyOnly"] = True
    return records


def read_week(start, day_count=7):
    first = datetime.strptime(start, "%Y-%m-%d").date()
    colors, archived = {}, {}
    projects, tasks, events, _ = calendar(midnight(first), colors, day_count=day_count, archived=archived)
    week = week_grid(first, datetime.now(MOSCOW), projects, events, colors, day_count)
    scheduled = {row["id"]: row for _,_,row in events}
    week["tasks"] = calendar_catalogue(scheduled, projects, events, {"sections": {}}, archived)
    return week


def snapshot_rows(model):
    for task in model['tasks'].values():
        if 'allDay' not in task or not task.get('start'):
            continue
        if 'ticktickSnapshot' in task:
            yield task['ticktickSnapshot']
            continue
        yield dict(id=task['id'], projectId=task['pid'], title=task['title'],
                   startDate=task['start'], dueDate=task.get('end'), isAllDay=task['allDay'],
                   status=task.get('status'), **task.get('recurrence', {}))


def forecast_occurrences(row, start, end):
    # Completion-based series have no definite next date until the task is done.
    # College repeats alone cannot establish the schedule of a later week.
    if row['projectId'] == study.COLLEGE or str(row.get('repeatFrom')) == '1':
        row = {**row, 'repeatFlag': None}
    yield from occurrences(row, start, end)


def from_snapshot(start, sleep_only=False, day_count=7):
    model = json.loads(study.MODEL.read_text())
    first = datetime.strptime(start, "%Y-%m-%d").date()
    rows = list(snapshot_rows(model))
    now = datetime.now(MOSCOW)
    if sleep_only:
        def saved(*args):
            return {'tasks': rows} if args[:2] == ('project', 'data') else []
        return sleep_log.sleep_week(first, now, saved, forecast_occurrences)
    saved_week = model['week']
    saved_days = {d['date']: d for d in saved_week['days']}
    events = [event for row in rows for event in forecast_occurrences(row, midnight(first), midnight(first+day_count*DAY))]
    events.sort(key=lambda e: (e[0], e[1], e[2]['title']))
    week = week_grid(first, now, saved_week['projects'], events, saved_week['colors'], day_count)
    for i, d in enumerate(week['days']):
        if d['date'] in saved_days:
            week['days'][i] = saved_days[d['date']]
        else:
            d.update(forecast=True, gaps=[])
    week['updated'] = model['updated']
    # Resolve each visible ID against the same snapshot used for its dates. A
    # newly split branch may not exist in the renderer's previous catalogue.
    ids = {e["id"] for d in week["days"] for e in d["entries"]}
    tasks = {rid: {**model["tasks"][rid], "occurrences": dict(model["tasks"][rid].get("occurrences", {}))}
             for rid in ids}
    for at, _, row in events:
        if row["id"] in tasks:
            tasks[row["id"]]["occurrences"][str(int(at.timestamp()))] = schedule(row, at)
    return {**week, "tasks": tasks}


def historical_preview(start, day_count=7):
    from dashboard.calendar_history import desktop_rows, completed_rows

    model = json.loads(study.MODEL.read_text())
    first = datetime.strptime(start, "%Y-%m-%d").date()
    begin, end = midnight(first), midnight(first+day_count*DAY)
    source = model["week"]
    projects, colors = source["projects"], source["colors"]
    archived = model.get("calendarPickers", {}).get("archivedProjects", {})
    known_projects = {**archived, **projects}
    cache = local_path("paths.completedCache", "JERY/dashboard/.local/completed-history.json")
    events, verified, records = {}, set(), {}
    # Reconstruct only explicitly dated rows. Today's recurrence rule does not
    # prove that a historic occurrence was still scheduled on the same day.
    for rows, confirmed in ((completed_rows(known_projects, cache), False),
                            (desktop_rows(known_projects, begin, end), False),
                            (snapshot_rows(model), True)):
        for row in rows:
            if row.get("projectId") in archived and row.get("status") != 2:
                continue
            try:
                for left, right, _ in occurrences({**row, "repeatFlag": None}, begin, end):
                    key = (row["id"], str(int(left.timestamp())))
                    events[key] = (left, right, row)
                    if confirmed:
                        records[row["id"]] = model["tasks"][row["id"]]
                        verified.add(key)
                    else:
                        records[row["id"]] = dict(id=row["id"], pid=row["projectId"], title=row["title"],
                            start=row.get("startDate") or row.get("dueDate"), end=row.get("dueDate"),
                            status=row["status"], priority=row.get("priority") or 0, body=row.get("content") or "",
                            project=known_projects.get(row["projectId"], "Inbox"), historyOnly=True,
                            schedule=schedule(row), allDay=bool(row.get("isAllDay")), occurrences={})
            except (TypeError, ValueError, KeyError):
                continue
    ordered = sorted(events.values(), key=lambda event:(event[0], event[1], event[2]["title"]))
    week = week_grid(first, datetime.now(MOSCOW), projects, ordered, colors, day_count)
    for day in week["days"]:
        day.update(historyPreview=True, gaps=[])
        for entry in day["entries"]:
            key = entry["id"], entry["at"]
            if key not in verified:
                entry["historyOnly"] = True
                entry["completed"] = events[key][2].get("status") == 2
    return {**week, "tasks": records}


def cached_periods(path, today):
    """Only reuse confirmed historical ranges from this local day."""
    try:
        saved = json.loads(path.read_text())
    except (OSError, ValueError):
        return {}
    if (not isinstance(saved, dict) or saved.get("schema") != 2 or saved.get("day") != today.isoformat()
            or not isinstance(saved.get("periods"), dict)):
        return {}
    return {key: rows for key, rows in saved["periods"].items()
            if isinstance(rows, list) and all(isinstance(row, dict) and row.get("id")
                and row.get("title") and row.get("projectId") for row in rows)}


def completed_period(ids, start, end, cached):
    """A missing historical recheck must not discard a live calendar snapshot."""
    try:
        rows = read_cli("task", "completed", "--projects", ids, "--start-date", start, "--end-date", end)
    except (subprocess.SubprocessError, json.JSONDecodeError) as error:
        if cached is None or rejected_request(error):
            raise
        return cached, True
    return rows, False


def report(now):
    today = now.date()
    list_colors = {}
    pickers = {}
    projects, tasks, events, last_day = calendar(now, list_colors, pickers)
    archived = pickers.get("archivedProjects", {})
    known_projects = {**archived, **projects}
    summaries, agenda = [], []
    gaps_by_day = {}
    dates_by_subject = {}
    day = today
    while day <= last_day:
        finish, left, day_events, timed, gaps = day_data(now, day, projects, events)
        gaps_by_day[day] = gaps
        total = sum((e-s for s,e in gaps), timedelta())
        def interval(gap):
            s, e = gap
            return f"{stamp(s)}–{'24:00' if e == finish else stamp(e)}"
        biggest = interval(max(gaps, key=lambda pair: pair[1]-pair[0])) if gaps else "—"
        available = int(total.total_seconds() // 60)
        limit = max(1, int((finish - left).total_seconds() // 60))
        pct = round(100 * available / limit)
        meter = (f'<progress value="{available}" max="{limit}" '
                 f'aria-label="{pct}% free">{pct}%</progress>')
        summaries.append(f"| {day_label(day)} | {duration(total)} {meter} | {biggest} |")
        appointments = [(s,e,t) for s,e,t in timed if (e > now or s >= now)
                        and "Routine" not in projects.get(t["projectId"], "")]
        dates_only = [task_link(t,s) for s,e,t in day_events if t.get("isAllDay") and t.get("status") == 0]
        if day == today:
            first = appointments[0] if appointments else None
            soon = task_link(first[2],first[0]) if first else "No more timed tasks today."
            next_gap = interval(gaps[0]) if gaps else "none"
            event_label = "On the calendar now" if first and first[0] <= now < first[1] else "Next task"
            today_line = f"**{day_label(day)} · {duration(total)} free**  \nNext free slot **{next_gap}**  \n{event_label} **{soon}**"
        lines = [f"> [!calendar] {day_label(day)}"]
        for s,e,t in appointments:
            lines.append(f"> {task_link(t,s)}")
        if dates_only:
            lines.extend([">", "> " + "\n> ".join(dict.fromkeys(dates_only))])
        lines.extend([">", "> **Free slots** · " + (" · ".join(map(interval,gaps)) or "none")])
        agenda.append("\n".join(lines))
        day += DAY

    since = midnight(today-29*DAY)
    activity = []

    def activity_row(label, dates, measure):
        counts = Counter(d for d in dates if since.date() <= d <= today)
        marks = []
        for offset in range(30):
            day = since.date() + offset * DAY
            count = counts[day]
            marks.append(f'<i class="activity-cell level-{min(count, 3)}" '
                         f'aria-hidden="true"></i>')
        recent = f"Last entry {max(counts):%d.%m}" if counts else "No entries in the past 30 days"
        return (f'<div class="activity-row"><span>{label}<small>{recent}</small></span>'
                f'<strong>{measure(counts)}</strong><div class="activity-strip" '
                f'aria-hidden="true">{"".join(marks)}</div></div>')

    stages = ROOT.parent / "Learning" / "DevOps"
    history_rows = {"DevOps": [], "Sport": [], "English": [], "Islam": []}
    created = []
    for note in stages.glob("*/stage-*.md"):
        header = note.read_text().split("---", 2)
        if len(header) == 3:
            match = re.search(r"^created:\s*(\d{4}-\d{2}-\d{2})\s*$", header[1], re.M)
            if match:
                created.append(datetime.fromisoformat(match[1]).date())
                history_rows["DevOps"].append(dict(date=match[1],title=note.stem,path=str(note.relative_to(ROOT.parent))))
    activity.append(activity_row("DevOps · new notes", created, lambda c: sum(c.values())))
    year_start=today-364*DAY
    subjects=[
        ("Sport", "Workouts", lambda t: t.startswith(("Gym:", "Зал:"))),
        ("English", "English study days", lambda t: True),
        ("Islam", "Tajweed lessons", lambda t: t.lower().startswith(("tajweed lesson","урок таджвида")))
    ]
    project_ids={name:setting("ticktick.lists."+{"Sport":"sport","English":"english","Islam":"arabic"}[name]) or next((pid for pid,title in known_projects.items() if name in title),None) for name,_,_ in subjects}
    ledger_start=datetime.fromisoformat(setting("study.ledgerStart",year_start.isoformat())).date()
    until=now+timedelta(minutes=1)
    cursor=midnight(min(year_start,ledger_start))
    completed={pid:{} for pid in project_ids.values()}
    def utc(dt):
        return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    # Completed periods before today change rarely. A manual sync rechecks them.
    cache_path = local_path("paths.completedCache", "JERY/dashboard/.local/completed-history.json")
    periods = cached_periods(cache_path, today)
    used_cache_on_error = False
    refreshed_history = False
    while cursor<until:
        stop=min(cursor+28*DAY,until)
        ids=",".join(pid for pid in project_ids.values() if pid) if stop>midnight(year_start) else project_ids["Islam"]
        if not ids:
            cursor=stop
            continue
        key = "|".join((ids, utc(cursor), utc(stop)))
        past = stop <= midnight(today)
        if past and key in periods and ORIGIN in ("auto","calendar"):
            rows = periods[key]
        else:
            rows, fallback = completed_period(ids, utc(cursor), utc(stop), periods.get(key) if past else None)
            used_cache_on_error |= fallback
            if past and not fallback:
                fields = ("projectId","id","completedTime","startDate","dueDate","isAllDay","title","content")
                periods[key] = [{k: r[k] for k in fields if k in r} for r in rows]
                refreshed_history = True
        for row in rows:
            if row.get("projectId") in completed:
                completed[row["projectId"]][(row["id"],row.get("completedTime"))]=row
        cursor=stop
    if refreshed_history:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        write_snapshot(cache_path, json.dumps({"day": today.isoformat(), "schema":2, "periods": periods}, ensure_ascii=False))
    for name,label,match in subjects:
        pid=project_ids[name]
        done=completed[pid].values()
        for t in done:
            if match(t["title"]) and (v:=t.get("startDate") or t.get("completedTime")):
                dt=local(v)
                if year_start<=dt.date()<=today:
                    row=dict(date=dt.date().isoformat(),title=t["title"],id=t["id"],pid=pid,
                        project=known_projects[pid],schedule=dt.strftime("%d.%m · %H:%M"),status=2,body=t.get("content") or "")
                    if name=="English" and not t.get("isAllDay") and t.get("startDate") and t.get("dueDate"):
                        end=local(t["dueDate"])
                        if end>dt:
                            row.update(start=int(dt.timestamp()*1000),end=int(end.timestamp()*1000))
                    history_rows[name].append(row)
        dated = [local(t.get("startDate") or t["completedTime"]).date() for t in done
                 if match(t["title"]) and (t.get("startDate") or t.get("completedTime"))]
        if name == "Islam":
            lessons_done = sum(1 for t in done if match(t["title"]) and t.get("completedTime") and local(t["completedTime"]).date()>=ledger_start and (t.get("startDate") or t.get("completedTime")))
        dated = [d for d in dated if since.date() <= d <= today]
        dates_by_subject[name] = dated
        activity.append(activity_row(label, dated, len if name == "English" else lambda c: sum(c.values())))
    model = study.build(now, projects, tasks, events, lessons_done, read_cli)
    model["activity"] = dict(start=year_start.isoformat(), end=today.isoformat(), rows=history_rows)
    worship=[]
    homework=[]
    for t in completed[project_ids["Islam"]].values():
        title=t["title"].strip()
        if re.fullmatch(r"(?:фаджр|зухр|аср|магриб|иша|fajr|dhuhr|asr|maghrib|isha)(?: намаз)?",title,re.I):
            target=worship
        elif re.search(r"homework|^таджвид:|домашн|алфавит|alphabet|огласовк|арабск|слова из видео",title,re.I):
            target=homework
        else:
            continue
        dt=local(t.get("startDate") or t["completedTime"])
        target.append(dict(date=dt.date().isoformat(),id=t["id"],pid=t["projectId"],title=title,
                           schedule=dt.strftime("%d.%m · %H:%M"),status=2,project=known_projects[t["projectId"]]))
    def english_lesson(title):
        return (any(re.search(pattern,title,re.I) for pattern in study.ENGLISH_PATTERNS.values())
                or re.search(r"^(?:English$|Английский язык$|Lesson: English|English[ |]+Homework|Выучить (?:новые )?слова|Письмо с |Review the week|Повторить слова|Разобрать разговорную)",title,re.I))
    if used_cache_on_error:
        model["activity"]["cachedHistory"] = True
        print("Past activity uses previously confirmed intervals from today.", file=sys.stderr)
    model["goalHistory"]=dict(worship=worship,homework=homework,
        englishLessons=[r for r in history_rows["English"] if english_lesson(r["title"])])
    model["collegeSchedule"] = college_schedule.saved()
    model["tasks"] = calendar_catalogue(tasks, projects, events, model, archived)
    model["calendarSchema"] = 1
    model["calendarPickers"] = pickers
    model.update(read_calendar_extras(pickers.get("inbox"), cache_dir=ROOT / "dashboard/.local/calendar-extras"))
    model["week"] = week_grid(today, now, projects, events, list_colors)
    model["planner"]=dict(candidates=calendar_plan.candidates(tasks,projects),
        windows={d["date"]:calendar_plan.windows(datetime.fromisoformat(d["date"]).date(),now,projects,events,day_data)
                 for d in model["week"]["days"]})
    model["sleepWeek"]=sleep_log.sleep_week(today,now,read_cli,occurrences)
    color_lists = {'DevOps':setting('ticktick.lists.tech'), 'SQL':setting('ticktick.lists.school21'),
                   'Колледж':study.COLLEGE, 'Английский':setting('ticktick.lists.english'), 'Арабский':setting('ticktick.lists.arabic')}
    model['colors'] = {area:list_colors[pid] for area,pid in color_lists.items() if pid in list_colors}
    widgets = widget_sections(now, projects, tasks, events, gaps_by_day, dates_by_subject, lessons_done, model)
    blocks = [f"## {heading}\n\n{body}\n" for heading, body in widgets.items()]
    model["windows"] = [[s.isoformat(), e.isoformat()] for gaps in gaps_by_day.values() for s,e in gaps]
    return model, "\n".join(["# TickTick calendar", "", *blocks, "", "## Now", "",
        "> [!info] Today in TickTick",
        *(f"> {s}" for s in today_line.splitlines()), "",
        "## Activity in the past 30 days", "", f"**{since:%d.%m} — {today:%d.%m}** · One cell per day. Colored cells indicate recorded activity.",
        "", '<div class="dashboard-activity">' + "".join(activity) + "</div>", "",
        "DevOps activity uses the creation dates of stage notes. Other tracks use TickTick records.",
        "", "## Free time", "",
        "| Day | Total free time | Longest slot |", "|---|---:|---|", *summaries, "",
        "Slots cover 08:00 to midnight, starting at the snapshot time today. They exclude sleep, travel, meals, scheduled tasks and breaks between classes. Unscheduled tasks and commitments outside TickTick can take up some of the remaining time.", "",
        "## Daily tasks", "", "\n\n".join(agenda), ""])


def write_snapshot(path, content):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as out:
        out.write(content)
    os.replace(out.name, path)


# Generated Balance contains no nested sections. Restrict replacement to the
# Overview heading so a local refresh preserves every other byte of the snapshot.
OVERVIEW = re.compile(r"^## Overview\r?\n.*?(?=^## |\Z)", re.M | re.S)
BALANCE = re.compile(r'<section class="dash-card shade-finance"><h3>Balance</h3>(?:(?!</?section\b).)*</section>', re.S)


def write_dashboard(today, content=None):
    """Update an existing Balance, or publish a complete snapshot with the latest balance."""
    snapshot = ROOT / "dashboard-week.md"
    registry = ROOT.parent / "Me/subscriptions.md"
    local = ROOT / "dashboard/.local"
    local.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (local / "dashboard-week.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        local_only = content is None
        if local_only:
            if not snapshot.is_file() or not registry.is_file():
                return False
            content = snapshot.read_bytes().decode("utf-8")
        overview = OVERVIEW.search(content)
        balance = BALANCE.search(content, *overview.span()) if overview else None
        if balance and registry.is_file():
            updated = finance_card(registry.read_text(encoding="utf-8"), today)
            if local_only and updated == balance[0]:
                return False
            content = content[:balance.start()] + updated + content[balance.end():]
        elif local_only:
            return False
        write_snapshot(snapshot, content)
        return True


def run():
    if sys.argv[1:] == ["finance"]:
        print(json.dumps({"updated": write_dashboard(datetime.now(MOSCOW).date())}))
    elif len(sys.argv)==3 and sys.argv[1]=="plan-book":
        try: result=calendar_plan.book(json.loads(sys.argv[2]),calendar,day_data,read_cli,MOSCOW)
        except (ValueError,KeyError,subprocess.SubprocessError,OSError) as exc:
            sys.exit(str(exc) if isinstance(exc,ValueError) else "TickTick did not confirm the time. Refresh the calendar.")
        print(json.dumps(result,ensure_ascii=False))
    elif len(sys.argv)==3 and sys.argv[1]=="lesson-complete":
        from dashboard.calendar_edit import complete_lesson
        try:
            result = complete_lesson(json.loads(sys.argv[2]), read_cli, CLI, MOSCOW)
        except (ValueError, KeyError, subprocess.SubprocessError, OSError) as exc:
            sys.exit(str(exc) if isinstance(exc, ValueError) else "TickTick did not confirm completion. You can retry.")
        print(json.dumps(result, ensure_ascii=False))
    elif len(sys.argv)==3 and sys.argv[1]=="calendar-board":
        from dashboard.calendar_board import board_action
        try:
            result = board_action(json.loads(sys.argv[2]), read_cli)
        except (ValueError, KeyError, subprocess.SubprocessError, OSError) as exc:
            sys.exit(str(exc) if isinstance(exc, ValueError) else "TickTick could not confirm the board change. Retry to check its status.")
        print(json.dumps(result, ensure_ascii=False))
    elif len(sys.argv)==4 and sys.argv[1]=="calendar-edit":
        from dashboard.calendar_edit import calendar_edit
        try:
            result=calendar_edit(sys.argv[2],json.loads(sys.argv[3]),read_cli,CLI,MOSCOW)
        except (ValueError,KeyError,subprocess.SubprocessError,OSError) as exc:
            sys.exit(str(exc) if isinstance(exc,ValueError) else "TickTick did not confirm the action. Refresh the calendar.")
        print(json.dumps(result,ensure_ascii=False))
    elif sys.argv[1:]==["plan-today"]:
        now=datetime.now(MOSCOW)
        today=now.date()
        projects,tasks,events,_=calendar(midnight(today))
        rows=day_data(now,today,projects,events)[2]
        entries=[dict(id=t["id"],at=str(int(start.timestamp()))) for start,_,t in rows if t.get("isAllDay")]
        print(json.dumps(dict(date=today.isoformat(),entries=entries,
            windows=calendar_plan.windows(today,now,projects,events,day_data),
            candidates=calendar_plan.candidates(tasks,projects)),ensure_ascii=False))
    elif len(sys.argv)==3 and sys.argv[1]=="sleep-week":
        first=datetime.strptime(sys.argv[2],"%Y-%m-%d").date()
        print(json.dumps(sleep_log.sleep_week(first,datetime.now(MOSCOW),read_cli,occurrences),ensure_ascii=False))
    elif len(sys.argv)==3 and sys.argv[1]=="snapshot-sleep":
        print(json.dumps(from_snapshot(sys.argv[2], sleep_only=True), ensure_ascii=False))
    elif len(sys.argv) in (3, 4) and sys.argv[1] in ("week", "snapshot-week", "history-preview"):
        day_count = int(sys.argv[3]) if len(sys.argv)==4 else 7
        if not 1 <= day_count <= 14:
            sys.exit("Calendar range must be between 1 and 14 days.")
        reader = {"week": read_week, "snapshot-week": from_snapshot, "history-preview": historical_preview}[sys.argv[1]]
        print(json.dumps(reader(sys.argv[2], day_count=day_count), ensure_ascii=False))
    elif len(sys.argv)>1:
        from dashboard.actions import action
        try:
            result = action(sys.argv[1:], calendar, day_data, read_cli, MOSCOW)
        except (ValueError, OSError, subprocess.SubprocessError) as error:
            message = str(error) if isinstance(error, ValueError) else "TickTick did not confirm the request. Refresh the data before retrying."
            sys.exit(message)
        print(json.dumps(result, ensure_ascii=False))
    else:
        started = datetime.now(MOSCOW)
        now = started.replace(second=0, microsecond=0)
        write_dashboard(now.date())
        model, content = report(now)
        # Multiple syncs can finish inside the same calendar minute.
        model["updated"] = model["week"]["updated"] = started.isoformat()
        write_snapshot(study.MODEL, json.dumps(model, ensure_ascii=False, indent=2))
        write_dashboard(datetime.now(MOSCOW).date(), content)
        print("Dashboard refreshed.")

ORIGIN = os.environ.get("JERY_SYNC_ORIGIN", "external")
if __name__ == "__main__":
    op = sys.argv[1] if len(sys.argv) > 1 else "refresh"
    labels = {"lesson-complete": "Finish lesson", "refresh": "Refresh dashboard", "week": "Calendar", "sleep-week": "Sleep data",
              "calendar-board": "Update board", "plan-today": "Find tasks", "plan-book": "Schedule task",
              "calendar-edit": "Calendar · " + {"inspect":"read", "create":"create",
                  "move":"move task", "series-edit":"edit occurrences", "update":"update", "delete":"delete", "unschedule":"unschedule"}.get(
                      sys.argv[2] if len(sys.argv)>2 else "", "update"),
              "book":"Move task", "slots":"Free time", "remind":"Reminder"}
    if op == "sync-history":
        print(json.dumps(sync_history.recent(max(1, min(100000, int(sys.argv[2]))))))
    elif op == "sync-join":
        print(sync_history.record("TickTick", "manual", "Refresh dashboard", "running",
                                  "Joined the current sync"))
    elif op == "sync-finish":
        ok = sys.argv[3] == "ok"
        sync_history.finish(int(sys.argv[2]), "ok" if ok else "error",
                            "Shared request completed" if ok else "Data unconfirmed")
        print("true")
    elif op in labels:
        with sync_history.attempt("TickTick", ORIGIN, labels[op]):
            run()
    else:
        run()
