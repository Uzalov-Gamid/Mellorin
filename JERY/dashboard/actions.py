"""Explicit desk actions. Only a selected single task can be updated."""
from datetime import datetime,timedelta
import fcntl
import json
import re
from .study import MODEL, ASSESSMENT, COLLEGE


def action(args, calendar, day_data, read, tz):
    op,*args=args
    if op not in ('slots','book','remind') or len(args) != {'slots':1,'book':4,'remind':1}[op]:
        raise ValueError('Unknown action.')
    data=json.loads(MODEL.read_text())
    objects=[o for rows in data['sections'].values() for o in rows]
    obj=next((o for o in objects if o['key']==args[0] and o.get('tick')),None)
    if not obj or obj.get('unverified'):
        raise ValueError('Refresh the task details.')
    ref=obj['tick']
    with (MODEL.parent/'.action.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        current=read('task','get',ref['pid'],ref['id'])
        if current.get('status')!=0 or current.get('projectId')!=ref['pid'] or current.get('id')!=ref['id']:
            raise ValueError('The task was closed or moved. Refresh the page.')
        if current.get('repeatFlag'):
            raise ValueError('Use TickTick to edit this recurring series.')
        if op=='remind':
            if current['projectId']!=COLLEGE or not ASSESSMENT.search(current['title']) or current.get('isAllDay') or not current.get('startDate'):
                raise ValueError('Reminders require a scheduled event.')
            if datetime.fromisoformat(current['startDate'])<=datetime.now(tz):
                raise ValueError('The event has already started.')
            read('task','update',ref['id'],'--project',ref['pid'],'--reminders','TRIGGER:PT0S')
            check=read('task','get',ref['pid'],ref['id'])
            if 'TRIGGER:PT0S' not in (check.get('reminders') or []):
                raise ValueError('TickTick did not confirm the reminder.')
            return {'message':'Reminder set for the start of the event.'}
        if 'step' not in obj or not re.match(r'^Step \d+\.',current['title']):
            raise ValueError('Choose a step in the DO6 plan.')
        if current.get('startDate')!=ref.get('start') or current.get('dueDate')!=ref.get('end'):
            raise ValueError('The task time has already changed. Refresh the dashboard.')
        now=datetime.now(tz)
        projects,tasks,events,last=calendar(now)
        intervals=[]
        day=now.date()
        # Retain every other booking when moving the selected step.
        events=[event for event in events if event[2]['id']!=ref['id']]
        while day<=last:
            *_,gaps=day_data(now,day,projects,events)
            for start,end in gaps:
                if start.second or start.microsecond:
                    start=start.replace(second=0,microsecond=0)+timedelta(minutes=1)
                if start<end: intervals.append((start,end))
            day+=timedelta(days=1)
        if op=='slots':
            return [[s.isoformat(),e.isoformat()] for s,e in intervals]
        start=datetime.fromisoformat(args[1]); end=datetime.fromisoformat(args[2])
        if start.tzinfo is None or end.tzinfo is None or start>=end or not any(s<=start<end<=e for s,e in intervals):
            raise ValueError('This slot is occupied or too short. Choose another.')
        # Re-read after calendar I/O to detect a concurrent edit to this task.
        fresh=read('task','get',ref['pid'],ref['id'])
        if any(fresh.get(field)!=current.get(field) for field in ('etag','status','projectId','parentId','title','startDate','dueDate','reminders','repeatFlag')):
            raise ValueError('The task changed in TickTick. Refresh the data.')
        if args[3]!='apply':raise ValueError('The selected interval was not confirmed.')
        read('task','update',ref['id'],'--project',ref['pid'],'--no-all-day',
             '--start-date',start.isoformat(),'--due-date',end.isoformat(),'--time-zone',str(tz),'--reminders','TRIGGER:PT0S')
        check=read('task','get',ref['pid'],ref['id'])
        if not check.get('startDate') or not check.get('dueDate') or datetime.fromisoformat(check['startDate'])!=start or datetime.fromisoformat(check['dueDate'])!=end:
            raise ValueError('TickTick did not confirm the selected time. Refresh the task details.')
        return {'message':'Time saved in TickTick.'}
