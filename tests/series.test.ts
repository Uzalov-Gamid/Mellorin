import { it, expect, describe } from 'vitest'
import {
  newTask,
  empty,
  expand,
  editTasks,
  occurrence,
  type Task,
  localOccurrence,
  inDeviceTime,
  firstOpen,
} from '../src/model'
import { backup, restore } from '../src/imports'
import { representative } from '../src/lists'

const start = '2030-04-15'
const make = (partial: Partial<Task> = {}) => ({
  ...newTask('work', start, 600, 'Series'),
  id: 'a',
  rule: 'FREQ=DAILY;COUNT=5',
  ...partial,
})
const store = (...tasks: Task[]) => ({ ...empty(), tasks })
const rows = (s: ReturnType<typeof empty>) =>
  expand(restore(backup(s)).tasks, start, '2030-05-01').sort((a, b) => a.date!.localeCompare(b.date!))
describe('local recurrence history and exceptions', () => {
  it('finds the first open slot even when DTSTART is off-pattern or earlier dates are closed', () => {
    const t = make({
      rule: 'FREQ=WEEKLY;BYDAY=TU,FR',
      skip: { '2030-04-16': null, '2030-04-19': { done: true } },
    })
    expect(firstOpen(t, '2030-04-23')).toBe(true)
    expect(firstOpen(t, '2030-04-26')).toBe(false)
    t.extra = ['2030-04-18']
    expect(firstOpen(t, '2030-04-23')).toBe(false)
  })
  it('moves later overrides relative to the master, through midnight and across day shifts', () => {
    const t = make({ skip: { '2030-04-17': { start: 615 }, '2030-04-18': { start: 1410 } } })
    const after = editTasks(
      store(t),
      [{ occ: occurrence(t), patch: { date: '2030-04-16', start: 660, duration: 30 } }],
      'all',
    )
    const events = rows(after)
    expect(events).toHaveLength(5)
    expect(events.find((o) => o.original === '2030-04-18')).toMatchObject({ start: 675, duration: 30 })
    expect(events.find((o) => o.original === '2030-04-19')).toMatchObject({
      start: 30,
      date: '2030-04-20',
    })
  })
  it('keeps completed instances at their original time, with their original list and title', () => {
    const t = make({
      skip: { [start]: { done: true, completedOn: start }, '2030-04-17': { start: 630 } },
    })
    const after = editTasks(
      store(t),
      [
        {
          occ: occurrence(t, '2030-04-17'),
          patch: { date: '2030-04-18', start: 645, duration: 25, title: 'Rescheduled', list: 'study' },
        },
      ],
      'all',
    )
    expect(after.tasks).toHaveLength(1)
    expect(after.tasks[0].id).toBe('a')
    const events = rows(after)
    expect(events).toHaveLength(5)
    expect(events[0]).toMatchObject({
      date: start,
      start: 600,
      duration: 60,
      title: 'Series',
      done: true,
      list: 'work',
    })
    expect(
      events.slice(1).every((o) => o.title === 'Rescheduled' && o.start === 645 && o.list === 'study'),
    ).toBe(true)
  })
  it('retains the past when ending an open series', () => {
    const t = make({ skip: { [start]: { done: true, completedOn: start } } })
    const after = editTasks(store(t), [{ occ: occurrence(t, '2030-04-16'), patch: null }], 'all')
    expect(rows(after)).toMatchObject([{ title: 'Series', date: start, done: true, recurring: false }])
  })
  it('moves a finite UNTIL rather than truncating the tail', () => {
    const t = make({ rule: 'FREQ=DAILY;UNTIL=20300418' })
    const after = editTasks(store(t), [{ occ: occurrence(t), patch: { date: '2030-04-16' } }], 'all')
    expect(rows(after).map((o) => o.date)).toEqual([
      '2030-04-16',
      '2030-04-17',
      '2030-04-18',
      '2030-04-19',
    ])
  })
  it('moves a New York rule through DST in local civil time, on any machine timezone', () => {
    const zone = 'America/New_York'
    const t = make({ date: '2026-03-04', start: 540, rule: 'FREQ=DAILY;COUNT=6', timeZone: zone })
    const occ = localOccurrence(t, '2026-03-07')
    const after = editTasks(
      store(t),
      [{ occ, patch: { ...inDeviceTime('2026-03-08', 540, zone), duration: 90 } }],
      'all',
    )
    expect(after.tasks[0]).toMatchObject({
      date: '2026-03-05',
      start: 540,
      timeZone: zone,
      duration: 90,
    })
    const entries = expand(after.tasks, '2026-03-03', '2026-03-12')
    expect(entries).toHaveLength(6)
    for (const o of entries) expect(o).toMatchObject(inDeviceTime(o.original!, 540, zone))
    const entry = representative(after.tasks[0], '2026-03-05')
    expect(entry).toMatchObject(inDeviceTime(entry.original!, 540, zone))
  })
  it('keeps single-date edits local to the device and never double-converts them', () => {
    const t = make({ timeZone: 'Asia/Tokyo', start: 0 })
    const current = localOccurrence(t)
    const result = editTasks(store(t), [{ occ: current, patch: { start: 561, date: start } }])
    expect(localOccurrence(result.tasks[0])).toMatchObject({ start: 561, date: start })
    expect(localOccurrence(result.tasks[0], '2030-04-16')).toMatchObject(
      inDeviceTime('2030-04-16', 0, 'Asia/Tokyo'),
    )
  })
})
describe('bounded rules from external files', () => {
  it('moves an explicit monthly day as well as its end boundary', () => {
    const t = make({ rule: 'FREQ=MONTHLY;UNTIL=20300615;BYMONTHDAY=15' })
    const next = editTasks(
      store(t),
      [{ occ: occurrence(t), patch: { date: '2030-04-16', start: 600 } }],
      'all',
    )
    expect(expand(restore(backup(next)).tasks, start, '2030-07-01').map((o) => o.date)).toEqual([
      '2030-04-16',
      '2030-05-16',
      '2030-06-16',
    ])
  })
  it('shifts annual BYMONTH, weekday ordinals and negative month days', () => {
    for (const [date, rule, next] of [
      [start, 'FREQ=YEARLY;UNTIL=20300416;BYMONTH=4;BYMONTHDAY=15', '2030-05-16'],
      [start, 'FREQ=MONTHLY;COUNT=3;BYDAY=3MO', '2030-04-23'],
      ['2030-04-30', 'FREQ=MONTHLY;COUNT=4;BYMONTHDAY=-1', '2030-04-29'],
    ]) {
      const t = make({ date, rule })
      const moved = editTasks(store(t), [{ occ: occurrence(t), patch: { date: next } }], 'all')
      expect(expand(restore(backup(moved)).tasks, next, next)).toHaveLength(1)
    }
  })
  it('rejects a move that would silently omit the chosen date on a complex imported rule', () => {
    const t = make({ date: '2030-01-01', rule: 'FREQ=YEARLY;BYYEARDAY=1;COUNT=2' })
    expect(() =>
      editTasks(store(t), [{ occ: occurrence(t), patch: { date: '2030-01-02' } }], 'all'),
    ).toThrow()
    expect(t.date).toBe('2030-01-01')
  })
})
describe('splitting from an extra day', () => {
  it('keeps the original weekday and remaining count even when the extra day is a Tuesday', () => {
    for (const rule of ['FREQ=WEEKLY;COUNT=3', 'FREQ=WEEKLY;COUNT=3;BYDAY=MO']) {
      const t = make({ rule, extra: ['2030-04-16'] })
      const changed = editTasks(
        store(t),
        [{ occ: occurrence(t, '2030-04-16'), patch: { title: 'Tail' } }],
        'following',
      )
      const result = rows(changed)
      expect(result.map((o) => o.date)).toEqual([start, '2030-04-16', '2030-04-22', '2030-04-29'])
      expect(result.map((o) => o.title)).toEqual(['Series', 'Tail', 'Tail', 'Tail'])
      expect(expand(changed.tasks, '2030-05-01', '2030-05-31')).toHaveLength(0)
      expect(expand(changed.tasks, '2030-04-16', '2030-04-16')).toHaveLength(1)
    }
  })
  it('does not continue the original pattern beyond its final date', () => {
    const t = make({ rule: 'FREQ=DAILY;UNTIL=20300416', extra: ['2030-04-18', '2030-04-23'] })
    const after = editTasks(
      store(t),
      [{ occ: occurrence(t, '2030-04-18'), patch: { title: 'End' } }],
      'following',
    )
    expect(rows(after).map((o) => o.date)).toEqual([start, '2030-04-16', '2030-04-18', '2030-04-23'])
  })
})
