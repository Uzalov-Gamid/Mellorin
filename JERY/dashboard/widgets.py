"""HTML widgets for the Obsidian snapshot. All external reads are on demand."""
import json
import re
import subprocess
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from html import escape
from pathlib import Path
from urllib.parse import quote

from .task_cards import task
from . import sync_history
import os

from .local_settings import VAULT, setting, executable, local_path, PROJECT_NAME

REPO = setting("projects.githubRepository")


def note(path, label):
    return link("obsidian://open?vault=" + quote(VAULT.name, safe="") + "&file=" + quote(path, safe=""), label)


def link(url, label):
    return f'<a href="{escape(url, quote=True)}">{escape(str(label))}</a>'


def text(path):
    file = VAULT / path
    return file.read_text() if file.is_file() else ""


def panel(label, body):
    return f'<section class="dash-panel"><h4>{escape(label)}</h4>{body}</section>'


def items(entries):
    return '<ul>' + ''.join(f'<li>{entry}</li>' for entry in entries) + '</ul>'


def meter(value, total, label):
    return f'<progress aria-label="{escape(label)}" value="{value}" max="{max(total,1)}"></progress>'


def stamps(used, total):
    cells = ''.join('<i class="used"></i>' if n < used else '<i></i>' for n in range(total))
    return f'<div class="dash-stamps" aria-label="{used} of {total}">{cells}</div>'


def metrics(pairs):
    return '<div class="dash-metrics">' + ''.join(
        f'<div><strong>{escape(str(value))}</strong><small>{escape(label)}</small></div>'
        for value, label in pairs) + '</div>'


def card(title, body, footer='', shade='mint'):
    return (f'<section class="dash-card shade-{shade}"><h3>{escape(title)}</h3>'
            + body + (f'<footer>{footer}</footer>' if footer else '') + '</section>')


def grid(cards, variant=''):
    return '<div class="dash-grid '+variant+'">' + ''.join(cards) + '</div>'


def github():
    if not REPO:
        return "<p>No project repository configured.</p>", None
    def issues(*filters):
        result = subprocess.run([executable('gh'),'issue','list','-R',REPO,'--state','open',
                                 *filters,'--limit','1000','--json','number,title,url'],
                                capture_output=True, text=True, check=True, timeout=18)
        return json.loads(result.stdout)
    try:
        mine, ready = issues('--assignee','@me'), issues('--label','status:ready')
    except (subprocess.SubprocessError, OSError):
        return '<p>GitHub was unavailable during refresh.</p>', None
    def show(rows):
        return items(link(row['url'], f'#{row["number"]} · {row["title"]}') for row in rows)
    return (metrics([(len(mine),'assigned to me'),(len(ready),'ready for the team')])
            + (panel('Assigned to Me',show(mine)) if mine else '')
            + (panel('Team Queue',show(ready)) if ready else '')), len(mine)


def widget_sections(now, projects, tasks, events, gaps_by_day, done_dates, lessons_done, model):
    today = now.date()
    active = [t for t in tasks.values() if t.get('status') == 0]
    by_list = defaultdict(list)
    for t in active:
        by_list[t['projectId']].append(t)
    def group(label):
        return [t for pid, rows in by_list.items() if label in projects.get(pid,'') for t in rows]
    def upcoming(label, prefix=''):
        return [(s,t) for s,e,t in events if e >= now and not t.get('isAllDay')
                and t.get('status') == 0 and label in projects.get(t['projectId'],'')
                and t['title'].startswith(prefix)]
    def next_time(label, prefix=''):
        matches = upcoming(label,prefix)
        if not matches:
            return '<p>Nothing scheduled in the next seven days.</p>'
        s,t = matches[0]
        return task(t,s)
    payments = text('Learning/Arabic/payments.md')
    payment_table = payments.partition('## Оплаты')[2].split('##',1)[0]
    amounts = [int(v.replace(' ','')) for v in re.findall(r'\|\s*([\d ]+)\s*₽\s*\|',payment_table)]
    match = re.search(r'Цена\*\*:\s*([\d ]+)\s*₽', payments)
    price = int(match[1].replace(' ','')) if match else 0
    paid, credit = divmod(sum(amounts), price) if price else (0,0)
    remaining = paid - lessons_done
    def display_time(delta):
        minutes = int(delta.total_seconds()//60)
        return (f'{minutes//60}h ' if minutes>=60 else '') + (f'{minutes%60}m' if minutes%60 or not minutes else '')
    gaps = gaps_by_day[today]
    week_gaps = [gap for intervals in gaps_by_day.values() for gap in intervals]
    free = display_time(sum((e-s for s,e in gaps),timedelta())).strip()
    if gaps:
        s,e = gaps[0]
        end_label = e.strftime('%H:%M') if e.date() == s.date() else '24:00'
        window = f'{s:%H:%M}–{end_label}'
        window_label = 'free now' if s == now else 'next free slot'
    else:
        window, window_label = '—', 'no free slots today'
    weekdays = ('Mon','Tue','Wed','Thu','Fri','Sat','Sun')
    day_tiles = []
    for day, intervals in gaps_by_day.items():
        ticks = []
        for hour in range(8,24):
            for minute in (0,30):
                left = datetime.combine(day,datetime.min.time(),now.tzinfo).replace(hour=hour,minute=minute)
                right = left + timedelta(minutes=30)
                free_minutes = sum(max(0, (min(e,right)-max(s,left)).total_seconds()/60) for s,e in intervals)
                state = 'past' if right <= now else 'free' if free_minutes >= 30 else 'mixed' if free_minutes else 'busy'
                ticks.append(f'<i class="{state}" title="{left:%H:%M} · {free_minutes:.0f} min free"></i>')
        day_total = display_time(sum((e-s for s,e in intervals),timedelta())).strip()
        current = ' aria-current="date"' if day == today else ''
        day_tiles.append(f'<div{current}><small>{weekdays[day.weekday()]} · {day:%d.%m}</small>'
                         f'<b>{day_total}</b><div class="dash-hours">{"".join(ticks)}</div></div>')
    week = ('<div class="dash-days">'+''.join(day_tiles)+'</div>'+
                 '<div class="dash-key ov-week-key"><span>08:00–24:00 · 30 min per cell</span><span class="ov-key-free">Free</span><span class="ov-key-mixed">Partly free</span></div>')
    windows = []
    for minimum, label in [(15,'Vocabulary · 15 min or more'),(45,'C exercise · 45 min or more'),(90,'Lab · 90 min or more')]:
        suitable = [(s,e) for s,e in week_gaps if e-s >= timedelta(minutes=minimum)]
        entries = [f'{s:%d.%m}　<b>{s:%H:%M}–{e:%H:%M}</b>' for s,e in suitable]
        windows.append(panel(f'{label}　·　{len(entries)}',items(entries) if entries else '<p>No slots available.</p>'))
    windows_cards, goals_cards, work_cards = [], [], []
    windows_cards.append(card('Free Time Slots', ''.join(windows), 'Uninterrupted slots grouped by task length.','sky'))
    goals_cards.append(card('Arabic & Islam',metrics([(lessons_done,'lessons taken'),(paid,'lessons paid for')])
                      +stamps(lessons_done,paid)+
                      f'<p>Due before lesson {paid+1} · {price-credit:,} ₽ after credit.</p>'.replace(',',' ')
                      +next_time('Islam',('Tajweed lesson','Урок таджвида'))
                      +(f'<p>{escape(setting("study.arabicGoal"))}</p>' if setting('study.arabicGoal') else ''),
                      note('Learning/Arabic/payments','Payments')+' · '+note('Learning/Arabic/reading/process','Reading'),'mint'))

    review = text('Learning/C/retake.md')
    values = dict(re.findall(r'^\| ([^|]+?) \| ([^|]+?) \|$',review,re.M))
    score,target = int(values.get('Набрано',0)),int(values.get('Нужно для зачёта',0))
    retake_date = values.get('Дата пересдачи','')
    if retake_date.lower() in ('пока неизвестна', 'неизвестна', 'пока неизвестно'):
        retake_date = 'date to be confirmed'
    bank=local_path('projects.practiceBank')
    bank_count=len(set(re.findall(r'\(practice/task-(\d+)/\)',bank.read_text()))) if bank and bank.is_file() else None
    work_cards.append(card('C Retake',metrics([(f'{score} / {target}','points'),(values.get('Задач на пересдаче','—'),'retake problems')])
                      +meter(score,target,'Points toward a pass')+f'<p>{max(target-score,0)} more points to pass. Retake · {escape(retake_date)}.</p>'
                      +(f'<p>{bank_count} practice problems.</p>' if bank_count is not None else ''),
                      note('Learning/C/retake','Retake details')+' · '+note(str(max((VAULT/'Learning/C/practice').glob('20*.md'), default=VAULT/'Learning/C/practice').relative_to(VAULT)),'Latest review'),'rose'))

    path=VAULT/'Learning/DevOps'
    stage_notes=list(path.glob('*/stage-*.md'))
    pending=sum(bool(re.search(r'^practice: *pending\s*$',p.read_text(),re.M)) for p in stage_notes)
    tech=group('Tech')
    route=next((t for t in tech if t['id']==next(iter(setting('ticktick.routeParentIds', [])),None)),None)
    steps=sorted((t for t in tech if route and t.get('parentId')==route['id'] and re.match(r'Step \d+',t['title'])),
                 key=lambda t:int(t['title'].split()[1].rstrip('.')))
    goals_cards.append(card('DevOps',metrics([(len(stage_notes),'stage notes'),(pending,'awaiting practice')])
                      +('<p>Next open DO6 theory task<br>'+task(steps[0])+'</p>' if steps else ''),
                      note('Learning/DevOps/devops-progress.base','Stages and practice')+' · '+note('Learning/DevOps/plan','Roadmap'),'sky'))
    sql=text(setting('paths.sqlRoute','Learning/SQL')+'/map.md')
    rows=re.findall(r'^\| (\d{2}) \|[^\n]+',sql,re.M)
    complete=len(re.findall(r'^\| \d{2} \|[^\n]+\| ✓',sql,re.M))
    reviews=sum(bool(re.search(r'DO5(?: Participant project presentation|: проверка проекта)', t['title'],re.I)) for t in group('School 21'))
    work_cards.append(card('School 21 · DevOps & SQL',metrics([(reviews,'open DO5 reviews'),(f'{complete} / {len(rows)}','SQLB1 exercises')])
                      +stamps(complete,len(rows))+'<p>DO6 · Linux, Git and CI/CD alongside the SQL bootcamp.</p>',
                      note(setting('paths.devopsRoute','Learning/DevOps/route')+'/map','DevOps')+' · '+note(setting('paths.sqlRoute','Learning/SQL')+'/map','SQL')+' · '+note('Learning/DevOps/school21/roadmap','Schedule'),'sand'))

    words=Counter(re.findall(r'\|\s*(learning|focus|known)\s*\|\s*$',text('Learning/English/vocabulary/mywords-list.md'),re.M))
    goals_cards.append(card('English' + (' · '+setting('study.englishTarget') if setting('study.englishTarget') else ''),metrics([(words['learning'],'learning'),(words['focus'],'to review'),(words['known'],'known')])
                      +next_time('English'),note('Learning/English/vocabulary/mywords-list','Vocabulary')+' · '+note('Learning/English/progress','Learning log'),'lilac'))
    gym_dates=done_dates['Sport']
    weights=re.findall(r'^- Вес тела:\s*([\d]+(?:[.,]\d+)?)',text('Sport/metrics.md'),re.M)
    goals_cards.append(card('Training & Weight Gain',metrics([(len(gym_dates),'workouts in 30 days'),(max(gym_dates).strftime('%d.%m') if gym_dates else '—','latest workout')])
                      +next_time('Sport',('Gym:','Зал:'))+(f'<p>Weight · {escape(weights[-1])} kg</p>' if weights else '<p>No weigh-in recorded yet.</p>'),
                      note('Sport/gym','Program')+' · '+note('Sport/metrics','Weights and measurements'),'mint'))

    college=upcoming('College')
    credits=[t for t in group('College') if re.search(r'\b(exams?|credits?|tests?|зач[её]т\w*|экзамен\w*)\b', t['title'], re.I) ]
    work_cards.append(card('College',metrics([(len(college),'blocks in seven days'),(len(credits),'assessment tasks')])
                      +next_time('College')+panel('Tests & Exams',items(task(t) for t in credits)),
                      note('JERY/college-log','Schedule checks'),'sand'))
    def project_task(t):
        fields=[projects.get(t['projectId'],''),t['title'],*(t.get('tags') or [])]
        return any(word.casefold() in value.casefold() for word in setting('projects.keywords',[PROJECT_NAME]) for value in fields if word)
    personal=[t for t in active if project_task(t)]
    github_panel, assigned = github()
    sync_history.record("GitHub", os.environ.get("JERY_SYNC_ORIGIN", "external"), PROJECT_NAME,
                        "ok" if assigned is not None else "error",
                        f"Assigned to me · {assigned}" if assigned is not None else "GitHub unavailable")
    work_cards.append(card(PROJECT_NAME,github_panel+panel(f'My TickTick Tasks　·　{len(personal)}',
                      items(task(t) for t in personal) if personal else '<p>Tasks appear here when their list, tag or title matches the project.</p>'),
                      ' · '.join(filter(None, (link(f'https://github.com/{REPO}/issues','GitHub Issues') if REPO else '', link(setting('projects.controlUrl'),'Project dashboard') if setting('projects.controlUrl') else ''))),'lilac'))

    sub = text('Me/subscriptions.md')
    sub_sum = re.search(r'≈\s*([\d ]+)\s*₽/мес', sub)
    from .overview import overview
    snapshot = overview(now, gaps, free, window, window_label, model, tasks, assigned,
                        sub, '≈ '+sub_sum[1].strip() if sub_sum else '')
    snapshot += '<section class="dash-card shade-mint ov-week"><h3>Free Time · Next 7 Days</h3>'+week+'</section>'
    return {'Overview':snapshot, 'Weekly timeline':week, 'Find a slot':grid(windows_cards),
            'Four goals':grid(goals_cards), 'Study and projects':grid(work_cards),
            'TickTick lists':note('JERY/dashboard/views/tasks','Open task lists')}
