"""Build the weekly sleep log from dated Routine tasks in Moscow time."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, time, timedelta, timezone

from .local_settings import setting

ROUTINE = setting("ticktick.lists.routine")
DAY = timedelta(days=1)


def combined(intervals):
    result = []
    for start, end in sorted(intervals):
        if result and start <= result[-1][1]:
            result[-1] = (result[-1][0], max(result[-1][1], end))
        else:
            result.append((start, end))
    return result


def summarize(raw):
    intervals = combined(raw)
    total = sum(round((b-a).total_seconds()/60) for a,b in intervals)
    # Treat nearby segments of a split night as one night, excluding awake time.
    clusters = []
    for a,b in intervals:
        if not clusters or a-clusters[-1][-1][1] > timedelta(hours=1):
            clusters.append([])
        clusters[-1].append((a,b))
    nights = [c for c in clusters if c[0][0].hour < 12 or c[0][0].hour >= 18]
    night = max(nights,key=lambda c:sum((b-a).total_seconds() for a,b in c),default=[])
    return dict(total=total, bed=night[0][0].strftime("%H:%M") if night else None,
                wake=night[-1][1].strftime("%H:%M") if night else None,
                spans=[[a.isoformat(),b.isoformat()] for a,b in intervals])


def sleep_week(date, now, read, occurrences):
    monday=date-timedelta(days=date.weekday())
    start=datetime.combine(monday,time.min,now.tzinfo)
    end=start+7*DAY
    def utc(d):return d.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    bounds=["--projects",ROUTINE,"--start-date",utc(start-DAY),"--end-date",utc(end)]
    queries=[("task","filter",*bounds,"--status","0,2"),("project","data",ROUTINE)]
    if start<=now:queries.append(("task","completed",*bounds))
    if not ROUTINE:
        queries=[]
    with ThreadPoolExecutor(max_workers=max(1,len(queries))) as pool:
        filtered,project,*history=list(pool.map(lambda args:read(*args),queries)) if queries else [[],{}]
    days=[{"date":(start+i*DAY).date().isoformat(),"done":[],"plan":[]} for i in range(7)]
    for row in [*project.get("tasks",[]),*filtered,*(history[0] if history else [])]:
        if (row.get("projectId")!=ROUTINE or row.get("title","").strip().casefold() not in ("сон","sleep")
                or row.get("status") not in (0,2) or row.get("isAllDay") or not row.get("dueDate")):continue
        done=row["status"]==2
        for a,b,_ in occurrences(row,start-DAY,end+DAY):
            idx=(b.date()-monday).days
            if b>a and 0<=idx<7:
                days[idx]["done" if done else "plan"].append((a,b))
    for d in days:
        for field in ("done","plan"):d[field]=summarize(d[field])
    return dict(monday=monday.isoformat(),days=days)
