"""Task links and their display metadata for the dashboard and the local desk."""
import sqlite3
from collections import defaultdict
from contextlib import closing
from pathlib import Path
from datetime import datetime, timedelta
from html import escape
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

from .calendar_edit import version
from .calendar_checklist import visual_items

from .local_settings import VAULT, ZONE
PRIORITIES = {1: 'Low priority', 3: 'Medium priority', 5: 'High priority'}


def moment(value):
    if not value:
        return None
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    return value.astimezone(ZONE)


def schedule(row, at=None):
    start = moment(row.get('startDate') or row.get('dueDate'))
    if not start:
        return 'No date'
    end = moment(row.get('dueDate')) or start
    if at:
        at = moment(at)
        end = at + max(end - start, timedelta())
        start = at
    if row.get('isAllDay'):
        return f'{start:%d.%m} · All day'
    label = f'{start:%d.%m} · {start:%H:%M}'
    if end > start:
        label += end.strftime('–%H:%M' if end.date() == start.date() else ' — %d.%m · %H:%M')
    return label


def task(row, at=None, context=''):
    args = {'vault': VAULT.name, 'jeryTask': row['id']}
    if at:
        args['at'] = int(moment(at).timestamp())
    priority = PRIORITIES.get(row.get('priority'))
    parts = [schedule(row, at), priority, context]
    detail = ' · '.join(escape(p) for p in parts if p)
    url = escape('obsidian://jery-dashboard?' + urlencode(args), quote=True)
    color = row.get('listColor')
    style = f' style="--task-border:{escape(color, quote=True)}"' if color else ''
    return (f'<a class="jd-task-row pr-{row.get("priority") or 0}" href="{url}"{style}>'
            f'<span class="jd-task-title">{escape(row["title"])}</span>'
            f'<small class="jd-task-meta">{detail}</small></a>')


def mark_desktop_list_differences(index, projects):
    """Desktop membership is diagnostic only. Server membership drives writes and zones."""
    database = (Path.home() / "Library/Group Containers/75TY9UT8AY.com.TickTick.task.mac"
                / "OSXCoreDataObjC.storedata")
    if not index or not database.is_file():
        return
    ids = list(index)
    try:
        with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=0.15)) as db:
            for pos in range(0, len(ids), 400):
                group = ids[pos:pos+400]
                marks = ",".join("?" for _ in group)
                rows = db.execute(f"""SELECT ZENTITYID, MIN(ZPROJECTID) FROM ZTTTASK
                    WHERE ZENTITYID IN ({marks}) AND ZDELETIONSTATUS=0 AND ZSTATUS=0
                    GROUP BY ZENTITYID HAVING COUNT(DISTINCT ZPROJECTID)=1""", group)
                for task_id, pid in rows:
                    task = index[task_id]
                    if task.get("status") == 0 and pid in projects and pid != task["pid"]:
                        task["desktopPid"] = pid
    except (OSError, sqlite3.Error):
        # Other platforms, a locked database, or an updated desktop schema.
        return


def calendar_record(row, projects, children=()):
    items = visual_items(row.get("items") or [])
    record = dict(id=row['id'], pid=row['projectId'], title=row['title'], listColor=row.get('listColor', ''),
            project=projects.get(row['projectId'], 'Inbox'), schedule=schedule(row),
            start=row.get('startDate') or row.get('dueDate'),end=row.get('dueDate'),parent=row.get('parentId'),
            priority=row.get('priority') or 0, priorityLabel=PRIORITIES.get(row.get('priority'), ''),
            status=row.get('status', 0), body=row.get('content') or row.get('desc') or '',
            items=[{'title': item['title'], 'done': item.get('status') in (1, 2)} for item in items],
            editBody=(row.get('desc') if row.get('kind')=='CHECKLIST' else row.get('content')) or '',
            reminders=row.get('reminders') or [],repeatFlag=row.get('repeatFlag') or '',kind=row.get('kind'),
            children=len(set(children).union(row.get('childIds') or [])),version=version(row), modifiedTime=row.get("modifiedTime"),
            # Keep the confirmed API record as well as the fields formatted for the UI.
            # In particular, checklist IDs, time zones, and exception dates must round-trip.
            ticktickSnapshot={key: value for key, value in row.items() if key != 'listColor'},
            occurrences={})
    if items or row.get("kind") == "CHECKLIST":
        record["checklist"] = items
    if row.get('startDate') or row.get('dueDate'):
        record['allDay'] = bool(row.get('isAllDay'))
        if row.get('repeatFlag'):
            record['recurrence'] = {k: row[k] for k in
                ('repeatFlag', 'repeatFrom', 'timeZone', 'exDate', 'exDates') if row.get(k) is not None}
    return record


def catalogue(tasks, projects, events, model):
    index = {}
    children = defaultdict(set)
    for row in tasks.values():
        if row.get("parentId"):
            children[row["parentId"]].add(row["id"])
    for row in tasks.values():
        index[row['id']] = calendar_record(row, projects, children[row['id']])
    for start, _, row in events:
        index[row['id']]['occurrences'][str(int(start.timestamp()))] = schedule(row, start)
    for group in model['sections'].values():
        for obj in group:
            ref = obj.get('tick')
            if ref:
                if ref['id'] not in index:
                    row = dict(startDate=ref['start'], dueDate=ref['end'], isAllDay=ref['allDay'])
                    index[ref['id']] = dict(id=ref['id'], pid=ref['pid'], title=obj['title'],
                        schedule=schedule(row), priority=0, priorityLabel='', occurrences={})
                index[ref['id']]['card'] = obj['key']
            for event in obj.get('appointments', []):
                record = index.get(event['path'].rsplit('/', 1)[-1])
                if record and 'related' not in record:
                    record['related'] = obj['key']
    mark_desktop_list_differences(index, projects)
    return index
