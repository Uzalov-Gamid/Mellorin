import { describe, expect, it } from 'vitest'
import { backup, restore } from '../src/imports'
import { catalogue, columnsFor, hierarchy } from '../src/lists'
import { empty, newTask, occurrence, type Snapshot, type Task } from '../src/model'
import { applyBulk, BulkError } from '../src/toolsBulk'

const day = '2030-04-15'
const here = { kind: 'list', list: 'work', section: 'active' } as const
const there = { kind: 'list', list: 'study', section: 'review' } as const
function task(id: string, rank: number, patch: Partial<Task> = {}): Task {
  return { ...newTask('work', day, 610, id), id, rank, ...patch }
}
function project() {
  const data = empty()
  data.lists[1].sections = [
    { id: 'todo', title: 'To do' },
    { id: 'active', title: 'Active' },
    { id: 'later', title: 'Later' },
  ]
  data.lists[2].sections = [
    { id: 'queue', title: 'Queue' },
    { id: 'review', title: 'Review' },
  ]
  data.tasks = [
    task('parent', 1),
    task('second', 4, { parent: 'parent', section: 'todo' }),
    task('first', 2, { parent: 'parent' }),
    task('leaf', 3, { parent: 'first' }),
    task('away', 5, { parent: 'parent', section: 'later' }),
    task('existing', 80, { section: 'active' }),
    task('reviewed', 90, { list: 'study', section: 'review' }),
  ]
  return data
}
function column(data: Snapshot, destination: { list: string; section: string }) {
  const list = data.lists.find((l) => l.id === destination.list)!
  const columns = columnsFor(data, catalogue(data, 'all', day), list, {}, false, day)
  const rows = columns.find((c) => c.id === destination.section)!.items
  return hierarchy(rows).map(({ o, depth }) => [o.id, depth])
}
describe('moving tasks to a list and section', () => {
  it('keeps already placed cards in order, even when the first column is implicit', () => {
    const data = project()
    const parent = occurrence(data.tasks[0])
    expect(applyBulk(data, [parent], { ...here, section: 'todo' })).toBe(data)
    const existing = data.tasks[5]
    const moved = applyBulk(data, [occurrence(existing), parent], here)
    expect(moved.tasks[5]).toBe(existing)
    expect(column(moved, here)).toEqual([
      ['existing', 0],
      ['parent', 0],
      ['first', 1],
      ['leaf', 2],
      ['second', 1],
    ])
    expect(moved.tasks[4]).toBe(data.tasks[4])
    expect(moved.tasks[4].parent).toBe('parent')
  })

  it('moves the whole family across lists once, preserving sibling order and independent fields', () => {
    const data = project()
    const moved = applyBulk(data, [occurrence(data.tasks[0]), occurrence(data.tasks[2])], there)
    expect(column(restore(backup(moved)), there)).toEqual([
      ['reviewed', 0],
      ['parent', 0],
      ['first', 1],
      ['leaf', 2],
      ['second', 1],
      ['away', 1],
    ])
    expect(moved.tasks[5]).toBe(data.tasks[5])
    expect(moved.tasks[6]).toBe(data.tasks[6])
    expect(data.tasks[0].section).toBeUndefined()
    expect(moved.tasks[3]).toMatchObject({ date: day, start: 610, parent: 'first' })
  })

  it('detaches just the moved subtree root across lists and keeps it linked within one list', () => {
    const data = project()
    const first = occurrence(data.tasks[2])
    const within = applyBulk(data, [first], here)
    expect(within.tasks[2].parent).toBe('parent')
    expect(within.tasks[3].section).toBe('active')
    const across = applyBulk(data, [first], there)
    expect(across.tasks[2].parent).toBeUndefined()
    expect(across.tasks[3]).toMatchObject({ parent: 'first', list: 'study', section: 'review' })
    expect(across.tasks[0]).toBe(data.tasks[0])
  })

  it('rejects stale placements, missing sections and archived destinations without any partial move', () => {
    const data = project()
    const rows = [occurrence(data.tasks[0])]
    expect(() => applyBulk(data, rows, { ...there, section: 'missing' })).toThrow(BulkError)
    data.lists[2].archived = true
    expect(() => applyBulk(data, rows, there)).toThrow(BulkError)
    data.tasks[0].section = 'later'
    expect(() => applyBulk(data, rows, here)).toThrow(BulkError)
    expect(data.tasks[2].section).toBeUndefined()
  })

  it('keeps the previous placement of closed occurrences after moving and reloading the series', () => {
    const data = project()
    const parent = data.tasks[0]
    const child = data.tasks[1]
    parent.rule = child.rule = 'FREQ=DAILY'
    parent.skip = {
      [day]: { done: true, start: 670 },
      '2030-04-16': { abandoned: true, section: 'later', rank: 33 },
    }
    child.skip = { [day]: { done: true, parent: '' } }
    const selected = occurrence(parent, '2030-04-17')
    const moved = restore(backup(applyBulk(data, [selected], there, { parent: 'all' })))
    for (const [index, original] of [
      [0, parent],
      [1, child],
    ] as const) {
      const task = moved.tasks[index]
      expect(occurrence(task, day)).toEqual(occurrence(original, day))
      expect(occurrence(task, '2030-04-17')).toMatchObject({ list: 'study', section: 'review' })
    }
    expect(occurrence(moved.tasks[0], '2030-04-16')).toEqual(occurrence(parent, '2030-04-16'))
  })

  it('moves a single occurrence independently and only transfers descendants with a whole series', () => {
    const data = project()
    const source = data.tasks[0]
    source.rule = 'FREQ=DAILY'
    source.skip = { '2030-04-16': { start: 745, title: 'Offset' }, '2030-04-17': null }
    const row = occurrence(source, '2030-04-16')
    const once = restore(backup(applyBulk(data, [row], there)))
    expect(occurrence(once.tasks[0], row.original)).toMatchObject({
      list: 'study',
      section: 'review',
      start: 745,
    })
    expect(once.tasks[0].list).toBe('work')
    expect(once.tasks[2].list).toBe('work')
    const whole = restore(backup(applyBulk(data, [row], there, { parent: 'all' })))
    expect(whole.tasks[0].skip).toEqual(source.skip)
    expect(whole.tasks[2]).toMatchObject({ list: 'study', section: 'review', parent: 'parent' })
    expect(whole.tasks[3].parent).toBe('first')
  })
})
