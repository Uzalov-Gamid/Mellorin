import { describe, it, expect } from 'vitest'
import { newTask, editTasks, occurrence, empty, type Snapshot } from '../src/model'
import { backup, restore } from '../src/imports'
import { duplicate } from '../src/lists'
import { advanceTimer } from '../src/deskLogic'
import { calendarItems, dueAlerts } from '../src/projections'
import { workedCalendar, workedSlots, timedSlot, elapsed, overlaps } from '../src/workLog'

const day = '2030-04-17',
  next = '2030-04-18'
function sample(): Snapshot {
  return { ...empty(), tasks: [{ ...newTask('work', day, 870, 'Build task editor'), reminder: true }] }
}
function continued() {
  const data = sample()
  return editTasks(data, [
    {
      occ: occurrence(data.tasks[0]),
      patch: { workHistory: [timedSlot(data.tasks[0])!], date: next, start: 900, duration: 30 },
    },
  ])
}

describe('Work sessions', () => {
  it('keeps only the active plan as an actionable occurrence after restore', () => {
    const before = continued(),
      saved = restore(backup(before))
    expect(saved.tasks).toHaveLength(1)
    const task = saved.tasks[0]
    expect(task.done).toBe(false)
    expect(calendarItems(saved, day, next)).toEqual([occurrence(task)])
    expect(dueAlerts(saved, day, 870)).toEqual([])
    expect(dueAlerts(saved, next, 900).map((o) => o.id)).toEqual([task.id])
    const view = workedCalendar(saved, [day, next])
    expect([...view.source.values()]).toEqual([occurrence(task)])
    expect(view.byDay.get(day)?.timed).toMatchObject([{ start: 870, end: 930 }])
    expect(view.byDay.get(next)?.timed).toHaveLength(0)
    expect(() =>
      restore(
        backup({
          ...saved,
          tasks: [{ ...task, workHistory: [{ date: day, start: 1700, duration: 1 }] }],
        }),
      ),
    ).toThrow()
  })
  it('does not duplicate history or leave orphan cards after moving and removing a task', () => {
    const data = continued()
    const occ = occurrence(data.tasks[0])
    const copy = duplicate(data, [occ])
    expect(copy.tasks[1].workHistory).toBeUndefined()
    expect(workedCalendar(copy, [day]).source.size).toBe(1)
    const move = editTasks(data, [{ occ, patch: { date: day, start: 870, duration: 60 } }])
    expect(workedCalendar(move, [day]).source.size).toBe(0)
    expect(workedCalendar(editTasks(data, [{ occ, patch: null }]), [day]).source.size).toBe(0)
    expect(
      workedCalendar(editTasks(data, [{ occ, patch: { rule: 'FREQ=DAILY' } }]), [day]).source.size,
    ).toBe(0)
    data.lists.find((l) => l.id === 'work')!.hidden = true
    expect(workedCalendar(data, [day]).source.size).toBe(0)
  })
  it('accounts for actual timer segments once, excluding pauses and unrelated tasks', () => {
    const data = sample()
    const task = data.tasks[0]
    const start = new Date(day + 'T14:30').getTime()
    const attached = advanceTimer(
      data,
      { type: 'task', task: { id: task.id, title: task.title } },
      start,
    )
    const running = advanceTimer(attached, { type: 'start', mode: 'pomo' }, start, () => 'session')
    const pause = advanceTimer(running, { type: 'pause', id: 'session' }, start + 15 * 60000)
    const resume = advanceTimer(pause, { type: 'resume', id: 'session' }, start + 25 * 60000)
    const ended = advanceTimer(resume, { type: 'finish', id: 'session' }, start + 45 * 60000)
    const slots = workedSlots(task, ended.sessions)
    expect(slots).toEqual([
      { date: day, start: 870, duration: 15 },
      { date: day, start: 895, duration: 20 },
    ])
    expect(workedSlots({ ...task, id: 'other' }, ended.sessions)).toEqual([])
    expect(workedSlots({ ...task, workHistory: [timedSlot(task)!] }, ended.sessions)).toEqual([
      timedSlot(task)!,
    ])
    expect(elapsed(slots[0], start + 14 * 60000)).toBe(false)
    expect(elapsed(slots[0], start + 15 * 60000)).toBe(true)
    expect(overlaps(slots[0], slots[1])).toBe(false)
    expect(ended.tasks[0].done).toBe(false)
  })
})
