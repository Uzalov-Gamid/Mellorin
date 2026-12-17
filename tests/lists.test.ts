import { describe, expect, it } from 'vitest'
import {
  empty,
  newTask,
  occurrence,
  expand,
  editTasks,
  splitDays,
  sumDays,
  type Task,
  type Snapshot,
} from '../src/model'
import {
  catalogue,
  hierarchy,
  branchIds,
  closed,
  parentsFor,
  duplicate,
  linkTasks,
  transfer,
  columnsFor,
  removeSection,
  saveSection,
  applyEdits,
  completion,
  resolveRef,
  taskRef,
  normaliseTree,
  representative,
} from '../src/lists'
import { backup, restore, exportIcs } from '../src/imports'
import { mergeLocalChange, changes, sameRecord } from '../src/storage'
import { calendarItems, dueAlerts } from '../src/projections'
import { buildBlocks } from '../src/layout'

const day = '2030-04-15'
const make = (...tasks: Task[]): Snapshot => ({ ...empty(), tasks })
const work = (id: string, parent?: string): Task => ({ ...newTask('work', day, 540, id), id, parent })
const detail = () => [work('a'), work('b', 'a'), work('c', 'b'), work('d')]
const project = () => {
  const s = make(...detail())
  s.lists[1].sections = [
    { id: 'one', title: 'Current' },
    { id: 'empty', title: 'Next' },
  ]
  return s
}

describe('one calendar, many lists', () => {
  it('calendar visibility does not remove tasks from the list or change time', () => {
    const data = project()
    data.lists[1].hidden = true
    expect(calendarItems(data, day, day)).toHaveLength(0)
    expect(catalogue(data, 'today', day)).toHaveLength(4)
    data.lists[1].hidden = false
    expect(calendarItems(data, day, day).every((o) => o.start === 540)).toBe(true)
    data.tasks[0].done = true
    data.lists[1].archived = true
    expect(catalogue(data, 'all', day)).toHaveLength(0)
    expect(calendarItems(data, day, day).map((o) => o.id)).toEqual(['a'])
    expect(calendarItems(data, day, day, false)).toEqual([])
  })
  it('resolves a moved occurrence against its own list and recovers its detached parent after reopening', () => {
    const data = project()
    const t = data.tasks[1]
    t.rule = 'FREQ=DAILY'
    t.section = 'one'
    data.lists[1].hidden = true
    const edited = editTasks(data, [
      { occ: occurrence(t), patch: { list: 'study', section: undefined, parent: undefined } },
    ])
    const reopened = restore(backup(edited))
    const visible = calendarItems(reopened, day, sumDays(day, 1))
    expect(visible).toHaveLength(1)
    expect(visible[0]).toMatchObject({ list: 'study', section: undefined, parent: undefined })
    expect(occurrence(reopened.tasks[1], sumDays(day, 1))).toMatchObject({
      list: 'work',
      section: 'one',
      parent: 'a',
    })
  })
  it('keeps unscheduled completion on the local all-day row and restores its previous status', () => {
    const task = newTask('work', null, null, 'Inbox task')
    const done = applyEdits(make(task), [
      { occ: occurrence(task), patch: completion(occurrence(task), 'done', day) },
    ])
    expect(closed(done.tasks[0])).toBe(true)
    const o = calendarItems(done, day, day)[0]
    expect(o).toMatchObject({ date: day, start: null, done: true })
    const again = applyEdits(done, [{ occ: o, patch: completion(o, 'open', day) }])
    expect(again.tasks[0]).toMatchObject({ date: null, start: null, done: false, list: 'work' })
  })
  it('resolves links even after a repeat is moved outside its original day', () => {
    const t = { ...work('row/one'), rule: 'FREQ=DAILY;COUNT=3' }
    const link = taskRef(occurrence(t))
    const edited = editTasks(make(t), [{ occ: occurrence(t), patch: { date: '2030-06-03' } }])
    expect(resolveRef(edited, link)).toMatchObject({ list: 'work', date: '2030-06-03', original: day })
    expect(resolveRef(edited, 'mellorin://task/%ZZ')).toBeUndefined()
  })
  it('applies one occurrence to a new date once and skips a cancelled first item in task lists', () => {
    const t = { ...work('q'), rule: 'FREQ=DAILY;COUNT=4', skip: { [day]: null } }
    expect(representative(t, day).date).toEqual(sumDays(day, 1))
    expect(catalogue(make(t), 'week', day)).toHaveLength(3)
  })
  it('offers completed occurrences and open siblings on the correct dates', () => {
    const t = { ...work('a'), rule: 'FREQ=DAILY;COUNT=3' }
    const data = applyEdits(make(t), [
      { occ: occurrence(t), patch: completion(occurrence(t), 'done', day) },
    ])
    expect(catalogue(data, 'completed', day)).toMatchObject([{ date: day, done: true }])
    expect(catalogue(data, 'all', day)).toMatchObject([{ date: sumDays(day, 1), done: false }])
  })
  it('moves later due dates from completion without changing the historical item', () => {
    const t: Task = { ...work('a'), rule: 'FREQ=DAILY;COUNT=3', repeatFrom: 'completion' }
    const completed = sumDays(day, 2)
    const data = applyEdits(
      make(t),
      [{ occ: occurrence(t), patch: completion(occurrence(t), 'done', completed) }],
      'one',
      completed,
    )
    expect(expand(data.tasks, day, sumDays(day, 6)).map((o) => o.date)).toEqual([
      day,
      sumDays(day, 3),
      sumDays(day, 4),
    ])
  })
  it('can opt a manual block into tasks from any visible list on the same layer', () => {
    const s = make(work('a'), { ...work('b'), list: 'study' }, { ...work('c'), layer: 3 })
    s.blocks.push({
      id: 'group',
      title: 'Group',
      date: day,
      start: 520,
      end: 700,
      members: null,
      layer: 1,
      list: 'work',
    })
    const rows = splitDays(calendarItems(s, day, day), [day]).get(day)!.timed
    expect(buildBlocks(s, day, rows)[0].members).toEqual(['a'])
    s.blocks[0].allLists = true
    expect(buildBlocks(restore(backup(s)), day, rows)[0].members.sort()).toEqual(['a', 'b'])
  })
})
describe('sections, boards and hierarchy', () => {
  it('keeps empty sections in order, and renders each child once', () => {
    const data = transfer(project(), ['a'], 'work', 'one')
    const l = saveSection(data.lists[1], { id: 'new', title: 'New' }, 'one')
    const cols = columnsFor(data, catalogue(data, 'all', day), l, {}, false, day)
    expect(cols.map((c) => c.id)).toEqual(['new', 'one', 'empty'])
    expect(hierarchy(cols[1].items).map((r) => [r.o.id, r.depth])).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 2],
    ])
    expect(removeSection(data, l, 'one').tasks.every((t) => !t.section)).toBe(true)
  })
  it('moves branches with their children, rejects cyclic parenting and permits detaching', () => {
    const data = project()
    expect([...branchIds(data.tasks, ['a'])]).toEqual(['a', 'b', 'c'])
    expect(parentsFor(data.tasks, ['a'], 'work').map((v) => v.id)).toEqual(['d'])
    expect(linkTasks(data, ['a'], 'c')).toBe(data)
    const moved = transfer(data, ['b'], 'study')
    expect(moved.tasks[1]).toMatchObject({ list: 'study', parent: undefined })
    expect(moved.tasks[2]).toMatchObject({ list: 'study', parent: 'b' })
    expect(linkTasks(moved, ['c']).tasks[2].parent).toBeUndefined()
    expect(normaliseTree({ ...data, tasks: data.tasks.slice(1) }).tasks[0].parent).toBeUndefined()
  })
  it('can change just a task link without moving its board columns', () => {
    const data = project()
    const [main, child, leaf, other] = data.tasks
    main.section = 'one'
    child.section = 'two'
    leaf.section = 'three'
    const linked = linkTasks(data, [main.id], other.id, 'keep')
    expect(linked.tasks[0]).toEqual({ ...main, parent: other.id })
    expect(linked.tasks[1]).toBe(child)
    expect(linked.tasks[2]).toBe(leaf)
    expect(linkTasks(linked, [main.id]).tasks).toEqual(data.tasks)
    expect(linkTasks(linked, [other.id], leaf.id, 'keep')).toBe(linked)
  })
  it('duplicates a branch once with new internal IDs, checks and no source', () => {
    const s = project()
    s.tasks[0].checks = [{ id: 'check', done: true, title: 'One' }]
    const rows = catalogue(s, 'all', day)
    const copied = duplicate(s, rows.slice(0, 2)).tasks.slice(4)
    expect(copied).toHaveLength(3)
    expect(copied[1].parent).toBe(copied[0].id)
    expect(copied[2].parent).toBe(copied[1].id)
    expect(copied[0].checks[0].id).not.toBe('check')
    expect(copied[0].checks[0].done).toBe(false)
  })
  it('groups by tag or priority and sorts independently inside groups', () => {
    const s = project()
    s.tasks[3].priority = 3
    s.tasks[0].tags = ['a', 'b']
    const rows = catalogue(s, 'all', day)
    const tags = columnsFor(s, rows, s.lists[1], { group: 'tag' }, true, day)
    expect(tags.map((v) => v.items.map((o) => o.id))).toEqual([['a', 'b', 'c'], ['a', 'b', 'c'], ['d']])
    const order = columnsFor(s, rows, s.lists[1], { sort: 'priority', descending: true }, false, day)
    expect(order[0].items[0].id).toBe('d')
    const byPriority = columnsFor(s, rows, s.lists[1], { group: 'priority' }, false, day)
    expect(byPriority.map((v) => v.items.length)).toEqual([1, 0, 0, 3])
  })
})
describe('portable and multi-window storage', () => {
  it('reads backups from the first alpha and preserves list settings, journal, templates and events', () => {
    const old = JSON.parse(backup(project()))
    old.version = 1
    for (const name of ['sessions', 'templates', 'markers', 'journal', 'countdowns'])
      delete old.data[name]
    const data = restore(JSON.stringify(old))
    expect(data.sessions).toEqual([])
    data.markers.push({ id: 'm', kind: 'marker', date: day, title: 'Meeting point', minute: 600 })
    data.lists[1].view = { mode: 'board', sort: 'priority', width: 272, details: true }
    data.templates.push({ ...work('Template title'), templateName: 'A template' })
    data.countdowns.push({ id: 'c', title: 'Trip', date: day, kind: 'countdown' })
    data.journal.push({ id: day, meals: { lunch: 420 } })
    expect(restore(backup(data))).toEqual(data)
    expect(exportIcs(data)).not.toContain('Template title')
    expect(() => restore(backup({ ...data, markers: [{ ...data.markers[0], minute: 1600 }] }))).toThrow()
  })
  it('merges independent rows and refuses a conflicting write without clearing the other window', () => {
    const s = project(),
      current = structuredClone(s)
    current.tasks[1].title = 'Elsewhere'
    const next = editTasks(s, [{ occ: occurrence(s.tasks[0]), patch: { title: 'Here' } }])
    const result = mergeLocalChange(s, next, current)
    expect(result.tasks.slice(0, 2).map((t) => t.title)).toEqual(['Here', 'Elsewhere'])
    expect(changes(current, result)).toHaveLength(1)
    current.tasks[0].title = 'Changed remotely'
    expect(() => mergeLocalChange(s, next, current)).toThrow('stale')
    expect(sameRecord({ x: 1, y: 2 }, { y: 2, x: 1 })).toBe(true)
  })
  it('handles early reminders crossing midnight, long lead times, single exceptions and disabled reminders', () => {
    const timed = { ...work('a'), date: sumDays(day, 1), start: 15, reminder: true, remindBefore: 30 }
    const all = { ...work('b'), date: sumDays(day, 1), start: null, reminder: true, remindBefore: 15 }
    const future = {
      ...work('c'),
      date: sumDays(day, 14),
      start: 1425,
      reminder: true,
      remindBefore: 20160,
    }
    const repeated = {
      ...work('d'),
      date: day,
      rule: 'FREQ=DAILY',
      start: 1425,
      reminder: true,
      skip: { [day]: { reminder: false } },
    }
    const s = make(timed, all, future, repeated)
    expect(
      dueAlerts(s, day, 1425)
        .map((o) => o.id)
        .sort(),
    ).toEqual(['a', 'b', 'c'])
    expect(dueAlerts(s, day, 1424)).toHaveLength(0)
    expect(dueAlerts(s, sumDays(day, 1), 1425)).toMatchObject([{ id: 'd' }])
  })
})
