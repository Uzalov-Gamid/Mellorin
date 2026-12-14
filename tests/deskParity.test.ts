import { TIME_BLOCKS_ENABLED } from '../src/features'
import { describe, expect, it } from 'vitest'
import { empty, expand, newTask, occurrence, type Scope } from '../src/model'
import { book, dayPlan, fitTask, freeWindows, sleepWeek, spanLabel } from '../src/deskPlan'
import { dueAlerts } from '../src/projections'

const monday = '2030-04-15'
const tuesday = '2030-04-16'
const thursday = '2030-04-18'
const slot = { start: 540, end: 555 }

describe('day planner bookings', () => {
  const cases: [Scope, (number | null)[]][] = [
    ['one', [null, 540, null, null]],
    ['following', [null, 540, 540, 540]],
    ['all', [540, 540, 540, 540]],
  ]
  it.each(cases)('uses the %s scope without losing the previous range or its end', (scope, starts) => {
    const data = empty()
    const item = { ...newTask('work', monday, null, 'Read'), rule: 'FREQ=DAILY;COUNT=4' }
    data.tasks.push(item)
    const key = occurrence(item, tuesday).key
    const saved = book(data, tuesday, key, slot, undefined, 540, { scope })!
    const days = expand(saved.tasks, monday, '2030-04-25')
    expect(days.map((o) => o.start)).toEqual(starts)
    expect(days.at(-1)?.date).toBe(thursday)
    expect(days.filter((o) => o.start !== null).every((o) => o.duration === 15)).toBe(true)
    expect(expand(data.tasks, monday, thursday).map((o) => o.start)).toEqual([null, null, null, null])
    expect(dueAlerts(saved, tuesday, 540)).toHaveLength(0)
  })

  it('keeps completed dates and rejects slots that were occupied after the scope prompt opened', () => {
    const data = empty()
    const item = {
      ...newTask('work', monday, null, 'Read'),
      rule: 'FREQ=DAILY;COUNT=4',
      skip: { [monday]: { done: true } },
    }
    data.tasks.push(item)
    const key = occurrence(item, tuesday).key
    const saved = book(data, tuesday, key, slot, undefined, 540, { scope: 'all' })!
    expect(expand(saved.tasks, monday, monday)[0]).toMatchObject({ done: true, start: null })
    data.tasks.push(newTask('work', tuesday, 545, 'Meeting'))
    expect(book(data, tuesday, key, slot, undefined, 540, { scope: 'all' })).toBeNull()
    expect(expand(data.tasks, thursday, thursday)[0].start).toBeNull()
  })

  it('keeps the gap between classes available when grouping is deferred', () => {
    const data = empty()
    data.lists[2].role = 'college'
    data.tasks.push(
      { ...newTask('study', monday, 540, 'Class A'), duration: 30, layer: 3 },
      { ...newTask('study', monday, 590, 'Class B'), duration: 30, layer: 3 },
    )
    data.blocks.push({
      id: 'legacy',
      date: monday,
      title: 'Reserved',
      start: 540,
      end: 630,
      members: [],
      list: 'study',
      layer: 3,
    })
    const snapshot = structuredClone(data)
    const result = dayPlan(data, monday, 540)
    expect(result.gaps[0]).toMatchObject(TIME_BLOCKS_ENABLED ? { start: 630 } : { start: 570, end: 590 })
    expect(data).toEqual(snapshot)
  })

  it('allows an all-day parent to reserve a time for its unscheduled children', () => {
    const data = empty()
    const parent = newTask('work', monday, null, 'Workshop')
    const child = { ...newTask('work', null, null, 'Gather ideas'), parent: parent.id }
    data.tasks.push(parent, child)
    expect(dayPlan(data, monday, 540).candidates.some((o) => o.id === parent.id)).toBe(true)
    const saved = book(data, monday, parent.id, slot, undefined, 540)!
    expect(dayPlan(saved, monday, 540).gaps[0]).toMatchObject({ ...slot, parent: parent.id })
    expect(saved.tasks.find((t) => t.id === child.id)?.parent).toBe(parent.id)
  })
  it('does not split free time or reserve a parent or sleep interval for tasks without an end', () => {
    const data = empty()
    const point = { ...newTask('work', monday, 540, 'Sleep'), duration: 0 }
    const child = { ...newTask('work', null, null, 'Check notes'), parent: point.id }
    data.tasks.push(
      point,
      child,
      { ...newTask('work', monday, 600, 'Point'), duration: 0 },
      { ...newTask('work', monday, 0, 'Midnight'), duration: 0 },
    )
    const plan = dayPlan(data, monday, 480)
    expect(plan.timed).toHaveLength(3)
    expect(plan.timed[0]).toMatchObject({ start: 0, end: 0 })
    expect(plan.gaps).toEqual([{ start: 480, end: 1440, before: 0, after: 0 }])
    expect(freeWindows(plan.timed, plan.zones)).toEqual([[0, 1440]])
    expect(sleepWeek(data, monday)[0].planned.total).toBe(0)
    expect(spanLabel(540, 540)).toBe('09:00')
    expect(spanLabel(0, 0)).toBe('00:00')
    expect(spanLabel(1425, 1440)).toBe('23:45–24:00')
  })

  it('uses the ordinary first session when a task without an end loses its time', () => {
    const data = empty()
    const item = { ...newTask('work', null, null, 'Write'), duration: 0 }
    data.tasks.push(item)
    const gap = dayPlan(data, monday, 540).gaps[0]
    const occ = occurrence(item)
    expect(fitTask(occ, gap)).toEqual({ start: 540, end: 570, duration: 30 })
    expect(fitTask(occ, { ...gap, end: 559 })).toEqual({ start: 540, end: 555, duration: 15 })
    expect(fitTask(occ, gap, 45)?.duration).toBe(45)
    expect(
      book(data, monday, item.id, { start: 540, end: 570 }, undefined, 540)?.tasks[0],
    ).toMatchObject({
      start: 540,
      duration: 30,
    })
  })

  it('offers start reminders for a new booking and preserves an existing lead time', () => {
    const data = empty()
    const task = newTask('work', null, null, 'Pack a bag')
    data.tasks.push(task)
    expect(dayPlan(data, monday, 540).candidates[0]?.id).toBe(task.id)
    const save = (remindAtStart: boolean) =>
      book(data, monday, task.id, slot, undefined, 540, { remindAtStart })!
    expect(dueAlerts(save(true), monday, 540)).toHaveLength(1)
    expect(dueAlerts(save(false), monday, 540)).toHaveLength(0)
    task.date = monday
    task.reminder = true
    task.remindBefore = 15
    expect(dueAlerts(save(true), monday, 525)).toHaveLength(1)
    expect(dueAlerts(save(true), monday, 540)).toHaveLength(0)
  })
})
