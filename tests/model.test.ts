import { describe, expect, it } from 'vitest'
import {
  newTask,
  frame,
  shiftWeekColumn,
  clock,
  distance,
  duration,
  expand,
  editTasks,
  empty,
  splitDays,
  parseRule,
  occurrence,
  localOccurrence,
  isSingle,
  validDay,
  monthAt,
  inDeviceTime,
  activeTasks,
  ymd,
  range,
  sumDays,
  type Task,
  type Snapshot,
} from '../src/model'
import { changes } from '../src/storage'

const day = '2030-04-15'
const next = '2030-04-16'
const series = (): Task => ({ ...newTask('work', day, 540, 'Sketch'), rule: 'FREQ=DAILY;COUNT=5' })
const make = (...tasks: Task[]): Snapshot => ({ ...empty(), tasks })
const rows = (s: Snapshot) => expand(s.tasks, day, '2030-05-01')

describe('civil dates', () => {
  it('starts on Monday and crosses year boundaries', () => {
    expect(frame('2027-01-01', 'week', 3)).toEqual(range('2026-12-28', 7))
    expect(frame('2026-12-30', 'multi', 14).at(-1)).toBe('2027-01-12')
    expect(frame(day, 'multi', 25)).toHaveLength(14)
    expect(frame(day, 'multi', 0)).toEqual([day])
    expect(frame(day, 'day', 5)).toEqual([day])
  })
  it('keeps a shifted week across New Year until explicit calendar alignment', () => {
    const first = shiftWeekColumn('2026-12-28', 2)
    expect(frame(first, 'week', 7, {}, true)).toEqual(range('2026-12-30', 7))
    expect(frame(first, 'week', 7, {})).toEqual(range('2026-12-28', 7))
    expect(frame(first, 'week', 7, { weekStartsOn: 0 })).toEqual(range('2026-12-27', 7))
    expect(frame(first, 'week', 7, { weekStartsOn: 6 })).toEqual(range('2026-12-26', 7))
  })
  it('moves in visible workdays and reverses the same gesture across weekends', () => {
    const prefs = { showWeekends: false }
    expect(shiftWeekColumn(day, -1, false)).toBe('2030-04-12')
    expect(frame('2030-04-12', 'week', 7, prefs, true)).toEqual(['2030-04-12', ...range(day, 4)])
    for (const start of range(day, 5)) {
      for (let n = -10; n <= 10; n++) {
        const shifted = shiftWeekColumn(start, n, false)
        expect(frame(shifted, 'week', 7, prefs, true)[0]).toBe(shifted)
        expect(shiftWeekColumn(shifted, -n, false)).toBe(start)
      }
    }
  })
  it('navigates months from the 31st and includes leap day', () => {
    expect(monthAt('2024-01-31', 1)).toBe('2024-02-01')
    expect(frame('2024-02-29', 'month', 7)).toContain('2024-02-29')
    expect(validDay('2025-02-29')).toBe(false)
    expect(validDay('2024-02-29')).toBe(true)
    expect(distance('2024-02-28', '2024-03-01')).toBe(2)
  })
  it('keeps schedule boundaries at midnight', () => {
    expect(duration(1410, 15)).toBe(45)
    expect(duration(10, 10)).toBe(1440)
    expect(clock(-1)).toBe('23:59')
    expect(clock(1440)).toBe('00:00')
    expect(clock(1505)).toBe('01:05')
  })
  it('does not show an item that ends at midnight on the next day', () => {
    const a = newTask('inbox', day, 1380, 'Late')
    expect(expand([a], next, next)).toEqual([])
    expect(splitDays([occurrence(a)], [day, next]).get(next)?.timed).toEqual([])
  })
  it('splits overnight entries without duplicating their identity', () => {
    const a = newTask('inbox', day, 1410, 'Late')
    const view = splitDays(expand([a], next, next), [day, next])
    expect(view.get(day)?.timed[0]).toMatchObject({
      start: 1410,
      end: 1440,
      offset: 0,
      occ: { id: a.id },
    })
    expect(view.get(next)?.timed[0]).toMatchObject({
      start: 0,
      end: 30,
      offset: 1440,
      occ: { id: a.id },
    })
  })
  it('separates unscheduled, date-only and timed items', () => {
    const a = newTask('inbox', day, null, 'Festival')
    a.duration = 3 * 1440
    const list = expand([a, newTask('work', null, 10, 'Later')], next, next)
    expect(list.map((t) => t.title)).toEqual(['Festival'])
    expect(splitDays(list, [next]).get(next)?.allDay[0].start).toBeNull()
  })
  it('converts from a source time zone with seasonal offsets', () => {
    for (const [date, hour] of [
      ['2030-01-16', 14],
      ['2030-06-16', 13],
    ] as const) {
      const utc = new Date(date + 'T' + hour + ':30:00Z')
      expect(inDeviceTime(date, 570, 'America/New_York')).toEqual({
        date: ymd(utc),
        start: utc.getHours() * 60 + utc.getMinutes(),
      })
    }
  })
})

describe('repeat icon for individual occurrences', () => {
  it.each([{ date: day }, { start: 625 }, { duration: 75 }, { start: null }])(
    'hides only the rescheduled slot and returns when restored: %o',
    (patch) => {
      const task = series()
      const original = occurrence(task, next)
      const changed = editTasks(make(task), [{ occ: original, patch, single: true }], 'one')
      const visible = rows(changed)
      expect(visible).toHaveLength(5)
      expect(visible.filter((o) => !o.showRepeatIcon).map((o) => o.key)).toEqual([original.key])
      const edited = visible.find((o) => o.original === next)!
      expect(edited.recurring).toBe(true)
      expect(changed.tasks[0].rule).toBe(task.rule)
      const restored = editTasks(changed, [
        { occ: edited, patch: { date: next, start: task.start, duration: task.duration } },
      ])
      const back = localOccurrence(restored.tasks[0], next)
      expect(isSingle(restored, back)).toBe(true)
      expect(back.showRepeatIcon).toBe(true)
    },
  )

  it('keeps the icon after a single text edit and when changing the entire series', () => {
    const task = series()
    const changed = editTasks(make(task), [
      { occ: occurrence(task, next), patch: { notes: 'Just this day' }, single: true },
    ])
    expect(rows(changed).every((o) => o.showRepeatIcon)).toBe(true)
    const shifted = editTasks(
      changed,
      [{ occ: occurrence(changed.tasks[0]), patch: { start: 600 } }],
      'all',
    )
    expect(rows(shifted).every((o) => o.showRepeatIcon)).toBe(true)
    expect(occurrence(newTask('work', day)).showRepeatIcon).toBe(false)
  })

  it('compares a zoned series with the regular slot in device time, including the date', () => {
    const zone = 'Asia/Tokyo'
    const task = { ...series(), timeZone: zone, start: 30 }
    const slot = inDeviceTime(next, task.start, zone)
    const changed = editTasks(make(task), [
      {
        occ: localOccurrence(task, next),
        patch: { ...slot, start: (slot.start + 15) % 1440 },
        single: true,
      },
    ])
    const moved = localOccurrence(changed.tasks[0], next)
    expect(moved.showRepeatIcon).toBe(false)
    const restored = editTasks(changed, [{ occ: moved, patch: slot }])
    expect(localOccurrence(restored.tasks[0], next).showRepeatIcon).toBe(true)
  })

  it('keeps presentation state out of a detached task and stored exceptions', () => {
    const task = series()
    const moved = editTasks(make(task), [
      { occ: occurrence(task, next), patch: { start: 600 }, single: true },
    ])
    expect(moved.tasks[0].skip[next]).toEqual({ start: 600, single: true })
    const detached = editTasks(moved, [{ occ: occurrence(moved.tasks[0], next), patch: { date: null } }])
    expect(detached.tasks[1]).not.toHaveProperty('showRepeatIcon')
  })
})

describe('recurring tasks', () => {
  it('shows a moved exception outside the original date range once', () => {
    const t = series()
    const moved = editTasks(make(t), [
      { occ: occurrence(t, next), patch: { date: '2030-06-01', start: 700 } },
    ])
    const matches = expand(moved.tasks, '2030-06-01', '2030-06-01')
    expect(matches).toHaveLength(1)
    expect(matches[0]).toMatchObject({ original: next, start: 700, key: t.id + '@' + next })
    expect(rows(moved)).toHaveLength(4)
    expect(t.skip).toEqual({})
  })
  it('keeps independent checks and completion on one date', () => {
    const t = series()
    const moved = editTasks(make(t), [{ occ: occurrence(t, next), patch: { done: true } }])
    expect(rows(moved).map((x) => x.done)).toEqual([false, true, false, false, false])
  })
  it('splits a counted series with its future exceptions', () => {
    const t = series()
    t.skip['2030-04-18'] = { start: 840 }
    const result = editTasks(
      make(t),
      [{ occ: occurrence(t, '2030-04-17'), patch: { title: 'Revision' } }],
      'following',
    )
    expect(result.tasks).toHaveLength(2)
    expect(rows(result).map((x) => x.title)).toEqual([
      'Sketch',
      'Sketch',
      'Revision',
      'Revision',
      'Revision',
    ])
    expect(rows(result)[3].start).toBe(840)
    expect(rows(result).at(-1)?.date).toBe('2030-04-19')
  })
  it('moves weekdays and exclusions when the series is shifted', () => {
    const t = series()
    t.rule = 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4'
    t.skip['2030-04-17'] = null
    const moved = editTasks(make(t), [{ occ: occurrence(t), patch: { date: next } }], 'all')
    expect(rows(moved).map((x) => x.date)).toEqual([next, '2030-04-23', '2030-04-25'])
  })
  it('can unschedule a single occurrence without losing it', () => {
    const t = series()
    const data = editTasks(make(t), [{ occ: occurrence(t, next), patch: { date: null } }])
    expect(rows(data)).toHaveLength(4)
    expect(data.tasks[1]).toMatchObject({ date: null, start: null, rule: '', title: 'Sketch' })
    expect(data.tasks[1].id).not.toBe(t.id)
  })
  it('deletes only the requested range in a synthetic schedule', () => {
    const t = series(),
      edit = { occ: occurrence(t, next), patch: null }
    expect(rows(editTasks(make(t), [edit], 'one'))).toHaveLength(4)
    expect(rows(editTasks(make(t), [edit], 'following'))).toHaveLength(1)
    expect(rows(editTasks(make(t), [edit], 'all'))).toHaveLength(0)
  })
  it('rejects invalid and unbounded sub-daily rules', () => {
    for (const rule of [
      'FREQ=MINUTELY',
      'FREQ=DAILY;BYSECOND=15',
      'FREQ=DAILY;INTERVAL=0',
      'FREQ=WEEKLY;COUNT=-8',
      'FREQ=DAILY\r\nBAD:1',
    ])
      expect(() => parseRule(day, rule)).toThrow()
  })
  it('uses the original civil day for a weekly event across DST', () => {
    const t = series()
    Object.assign(t, { date: '2030-03-03', timeZone: 'America/New_York', rule: 'FREQ=WEEKLY;COUNT=3' })
    const results = expand([t], '2030-03-01', '2030-03-31')
    expect(results.map((x) => x.original)).toEqual(['2030-03-03', '2030-03-10', '2030-03-17'])
    for (const item of results)
      expect(item).toMatchObject(inDeviceTime(item.original!, 540, t.timeZone!))
  })
})

describe('storage boundaries', () => {
  it('changes only the affected row even with duplicate titles', () => {
    const t = series(),
      other = series(),
      before = make(t, other)
    const after = editTasks(before, [{ occ: occurrence(t), patch: { notes: 'Check' } }])
    expect(changes(before, after)).toEqual([{ bucket: 'tasks', id: t.id, data: after.tasks[0] }])
    expect(changes(after, before)[0].data).toEqual(t)
    expect(changes(before, before)).toEqual([])
  })
  it('keeps archived and hidden calendars recoverable', () => {
    const before = make(series())
    const after = { ...before, lists: before.lists.map((l) => ({ ...l, archived: l.id === 'work' })) }
    expect(activeTasks(after)).toEqual([])
    expect(after.tasks).toBe(before.tasks)
    expect(activeTasks(before)).toHaveLength(1)
    expect(sumDays(day, 1)).toBe(next)
  })
})
