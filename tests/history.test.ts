import { describe, it, expect } from 'vitest'
import { empty, newTask, type Snapshot } from '../src/model'
import { replay, recordChanges } from '../src/history'
import { restore, backup } from '../src/imports'
import { columnsFor, catalogue, transfer } from '../src/lists'

const day = '2030-04-15'
const items = (...rows: Partial<Snapshot['tasks'][number]>[]): Snapshot => ({
  ...empty(),
  tasks: rows.map((r, i) => ({ ...newTask('work', day, 540, 'a' + i), id: '' + i, ...r })),
})
const session = (id: string) => ({
  id,
  mode: 'stopwatch' as const,
  task: null,
  startedAt: 0,
  targetMs: null,
  endedAt: 5,
  durationMs: 5,
  segments: [[0, 5] as [number, number]],
})
describe('history across local features', () => {
  it('retracts only imported sessions, leaving new focus runs and templates in place', () => {
    const before = items({}),
      after = items({})
    before.sessions.push(session('prior'))
    after.sessions = [...before.sessions, session('imported')]
    const current = {
      ...after,
      sessions: [...after.sessions, session('new')],
      templates: [newTask('work', null, null, 'Example')],
    }
    const back = replay(current, { before, after })
    expect(back.sessions.map((s) => s.id)).toEqual(['prior', 'new'])
    expect(back.templates).toEqual(current.templates)
    expect(
      replay(back, { before, after }, true)
        .sessions.map((s) => s.id)
        .sort(),
    ).toEqual(['imported', 'new', 'prior'])
  })
  it('restores a backup without keeping its preferences, except later changes', () => {
    const before = items({}),
      after = items({ title: 'Different' })
    before.sessions = [session('prior')]
    after.sessions = [session('replacement')]
    after.settings[0].language = 'ru'
    after.settings[0].sidebar = false
    const current = structuredClone(after)
    current.settings[0].zoom = 84
    const back = replay(current, { before, after, restore: true })
    expect(back.sessions).toEqual(before.sessions)
    expect(back.settings[0]).toMatchObject({ language: 'en', sidebar: true, zoom: 84 })
    expect(back.tasks).toEqual(before.tasks)
  })
  it('keeps the active view and removes a stale list selection on undo', () => {
    const before = items({}),
      after = structuredClone(before)
    after.lists[1].title = 'Revised'
    after.lists.push({ ...before.lists[1], id: 'other' })
    const current = structuredClone(after)
    current.lists[1].view = { mode: 'board' }
    current.settings[0].selectedList = 'other'
    const back = replay(current, { before, after })
    expect(back.lists[1]).toMatchObject({ title: 'Work', view: { mode: 'board' } })
    expect(back.settings[0].selectedList).toBe('')
  })
  it('timestamps real edits only and restores per-folder display preferences', () => {
    const s = items({}, {})
    const update = structuredClone(s)
    update.tasks[1].title = 'Changed'
    update.settings[0].listViews = {
      'folder:Office': { mode: 'timeline', timelineLeft: 20, folded: ['id'], timelineStart: day },
    }
    const stamped = recordChanges(s, update, 5)
    expect(stamped.tasks[0]).toBe(s.tasks[0])
    expect(restore(backup(stamped))).toMatchObject({ settings: update.settings })
    expect(stamped.tasks[1].modified).toBe(5)
  })
})
describe('board rules from the Obsidian calendar', () => {
  it('groups on the end date, including the seventh day, and never marks finished items as overdue', () => {
    const s = items(
      { date: '2030-04-14', done: true },
      { date: '2030-04-14' },
      { start: 1430 },
      { date: '2030-04-22' },
      { date: '2030-04-23' },
      { date: null, start: null },
      { start: null, duration: 1440 },
    )
    const result = columnsFor(s, catalogue(s, 'all', day), undefined, { group: 'date' }, false, day)
    expect(result.map((v) => [v.title, v.items[0].id])).toEqual([
      ['Overdue', '1'],
      ['Today', '6'],
      ['Tomorrow', '2'],
      ['Next 7 days', '3'],
      ['Later', '4'],
      ['Earlier', '0'],
      ['No date', '5'],
    ])
  })
  it('sorts by due time, priority or last change, with missing values last in either direction', () => {
    const s = items(
      { priority: 2, duration: 360, modified: 4 },
      { priority: 1, start: 600, modified: 2 },
      { priority: 0, date: null, start: null },
    )
    const rows = catalogue(s)
    const sorted = (sort: 'date' | 'priority' | 'modified', descending = false) =>
      columnsFor(s, rows, undefined, { group: 'none', sort, descending }, false, day)[0].items.map(
        (o) => o.id,
      )
    for (const field of ['date', 'priority', 'modified'] as const) {
      expect(sorted(field)).toEqual(['1', '0', '2'])
      expect(sorted(field, true)).toEqual(['0', '1', '2'])
    }
  })
  it('sorts today by start time with stable ranks and groups by creation day in local time', () => {
    const stamp = (n: number) => new Date(2030, 3, n, 12).getTime()
    const s = items(
      { start: 601, created: stamp(14) },
      { rank: 9, created: stamp(8) },
      { rank: 4, created: stamp(7) },
      { start: 900, created: stamp(15) },
    )
    s.settings[0].smart = 'today'
    const rows = catalogue(s, 'today', day)
    expect(
      columnsFor(s, rows, undefined, { group: 'none' }, false, day)[0].items.map((o) => o.id),
    ).toEqual(['2', '1', '0', '3'])
    expect(columnsFor(s, rows, undefined, { group: 'created' }, false, day).map((c) => c.title)).toEqual(
      ['Today', 'Yesterday', 'Last 7 days', 'Earlier'],
    )
  })
  it('changes only membership when dropping sorted cards and retains sections in folders', () => {
    const s = items({ rank: 600 }, { rank: 100, list: 'study' })
    s.lists[1].folder = 'Office'
    s.lists[1].sections = [{ id: 'one', title: 'In progress' }]
    const after = transfer(s, ['0'], 'work', 'one', undefined, true)
    expect(after.tasks[0]).toMatchObject({ section: 'one', rank: 600 })
    const cols = columnsFor(after, catalogue(after), undefined, {}, false, day, 'Office')
    expect(cols.map((c) => c.id)).toEqual(['work', 'work:one'])
    expect(cols[1]).toMatchObject({ list: 'work', section: 'one', items: [{ id: '0' }] })
  })
})
