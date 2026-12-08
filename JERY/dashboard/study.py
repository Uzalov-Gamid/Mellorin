"""Build the read model for the study desk from the same sources as the dashboard."""
from datetime import datetime, timedelta
from pathlib import Path
import json
from hashlib import sha256
import re
from subprocess import SubprocessError
from .widgets import VAULT
from .college_schedule import COLLEGE
from .local_settings import setting, local_path, PROJECT_NAME, PROJECT_KEY

MODEL = VAULT / 'JERY/dashboard/study-data.json'
DO = setting('paths.devopsRoute', 'Learning/DevOps/route')
SQL = setting('paths.sqlRoute', 'Learning/SQL')
PRACTICE = 'Learning/C/practice'
ASSESSMENT = re.compile(r'\b(?:exams?|tests?|(?:graded )?credits?|зач[её]т\w*|экзамен\w*)\b', re.I)
LANGUAGES = [('reading','Reading'),('listening','Listening'),('speaking','Speaking'),('writing','Writing'),('grammar','Grammar'),('vocabulary','Vocabulary')]


ENGLISH_PATTERNS = dict(reading=r'\bread\b|прочитать текст',listening=r'listen|elllo|аудирован',speaking=r'speak|shadow|диктором',writing=r'\bwrite\b|написать.*текст',
                    grammar=r'grammar|round.up|грамматик',vocabulary=r'\bwords\b|английские слова',errors=r'mistakes|ошибки в английском')


def rows(path):
    file = VAULT / path
    return file.read_text() if file.is_file() else ""


def note_date(file):
    body = file.read_text()
    dates = re.findall(r'^created: "?(\d{4}-\d{2}-\d{2})', body, re.M)
    if re.match(r'\d{4}-\d{2}-\d{2}', file.name):
        dates.append(file.name[:10])
    for d, m, y in re.findall(r'^#{1,3} [^\n]*?(\d{2})\.(\d{2})\.(20\d{2})', body, re.M):
        dates.append(f'{y}-{m}-{d}')
    return max(dates, default='')


def latest(folder, pattern='20*.md'):
    files = [p for p in (VAULT/folder).glob(pattern) if '-study-' not in p.name]
    if not files:
        return None
    return str(max(files, key=lambda p: (note_date(p), p.name)).relative_to(VAULT))


def recent_sessions():
    sessions = []
    for group, folder in [('Колледж', PRACTICE), ('DevOps', 'Learning/DevOps/school21'), ('Английский', 'Learning/English'), ('Арабский', 'Learning/Arabic')]:
        for file in (VAULT/folder).rglob('20??-??-??-*.md'):
            if '-study-' in file.name:
                continue
            body = file.read_text()
            heading = re.search(r'^# (.+)', body, re.M)
            if not heading:
                continue
            sessions.append(dict(group='SQL' if file.parent == VAULT/SQL else group,
                                 recorded=note_date(file), topic=heading[1], path=str(file.relative_to(VAULT))))
    return sorted(sessions, key=lambda row: (row['recorded'],row['path']), reverse=True)


def c_reviews():
    reviews = {}
    for file in sorted((VAULT/PRACTICE).glob('20*.md')):
        for match in re.finditer(r'^## (Задача (\d+) [^\n]+)\n(.*?)(?=^## |\Z)',file.read_text(),re.M|re.S):
            content = re.sub(r'```.*?```','',match[3],flags=re.S)
            lines = [line.strip() for line in content.splitlines() if line.strip() and not line.startswith(('#','Источники')) and not line.strip().endswith(':')]
            path = str(file.relative_to(VAULT)) + '#' + match[1]
            reviews[match[2]] = (resource(path, 'Review · '+file.name[8:10]+'.'+file.name[5:7]), lines[-1] if lines else '')
    return reviews


def stopping_section(body):
    matches = list(re.finditer(r'^#{2,3} (Где остановились(?: \([^\n)]*\))?)[ \t]*\n(.*?)(?=^#{1,3} |\Z)',
                               body, re.M | re.S))
    return matches[-1].groups() if matches else ('', '')


def continuation(path):
    if path:
        heading, section = stopping_section(rows(path))
        excerpt = next((line.strip()[:420] for line in section.splitlines() if line.strip()), '')
        if excerpt:
            return dict(resume=excerpt, resumeSource=dict(path=path, heading=heading, date=note_date(VAULT/path)))
    return dict(resume='')


def sql_continuation(path, opened):
    """Only attach a continuation to an explicitly identified, open exercise."""
    if not path or not opened:
        return None
    body = rows(path)
    _, section = stopping_section(body)
    # Plain references in commentary, code examples and checked list items are
    # not assignments. An exercise must lead its own Markdown list item.
    visible = re.sub(r'<!--.*?-->|^[ \t]*(`{3,}|~{3,})[^\n]*\n.*?^[ \t]*\1[ \t]*$', '', section, flags=re.M | re.S)
    numbers = set(re.findall(r'^\s*(?:[-*+]|\d+[.)])\s+(?:\[ \]\s+)?(?:\*\*|`)?ex(\d{2})(?:\*\*|`)?'
                             r'(?=\s*(?:[—–:-]|$))', visible, re.M | re.I)) & opened
    front = re.match(r'^---\n(.*?)\n---(?:\n|$)', body, re.S)
    key = re.search(r'^study_key:[ \t]*[\x27"]?([^\x27"\s#]+)', front[1], re.M) if front else None
    if key:
        match = re.fullmatch(r'sqlb1-ex(\d{2})', key[1])
        if not match or match[1] not in opened or numbers - {match[1]}:
            return None
        numbers = {match[1]}
    if len(numbers) != 1:
        return None
    info = continuation(path)
    if 'resumeSource' not in info:
        return None
    # Until the next snapshot, an edited note must not keep its old exercise link.
    info['resumeSource']['contentHash'] = sha256(body.encode()).hexdigest()
    return numbers.pop(), info


def resource(path, label):
    return {'path':path,'label':label}


def tick_ref(t):
    return {'id':t['id'],'pid':t['projectId'],'start':t.get('startDate'),'end':t.get('dueDate'),
            'status':t.get('status',0),'repeat':bool(t.get('repeatFlag')),'allDay':bool(t.get('isAllDay'))}


def obj(key,title,kind,folder,body='',links=(),**extra):
    return dict(key=key,title=title,kind=kind,folder=folder,body=body,links=list(links),**extra)


def stages(text):
    numbers = set()
    for left, right in re.findall(r'(\d+(?:\.\d+)?)(?:[–-](\d+(?:\.\d+)?))?',text):
        if right and left.isdigit() and right.isdigit():
            numbers.update(str(n) for n in range(int(left),int(right)+1))
        else:
            numbers.add(left)
    return numbers


def connect_practice(route):
    requirements = {}
    for line in rows(DO+'/map.md').splitlines():
        fields = line.split('|')
        if len(fields)<5 or not (part:=re.match(r'\s*(\d+)\.',fields[1])):
            continue
        references = re.findall(r'(\d+(?:\.\d+)?(?:[–-]\d+)?):',fields[3])
        requirements[part[1]] = stages(' '.join(references))
    for step in route:
        step['related'] = []
    for practice in route:
        part = re.search(r'DO6 Part (\d+)',practice['title'])
        if not part:
            continue
        for theory in route:
            match = re.search(r'stages? ([\d.–-]+)',theory['title'],re.I)
            if match and stages(match[1]) & requirements.get(part[1],set()):
                theory['related'].append(practice['key'])
                practice['related'].append(theory['key'])


def college_journal():
    files=sorted((VAULT/'Learning/College').glob('journal-????-??-??.md'))
    if not files:
        return None
    path=files[-1]
    subjects=[]
    for line in path.read_text().splitlines():
        fields=[v.strip() for v in line.strip('|').split('|')]
        if len(fields)!=5 or not (fields[1].isdigit() or fields[1]=="—"):
            continue
        name, *values=fields
        counts=[int(value) if value.isdigit() else None for value in values]
        subject=dict(zip(('title','lessons','missed','attended','score'),[name,*counts]))
        if counts[-1] is None and values[-1] not in ("—",""):
            subject["outcome"]=values[-1]
        subjects.append(subject)
    return dict(date=path.stem[-10:],path=str(path.relative_to(VAULT)),subjects=subjects)


def open_retakes():
    entries = []
    for target, label in re.findall(r'^- \[ \] \[\[([^|\]]+)(?:\|([^\]]+))?\]\]', rows('Learning/College/retakes.md'), re.M):
        entries.append(resource(target.removesuffix('.md')+'.md',label or Path(target).stem))
    return entries


def build(now,projects,tasks,events,lessons_done,read_cli):
    sections = {k:[] for k in ('DevOps','SQL','Колледж','Английский','Арабский',PROJECT_NAME)}
    ts=list(tasks.values())
    parents=set(setting("ticktick.routeParentIds", []))
    for t in ts:
        m=re.match(r'^Step (\d+)\. (.+)',t['title'])
        if not m or t.get('parentId') not in parents:
            continue
        n,title=int(m[1]),m[2]
        practice='School 21' in projects.get(t['projectId'],'')
        links=[resource(DO+'/map.md','DO6 map')]
        stage=re.search(r'stage[s]? (\d+(?:\.\d+)?)',title,re.I)
        if stage:
            num=stage[1]
            plan='Learning/DevOps/plan.md'
            heading=re.search(r'^#{2,4} (Этап '+re.escape(num)+r'(?:\s|:)[^\n]*)',rows(plan),re.M)
            links.append(resource(plan+('#'+heading[1] if heading else ''),'Topic in the study plan'))
            matches=list((VAULT/'Learning/DevOps').glob(f'*/stage-{num}-*.md'))
            links.extend(resource(str(p.relative_to(VAULT)),'Stage notes') for p in matches)
        if practice:
            links.append(resource(DO+'/map.md#Части и этапы плана','Instructions and theory'))
        sections['DevOps'].append(obj(f'do6-{n:02}',title,'Практика' if practice else 'Теория',DO,
            (t.get('content') or t.get('desc') or '').strip(),links,step=n,tick=tick_ref(t)))
    # Project APIs omit completed children. Retain known steps only with a verified state.
    if MODEL.exists():
        old=json.loads(MODEL.read_text())
        known={o['key'] for o in sections['DevOps']}
        for prior in old.get('sections',{}).get('DevOps',[]):
            if prior['key'] in known: continue
            ref=prior['tick']
            try: existing=read_cli('task','get',ref['pid'],ref['id'])
            except (SubprocessError, OSError, ValueError):
                prior=dict(prior,unverified=True)
            else:
                if not existing or existing.get('parentId') not in parents: continue
                title=re.sub(r'^Step \d+\.\s*','',existing['title'])
                prior=dict(prior,title=title,tick=tick_ref(existing),unverified=False)
            sections['DevOps'].append(prior)
    sections['DevOps'].sort(key=lambda o:o['step'])
    connect_practice(sections['DevOps'])
    sql_map=SQL+'/map.md'
    open_sql = {}
    for line in rows(sql_map).splitlines():
        m=re.match(r'^\| (\d\d) \| ([^|]+) \| (.*) \| ([^|]+) \|$',line)
        if m:
            n,task,topic,status=m.groups()
            item = obj('sqlb1-ex'+n,'ex'+n+' · '+task,'Упражнение',SQL,
                       topic.replace('\\|','|'),[resource(sql_map+'#Задания и этапы плана','Exercise map')],
                       initial='Verified in the database' if '✓' in status else '', resume='',
                       resumeOpen=status.strip().startswith('⏳'))
            sections['SQL'].append(item)
            if item['resumeOpen']:
                open_sql[n] = item
    assignment = sql_continuation(latest(SQL), set(open_sql))
    if assignment:
        number, info = assignment
        open_sql[number].update(info)
    retake='Learning/C/retake.md'
    scores=dict(re.findall(r'^\| ([^|]+?) \| ([^|]+?) \|$',rows(retake),re.M))
    cols=sections['Колледж']
    if all(key in scores for key in ('Набрано','Нужно для зачёта','Дата пересдачи','Задач на пересдаче')):
        cols.append(obj('college-c','C · retake','Пересдача',PRACTICE,
                'Retake date · '+scores['Дата пересдачи'],[resource(retake,'Retake details')],
                score=int(scores['Набрано']),target=int(scores['Нужно для зачёта']),examTasks=scores['Задач на пересдаче']))
    bank=local_path('projects.practiceBank')
    if bank and bank.is_file():
        reviews=c_reviews()
        for block in re.split(r'(?m)(?=^## \d+\. )',bank.read_text()):
            m=re.match(r'^## (\d+)\. (.+)\n',block)
            folder=re.search(r'\(practice/(task-\d+)/\)',block)
            if m and folder:
                links=[resource(retake,'Retake')]
                code=bank.parent/'practice'/folder[1]/'main.c'
                if code.is_file():links.append(resource(code.as_uri(),'Solution file'))
                condition=re.sub(r'^Папка:.*\n?', '',block[m.end():],flags=re.M).strip()
                review, excerpt = reviews.get(m[1], (None,''))
                if review: links.insert(0,review)
                cols.append(obj('c-'+folder[1],'№'+m[1]+' · '+m[2],'Задача C',PRACTICE,condition,links,previous=excerpt))
    for t in sorted(ts,key=lambda t:t.get('startDate') or '9999'):
        if t['projectId']==COLLEGE and t.get('status')==0 and ASSESSMENT.search(t['title']):
            end=t.get('dueDate') or t.get('startDate')
            if end and datetime.fromisoformat(end).astimezone(now.tzinfo).date()<now.date(): continue
            cols.append(obj('college-'+t['id'],t['title'],'Сдача', 'Learning/College',
                t.get('content') or '',tick=tick_ref(t)))
    history=read_cli('task','completed','--projects',COLLEGE,'--start-date',(now-timedelta(days=30)).isoformat(),
                     '--end-date',now.isoformat()) if COLLEGE else []
    def lesson(t):
        return t['projectId']==COLLEGE and not ASSESSMENT.search(t['title']) and not t.get('isAllDay') and (
            'college' in (t.get('tags') or []) or 'Группа:' in (t.get('content') or ''))
    attended={(t.get('startDate'),t['title']) for t in history if lesson(t) and t.get('startDate') and now-timedelta(days=30)<=datetime.fromisoformat(t['startDate'])<=now}
    attendance=[{'start':s,'name':title,'present':True} for s,title in sorted(attended)]
    for s,e,t in events:
        if lesson(t) and t.get('status')==0:
            if not any(a['name']==t['title'] and datetime.fromisoformat(a['start'])==s for a in attendance):
                attendance.append({'start':s.isoformat(),'end':e.isoformat(),'name':t['title'],'present':False,
                                   'path':f"https://ticktick.com/webapp/#p/{t['projectId']}/tasks/{t['id']}"})
    attendance.sort(key=lambda a:datetime.fromisoformat(a['start']))
    for kind,title in LANGUAGES:
        folder='Learning/English/'+kind
        last=latest(folder,'topic-*.md' if kind=='grammar' else '20*.md')
        material=folder+'/mywords-list.md' if kind=='vocabulary' else last
        links=[resource(folder+'/process.md','Lesson guide')]
        if material:links.insert(0,resource(material,'Open material'))
        sections['Английский'].append(obj('en-'+kind,title,'Английский',folder,links=links,**continuation(last)))
    sections['Английский'].append(obj('en-errors','Error review','Английский','Learning/English/review',
        links=[resource('Learning/English/errors.md','Errors to review'),resource('Learning/English/progress.md','Lesson log')]))
    ledger=rows('Learning/Arabic/payments.md')
    match=re.search(r'Цена\*\*:\s*([\d ]+)\s*₽',ledger)
    price=int(match[1].replace(' ','')) if match else 0
    payments=ledger.partition('## Оплаты')[2].partition('## Уроки')[0]
    paid,credit=divmod(sum(int(v.replace(' ','')) for v in re.findall(r'\|\s*([\d ]+)\s*₽\s*\|',payments)),price) if price else (0,0)
    islam=[(s,t) for s,e,t in events if 'Islam' in projects.get(t['projectId'],'') and t.get('status')==0]
    lessons=[s for s,t in islam if s>=now and not t.get('isAllDay') and t['title'].lower().startswith(('tajweed lesson','урок таджвида'))]
    homework=list(dict.fromkeys(t['title'] for s,t in islam if re.search(r'homework|^таджвид:',t['title'],re.I)))
    sections['Арабский'].append(obj('ar-reading','Reading and Tajweed','Урок','Learning/Arabic/reading',
        '\n'.join(homework) or 'Read the assigned words.',[resource('Learning/Arabic/reading/process.md','Reading'),
        resource('Learning/Arabic/notes/letter-forms.md','Letter forms'),resource('Learning/Arabic/payments.md','Payments')],
        paid=paid,used=lessons_done,nextPayment=price-credit,nextLesson=min(lessons).isoformat() if lessons else None))
    repo=setting('projects.githubRepository')
    sections[PROJECT_NAME].append(obj(PROJECT_KEY,PROJECT_NAME,'Командный проект',None,
        links=[resource(f'https://github.com/{repo}/issues','Open GitHub Issues')] if repo else []))
    def upcoming(project, pattern):
        return [dict(start=s.isoformat(),allDay=bool(t.get('isAllDay')),label=t['title'],path=f"https://ticktick.com/webapp/#p/{t['projectId']}/tasks/{t['id']}")
                for s,e,t in events if (s>=now or e>now or (t.get('isAllDay') and s.date()==now.date())) and t.get('status')==0
                and project in projects.get(t['projectId'],'') and re.search(pattern,t['title'],re.I)]
    for item in sections['Английский']:
        pattern = ENGLISH_PATTERNS[item['key'][3:]]
        item['appointments']=upcoming('English',pattern)[:1]
        item['lessonTasks'] = [t['id'] for s, _, t in events
                              if s.date() == now.date() and t.get('status') == 0
                              and 'English' in projects.get(t['projectId'], '')
                              and re.search(pattern, t['title'], re.I)]
    for item in sections['SQL']:
        item['appointments']=upcoming('Tech',r'learn SQL|позаниматься SQL')[:1]
    arabic=sections['Арабский'][0]
    arabic['appointments']=upcoming('Islam',r'tajweed (lesson|homework)|урок таджвида|^таджвид:')[:4]
    reviews=[]
    for task in ts:
        if task['projectId']!=setting('ticktick.lists.school21') or task.get('status')!=0:
            continue
        title=task['title']
        if not re.search(r'participant project presentation|проверка проекта|защита проекта',title,re.I):
            continue
        project=re.search(r'\b([A-Z]{1,8}\d+[A-Z0-9]*)\b',title)
        number=re.search(r'(\d+)\s*/\s*(\d+)',title)
        if project and number:
            reviews.append(dict(project=project[1],number=int(number[1]),total=int(number[2]),
                                tick=tick_ref(task),path=f"https://ticktick.com/webapp/#p/{task['projectId']}/tasks/{task['id']}"))
    reviews.sort(key=lambda row:(row['project'],row['number']))
    return dict(journal=college_journal(),retakes=open_retakes(),reviews=reviews,updated=now.isoformat(),sections=sections,attendance=attendance,recentSessions=recent_sessions())
