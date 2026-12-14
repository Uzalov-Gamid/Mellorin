import { describe, it, expect } from 'vitest'
import {
  empty,
  expand,
  isSingle,
  localOccurrence,
  newTask,
  type Task,
  type Snapshot,
  type Scope,
} from '../src/model'
import { restore, backup } from '../src/imports'
import { applyScopedEdit, applyBulk } from '../src/toolsBulk'
import { restoreTrashed } from '../src/trashModel'

const mon = '2030-04-15'
const tue = '2030-04-16'
const wed = '2030-04-17'
const thu = '2030-04-18'
function daily(): Task {
  return {
    ...newTask('work', mon, 630, 'Walk'),
    rule: 'FREQ=DAILY;COUNT=4',
    skip: { [wed]: { title: 'Walk by the river', date: tue, start: 830, list: 'study', single: true } },
  }
}
const seed = (...tasks: Task[]): Snapshot => ({ ...empty(), tasks })
const rows = (s: Snapshot) => expand(s.tasks, mon, '2030-04-30')
const remove = (s: Snapshot, scope: Scope, day: string) =>
  applyScopedEdit(s, { occ: localOccurrence(s.tasks[0], day), patch: null }, scope)
function recover(s: Snapshot, i = 0) {
  const reopened = restore(backup(s))
  return restoreTrashed(reopened, reopened.trash[i].id)
}
describe('Trash restores exactly the deleted selection', () => {
  it('restores a moved override into its original slot without losing the explicit scope', () => {
    const s = remove(seed(daily()), 'one', wed)
    expect(s.tasks[0].skip[wed]).toBeNull()
    expect(rows(s)).toHaveLength(3)
    const result = recover(s)
    const moved = localOccurrence(result.tasks[0], wed)
    expect(moved).toMatchObject({ date: tue, start: 830, list: 'study', title: 'Walk by the river' })
    expect(isSingle(result, moved)).toBe(true)
    expect(rows(result).filter((o) => o.date === tue)).toHaveLength(2)
    expect(restoreTrashed(result, s.trash[0].id)).toBe(result)
    expect(result.trash).toEqual([])
  })
  it('recovers a removed day separately if the master was subsequently removed', () => {
    const missing = remove(remove(seed(daily()), 'one', wed), 'all', tue)
    expect(missing.tasks).toHaveLength(0)
    const first = recover(missing)
    expect(first.tasks[0]).toMatchObject({
      rule: '',
      date: tue,
      start: 830,
      list: 'study',
      title: 'Walk by the river',
    })
    expect(rows(recover(first))).toHaveLength(4)
    expect(recover(recover(missing, 1)).tasks).toHaveLength(1)
  })
  it('preserves completed and abandoned history exactly once on series restore', () => {
    const t = daily()
    t.skip[mon] = { done: true, completedOn: mon }
    t.skip[thu] = { abandoned: true }
    const s = remove(seed(t), 'all', tue)
    expect(rows(s)).toHaveLength(2)
    const result = recover(s)
    expect(rows(result)).toHaveLength(4)
    expect(rows(result).filter((o) => o.done)).toHaveLength(1)
    expect(rows(result).filter((o) => o.abandoned)).toHaveLength(1)
    expect(rows(result).filter((o) => o.title === 'Walk by the river')).toHaveLength(1)
  })
  it('restores a COUNT tail while keeping edits on earlier dates', () => {
    const s = remove(seed(daily()), 'following', tue)
    s.tasks[0].skip[mon] = { start: 620 }
    const result = recover(s)
    expect(result.tasks).toHaveLength(1)
    expect(result.tasks[0].skip[mon]).toEqual({ start: 620 })
    expect(rows(result)).toHaveLength(4)
  })
  it('splits the restored tail when a user has since changed the retained master', () => {
    const s = remove(seed(daily()), 'following', tue)
    s.tasks[0].title = 'Edited Monday'
    const result = recover(s)
    expect(result.tasks).toHaveLength(2)
    expect(rows(result)).toHaveLength(4)
    expect(rows(result).filter((o) => o.title === 'Edited Monday')).toHaveLength(1)
    expect(rows(result).filter((o) => o.original === wed && o.date === tue)).toHaveLength(1)
  })
  it('keeps moved dates restorable after their lists and import source are gone', () => {
    const t = { ...daily(), source: 'feed', section: 'stale' }
    const s = remove(seed(t), 'all', mon)
    s.lists = s.lists.slice(0, 1)
    const result = recover(s)
    expect(result.tasks[0].source).toBeUndefined()
    expect(result.tasks[0].section).toBeUndefined()
    expect(rows(result).every((o) => o.list === 'inbox')).toBe(true)
    expect(restore(backup(result)).tasks).toHaveLength(1)
  })
  it('preserves unrelated records and reattaches child tasks in either restoration order', () => {
    const parent = newTask('work', mon, 640, 'Trip')
    const child = { ...newTask('work', null, null, 'Tickets'), parent: parent.id }
    const keep = newTask('work', null, null, 'Other')
    const s = applyBulk(seed(parent, child, keep), [localOccurrence(parent)], {
      kind: 'remove',
      children: true,
    })
    expect(s.tasks).toEqual([keep])
    expect(s.trash).toHaveLength(2)
    for (const i of [0, 1]) {
      const done = recover(recover(s, i))
      expect(done.tasks.find((t) => t.id === child.id)?.parent).toBe(parent.id)
      expect(done.tasks.find((t) => t.id === keep.id)).toEqual(keep)
    }
  })
  it('does not overwrite a re-used task id or undo a new parent link', () => {
    const parent = newTask('work', mon, 640, 'Trip')
    const child = { ...newTask('work', null, null, 'Tickets'), parent: parent.id }
    const s = remove(seed(parent, child), 'one', mon)
    const other = { ...parent, title: 'Replacement' }
    s.tasks = [other, { ...s.tasks[0], parent: other.id }]
    const result = recover(s)
    expect(result.tasks.find((t) => t.id === parent.id)).toEqual(other)
    expect(result.tasks.find((t) => t.id === child.id)?.parent).toBe(other.id)
    expect(new Set(result.tasks.map((t) => t.id)).size).toBe(3)
  })
  it('archives each selected repeat once, even with repeated selections', () => {
    const t = daily()
    const first = localOccurrence(t, mon)
    const s = applyBulk(
      seed(t),
      [first, first, localOccurrence(t, tue)],
      { kind: 'remove' },
      { [t.id]: 'one' },
    )
    expect(s.trash.map((row) => row.original)).toEqual([mon, tue])
    expect(rows(recover(recover(s, 1)))).toHaveLength(4)
    const changed = applyScopedEdit(seed(t), { occ: first, patch: { date: null } }, 'one')
    expect(changed.trash).toHaveLength(0)
  })
})
