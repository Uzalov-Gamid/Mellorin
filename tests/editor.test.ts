import { describe, it, expect } from 'vitest'
import { empty, expand, newTask, occurrence, type Task, type Fields } from '../src/model'
import {
  applyTemplate,
  asFields,
  asReminder,
  changedTask,
  changeRule,
  childTasks,
  cleanFields,
  createTemplate,
  daySpan,
  duplicateTask,
  editedEnd,
  emptyContent,
  endDate,
  initialFields,
  listLabel,
  parseTags,
  presets,
  reminderOffset,
  reordered,
  repeated,
  spanDuration,
  toggleWeekday,
  validLocation,
  withChecklist,
} from '../src/editorModel'
import { backup, restore } from '../src/imports'
import { parentsFor } from '../src/lists'

const date = '2030-04-15'
const make = (initial: Partial<Task> = {}): Task => ({
  ...newTask('work', date, 600, 'Read report'),
  checks: [
    { id: 'one', title: 'Preview', done: true },
    { id: 'two', title: 'Edit', done: false },
  ],
  tags: ['a', 'b'],
  priority: 2,
  notes: 'Technical review',
  ...initial,
})
const draft = (initial: Partial<Task> = {}): Fields => initialFields(make(initial))
describe('local templates and drafts', () => {
  it('saves content without assignment, schedule or external identity', () => {
    const source = make({
      uid: 'cal:1',
      source: 'ext',
      rule: 'FREQ=DAILY',
      parent: 'parent',
      section: 'section',
      done: true,
      abandoned: false,
      completedOn: date,
      reminder: true,
      remindBefore: 10,
    })
    const t = createTemplate(' Checklist ', source)
    expect(t).toMatchObject({
      title: source.title,
      templateName: 'Checklist',
      kind: 'task',
      date: null,
      start: null,
      priority: 2,
      done: false,
      tags: ['a', 'b'],
      checks: [
        { title: 'Preview', done: false },
        { title: 'Edit', done: false },
      ],
      reminder: false,
      rule: '',
      skip: {},
    })
    expect(t.id).not.toBe(source.id)
    expect(t.checks[0].id).not.toBe(source.checks[0].id)
    for (const key of ['uid', 'source', 'parent', 'section', 'completedOn', 'remindBefore'])
      expect(t).not.toHaveProperty(key)
    const s = empty()
    s.templates.push(t)
    expect(restore(backup(s)).templates).toEqual([t])
  })
  it('applies without moving a task to the template list, resets checklist and never shares mutable arrays', () => {
    const source = createTemplate('Practice', draft())
    const target = draft({
      title: '',
      date: '2030-06-02',
      list: 'study',
      start: 800,
      layer: 2,
      section: 'next',
      duration: 80,
      reminder: true,
    })
    const result = applyTemplate(target, source)
    expect(result).toMatchObject({
      ...target,
      title: source.title,
      priority: source.priority,
      tags: source.tags,
      notes: source.notes,
      checks: [
        { title: 'Preview', done: false },
        { title: 'Edit', done: false },
      ],
    })
    expect(result.checks[0].id).not.toBe(source.checks[0].id)
    result.tags.push('extra')
    result.checks[0].done = true
    expect(source.tags).toEqual(['a', 'b'])
    expect(source.checks[0].done).toBe(false)
    expect(target.title).toBe('')
  })
  it('keeps unsaved setup while switching kinds and drops incompatible task metadata only on save', () => {
    const task = draft({
      kind: 'note',
      date: null,
      start: null,
      reminder: true,
      remindBefore: 15,
      done: true,
      parent: 'parent',
    })
    const note = cleanFields(task)
    expect(note).toMatchObject({
      kind: 'note',
      title: task.title,
      priority: 0,
      checks: [],
      reminder: false,
      done: false,
      tags: ['a', 'b'],
    })
    expect(note.parent).toBeUndefined()
    expect(note.remindBefore).toBeUndefined()
    expect(task.checks).toHaveLength(2)
    expect(createTemplate('Note', task).kind).toBe('note')
    expect(emptyContent(initialFields(newTask('inbox')))).toBe(true)
    expect(emptyContent({ ...initialFields(newTask('inbox')), notes: 'draft' })).toBe(false)
  })
  it('resets standalone duplicate receipts, fields inherited from a completed repeat and checklist identities', () => {
    const original = make({
      rule: 'FREQ=WEEKLY',
      completedOn: date,
      done: true,
      source: 'external',
      uid: 'remote',
      rank: 57,
    })
    const duplicate = duplicateTask(asFields(occurrence(original, '2030-04-22')))
    expect(duplicate).toMatchObject({
      title: original.title,
      rule: '',
      date: '2030-04-22',
      done: false,
      skip: {},
    })
    expect(duplicate.id).not.toBe(original.id)
    expect(duplicate.completedOn).toBeUndefined()
    expect(duplicate.source).toBeUndefined()
    expect(duplicate.uid).toBeUndefined()
    expect(duplicate.rank).toBeUndefined()
    expect(duplicate.checks[0].done).toBe(false)
  })
})
describe('details', () => {
  it('preserves stable checkbox identifiers through add, move, edit and compact tag entry', () => {
    const base = draft()
    const result = withChecklist(base, '  Submit ', ' #Notes,   Review, notes, ,##Review, Пример,ПРИМЕР')
    expect(result.tags).toEqual(['Notes', 'Review', 'Пример'])
    expect(result.checks.map((v) => v.title)).toEqual(['Preview', 'Edit', 'Submit'])
    expect(reordered(result.checks, 0, 1).map((v) => v.id)).toEqual(['two', 'one', result.checks[2].id])
    expect(reordered(result.checks, 0, -1)).toBe(result.checks)
    expect(base.checks).toHaveLength(2)
    expect(parseTags(' # , #,')).toEqual([])
  })
  it('associates new subtasks with their parent but keeps their own dates, avoids cycles and cross-list references', () => {
    const s = empty(),
      root = make({ id: 'root', section: 'section', layer: 3 })
    s.lists[1].sections = [{ id: 'section', title: 'Drafts' }]
    const sub = childTasks(root, ['Preview', 'Edit', '  '])
    expect(sub).toHaveLength(2)
    expect(sub[0]).toMatchObject({
      parent: 'root',
      section: 'section',
      title: 'Preview',
      layer: 3,
      list: 'work',
      date: null,
    })
    expect(sub[0].id).not.toBe(sub[1].id)
    const grandchild = childTasks(sub[1], ['Review'])[0]
    s.tasks = [root, ...sub, grandchild, newTask('study')]
    expect(validLocation(sub[0], s)).toBe(true)
    expect(validLocation({ ...sub[0], list: 'study' }, s)).toBe(false)
    expect(validLocation({ ...sub[0], section: 'missing' }, s)).toBe(false)
    expect(parentsFor(s.tasks, ['root'], 'work')).toEqual([])
    expect(parentsFor(s.tasks, [sub[0].id], 'work').map((v) => v.id)).toContain('root')
    expect(childTasks({ ...root, kind: 'note' }, ['Review'])).toEqual([])
    expect(listLabel({ ...s.lists[1], folder: 'Projects' })).toBe('Projects / Work')
  })
  it('recognises changed and missing records without invalidating unrelated edits', () => {
    const s = empty(),
      t = make()
    s.tasks = [structuredClone(t), newTask('study')]
    expect(changedTask(t, s)).toBe(false)
    s.tasks[0].title = 'Changed'
    expect(changedTask(t, s)).toBe(true)
    s.tasks = []
    expect(changedTask(t, s)).toBe(true)
  })
})
describe('weekly and custom repeat rules', () => {
  it('supports ordered weekday selection, intervals, inclusive end and removal', () => {
    let rule = 'FREQ=WEEKLY'
    for (const day of ['WE', 'FR', 'MO', 'FR']) rule = toggleWeekday(rule, day)
    rule = changeRule(rule, 'INTERVAL', '2')
    rule = changeRule(rule, 'UNTIL', '20300501')
    expect(rule).toBe('FREQ=WEEKLY;BYDAY=MO,WE;INTERVAL=2;UNTIL=20300501')
    expect(repeated(rule)).toMatchObject({
      choice: 'FREQ=WEEKLY',
      days: ['MO', 'WE'],
      every: 2,
      until: '2030-05-01',
      editable: true,
    })
    expect(expand([make({ rule })], date, '2030-05-20').map((o) => o.date)).toEqual([
      '2030-04-15',
      '2030-04-17',
      '2030-04-29',
      '2030-05-01',
    ])
    expect(changeRule(rule, 'INTERVAL', '1')).not.toContain('INTERVAL')
    expect(changeRule(rule, 'UNTIL', '')).not.toContain('UNTIL')
  })
  it('recognises a preset and preserves unfamiliar rules without rewriting them as a simpler recurrence', () => {
    for (const choice of presets) expect(repeated(choice).choice).toBe(choice)
    for (const source of [
      'FREQ=WEEKLY;COUNT=4',
      'FREQ=MONTHLY;BYDAY=-1WE',
      'FREQ=DAILY;UNTIL=20300501T123000Z',
    ])
      expect(repeated(source).choice).toBe('source')
  })
  it('stores exact offsets and refuses invalid reminder amounts', () => {
    expect(asReminder(20160)).toEqual({ size: 10080, amount: 2 })
    expect(asReminder(15)).toEqual({ size: 1, amount: 15 })
    expect(reminderOffset(999, 10080)).toBe(10069920)
    expect(reminderOffset(2, 1440)).toBe(2880)
    for (const value of [-1, 0, 1.5, NaN, 1000]) expect(reminderOffset(value, 1)).toBeNull()
    expect(reminderOffset(5, 90)).toBeNull()
  })
})
describe('range boundaries', () => {
  it('uses exclusive timed endpoints and retains exact irregular minutes', () => {
    const overnight = draft({ date: '2030-12-31', start: 1420, duration: 20 })
    expect(daySpan(overnight)).toBe(1)
    expect(endDate(overnight)).toBe('2031-01-01')
    expect(editedEnd(overnight, 15)).toBe(35)
    expect(spanDuration(overnight, '2031-01-02')).toBe(1460)
    expect(spanDuration(overnight, '2030-12-31')).toBeNull()
    expect(editedEnd({ ...overnight, duration: 1460 }, 15)).toBe(1475)
  })
  it('counts included days across February 29 and rejects impossible intervals', () => {
    const f = draft({ date: '2032-02-28', start: null, duration: 60 })
    expect(endDate(f)).toBe('2032-02-28')
    expect(spanDuration(f, '2032-03-01')).toBe(4320)
    expect(endDate({ ...f, duration: 4320 })).toBe('2032-03-01')
    expect(spanDuration(f, '2032-02-27')).toBeNull()
    expect(spanDuration(f, '2033-12-01')).toBeNull()
  })
})
