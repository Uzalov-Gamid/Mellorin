import { describe, expect, it } from 'vitest'
import { replay } from '../src/history'
import { backup, exportIcs, restore } from '../src/imports'
import { empty, newTask, type Snapshot, type Task, type TrashEntry } from '../src/model'
import { changes, mergeLocalChange } from '../src/storage'

const day = '2030-04-15'
function task(title: string): Task {
  return {
    ...newTask('work', day, 540, title),
    rule: 'FREQ=DAILY;COUNT=4',
    skip: { [day]: { single: true, start: 660 } },
  }
}
function deleted(task: Task, id = 'removed'): TrashEntry {
  return { id, deletedAt: 1234, task, scope: 'all' }
}
function deletion() {
  const first = task('Removed')
  const keep = task('Keep')
  const before = { ...empty(), tasks: [first, keep] }
  const after = { ...before, tasks: [keep], trash: [deleted(first)] }
  return { before, after }
}

describe('trash and recurrence in portable backups', () => {
  it('retains the original context even after its list, source or parent is gone', () => {
    const data: Snapshot = { ...empty(), tasks: [task('Active')] }
    data.trash = [
      {
        ...deleted({
          ...task('Historical'),
          list: 'missing',
          source: 'old-feed',
          parent: 'old-parent',
          section: 'old-column',
          skip: { [day]: { single: true, list: 'old-destination', start: 660 } },
        }),
        scope: 'following',
        original: day,
        listTitle: 'Removed list',
        children: ['child'],
      },
    ]
    const json = backup(data)
    expect(JSON.parse(json).version).toBe(3)
    expect(restore(json)).toEqual(data)
    const ics = exportIcs(data)
    expect(ics).toContain('SUMMARY:Active')
    expect(ics).not.toContain('Historical')
    expect(ics).not.toContain('Removed list')
    expect(() => restore(backup({ ...data, tasks: [data.trash[0].task] }))).toThrow('unknown list')
  })

  it.each([1, 2])(
    'opens v%i without a trash bucket, but rejects incomplete newer backups',
    (version) => {
      const { trash, ...data } = empty()
      expect(restore(JSON.stringify({ version, data }))).toEqual({ ...data, trash })
      expect(() => restore(JSON.stringify({ version: 3, data }))).toThrow()
      expect(() => restore(JSON.stringify({ version: 4, data: empty() }))).toThrow('version')
    },
  )

  it('validates archived task data, occurrence flags and unique trash keys', () => {
    const { after } = deletion()
    const [entry] = after.trash
    const invalid = (trash: unknown[]) => () =>
      restore(JSON.stringify({ version: 3, data: { ...after, trash } }))
    expect(invalid([entry, entry])).toThrow('duplicate key')
    expect(invalid([{ ...entry, scope: 'yesterday' }])).toThrow()
    expect(invalid([{ ...entry, scope: 'one' }])).toThrow('missing repeat')
    expect(invalid([{ ...entry, deletedAt: -1 }])).toThrow()
    expect(invalid([{ ...entry, deletedAt: Number.MAX_SAFE_INTEGER }])).toThrow()
    expect(invalid([{ ...entry, task: { ...entry.task, rule: 'FREQ=INVALID' } }])).toThrow()
    expect(invalid([{ ...entry, task: { ...entry.task, skip: { [day]: { single: '1' } } } }])).toThrow()
  })
})

describe('task and trash form one local edit', () => {
  it('commits both sides as a single delta and reverses them together', () => {
    const { before, after } = deletion()
    const [task] = before.tasks
    const [entry] = after.trash
    expect(changes(before, after)).toEqual([
      { bucket: 'tasks', id: task.id, data: null },
      { bucket: 'trash', id: entry.id, data: entry },
    ])
    expect(changes(after, before)).toEqual([
      { bucket: 'tasks', id: task.id, data: task },
      { bucket: 'trash', id: entry.id, data: null },
    ])
    expect(replay(after, { before, after })).toEqual(before)
    expect(replay(before, { before, after }, true)).toEqual(after)
  })

  it('keeps independent edits when undoing and redoing a deletion', () => {
    const change = deletion()
    const edited = { ...change.after.tasks[0], title: 'Other edit' }
    const other = deleted(task('Earlier removal'), 'other')
    const current = { ...change.after, tasks: [edited], trash: [other, ...change.after.trash] }
    const back = replay(current, change)
    expect(back.tasks).toEqual([edited, change.before.tasks[0]])
    expect(back.trash).toEqual([other])
    expect(replay(back, change, true)).toEqual(current)
  })

  it('merges disjoint removals but rejects two windows deleting the same task under different IDs', () => {
    const { before, after } = deletion()
    const [first, second] = before.tasks
    const independent = { ...before, tasks: [first], trash: [deleted(second, 'second')] }
    const merged = mergeLocalChange(before, after, independent)
    expect(merged.tasks).toEqual([])
    expect(merged.trash).toEqual([...independent.trash, ...after.trash])
    const clash = { ...after, trash: [deleted(first, 'different')] }
    expect(() => mergeLocalChange(before, after, clash)).toThrow('stale')
    const edit = { ...before, tasks: [{ ...first, title: 'Updated' }, second] }
    expect(() => mergeLocalChange(before, after, edit)).toThrow('stale')
  })

  it('cannot restore an entry concurrently purged in another window', () => {
    const { before, after } = deletion()
    const purged = { ...after, trash: [] }
    expect(() => mergeLocalChange(after, before, purged)).toThrow('stale')
    expect(() => mergeLocalChange(after, purged, before)).toThrow('stale')
  })
})
