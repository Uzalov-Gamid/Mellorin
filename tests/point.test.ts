import { it, expect } from 'vitest'
import { backup, restore, readSource, exportIcs } from '../src/imports'
import { empty, newTask, expand, splitDays, timeLabel } from '../src/model'
import { visibleParts, conflictMinutes, type Ribbon } from '../src/drag'

const day = '2030-04-15'
const tomorrow = '2030-04-16'
const point = (minutes = 0) => ({ ...newTask('work', day, minutes, 'Check in'), duration: 0 })
it('includes a single midnight instant on its own day and preserves it when reopening', () => {
  const data = empty()
  data.tasks = [point(), point(1439), { ...point(), date: '2030-04-14', duration: 1440 }]
  const restored = restore(backup(data))
  expect(restored).toEqual(data)
  const items = expand(restored.tasks, day, tomorrow)
  expect(items.map((o) => o.start)).toEqual([0, 1439])
  const grid = splitDays(items, [day, tomorrow])
  expect(grid.get(day)?.timed.map((s) => [s.start, s.end])).toEqual([
    [0, 0],
    [1439, 1439],
  ])
  expect(grid.get(tomorrow)?.timed).toEqual([])
  expect(timeLabel(0, 0)).toEqual('00:00')
  expect(timeLabel(0, 1440)).toEqual('00:00–00:00')
})
it('shows a drag position without occupying any time or leaking onto the next date', () => {
  const ribbon: Ribbon = {
    date: day,
    start: 600,
    end: 600,
    key: 'b',
    title: 'Meeting point',
    mark: 'solid',
  }
  const busy = splitDays(expand([{ ...point(540), duration: 120 }], day, day), [day]).get(day)!.timed
  expect(visibleParts([ribbon], day)).toMatchObject([{ begin: 600, finish: 600 }])
  expect(visibleParts([ribbon], tomorrow)).toEqual([])
  expect(conflictMinutes(busy, ribbon, new Set())).toBe(0)
})
it('round trips a timed point and an exception to a recurring interval via iCalendar', () => {
  const data = empty()
  data.tasks = [
    point(),
    {
      ...newTask('work', day, 720, 'Call'),
      rule: 'FREQ=DAILY;COUNT=2',
      skip: { [tomorrow]: { duration: 0 } },
    },
  ]
  const text = exportIcs(data)
  const decoded = readSource(text, 'restored.ics')
  expect(decoded.skipped).toBe(0)
  expect(expand(decoded.items, day, tomorrow).map((o) => [o.start, o.duration])).toEqual([
    [0, 0],
    [720, 60],
    [720, 0],
  ])
})
it('preserves the terminal date and prior completions of a stopped rule on exchange', () => {
  const data = empty()
  data.tasks = [
    {
      ...point(600),
      rule: 'FREQ=DAILY',
      abandoned: true,
      abandonedOn: tomorrow,
      completedOn: tomorrow,
      skip: { [day]: { done: true, abandoned: false, completedOn: day } },
    },
  ]
  const decoded = readSource(exportIcs(data), 'stopped.ics')
  expect(decoded.skipped).toBe(0)
  expect(expand(decoded.items, day, '2030-04-25').map((o) => [o.original, o.done, o.abandoned])).toEqual(
    [
      [day, true, false],
      [tomorrow, false, true],
    ],
  )
})
