import { describe, expect, it } from 'vitest'
import { replay } from '../src/history'
import { backup, exportIcs, readSource, restore } from '../src/imports'
import { editTasks, empty, expand, firstOpen, newTask, occurrence, type Task } from '../src/model'
import { applyBulk, permittedScopes } from '../src/toolsBulk'

const start = '2030-04-15'
const extra = '2030-04-16'
const monday = '2030-04-22'
const weekly = (): Task => ({
  ...newTask('work', start, 600, 'Weekly'),
  rule: 'FREQ=WEEKLY;COUNT=3;BYDAY=MO',
  extra: [extra],
})
const project = (task: Task) => ({ ...empty(), tasks: [task] })
const rows = (tasks: Task[]) => expand(tasks, start, '2030-05-31')
const times = (tasks: Task[]) => rows(tasks).map((o) => [o.date, o.start])
const shift = { kind: 'shift', minutes: 30 } as const

describe('additional dates before the first patterned date', () => {
  it('can split again at the first Monday after splitting on an extra Tuesday', () => {
    const task = weekly()
    const before = editTasks(
      project(task),
      [{ occ: occurrence(task, extra), patch: { start: 620 } }],
      'following',
    )
    const tail = before.tasks[1]
    expect(tail).toMatchObject({ date: monday, extra: [extra] })
    const selected = occurrence(tail, monday)
    expect(permittedScopes(before, selected, shift)).toEqual(['one', 'following', 'all'])
    const after = editTasks(before, [{ occ: selected, patch: { start: 680 } }], 'following')
    const expected = [
      [start, 600],
      [extra, 620],
      [monday, 680],
      ['2030-04-29', 680],
    ]
    expect(times(restore(backup(after)).tasks)).toEqual(expected)
    const imported = readSource(exportIcs(after), 'series.ics')
    expect(imported.skipped).toBe(0)
    expect(times(imported.items)).toEqual(expected)
    const change = { before, after }
    const undone = replay(after, change)
    expect(undone.tasks).toEqual(before.tasks)
    expect(times(replay(undone, change, true).tasks)).toEqual(expected)
  })

  it('splits between extras by original identity and keeps earlier exceptions and closed history', () => {
    const task = weekly()
    task.date = monday
    task.extra = ['2030-04-19', '2030-04-17', start, '2030-04-18', extra]
    task.skip = {
      [start]: { done: true, completedOn: start },
      [extra]: { date: '2030-04-20', start: 555 },
      '2030-04-17': null,
      '2030-04-18': { abandoned: true },
    }
    const before = project(task)
    const selected = occurrence(task, '2030-04-19')
    expect(firstOpen(task, selected.original)).toBe(false)
    const after = applyBulk(before, [selected], shift, { [task.id]: 'following' })
    const restored = restore(backup(after))
    expect(restored.tasks[0].skip).toEqual(task.skip)
    expect(times(restored.tasks)).toEqual([
      [start, 600],
      ['2030-04-18', 600],
      ['2030-04-19', 630],
      ['2030-04-20', 555],
      [monday, 630],
      ['2030-04-29', 630],
      ['2030-05-06', 630],
    ])
    expect(rows(restored.tasks)[0]).toMatchObject({ done: true, completedOn: start })
    expect(rows(restored.tasks)[1].abandoned).toBe(true)
    expect(firstOpen(restored.tasks[1], monday)).toBe(false)
  })

  it('does not count skipped, completed or abandoned extra dates as earlier open tasks', () => {
    const task = weekly()
    task.date = monday
    task.extra = [start, extra, '2030-04-17']
    task.skip = { [start]: null, [extra]: { done: true }, '2030-04-17': { abandoned: true } }
    expect(firstOpen(task, monday)).toBe(true)
    expect(permittedScopes(project(task), occurrence(task, monday), shift)).toEqual(['one', 'all'])
  })

  it('keeps the earlier extra dates and later completed history when ending the patterned tail', () => {
    const task = weekly()
    task.date = monday
    task.extra = [extra, start]
    task.skip = { '2030-04-29': { done: true, completedOn: '2030-04-30' } }
    const after = editTasks(project(task), [{ occ: occurrence(task, monday), patch: null }], 'following')
    expect(rows(restore(backup(after)).tasks)).toMatchObject([
      { date: start, done: false },
      { date: extra, done: false },
      { date: '2030-04-29', done: true, completedOn: '2030-04-30', recurring: false },
    ])
  })
})
