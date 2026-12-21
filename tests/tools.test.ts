import { describe, expect, it } from 'vitest'
import {
  type Task,
  type Snapshot,
  newTask,
  empty,
  occurrence,
  localOccurrence,
  inDeviceTime,
  expand,
  today,
  sumDays,
} from '../src/model'
import { arrangeGroups, arrangementTask, findEntries, foldedRows } from '../src/toolsFind'
import { taskRef } from '../src/lists'
import {
  applyBulk,
  applyScopedEdit,
  timing,
  permittedScopes,
  selectionGroups,
  scheduleValues,
} from '../src/toolsBulk'
import { backup, restore } from '../src/imports'

const day = '2030-04-15'
const next = '2030-04-16'
const agenda = (...tasks: Task[]): Snapshot => ({ ...empty(), tasks })
const occ = (tasks: Task[]) => tasks.map((t) => occurrence(t))
const floating = (name: string, list = 'work') => newTask(list, null, null, name)
const timed = (name: string, start = 540, date = day) => newTask('work', date, start, name)

describe('group editing and postponing', () => {
  it('keeps reminder, calendar zone and the displayed hour when picking a quick date', () => {
    const task = {
      ...timed('Late call', 1425),
      timeZone: 'America/New_York',
      duration: 90,
      reminder: true,
      remindBefore: 10,
    }
    const original = localOccurrence(task)
    const result = applyBulk(agenda(task), [original], { kind: 'date', date: next })
    const [saved] = restore(backup(result)).tasks
    expect(saved).toMatchObject({
      timeZone: task.timeZone,
      duration: 90,
      reminder: true,
      remindBefore: 10,
    })
    expect(localOccurrence(saved)).toMatchObject({ date: next, start: original.start })
    expect(task.date).toBe(day)
  })
  it('moves an overnight selection once and keeps gaps, all-day boundaries and individual lengths', () => {
    const a = timed('A', 1435),
      b = timed('B', 600, next),
      c = newTask('inbox', day, null, 'Holiday')
    a.duration = 25
    const s = agenda(a, b, c)
    const rows = [...occ(s.tasks), occurrence(a)]
    expect(selectionGroups(rows).flat()).toHaveLength(3)
    const result = applyBulk(s, rows, { kind: 'drag', minutes: 1470, days: 1 })
    expect(result.tasks[0]).toMatchObject({ date: '2030-04-17', start: 25, duration: 25 })
    expect(result.tasks[1]).toMatchObject({ date: '2030-04-17', start: 630, duration: 60 })
    expect(result.tasks[2]).toMatchObject({ date: next, start: null })
    expect(
      applyBulk(s, rows, { kind: 'date', date: '2030-04-18', keepGaps: true }).tasks.map((t) => t.date),
    ).toEqual(['2030-04-18', '2030-04-19', '2030-04-18'])
    expect(applyBulk(s, [occurrence(c)], { kind: 'shift', minutes: 30 }).tasks[2].start).toBe(30)
    expect(applyBulk(s, [occurrence(b)], { kind: 'shift', minutes: -655 }).tasks[1]).toMatchObject({
      date: day,
      start: 1385,
    })
    expect(a.start).toBe(1435)
  })
  it('changes only specified fields and keeps the original duration when the start moves', () => {
    const row = occurrence(timed('Start'))
    expect(timing(row, { reminder: 5, repeat: 'FREQ=WEEKLY' })).toEqual({
      reminder: true,
      remindBefore: 5,
      rule: 'FREQ=WEEKLY',
    })
    expect(timing(row, { start: 990 })).toEqual({ start: 990, date: day })
    expect(timing(row, { start: 1380, end: 90 })).toMatchObject({ start: 1380, duration: 150 })
    expect(timing(row, { from: day, to: next, start: 1380, end: 60 })).toMatchObject({
      start: 1380,
      duration: 120,
    })
    expect(() => timing(row, { from: day, to: day, start: 1380, end: 60 })).toThrow('End must be')
    expect(() => timing(row, { repeat: 'FREQ=MINUTELY' })).toThrow('repeat')
  })
  it('uses the given time zone for new wall times and rejects a missing DST hour', () => {
    const source = timed('Local', 720, '2026-03-02')
    const row = occurrence(source)
    const result = applyBulk(agenda(source), [row], {
      kind: 'schedule',
      changes: { from: '2026-03-09', zone: 'America/New_York' },
    })
    expect(result.tasks[0]).toMatchObject({
      date: '2026-03-09',
      start: 720,
      timeZone: 'America/New_York',
    })
    expect(() => timing(row, { from: '2026-03-08', start: 150, zone: 'America/New_York' })).toThrow(
      'clock change',
    )
    expect(
      timing(row, { from: '2026-03-08', to: '2026-03-09', allDay: true, zone: 'America/New_York' }),
    ).toMatchObject({ start: null, duration: 1440 })
    expect(
      timing(row, { from: '2026-03-08', start: 90, end: 210, zone: 'America/New_York' }),
    ).toMatchObject({ duration: 60 })
    expect(() => timing(row, { zone: 'invalid/location' })).toThrow('Unknown time zone')
  })
  it('sets the chosen wall time across series from different zones without shifting their history', () => {
    const rule = 'FREQ=DAILY;COUNT=5'
    const all: Task = { ...timed('First'), rule, timeZone: 'UTC', skip: { [day]: { done: true } } }
    const future = { ...timed('Second'), rule, timeZone: 'Pacific/Honolulu' }
    const one = { ...timed('Third'), rule, timeZone: 'Europe/London' }
    const s = agenda(all, future, one)
    const zone = 'Asia/Tokyo'
    const changed = applyBulk(
      s,
      s.tasks.map((t) => localOccurrence(t, next)),
      { kind: 'schedule', changes: { from: next, start: 600, zone } },
      { [all.id]: 'all', [future.id]: 'following', [one.id]: 'one' },
    )
    const [whole, head, exception, tail] = changed.tasks
    expect(whole).toMatchObject({ date: day, start: 600, timeZone: zone })
    expect(localOccurrence(whole, day)).toMatchObject({ ...inDeviceTime(day, 540, 'UTC'), done: true })
    expect(head).toMatchObject({ date: day, start: 540, timeZone: future.timeZone, until: day })
    expect(tail).toMatchObject({ date: next, start: 600, timeZone: zone })
    expect(exception).toMatchObject({ date: day, start: 540, timeZone: one.timeZone })
    for (const t of [whole, tail, exception])
      expect(localOccurrence(t, next)).toMatchObject(inDeviceTime(next, 600, zone))
  })
  it('previews the same overnight end the editor saves, including newly scheduled rows', () => {
    const row = occurrence(floating('Night'))
    const change = { from: day, allDay: false, start: 1410 }
    expect(scheduleValues(row, change)).toEqual({ date: day, start: 1410, end: 30, to: next })
    expect(timing(row, { ...change, end: 45 })).toMatchObject({ date: day, start: 1410, duration: 75 })
  })
  it('accepts a zoned occurrence painted on a different local day, but detects stale times', () => {
    const t = { ...timed('West', 1435), timeZone: 'Pacific/Honolulu' }
    const s = agenda(t)
    const [row] = expand([t], sumDays(day, -1), sumDays(day, 2))
    expect(applyBulk(s, [row], { kind: 'priority', value: 3 }).tasks[0]).toMatchObject({
      timeZone: t.timeZone,
      priority: 3,
    })
    const moved = applyBulk(s, [row], { kind: 'date', date: '2030-04-20' }).tasks[0]
    expect(moved.timeZone).toBe(t.timeZone)
    expect(localOccurrence(moved)).toMatchObject({
      date: '2030-04-20',
      start: row.start,
    })
    expect(() => applyBulk(s, [{ ...row, start: 450 }], { kind: 'remove' })).toThrow('changed')
  })
  it('keeps unscheduled notes as notes, removes repeat/reminder data, and can schedule an evening', () => {
    const note = { ...timed('Note'), kind: 'note' as const, reminder: true, remindBefore: 30 }
    const clear = applyBulk(agenda(note), [occurrence(note)], { kind: 'clear' })
    expect(clear.tasks[0]).toMatchObject({
      kind: 'note',
      date: null,
      start: null,
      reminder: false,
      rule: '',
    })
    expect(
      applyBulk(clear, occ(clear.tasks), { kind: 'date', date: next, evening: true }).tasks[0],
    ).toMatchObject({ date: next, start: 1200, kind: 'note' })
  })
  it('rejects stale changes and invalid members before writing', () => {
    const s = agenda(timed('A'), floating('B')),
      rows = occ(s.tasks)
    expect(() => applyBulk(s, rows, { kind: 'shift', minutes: 15 })).toThrow('undated')
    expect(s.tasks[0].start).toBe(540)
    expect(() => applyBulk(s, [{ ...rows[0], title: 'old' }], { kind: 'remove' })).toThrow('changed')
    expect(() => applyBulk(s, rows, { kind: 'priority', value: 8 })).toThrow('priority')
    expect(() => applyBulk(s, rows, { kind: 'list', list: 'missing' })).toThrow('existing')
    expect(s.tasks).toHaveLength(2)
  })
})
describe('bulk repetition scope and history', () => {
  const series = () => ({ ...timed('Run'), rule: 'FREQ=DAILY;COUNT=5' })
  it('asks once per series at the earliest selected identity and never repeats a broad operation', () => {
    const source = series()
    const rows = expand([source], day, '2030-04-19')
    expect(permittedScopes(agenda(source), rows[0], { kind: 'priority', value: 1 })).toEqual([
      'one',
      'all',
    ])
    expect(permittedScopes(agenda(source), rows[2], { kind: 'priority', value: 1 })).toEqual([
      'one',
      'following',
      'all',
    ])
    expect(selectionGroups([rows[2], rows[1], rows[1]])[0]).toEqual([rows[1], rows[2]])
    const shift = { kind: 'drag' as const, minutes: 20, days: 0 }
    const part = applyBulk(agenda(source), [rows[2], rows[1]], shift)
    expect(expand(part.tasks, day, '2030-04-19').map((t) => t.start)).toEqual([540, 560, 560, 540, 540])
    const future = applyBulk(agenda(source), [rows[2], rows[1]], shift, { [source.id]: 'following' })
    expect(expand(future.tasks, day, '2030-04-19').map((t) => t.start)).toEqual([
      540, 560, 560, 560, 560,
    ])
    const all = applyBulk(agenda(source), [rows[2], rows[1]], shift, { [source.id]: 'all' })
    expect(expand(all.tasks, day, '2030-04-19').map((t) => t.start)).toEqual([560, 560, 560, 560, 560])
    expect(() => applyBulk(agenda(source), rows, { kind: 'date', date: next })).toThrow(
      'shift the group',
    )
    expect(() =>
      applyBulk(agenda(source), [rows[1]], { kind: 'schedule', changes: { repeat: 'FREQ=MONTHLY' } }),
    ).toThrow('occurrences')
  })
  it('retains independently moved starts, edits and cancellations across a broad drag', () => {
    const source: Task = series()
    source.skip[next] = { date: day, start: 480, title: 'Exceptions' }
    source.skip['2030-04-17'] = null
    const row = occurrence(source, next)
    const result = applyBulk(
      agenda(source),
      [row],
      { kind: 'drag', minutes: 1475, days: 1 },
      { [source.id]: 'all' },
    )
    expect(result.tasks[0]).toMatchObject({ date: next, start: 575 })
    expect(result.tasks[0].skip['2030-04-17']).toMatchObject({
      date: next,
      start: 515,
      title: 'Exceptions',
    })
    expect(result.tasks[0].skip['2030-04-18']).toBeNull()
    expect(restore(backup(result))).toEqual(result)
  })
  it('resizes a moved occurrence without copying its start or overriding frozen reminders', () => {
    const source: Task = { ...series(), duration: 60, reminder: true, remindBefore: 10 }
    source.skip[day] = { done: true }
    source.skip[next] = { date: '2030-04-17', start: 780, duration: 90, title: 'Special' }
    const occ = occurrence(source, next)
    const result = applyScopedEdit(
      agenda(source),
      {
        occ,
        patch: { date: occ.date, start: occ.start, duration: 105 },
      },
      'all',
    )
    const [saved] = restore(backup(result)).tasks
    expect(occurrence(saved, day)).toMatchObject({ start: 540, duration: 60, done: true })
    expect(occurrence(saved, next)).toMatchObject({
      date: '2030-04-17',
      start: 780,
      duration: 105,
      title: 'Special',
    })
    expect(occurrence(saved, '2030-04-17')).toMatchObject({
      start: 540,
      duration: 105,
      reminder: true,
      remindBefore: 10,
    })
  })

  it('applies companion fields once when shifting the tail of a series', () => {
    const source: Task = series()
    source.skip[next] = { date: day, start: 480, title: 'Old' }
    source.skip['2030-04-17'] = { title: 'Exception', start: 720 }
    const result = applyScopedEdit(
      agenda(source),
      {
        occ: occurrence(source, next),
        patch: { title: 'Revised', date: next, priority: 2 },
      },
      'following',
    )
    const [head, tail] = restore(backup(result)).tasks
    expect(occurrence(head, day)).toMatchObject({ date: day, title: 'Run', start: 540 })
    expect(occurrence(tail, '2030-04-17')).toMatchObject({
      date: next,
      start: 480,
      title: 'Revised',
      priority: 2,
    })
    expect(occurrence(tail, '2030-04-18')).toMatchObject({
      date: '2030-04-18',
      start: 720,
      title: 'Revised',
      priority: 2,
    })
    expect(expand(result.tasks, day, '2030-04-21')).toHaveLength(5)
  })

  it('can separately unschedule, copy, complete, reopen or delete only the selected instances', () => {
    const source = series(),
      s = agenda(source),
      rows = expand(s.tasks, day, '2030-04-19')
    const clear = applyBulk(s, [rows[1]], { kind: 'clear' })
    expect(clear.tasks[0].skip[next]).toBeNull()
    expect(clear.tasks[1].date).toBeNull()
    const copies = applyBulk(s, rows.slice(0, 2), { kind: 'duplicate' })
    expect(copies.tasks.slice(1).map((t) => t.date)).toEqual([day, next])
    const complete = applyBulk(s, [rows[1]], { kind: 'status', value: 'done' })
    expect(occurrence(complete.tasks[0], next).done).toBe(true)
    const reopen = applyBulk(complete, [occurrence(complete.tasks[0], next)], {
      kind: 'status',
      value: 'open',
    })
    expect(occurrence(reopen.tasks[0], next).done).toBe(false)
    expect(applyBulk(s, rows.slice(1, 3), { kind: 'remove' }).tasks[0].skip).toEqual({
      [next]: null,
      '2030-04-17': null,
    })
    expect(applyBulk(s, [rows[1]], { kind: 'remove' }, { [source.id]: 'all' }).tasks).toHaveLength(0)
    expect(applyBulk(s, [rows[2]], { kind: 'clear' }, { [source.id]: 'all' }).tasks[0]).toMatchObject({
      date: null,
      start: null,
      rule: '',
      skip: {},
    })
  })
})
describe('tags, task trees and status', () => {
  it('adds and removes selected tags without replacing other tags', () => {
    const s = agenda(
      { ...floating('A'), tags: ['first', 'brief'] },
      { ...floating('B'), tags: ['second'] },
    )
    const after = applyBulk(s, occ(s.tasks), {
      kind: 'tags',
      add: ['alpha', 'brief'],
      remove: ['first'],
    })
    expect(after.tasks.map((t) => t.tags)).toEqual([
      ['brief', 'alpha'],
      ['second', 'alpha', 'brief'],
    ])
    expect(s.tasks[0].tags).toEqual(['first', 'brief'])
  })
  it('updates tags per series and per exception without rewriting closed history', () => {
    const first: Task = { ...timed('First'), rule: 'FREQ=DAILY', tags: ['first', 'old'] }
    const second: Task = { ...timed('Second'), rule: 'FREQ=DAILY', tags: ['second', 'old'] }
    first.skip[day] = { done: true }
    first.skip[next] = { tags: ['special', 'old'], start: 660, single: true }
    first.skip['2030-04-17'] = null
    second.skip[next] = { tags: ['local'] }
    second.skip['2030-04-17'] = { tags: ['frozen', 'old'], abandoned: true }
    const s = agenda(first, second)
    const changed = applyBulk(
      s,
      [occurrence(first, day), occurrence(second, next)],
      { kind: 'tags', add: ['new'], remove: ['old'] },
      { [first.id]: 'all', [second.id]: 'following' },
    )
    const [all, head, tail] = changed.tasks
    expect(all.tags).toEqual(['first', 'new'])
    expect(all.skip[next]).toEqual({ tags: ['special', 'new'], start: 660, single: true })
    expect(occurrence(all, day).tags).toEqual(['first', 'old'])
    expect(all.skip['2030-04-17']).toBeNull()
    expect(head.tags).toEqual(['second', 'old'])
    expect(tail.tags).toEqual(['second', 'new'])
    expect(occurrence(tail, next).tags).toEqual(['local', 'new'])
    expect(occurrence(tail, '2030-04-17').tags).toEqual(['frozen', 'old'])
    expect(first.skip[next]?.tags).toEqual(['special', 'old'])
    expect(second.skip[next]?.tags).toEqual(['local'])
  })
  it.each(['one', 'following'] as const)(
    'refuses a parent move or recursive deletion that would widen the child scope %s',
    (scope) => {
      const parent = timed('Parent')
      const child = { ...timed('Child'), parent: parent.id, rule: 'FREQ=DAILY' }
      const sibling = { ...floating('Sibling'), parent: parent.id }
      const s = agenda(parent, child, sibling)
      const original = structuredClone(s)
      const rows = [occurrence(child, next), occurrence(parent)]
      const move = { kind: 'list' as const, list: 'study' }
      const remove = { kind: 'remove' as const, children: true }
      const scopes = { [child.id]: scope }
      expect(() => applyBulk(s, rows, remove, scopes)).toThrow('Include subtasks')
      expect(() => applyBulk(s, rows, move, scopes)).toThrow('subtask')
      expect(s).toEqual(original)
      const individual = applyBulk(s, [rows[0]], move, scopes)
      expect(occurrence(individual.tasks[1], day).list).toBe('work')
      expect(individual.tasks[0]).toEqual(parent)
      const kept = applyBulk(s, rows, { kind: 'remove' }, scopes)
      expect(kept.tasks.map((t) => t.id)).toEqual([child.id, sibling.id])
      expect(kept.trash.find((entry) => entry.task.id === child.id)?.scope).toBe(scope)
      const whole = { [child.id]: 'all' as const }
      expect(applyBulk(s, rows, move, whole).tasks.every((t) => t.list === 'study')).toBe(true)
      expect(applyBulk(s, rows, remove, whole).tasks).toHaveLength(0)
    },
  )
  it('only considers descendants of a parent actually removed, including nested branches', () => {
    const root = { ...timed('Root'), rule: 'FREQ=DAILY' }
    const parent = { ...timed('Parent'), parent: root.id }
    const child = { ...timed('Child'), parent: parent.id, rule: 'FREQ=DAILY' }
    const s = agenda(root, parent, child)
    const rows = [occurrence(root), occurrence(child)]
    const remove = { kind: 'remove' as const, children: true }
    expect(() => applyBulk(s, rows, remove, { [root.id]: 'all' })).toThrow('Include subtasks')
    const partial = applyBulk(s, rows, remove)
    expect(partial.tasks).toHaveLength(3)
    expect(partial.trash.map((e) => e.scope)).toEqual(['one', 'one'])
  })
  it('allows a single child occurrence when a parent move leaves its own section intact', () => {
    const parent = { ...timed('Parent'), section: 'a' }
    const child = { ...timed('Child'), parent: parent.id, section: 'b', rule: 'FREQ=DAILY' }
    const s = agenda(parent, child)
    s.lists.find((l) => l.id === 'work')!.sections = ['a', 'b', 'c'].map((id) => ({ id, title: id }))
    const moved = applyBulk(s, occ(s.tasks), { kind: 'list', list: 'work', section: 'c' })
    expect(moved.tasks[0].section).toBe('c')
    expect(moved.tasks[1].section).toBe('b')
    expect(occurrence(moved.tasks[1], day).section).toBe('c')
    expect(occurrence(moved.tasks[1], next).section).toBe('b')
  })
  it('prevents parent cycles, moves branches once and deletes only confirmed descendants', () => {
    const parent = floating('Parent'),
      child = { ...floating('Child'), parent: parent.id },
      grand = { ...floating('Grandchild'), parent: child.id },
      other = floating('Other', 'study')
    const s = agenda(parent, child, grand, other)
    expect(() => applyBulk(s, [occurrence(parent)], { kind: 'parent', parent: grand.id })).toThrow(
      'outside',
    )
    expect(() => applyBulk(s, [occurrence(parent)], { kind: 'parent', parent: other.id })).toThrow(
      'same list',
    )
    const moved = applyBulk(s, occ([parent, child]), { kind: 'list', list: 'study' })
    expect(moved.tasks.every((t) => t.list === 'study')).toBe(true)
    const copies = applyBulk(s, occ([parent, child]), { kind: 'duplicate' })
    expect(copies.tasks).toHaveLength(7)
    expect(copies.tasks[5].parent).toBe(copies.tasks[4].id)
    const keep = applyBulk(s, [occurrence(parent)], { kind: 'remove' })
    expect(keep.tasks).toHaveLength(3)
    expect(keep.tasks[0].parent).toBeUndefined()
    const remove = applyBulk(s, occ([parent, child]), { kind: 'remove', children: true })
    expect(remove.tasks).toEqual([other])
  })
  it('moves a parent and selected child together with one occurrence from a separate series', () => {
    const p = floating('Parent'),
      child = { ...floating('Child'), parent: p.id }
    const series = { ...timed('One'), rule: 'FREQ=DAILY' }
    const s = agenda(p, child, series)
    const next = applyBulk(s, occ(s.tasks), { kind: 'list', list: 'study' })
    expect(next.tasks[1]).toMatchObject({ list: 'study', parent: p.id })
    expect(next.tasks[2].list).toBe('work')
    expect(next.tasks[2].skip[day]?.list).toBe('study')
  })
  it('rejects invalid pasted recurrence dates without interrupting search', () => {
    const source = { ...timed('A'), rule: 'FREQ=DAILY' }
    expect(
      findEntries(agenda(source), taskRef(occurrence(source)).replace(day, '2030-14-55')).size,
    ).toBe(0)
  })
  it('turns an undated completion into all-day history, then restores no date on reopen', () => {
    const s = agenda(floating('A'))
    const complete = applyBulk(s, occ(s.tasks), { kind: 'status', value: 'abandoned' })
    expect(complete.tasks[0]).toMatchObject({
      abandoned: true,
      completedOn: today(),
      date: today(),
      start: null,
    })
    const reopen = applyBulk(complete, occ(complete.tasks), { kind: 'status', value: 'open' })
    expect(reopen.tasks[0]).toMatchObject({ abandoned: false, date: null, start: null })
    const note = agenda({ ...floating('Note'), kind: 'note' })
    expect(() => applyBulk(note, occ(note.tasks), { kind: 'status', value: 'done' })).toThrow(
      'Only tasks',
    )
  })
})

describe('Arrange and search catalogue', () => {
  it('keeps empty choices, open undated tasks, independent group filters and matching capture defaults', () => {
    const s = agenda(
      floating('A'),
      { ...floating('B'), kind: 'note', tags: ['docs'] },
      timed('Later', 600, next),
      timed('Past', 600, sumDays(day, -1)),
      { ...floating('C'), done: true },
      floating('Hidden', 'study'),
    )
    s.lists.find((l) => l.id === 'study')!.archived = true
    const byList = arrangeGroups(s, { by: 'list' }, '', false, day)
    expect(byList.groups[0].rows.map((r) => r.o.title).sort()).toEqual(['A', 'B'])
    expect(byList.choices.map((c) => c.key)).toEqual(['inbox', 'work'])
    expect(arrangeGroups(s, { by: 'tag', tag: 'absent' }, '', false, day)).toMatchObject({
      value: 'absent',
      groups: [],
    })
    expect(arrangeGroups(s, { by: 'priority', priority: '2' }, '', false, day)).toMatchObject({
      value: '2',
      groups: [],
    })
    expect(
      arrangeGroups(s, { by: 'list', hideNotes: true, overdue: true }, '', false, day)
        .groups[0].rows.map((r) => r.o.title)
        .sort(),
    ).toEqual(['A', 'Past'])
    expect(arrangementTask(s, { by: 'list', list: 'work' }, 'Draft')).toMatchObject({
      list: 'work',
      date: null,
    })
    expect(arrangementTask(s, { by: 'tag', tag: 'docs' }, 'Draft').tags).toEqual(['docs'])
    expect(arrangementTask(s, { by: 'priority', priority: '3', list: 'work' }, 'Draft')).toMatchObject({
      priority: 3,
      list: 'inbox',
    })
  })
  it('shows matching descendants when their parent is filtered and collapses only the current branch', () => {
    const parent = floating('First')
    const s = agenda(parent, { ...floating('Child'), parent: parent.id }, floating('Third'))
    const rows = arrangeGroups(s, { by: 'list' }, '').groups[0].rows
    const collapsed = foldedRows(rows, new Set([JSON.stringify(['g', parent.id])]), 'g')
    expect(collapsed.map((o) => o.o.title).sort()).toEqual(['First', 'Third'])
    expect(arrangeGroups(s, { by: 'list' }, 'Child').groups[0].rows[0].depth).toBe(0)
    expect(arrangeGroups(s, { by: 'list', flat: true }, '').groups[0].rows.every((r) => !r.depth)).toBe(
      true,
    )
  })
  it('ranks exact names before details, resolves the occurrence, and exposes list, tag, folder and smart filters', () => {
    const source = { ...timed('Brief'), rule: 'FREQ=WEEKLY' }
    const s = agenda(
      { ...floating('Extra'), notes: 'A'.repeat(65) + ' brief ' + 'B'.repeat(120), tags: ['brief'] },
      source,
      {
        ...floating('Запись'),
        kind: 'note',
        checks: [{ id: 'one', title: 'Brief макет', done: false }],
      },
    )
    s.lists[1].folder = 'Brief folder'
    s.lists[1].title = 'Brief list'
    const hits = findEntries(s, 'brief', false, day)
    expect(hits.get('tasks')?.map((h) => h.name)).toEqual(['Brief', 'Extra'])
    expect(hits.get('tasks')?.[1].snippet).toMatch(/^….*brief.*…$/)
    expect(hits.get('notes')).toHaveLength(1)
    expect(hits.get('lists')?.map((h) => h.target)).toEqual([
      { query: 'folder:Brief folder' },
      { list: 'work' },
    ])
    expect(hits.get('tags')?.[0].target).toEqual({ query: '#brief' })
    expect(findEntries(s, 'сегодня', true, day).get('filters')?.[0].target).toEqual({ smart: 'today' })
    const ref = taskRef(occurrence(source, '2030-05-06'))
    expect(findEntries(s, ref).get('tasks')?.[0].target).toMatchObject({
      id: source.id,
      date: '2030-05-06',
    })
  })
})
