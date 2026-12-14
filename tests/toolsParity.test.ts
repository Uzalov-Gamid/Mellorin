import { describe, expect, it } from 'vitest'
import {
  empty,
  expand,
  localOccurrence,
  newTask,
  occurrence,
  type Snapshot,
  type Task,
} from '../src/model'
import { applyBulk, permittedScopes, scheduleValues, timing } from '../src/toolsBulk'
import { previewLegacy } from '../src/toolsLegacy'
import { arrangeGroups, arrangementTask, findEntries } from '../src/toolsFind'
import { backup, restore } from '../src/imports'
import { catalogue } from '../src/lists'
import { replay } from '../src/history'
import { applyTemplate } from '../src/editorModel'

const start = '2030-04-15',
  second = '2030-04-16',
  third = '2030-04-17',
  last = '2030-04-18'
function series(): Task {
  return {
    ...newTask('work', start, 480, 'Rehearsal'),
    rule: 'FREQ=DAILY;COUNT=4',
    timeZone: 'Europe/London',
    until: '2030-04-20',
    repeatFrom: 'completion',
    notes: 'Start slowly',
    extra: ['2030-04-20'],
    tags: ['strings'],
    checks: [{ id: 'check', title: 'Tune', done: true }],
    skip: {
      [start]: { done: true, completedOn: start },
      [second]: {
        title: 'Double rehearsal',
        start: 600,
        date: third,
        checks: [{ id: 'check', title: 'Tune twice', done: true }],
      },
      [third]: { title: 'Bonus', abandoned: false },
      [last]: null,
    },
  }
}
const project = (...tasks: Task[]): Snapshot => ({ ...empty(), tasks })
const imported = (value: unknown, s = empty()) => previewLegacy(s, JSON.stringify(value))!
const copy = { kind: 'duplicate' } as const
const stop = { kind: 'status', value: 'abandoned' } as const
const reopen = { kind: 'status', value: 'open' } as const

describe('times without an end', () => {
  it('distinguishes point times, undated entries, day-only dates and invalid negative intervals during import', () => {
    const at = start + 'T09:30:00+03:00'
    const item = { pid: 'p', title: 'Tune', start: at }
    const view = imported({
      calendarSchema: 1,
      week: { projects: { p: 'Practice' }, days: [] },
      tasks: {
        at: { ...item, end: at },
        missing: item,
        sameInstant: { ...item, end: start + 'T06:30:00Z' },
        dueOnly: { pid: 'p', title: 'Deadline', end: at },
        allDay: { ...item, allDay: true, end: at },
        dateOnly: { ...item, start },
        undated: { pid: 'p', title: 'Inbox' },
        invalid: { ...item, end: start + 'T09:29:00+03:00' },
      },
    })
    expect(view).toMatchObject({ added: 7, skipped: 1 })
    const tasks = view.data.tasks
    for (const t of tasks.slice(0, 4)) expect(t).toMatchObject({ start: 570, duration: 0 })
    for (const t of tasks.slice(4, 6)) expect(t).toMatchObject({ start: null, duration: 1440 })
    expect(tasks[6]).toMatchObject({ date: null, start: null })
    expect(restore(backup(view.data))).toEqual(view.data)
  })

  it('keeps points in single-day archives when the old source has no task interval', () => {
    const view = imported({
      schema: 1,
      tasks: {
        a: { pid: 'p', title: 'A' },
        b: { pid: 'p', title: 'B' },
        c: { pid: 'p', title: 'C' },
        d: { pid: 'p', title: 'D' },
      },
      day: {
        date: start,
        entries: [
          { id: 'a', start: 610, end: 610 },
          { id: 'b', start: 640 },
          { id: 'c', start: 665, end: 680, occurrenceMinutes: 0 },
          { id: 'd', start: 700, end: 745 },
        ],
      },
    })
    expect(view.data.tasks.map((t) => [t.start, t.duration])).toEqual([
      [610, 0],
      [640, 0],
      [665, 0],
      [700, 45],
    ])
  })

  it('preserves point times through shifts, changes and copies, with explicit controls for adding an end', () => {
    const task = { ...newTask('work', start, 575, 'Tune'), duration: 0 }
    const row = occurrence(task)
    expect(scheduleValues(row, {})).toEqual({ date: start, start: 575, end: null, to: null })
    expect(timing(row, { start: 600 })).toMatchObject({ start: 600, duration: 0 })
    expect(timing(row, { noEnd: false })).toMatchObject({ start: 575, duration: 60 })
    expect(timing(row, { end: 575 })).toMatchObject({ start: 575, duration: 1440 })
    expect(timing(row, { allDay: true })).toMatchObject({ start: null, duration: 60 })
    expect(applyBulk(project(task), [row], { kind: 'clear' }).tasks[0]).toMatchObject({
      start: null,
      date: null,
      duration: 60,
    })
    expect(timing(row, { end: 600 })).toMatchObject({ start: 575, duration: 25 })
    expect(applyBulk(project(task), [row], { kind: 'shift', minutes: 50 }).tasks[0]).toMatchObject({
      start: 625,
      duration: 0,
    })
    expect(applyBulk(project(task), [row], copy).tasks[1].duration).toBe(0)
    const ordinary = { ...task, id: 'other', duration: 30 }
    const edited = applyBulk(project(task, ordinary), [row, occurrence(ordinary)], {
      kind: 'schedule',
      changes: { noEnd: true },
    })
    expect(edited.tasks.map((t) => t.duration)).toEqual([0, 0])
  })
})

describe('whole-series actions', () => {
  it('creates one independent schedule with its original zone, exceptions and new check IDs from several selected dates', () => {
    const task = { ...series(), uid: 'external', source: 'source' }
    const s = project(task)
    s.sources.push({ id: 'source', title: 'Feed', list: 'work', kind: 'ics', updated: 1 })
    const rows = [third, second, second].map((at) => localOccurrence(task, at))
    expect(permittedScopes(s, rows[0], copy)).toEqual(['one', 'all'])
    const out = applyBulk(s, rows, copy, { [task.id]: 'all' })
    expect(out.tasks).toHaveLength(2)
    const clone = out.tasks[1]
    expect(clone).toMatchObject({
      date: start,
      start: 480,
      rule: task.rule,
      until: task.until,
      timeZone: task.timeZone,
      extra: task.extra,
      repeatFrom: task.repeatFrom,
    })
    expect(clone.id).not.toBe(task.id)
    expect(clone.source).toBeUndefined()
    expect(clone.uid).toBeUndefined()
    expect(clone.checks[0].done).toBe(false)
    expect(clone.checks[0].id).not.toBe('check')
    expect(clone.skip[start]).toBeUndefined()
    expect(clone.skip[last]).toBeNull()
    expect(clone.skip[second]).toMatchObject({
      date: third,
      start: 600,
      checks: [{ id: clone.checks[0].id, title: 'Tune twice', done: false }],
    })
    expect(clone.skip[third]).toEqual({ title: 'Bonus' })
    expect(clone.extra).not.toBe(task.extra)
    expect(clone.tags).not.toBe(task.tags)
    expect(task.skip[start]?.done).toBe(true)
    expect(task.skip[second]?.checks?.[0].done).toBe(true)
    expect(restore(backup(out))).toEqual(out)
    expect(
      applyBulk(s, rows, copy)
        .tasks.slice(1)
        .map((v) => v.rule),
    ).toEqual(['', ''])
    expect(() => applyBulk(s, rows, copy, { [task.id]: 'following' })).toThrow('copy')
  })

  it('copies a selected child series just once alongside two individual dates of its parent', () => {
    const parent = series(),
      child = { ...series(), parent: parent.id, title: 'Child' }
    const rows = [
      localOccurrence(parent, second),
      localOccurrence(parent, third),
      localOccurrence(child, third),
    ]
    const out = applyBulk(project(parent, child), rows, copy, { [child.id]: 'all' })
    expect(out.tasks).toHaveLength(5)
    const copies = out.tasks.slice(2)
    expect(copies.filter((c) => c.rule)).toHaveLength(1)
    expect(copies[1].parent).toBe(copies[0].id)
  })

  it('retains the parent when changing section and transfers a whole repeating branch to another list', () => {
    const parent = series(),
      child = { ...series(), title: 'Tuning', parent: parent.id }
    const s = project(parent, child)
    s.lists.find((l) => l.id === 'work')!.sections = [{ id: 'one', title: 'One' }]
    const sameList = { kind: 'list', list: 'work', section: 'one' } as const
    const single = applyBulk(s, [localOccurrence(child, third)], sameList)
    expect(occurrence(single.tasks[1], third)).toMatchObject({ parent: parent.id, section: 'one' })
    const all = applyBulk(s, [localOccurrence(child, third)], sameList, { [child.id]: 'all' })
    expect(all.tasks[1]).toMatchObject({ parent: parent.id, section: 'one' })
    const moved = applyBulk(
      s,
      [localOccurrence(parent, second)],
      { kind: 'list', list: 'study' },
      { [parent.id]: 'all' },
    )
    expect(moved.tasks[1]).toMatchObject({ parent: parent.id, list: 'study' })
    expect(moved.tasks[0].list).toBe('study')
    expect(moved.tasks[0].skip[last]).toBeNull()
    expect(restore(backup(moved))).toEqual(moved)
  })

  it('stops a series at a moved date, keeps closed history visible and restores its rule and exceptions', () => {
    const t = series(),
      s = project(t)
    const selected = [start, third, second].map((at) => localOccurrence(t, at))
    const out = applyBulk(s, selected, stop, { [t.id]: 'all' })
    const restored = restore(backup(out))
    expect(restored.tasks[0]).toMatchObject({ rule: t.rule, abandoned: true, abandonedOn: second })
    expect(catalogue(restored, 'abandoned', start).map((o) => o.original)).toEqual([second])
    expect(catalogue(restored, 'completed', start).map((o) => o.original)).toEqual([start])
    expect(
      expand(restored.tasks, start, '2030-04-30')
        .map((o) => o.original)
        .sort(),
    ).toEqual([start, second])
    const [stopped] = catalogue(restored, 'abandoned', start)
    expect(stopped.date).toBe(third)
    expect(permittedScopes(restored, stopped, reopen)).toEqual(['all'])
    const resumed = applyBulk(restored, [stopped], reopen)
    expect(resumed.tasks[0].abandonedOn).toBeUndefined()
    expect(resumed.tasks[0].completedOn).toBeUndefined()
    expect(resumed.tasks[0].rule).toBe(t.rule)
    expect(resumed.tasks[0].skip[last]).toBeNull()
    expect(occurrence(resumed.tasks[0], second)).toMatchObject({
      date: third,
      title: 'Double rehearsal',
      start: 600,
    })
    expect(occurrence(resumed.tasks[0], start).done).toBe(true)
    expect(
      expand(resumed.tasks, start, '2030-04-30')
        .map((o) => o.original)
        .sort(),
    ).toEqual([start, second, third, '2030-04-20'])
    expect(applyBulk(s, [selected[1]], stop).tasks[0].abandoned).not.toBe(true)
    const duplicate = applyBulk(restored, [stopped], copy, { [t.id]: 'all' }).tasks[1]
    expect(duplicate.abandonedOn).toBeUndefined()
    expect(expand([duplicate], start, '2030-04-30')).toHaveLength(4)
  })
})

const template = {
  schema: 1,
  id: 'original-template',
  name: 'Morning practice',
  content: {
    kind: 'TASK',
    title: 'Rehearse',
    body: 'Practice at https://example.test/never-import',
    priority: 3,
    tags: ['music', 'strings', 'music'],
    items: ['Read', 'Tune'],
    account: 'never-import',
    token: 'never-import',
  },
}
const note = {
  ...template,
  id: 'note',
  content: { ...template.content, kind: 'NOTE', priority: 0, items: [] },
}
describe('legacy template files and directory', () => {
  it('sanitizes fields, never imports hidden settings, and lets the template be applied to a different list', () => {
    const before = empty(true)
    const preview = imported(template, before)
    expect(preview).toMatchObject({ templates: 1, added: 0, lists: 0, existing: 0, skipped: 0 })
    expect(preview.warnings.join(' ')).toContain('Ссылки')
    expect(before.templates).toHaveLength(0)
    const after = restore(backup(preview.data))
    expect(after.templates[0]).toMatchObject({
      templateName: 'Morning practice',
      title: 'Rehearse',
      kind: 'task',
      priority: 2,
      tags: ['music', 'strings'],
      notes: 'Practice at […]',
    })
    expect(JSON.stringify(preview)).not.toMatch(/never-import|original-template|example\.test/)
    const draft = applyTemplate(newTask('study', start, 540), after.templates[0])
    expect(draft).toMatchObject({
      list: 'study',
      date: start,
      start: 540,
      checks: [
        { title: 'Read', done: false },
        { title: 'Tune', done: false },
      ],
    })
    expect(draft.checks[0].id).not.toBe(after.templates[0].checks[0].id)
    after.templates[0].templateName = 'Local edit'
    const again = imported(template, after)
    expect(again).toMatchObject({ templates: 0, existing: 1 })
    expect(again.data).toBe(after)
    expect(again.data.templates[0].templateName).toBe('Local edit')
  })
  it('combines multiple templates by ID, never by title, and rejects malformed or mixed files', () => {
    const before = empty()
    const preview = imported([template, template, note], before)
    expect(preview).toMatchObject({ templates: 2, existing: 1 })
    const after = preview.data
    expect(after.templates[1]).toMatchObject({ kind: 'note', priority: 0, checks: [] })
    const undone = replay(after, { before, after })
    expect(undone.templates).toHaveLength(0)
    expect(replay(undone, { before, after }, true).templates).toEqual(after.templates)
    for (const bad of [
      { ...template, schema: 2 },
      { ...template, id: '__proto__' },
      { ...template, content: { ...template.content, items: [{ title: 'wrong' }] } },
      [template, { calendarSchema: 1, tasks: {} }],
    ])
      expect(imported(bad)).toBeNull()
  })
  it('keeps unused tags and empty folders discoverable and undoes a directory-only import', () => {
    const file = {
      calendarSchema: 1,
      tasks: {},
      week: { days: [], projects: {} },
      calendarPickers: { tags: { empty: {}, study: {} }, folders: { a: 'College', b: 'College' } },
    }
    const before = empty()
    before.settings[0].savedTags = ['study']
    const preview = imported(file, before)
    expect(preview).toMatchObject({
      savedTags: ['empty'],
      savedFolders: ['College'],
      lists: 0,
      added: 0,
    })
    const after = restore(backup(preview.data))
    expect(findEntries(after, 'empty').get('tags')?.[0].target).toEqual({ query: '#empty' })
    expect(findEntries(after, 'College').get('lists')?.[0].target).toEqual({ query: 'folder:College' })
    const prefs = { by: 'tag', tag: 'empty' } as const
    expect(arrangeGroups(after, prefs, '').value).toBe('empty')
    expect(arrangementTask(after, prefs, 'Warmup').tags).toEqual(['empty'])
    expect(imported(file, after).data).toBe(after)
    const undone = replay(after, { before, after })
    expect(undone.settings[0].savedFolders).toBeUndefined()
    expect(undone.settings[0].savedTags).toEqual(['study'])
    expect(replay(undone, { before, after }, true).settings[0].savedFolders).toEqual(['College'])
  })
  it('keeps a legacy stopped series stopped after import and opens it only on request', () => {
    const out = imported({
      calendarSchema: 1,
      week: { projects: { p: 'Practice' }, days: [] },
      tasks: {
        t: {
          id: 't',
          pid: 'p',
          title: 'Etudes',
          status: -1,
          start,
          allDay: true,
          repeatFlag: 'RRULE:FREQ=DAILY',
        },
      },
    }).data
    expect(expand(out.tasks, start, last)).toHaveLength(1)
    const [row] = catalogue(out, 'abandoned', start)
    expect(row).toMatchObject({ original: start, abandoned: true, recurring: true })
    const resumed = applyBulk(out, [row], reopen)
    expect(expand(resumed.tasks, start, last)).toHaveLength(4)
  })
})
