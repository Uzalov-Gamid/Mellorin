"""Planning metadata, free windows and explicit scheduling for the calendar desk."""
from datetime import datetime, timedelta
from math import ceil
import fcntl
import re

from .calendar_edit import STORE, version

from .local_settings import setting

TECH = setting("ticktick.lists.tech")
ENGLISH = setting("ticktick.lists.english")
DO6 = set(setting("ticktick.routeParentIds", []))
READING = "прочитать текст и пересказать его"
SQL = "позаниматься sql"


def is_focus(t):
    return t["projectId"] == TECH and t["title"].strip().casefold() in {"заняться devops", "learn devops"}


def windows(day, now, projects, events, day_data):
    _, _, _, timed, gaps = day_data(now, day, projects, events)
    midnight = datetime.combine(day,datetime.min.time(),now.tzinfo)
    def minute(dt):
        return (dt-midnight).total_seconds()/60
    def major(event):
        a,b,t = event
        return b-a >= timedelta(minutes=45) and not any(
            name in projects.get(t["projectId"],"") for name in ("Routine","College"))
    def buffer(a, b, start):
        if start:
            return max((ceil((ev[1]+timedelta(minutes=15)-a).total_seconds()/60)
                        for ev in timed if major(ev) and a-timedelta(minutes=15)<ev[1]<=a),default=0)
        return 15 if any(major(ev) and ev[0]==b and not ev[2]["title"].lower().startswith(
            ("урок таджвида","tajweed lesson")) for ev in timed) else 0
    result=[]
    for a,b in gaps:
        if ceil(minute(a)) < int(minute(b)):
            result.append(dict(start=ceil(minute(a)),end=int(minute(b)),before=buffer(a,b,True),after=buffer(a,b,False)))
    for a,b,t in timed:
        if not is_focus(t) or t.get("status")!=0 or b<=now:continue
        others=[ev for ev in events if not (ev[2]["id"]==t["id"] and ev[0]==a)]
        for left,right in day_data(now,day,projects,others)[-1]:
            start,end=ceil(minute(max(a,left))),int(minute(min(b,right)))
            if start<end:result.append(dict(start=start,end=end,focus=t["id"],before=0,after=0))
    return sorted(result,key=lambda w:(w["start"],w["end"]))


def candidates(tasks,projects):
    by_parent={t.get("parentId") for t in tasks.values() if t.get("status")==0 and t.get("parentId")}
    candidates={}
    for t in tasks.values():
        if t.get("status")!=0:continue
        title=t["title"].strip().casefold()
        pid=t["projectId"]
        dated=bool(t.get("startDate") or t.get("dueDate"))
        if dated and not t.get("isAllDay"):continue
        step=re.match(r"step (\d+)\.",title)
        route=t.get("parentId") in DO6 and step
        if not dated and not route:
            if t["id"] in by_parent or step or not any(n in projects.get(pid,"") for n in ("Tech","Personal","English","Reading")):continue
            if not re.match(r"(прочитать|найти|подготовить|повторить|разобрать|составить|написать|изучить|обсудить|read|find|prepare|review|study|learn|write|discuss|practice)\b",title):continue
        duration=60 if (pid,title) in {(TECH,SQL),(TECH,"learn sql"),(ENGLISH,READING),(ENGLISH,"read a text and retell it")} else None
        if pid==ENGLISH and title in {"повторить английские слова с jery","learn words with jery"}:duration=15
        focus=t.get("focusSummaries") or []
        if not duration and isinstance(focus,list):
            estimate=next((f.get("estimatedDuration") for f in focus if isinstance(f,dict) and f.get("estimatedDuration")),0)
            if isinstance(estimate,(int,float)) and estimate>0:duration=ceil(estimate/60)
        candidates[t["id"]]=dict(id=t["id"],pid=pid,title=t["title"],project=projects.get(pid,"Inbox"),
            priority=t.get("priority") or 0,dated=dated,minutes=duration,reminder=title.startswith(("собрать сумку","pack a bag")),
            version=version(t),series=bool(t.get("repeatFlag")),step=int(step[1]) if route else None)
    return candidates


def book(req, calendar, day_data, read, tz):
    date=datetime.fromisoformat(req["date"]).date()
    start,minutes=req["start"],req["minutes"]
    if type(start)!=int or type(minutes)!=int or not 0<=start<1440 or not 1<=minutes<=1440-start:
        raise ValueError("Check the start time and duration.")
    midnight=datetime.combine(date,datetime.min.time(),tz)
    a=midnight+timedelta(minutes=start)
    b=a+timedelta(minutes=minutes)
    STORE.mkdir(parents=True,exist_ok=True,mode=0o700)
    with (STORE/"actions.lock").open("a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        projects,tasks,events,_=calendar(midnight)
        pid,rid=req["pid"],req["id"]
        t=read("task","get",pid,rid)
        def same_times(row):
            return all(row.get(k) and datetime.fromisoformat(row[k])==v for k,v in (("startDate",a),("dueDate",b)))
        if t.get("id")!=rid or t.get("projectId")!=pid or t.get("status")!=0:
            raise ValueError("The task has already been closed or moved.")
        if same_times(t) and not t.get("isAllDay"):return {"message":"This time is already scheduled."}
        if version(t)!=req["version"]:raise ValueError("The task changed in TickTick. Refresh the calendar.")
        if t.get("repeatFlag"):raise ValueError("Use TickTick to move a single occurrence of this series.")
        tasks[rid]=t
        plan=candidates(tasks,projects).get(rid)
        if not plan or plan["reminder"]:raise ValueError("This type of task does not use a time slot.")
        if plan["dated"] and not any(row["id"]==rid and s.date()==date for s,_,row in events):
            raise ValueError("The task date changed.")
        if plan["minutes"] and minutes!=plan["minutes"]:raise ValueError("Check the lesson duration.")
        now=datetime.now(tz)
        def fits(w):
            pad=minutes>=45
            return ((not w.get("focus") or plan["step"]) and w.get("focus")==req.get("focus")
                    and w["start"]+(w["before"] if pad else 0)<=start
                    and start+minutes<=w["end"]-(w["after"] if pad else 0))
        if a<=now or not any(fits(w) for w in windows(date,now,projects,events,day_data)):
            raise ValueError("The time slot changed or has already started. Refresh the calendar and choose a time.")
        read("task","update",rid,"--project",pid,"--no-all-day","--start-date",a.isoformat(),
             "--due-date",b.isoformat(),"--time-zone",str(tz),"--reminders","TRIGGER:PT0S")
        if not same_times(read("task","get",pid,rid)):raise ValueError("TickTick has not confirmed the time yet.")
        return {"message":"Time saved in TickTick."}
