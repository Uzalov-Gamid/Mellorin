"""Compact daily overview composed from the same snapshot as the detail pages."""
from datetime import datetime
from html import escape
from urllib.parse import urlencode
import re

from .local_settings import VAULT, PROJECT_KEY, PROJECT_NAME
from .task_cards import task
from .widgets import card, grid, note


VIEWS = 'JERY/dashboard/views/'


def task_list(links, label, visible_rows=3):
    return f'<div class="ov-task-list" data-visible-rows="{visible_rows}" tabindex="0" role="region" aria-label="{escape(label, quote=True)}">{links}</div>'


def today_card(now, entries, tasks):
    rows = [(int(e['at']), tasks[e['id']]) for e in entries if tasks[e['id']].get('status') == 0]
    rows.sort(key=lambda pair: (-(pair[1].get('priority') or 0), pair[0], pair[1]['title']))
    if rows:
        links = ''.join(task(row, datetime.fromtimestamp(at, now.tzinfo)) for at, row in rows)
        body = task_list(links, "Today's tasks", visible_rows=4)
    else:
        body = '<p>No open tasks today.</p>'
    return card('Today', body, shade='sky')


def subscriptions(registry, today):
    dated = []
    needs_review = False
    for line in registry.splitlines():
        if not line.startswith('|') or '~~' in line:
            continue
        cells = [s.strip().replace('**','') for s in line.strip('|').split('|')]
        if len(cells) != 6: continue
        field = cells[2]
        match = re.search(r'(?:следующая оплата\s*|истекает\s*|^)(\d{2}\.\d{2}\.\d{4})',field,re.I)
        if not match: continue
        try:
            date = datetime.strptime(match[1], '%d.%m.%Y').date()
        except ValueError:
            needs_review = True
            continue
        if date < today:
            needs_review = True
        else:
            label = 'Paid through' if 'истекает' in field.lower() else 'Payment due'
            dated.append((date, cells[0], cells[1], label))
    warning = '<p>Upcoming billing dates need checking.</p>' if needs_review else ''
    if dated:
        date, name, amount, label = min(dated)
        return f'<p>{escape(name)} · {escape(amount)}<br>{label} {date:%d.%m.%Y}</p>' + warning
    return warning


def finance_card(registry, today):
    planned = re.search(r'≈\s*([0-9][0-9 \u00a0\u202f]*)\s*₽/мес', registry)
    monthly = '≈ ' + planned[1].strip() if planned else ''
    balances = {}
    for label, value in re.findall(r'^\|\s*(Наличными|На карте|Накоплено)\s*\|\s*(\d[\d \u00a0\u202f]*)₽\s*\|$', registry, re.M):
        balances[label] = int(''.join(value.split()))
    def rubles(value):
        return f'{value:,} ₽'.replace(',', ' ')

    savings = balances.pop("Накоплено", None)
    money = ''
    rows = []
    if len(balances) == 2:
        balance = sum(balances.values())
        rows.extend(({'Наличными': 'Cash', 'На карте': 'Card'}[label], rubles(value)) for label, value in balances.items())
        center = f'<span class="ov-ring-center"><small>Balance</small><strong>{rubles(balance)}</strong></span>'
        if monthly:
            budget = int(''.join(re.findall(r'\d', monthly)))
            share = min(100, 100 * budget / balance) if balance else 0
            ring_style = f'--budget-share:{share:.4f}%'
            if not balance:
                ring_style += ';--budget-rest:var(--background-modifier-border)'
            remainder = balance - budget
            label = 'Remaining' if remainder >= 0 else 'Shortfall'
            money = (
                f'<div class="ov-money-chart"><div class="ov-money-ring" style="{ring_style}">{center}</div>'
                '<dl class="ov-money-key"><div><dt>Subscriptions</dt>'
                f'<dd>{escape(monthly)} ₽</dd></div><div class="{"remainder" if remainder >= 0 else "shortfall"}">'
                f'<dt>{label}</dt><dd>≈ {rubles(abs(remainder))}</dd></div></dl></div>'
            )
        else:
            money = center
    elif monthly:
        money = f'<div class="ov-bill">{escape(monthly)} ₽ <small>per month</small></div>'
    if savings is not None:
        rows.append(("Savings", rubles(savings)))
    if rows:
        accounts = ''.join(
            f'<div class="ov-account-row"><dt>{escape(label)}</dt><dd>{escape(value)}</dd></div>'
            for label, value in rows
        )
        money += f'<dl class="ov-accounts">{accounts}</dl>'
    return card('Balance', money + subscriptions(registry, today), shade='finance')


def day_timeline(now, gaps, model):
    week = model['week']
    today = week['days'][0]
    spans = []
    legend = {}
    for e in today['entries']:
        task = model['tasks'][e['id']]
        if e['allDay'] or e['start'] >= e['end'] or task.get('status') not in (0, 2):
            continue
        name = re.sub(r'^[^\w]+', '', task['project']).strip() or 'Tasks'
        if task['title'].strip().casefold() in ('сон', 'sleep'):
            name = 'Sleep'
        color = week['colors'].get(task['pid'], '')
        if not re.fullmatch(r'#[0-9a-fA-F]{6}', color):
            color = '#777777'
        legend[name] = color
        spans.append((e['start'], e['end'], name))
    edges = sorted({edge for start, end, _ in spans for edge in (start,end)})
    segments = []
    for start, end in zip(edges, edges[1:]):
        names = list(dict.fromkeys(name for a,b,name in spans if a < end and b > start))
        for lane,name in enumerate(names):
            segments.append(f'<i style="left:{start/14.4:.3f}%;width:{(end-start)/14.4:.3f}%;'
                            f'top:{lane*100/len(names):.2f}%;height:{100/len(names):.2f}%;background:{legend[name]}"></i>')
    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
    for start,end in gaps:
        offset = (start-midnight).total_seconds()/864
        width = (end-start).total_seconds()/864
        segments.append(f'<i class="ov-free" style="left:{offset:.3f}%;width:{width:.3f}%"></i>')
    cursor = (now-midnight).total_seconds()/864
    labels = '<small class="ov-legend">Free time</small>' + ''.join(
        f'<small class="ov-legend" style="--swatch:{color}">{escape(name)}</small>' for name,color in legend.items())
    return (f'<div class="ov-timeline" data-day="{now.date()}" role="img" aria-label="TickTick schedule and free time">'
            + ''.join(segments) + f'<i class="ov-past" style="left:0;width:{cursor:.3f}%"></i><b style="left:{cursor:.3f}%"></b></div>'
            + '<div class="ov-ticks"><span>00:00</span><span>12:00</span><span>24:00</span></div>'
            + f'<div class="ov-time-key">{labels}</div>')


def retake_row(retake, details):
    query = urlencode({'vault': VAULT.name, 'jeryRetake': retake['path']})
    url = escape('obsidian://jery-dashboard?' + query, quote=True)
    metadata = []
    score, target = details.get('score'), details.get('target')
    if score is not None and target is not None:
        metadata.append(f'{score} / {target} points')
    count = str(details.get('examTasks', '')).strip()
    if count.isdecimal():
        metadata.append(f"{count} exam problem{'s' if int(count) != 1 else ''}")
    detail = f'<small class="jd-task-meta">{escape(" · ".join(metadata))}</small>' if metadata else ''
    return (f'<a class="jd-task-row ov-retake" href="{url}">'
            f'<span class="jd-task-title">{escape(retake["label"])}</span>{detail}</a>')


def study_card(now, college, retakes, tasks):
    exams = []
    for item in college:
        tick = item.get('tick') or {}
        if item['kind'] != 'Сдача' or not tick.get('start'):
            continue
        start = datetime.fromisoformat(tick['start']).astimezone(now.tzinfo)
        end = datetime.fromisoformat(tick.get('end') or tick['start']).astimezone(now.tzinfo)
        if end > now or start >= now or (tick.get('allDay') and start.date() == now.date()):
            exams.append((start, tick['id']))
    if exams:
        links = ''.join(task(tasks[task_id]) for _, task_id in sorted(exams))
        school = '<small class="ov-kicker">College · upcoming assessments</small>' + task_list(links, 'Upcoming assessments')
    elif retakes:
        details_by_path = {link['path']: item for item in college if item['kind'] == 'Пересдача'
                           for link in item.get('links', []) if link.get('path')}
        links = ''.join(retake_row(retake, details_by_path.get(retake['path'], {})) for retake in retakes)
        school = '<small class="ov-kicker">Retake preparation</small>' + task_list(links, 'Retake preparation')
    else:
        school = '<p>No upcoming assessments.</p>'
    return card('Study & Projects', school, shade='lilac')


def overview(now, gaps, free, window, window_label, model, tasks, assigned, registry):
    focus = today_card(now, model['week']['days'][0]['entries'], tasks)
    window_text = f'{escape(window)} · {window_label}' if gaps else 'No free time left today.'
    available = card('Time', f'<div class="ov-amount">{free} <small>until midnight</small></div>'
                     + day_timeline(now, gaps, model) + f'<p>{window_text}</p><p class="ov-prayers">Prayers · —</p>', shade='mint')

    study = study_card(now, model['sections']['Колледж'], model['retakes'], tasks)

    sections = model['sections']
    arabic = sections['Арабский'][0]
    paid, used = arabic['paid'], arabic['used']
    remaining = max(0, paid-used)
    unit = 'lesson' if remaining == 1 else 'lessons'
    brief = f'{remaining} {unit} until the next payment'
    if arabic.get('nextLesson'):
        lesson = datetime.fromisoformat(arabic['nextLesson'])
        brief += f'<br>Next lesson · {lesson:%d.%m} · {lesson:%H:%M}'
    else:
        brief += '<br>Next lesson unscheduled'
    def area(title, key, text):
        query = urlencode({'vault': VAULT.name, 'jeryCard': key})
        url = escape('obsidian://jery-dashboard?' + query, quote=True)
        group = title.split(' · ', 1)[0]
        accent = model['colors'].get(group, '')
        style = f' style="--jd-accent:{accent}"' if re.fullmatch(r'#[0-9a-fA-F]{6}', accent) else ''
        display_title = {'Арабский': 'Arabic', 'Английский': 'English', 'DevOps · Школа 21': 'DevOps · School 21'}.get(title, title)
        return (f'<a class="ov-area" href="{url}"{style}><span class="jd-tab-title">'
                f'<span aria-hidden="true" data-study-icon="{escape(group, quote=True)}"></span>'
                f'<strong>{escape(display_title)}</strong></span><small>{text}</small></a>')
    step = next((o for o in sections['DevOps'] if o['tick']['status']==0 and not o.get('unverified')),None)
    sql = next((o for o in sections['SQL'] if not o.get('initial')),None)
    english = sorted(((event['start'],o) for o in sections['Английский'] for event in o.get('appointments',[]) if event.get('start')), key=lambda pair:pair[0])
    areas = [area('Арабский', arabic['key'], brief)]
    if english:
        _, lesson = english[0]
        areas.append(area('Английский',lesson['key'],'Scheduled · '+escape(lesson['title'])))
    else:
        areas.append(area('Английский','en-reading','No lessons scheduled'))
    if step:
        areas.append(area('DevOps · Школа 21',step['key'],f'DO6 · step {step["step"]} of {len(sections["DevOps"])}'))
    else:
        areas.append(note(VIEWS+'projects','DO6 roadmap'))
    if sql:
        areas.append(area('SQL',sql['key'],'SQLB1 · '+escape(sql['title'].split(' · ')[0])))
    else:
        areas.append(area('SQL',sections['SQL'][0]['key'],'SQLB1 · exercises') if sections['SQL'] else '')
    project_work = 'Assigned to me on GitHub · '+str(assigned) if assigned is not None else 'GitHub unavailable'
    areas.append(area(PROJECT_NAME,PROJECT_KEY,project_work))
    learning = card('Learning Tracks', '<div class="ov-areas">'+''.join(areas)+'</div>', shade='mint')
    finance = finance_card(registry, now.date())
    return grid([focus, study, learning, available, finance], 'ov-grid')
