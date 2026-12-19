import { describe, expect, it } from 'vitest'
import { empty, newTask, occurrence, type Task, type Snapshot } from '../src/model'
import { backup, restore } from '../src/imports'
import {
  applyEdits,
  catalogue,
  closed,
  columnsFor,
  groupedLists,
  hierarchy,
  navigationCounts,
  removeSection,
  representative,
  searchKey,
  setSections,
  sectionsForList,
  smartViews,
  transfer,
} from '../src/lists'

const day = '2030-04-15'
function item(id: string, fields: Partial<Task> = {}): Task {
  return { ...newTask('work', day, 600, id), id, section: 'a', ...fields }
}
function project(...tasks: Task[]) {
  const data = empty()
  data.lists[1].sections = ['a', 'b', 'c'].map((id) => ({ id, title: id }))
  data.lists[1].folder = 'Studio'
  data.tasks = tasks
  return data
}
function inColumn(s: Snapshot, section: string) {
  const cols = columnsFor(s, catalogue(s, 'all', day), s.lists[1], {}, false, day)
  return hierarchy(cols.find((c) => c.id === section)!.items).map(({ o, depth }) => [o.id, depth])
}
const branch = () =>
  project(item('root'), item('child', { parent: 'root' }), item('leaf', { parent: 'child' }))

describe('the first section is an ordinary column', () => {
  it('uses the first saved section for old and unassigned cards in list, board and folder views', () => {
    const data = project(
      item('first', { section: undefined, rank: 1 }),
      item('second', { section: 'a', rank: 2 }),
      item('legacy', { section: 'unknown', rank: 3 }),
      item('last', { section: 'b' }),
    )
    const list = data.lists[1]
    const rows = catalogue(data, 'all', day)
    for (const mode of ['list', 'board'] as const) {
      const cols = columnsFor(data, rows, list, { mode }, false, day)
      expect(cols.map((c) => c.title)).toEqual(['a', 'b', 'c'])
      expect(cols[0].items.map((o) => o.id)).toEqual(['first', 'second', 'legacy'])
      expect(cols[1].items.map((o) => o.id)).toEqual(['last'])
      expect(cols[2].items).toHaveLength(0)
    }
    const folder = columnsFor(data, rows, undefined, {}, false, day, 'Studio')
    expect(folder.map((c) => [c.title, c.items.length])).toEqual([
      ['Work · a', 3],
      ['Work · b', 1],
      ['Work · c', 0],
    ])
    expect(data.tasks.map((t) => t.section)).toEqual([undefined, 'a', 'unknown', 'b'])
  })

  it('instantiates the default section on edit only and never stores a blank section ID', () => {
    const data = project(item('one', { section: undefined }))
    const list = data.lists[1]
    delete list.sections
    expect(sectionsForList(list, true)).toEqual([{ id: '', title: 'Задачи' }])
    const [first] = sectionsForList(list, false)
    expect(first.title).toBe('Tasks')
    expect(list.sections).toBeUndefined()
    const renamed = setSections(data, list, [{ ...first, title: 'Backlog' }])
    expect(renamed.tasks).toBe(data.tasks)
    expect(renamed.lists[1].sections?.[0].id).toBeTruthy()
    const inserted = restore(backup(setSections(data, list, [{ id: 'a', title: 'Active' }, first])))
    const saved = inserted.lists[1].sections!
    expect(saved.map((v) => v.title)).toEqual(['Active', 'Tasks'])
    expect(inserted.tasks[0].section).toBe(saved[1].id)
  })

  it('keeps unsorted history, explicit series exceptions and unrelated lists safe on reorder and removal', () => {
    const data = project(
      item('implicit', { section: undefined, done: true }),
      item('other', { list: 'study', section: undefined }),
      item('series', {
        rule: 'FREQ=DAILY',
        section: 'b',
        skip: {
          [day]: { section: '', done: true, title: 'Earlier' },
          '2030-04-16': { section: 'b', start: 670 },
          '2030-04-17': null,
          '2030-04-18': { list: 'inbox', section: '' },
        },
      }),
      item('moved in', {
        list: 'inbox',
        section: undefined,
        rule: 'FREQ=DAILY',
        skip: {
          [day]: { list: 'work', section: '', start: 705 },
        },
      }),
    )
    const list = data.lists[1]
    const [a, b, c] = list.sections!
    const updated = setSections(data, list, [c, b, a])
    expect(updated.tasks[1]).toBe(data.tasks[1])
    expect(updated.tasks[0]).toMatchObject({ section: 'a', done: true })
    expect(updated.tasks[2].skip).toEqual({
      ...data.tasks[2].skip,
      [day]: { section: 'a', done: true, title: 'Earlier' },
    })
    expect(occurrence(updated.tasks[3], day)).toMatchObject({ list: 'work', section: 'a', start: 705 })
    const removed = restore(backup(removeSection(updated, updated.lists[1], 'a')))
    expect(removed.tasks.map((t) => t.id)).toEqual(data.tasks.map((t) => t.id))
    expect(removed.tasks[2].skip).toEqual(data.tasks[2].skip)
    expect(removed.tasks[3].skip).toEqual(data.tasks[3].skip)
    expect(removed.tasks[0].done).toBe(true)
    expect(removed.lists[1].sections?.map((v) => v.id)).toEqual(['c', 'b'])
    expect(removeSection(removed, removed.lists[1], 'unknown')).toBe(removed)
  })

  it('ranks mixed explicit and implicit cards together and moves children from the same column', () => {
    const data = project(
      item('root', { section: undefined, rank: 1 }),
      item('child', { parent: 'root', rank: 2 }),
      item('next', { section: undefined, rank: 3 }),
      item('bottom', { rank: 4 }),
    )
    const moved = transfer(data, ['bottom'], 'work', 'a', 'next')
    expect(inColumn(moved, 'a').map(([id]) => id)).toEqual(['root', 'child', 'bottom', 'next'])
    const family = transfer(moved, ['root'], 'work', 'c')
    expect(inColumn(family, 'c')).toEqual([
      ['root', 0],
      ['child', 1],
    ])
  })
})

describe('card placement is independent of task hierarchy', () => {
  it('lets a detached child stay in a separate section and rejoin its parent', () => {
    const original = branch()
    const divided = restore(backup(transfer(original, ['child'], 'work', 'b')))
    expect(divided.tasks[1].parent).toBe('root')
    expect(inColumn(divided, 'a')).toEqual([['root', 0]])
    expect(inColumn(divided, 'b')).toEqual([
      ['child', 0],
      ['leaf', 1],
    ])
    const parentMove = transfer(divided, ['root'], 'work', 'c')
    expect(inColumn(parentMove, 'b')).toEqual([
      ['child', 0],
      ['leaf', 1],
    ])
    const joined = transfer(parentMove, ['child'], 'work', 'c')
    expect(inColumn(transfer(joined, ['root'], 'work', 'a'), 'a')).toEqual([
      ['root', 0],
      ['child', 1],
      ['leaf', 2],
    ])
    expect(original.tasks.every((t) => t.section === 'a')).toBe(true)
  })

  it('moves a branch via the editor without resetting an unchanged parent or swallowing separate children', () => {
    const data = branch()
    const split = applyEdits(data, [
      { occ: occurrence(data.tasks[1]), patch: { parent: 'root', section: 'b' } },
    ])
    expect(inColumn(split, 'b')).toEqual([
      ['child', 0],
      ['leaf', 1],
    ])
    const moved = applyEdits(split, [{ occ: occurrence(split.tasks[0]), patch: { section: 'c' } }])
    expect(inColumn(moved, 'c')).toEqual([['root', 0]])
    const across = applyEdits(moved, [{ occ: occurrence(moved.tasks[1]), patch: { list: 'study' } }])
    expect(across.tasks[1]).toMatchObject({ list: 'study', parent: undefined, section: undefined })
    expect(across.tasks[2]).toMatchObject({ list: 'study', parent: 'child', section: undefined })
    const family = transfer(moved, ['root'], 'study')
    expect(family.tasks.map((t) => [t.list, t.parent])).toEqual([
      ['study', undefined],
      ['study', 'root'],
      ['study', 'child'],
    ])
  })

  it('changes the rank of a whole series without changing its schedule or per-date content', () => {
    const series = item('repeat', {
      rule: 'FREQ=DAILY',
      rank: 60,
      until: '2030-04-30',
      extra: ['2030-04-19'],
      skip: {
        [day]: { title: 'Exception', section: 'a', rank: 500, date: '2030-04-16', start: 700 },
        '2030-04-16': null,
        '2030-04-17': { done: true, section: 'a' },
      },
    })
    const data = project(
      series,
      item('z', { section: 'b', rank: 20 }),
      item('y', { section: 'b', rank: 10 }),
    )
    const moved = restore(backup(transfer(data, [series.id, series.id], 'work', 'b', 'z')))
    expect(inColumn(moved, 'b')).toEqual([
      ['y', 0],
      ['repeat', 0],
      ['z', 0],
    ])
    const after = transfer(moved, [series.id], 'work', 'b', 'y')
    expect(inColumn(after, 'b')).toEqual([
      ['repeat', 0],
      ['y', 0],
      ['z', 0],
    ])
    expect(after.tasks[0]).toMatchObject({
      date: day,
      start: 600,
      duration: series.duration,
      rule: series.rule,
      until: series.until,
      extra: series.extra,
      skip: {
        [day]: { title: 'Exception', date: '2030-04-16', start: 700 },
        '2030-04-16': null,
        '2030-04-17': { done: true, section: 'a' },
      },
    })
    expect(occurrence(after.tasks[0], day)).toMatchObject({ section: 'b', rank: after.tasks[0].rank })
    expect(series.skip[day]).toMatchObject({ section: 'a', rank: 500 })
  })
})

describe('manual order', () => {
  it('only touches the moved card when there is room, even in a long list', () => {
    const data = project(...Array.from({ length: 1000 }, (_, i) => item(String(i), { rank: i })))
    const moved = transfer(data, ['990'], 'work', 'a', '18')
    expect(moved.tasks.filter((v, i) => v !== data.tasks[i]).map((v) => v.id)).toEqual(['990'])
    expect(inColumn(moved, 'a').slice(17, 20)).toEqual([
      ['17', 0],
      ['990', 0],
      ['18', 0],
    ])
  })

  it('resolves equal imported ranks by shifting the shorter chain only', () => {
    const data = project(...Array.from({ length: 100 }, (_, i) => item(String(i), { rank: 1 })))
    const moved = transfer(data, ['90'], 'work', 'a', '1')
    expect(inColumn(moved, 'a').slice(0, 4)).toEqual([
      ['0', 0],
      ['90', 0],
      ['1', 0],
      ['2', 0],
    ])
    expect(moved.tasks.filter((v, i) => v !== data.tasks[i]).map((v) => v.id)).toEqual(['0', '90'])
  })

  it('can return a relocated repeat to the original column without losing its other changes', () => {
    const data = project(
      item('series', { rule: 'FREQ=DAILY', skip: { [day]: { section: 'b', start: 700 } } }),
    )
    expect(inColumn(data, 'b')).toEqual([['series', 0]])
    const moved = transfer(data, ['series'], 'work', 'a', undefined, false, {
      relocated: new Set(['series']),
    })
    expect(inColumn(moved, 'a')).toEqual([['series', 0]])
    expect(occurrence(moved.tasks[0], day)).toMatchObject({ section: 'a', start: 700 })
    const removed = restore(backup(removeSection(data, data.lists[1], 'b')))
    expect(occurrence(removed.tasks[0], day)).toMatchObject({ section: undefined, start: 700 })
  })
})

describe('list navigation', () => {
  it('keeps archive history and shows the final date of a stopped series only once', () => {
    const series = item('repeat', {
      date: '2030-04-12',
      rule: 'FREQ=DAILY',
      abandoned: true,
      abandonedOn: day,
      skip: {
        '2030-04-12': { done: true },
        '2030-04-13': { abandoned: true },
        '2030-04-14': { title: 'Renamed' },
        [day]: { abandoned: true },
      },
    })
    const data = project(series)
    expect(representative(series, day).original).toBe(day)
    expect(catalogue(data, 'all', day).map((o) => o.original)).toEqual([day])
    expect(catalogue(data, 'abandoned', day).map((o) => o.original)).toEqual(['2030-04-13', day])
    expect(catalogue(data, 'completed', day).map((o) => o.original)).toEqual(['2030-04-12'])
    expect(navigationCounts(data.tasks, data.lists, day).smart).toMatchObject({
      abandoned: 2,
      completed: 1,
      today: 0,
      week: 0,
      all: 0,
    })
    series.skip[day] = { title: 'Last day' }
    expect(catalogue(data, 'abandoned', day).map((o) => o.original)).toEqual(['2030-04-13', day])
    series.abandonedOn = undefined
    series.skip = {}
    expect(catalogue(data, 'abandoned', day)[0].original).toBe(series.date)
  })

  it('matches counts to open and historical entries across folders, tags and repeated dates', () => {
    const data = project(
      item('repeat', {
        rule: 'FREQ=DAILY',
        tags: ['Кофе'],
        skip: { [day]: { done: true }, '2030-04-17': null, '2030-04-18': { abandoned: true } },
      }),
      item('note', { kind: 'note', date: null, start: null, tags: ['КОФЕ', 'кофе'] }),
      item('event', { kind: 'event', tags: ['Музыка'] }),
      item('late', { date: '2030-04-14', list: 'inbox', section: undefined }),
      item('hidden', { list: 'study', section: undefined }),
    )
    data.lists[1].hidden = true
    data.lists[2].archived = true
    const counts = navigationCounts(data.tasks, data.lists, day)
    for (const smart of smartViews) {
      const shown = catalogue(data, smart, day).filter(
        (o) => smart === 'completed' || smart === 'abandoned' || !closed(o),
      )
      expect(counts.smart[smart], smart).toBe(shown.length)
    }
    expect(counts.byList.get('work')).toBe(3)
    expect(counts.byFolder.get('Studio')).toBe(3)
    expect(counts.byTag.get('кофе')).toBe(2)
    expect(
      groupedLists(data.lists, ['Studio', 'Next']).map(([name, lists]) => [name, lists.length]),
    ).toEqual([
      ['', 1],
      ['Studio', 1],
      ['Next', 0],
    ])
    expect(searchKey('  Ёж, cafe\u0301  ')).toBe(searchKey('Еж, café'))
  })
})

it('includes the active tag, its view, and folder preferences in a full restore', () => {
  const data = empty()
  Object.assign(data.settings[0], {
    selectedTag: 'Deep Work',
    savedTags: ['Deep Work'],
    listViews: {
      'tag:deep work': { mode: 'timeline', timelineStart: day, timelineDays: 7 },
      'folder:Books': { mode: 'board' },
    },
  })
  expect(restore(backup(data))).toEqual(data)
})
