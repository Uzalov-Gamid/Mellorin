import { describe, expect, it } from 'vitest'
import { empty, newTask, occurrence } from '../src/model'
import { repeatPreset } from '../src/editorModel'
import { applyBulk, bulkPatch, BulkError } from '../src/toolsBulk'

describe('repeat and group controls', () => {
  it('only changes the requested frequency and retains the end date and interval', () => {
    const source = 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20300601'
    expect(repeatPreset(source, 'FREQ=WEEKLY')).toBe(source)
    expect(repeatPreset(source, 'FREQ=MONTHLY')).toBe('FREQ=MONTHLY;INTERVAL=2;UNTIL=20300601')
    expect(repeatPreset(source, '')).toBe('')
    expect(repeatPreset(source, 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR')).toBe(
      'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;INTERVAL=2;UNTIL=20300601',
    )
    expect(repeatPreset('FREQ=MONTHLY;BYMONTHDAY=31;COUNT=4', 'source')).toBe(
      'FREQ=MONTHLY;BYMONTHDAY=31;COUNT=4',
    )
  })

  it('changes only the selected occurrence’s layer without losing its reminder or existing exceptions', () => {
    const day = '2030-04-15'
    const second = '2030-04-16'
    const rule = 'FREQ=DAILY;COUNT=4'
    const task = {
      ...newTask('work', day, 540, 'Slides'),
      rule,
      reminder: true,
      remindBefore: 15,
      skip: { [second]: { start: 675, title: 'Later' } },
    }
    const other = newTask('work', day, 690, 'Standup')
    const data = { ...empty(false), tasks: [task, other] }
    const updated = applyBulk(
      data,
      [occurrence(task, day)],
      { kind: 'layer', value: 3 },
      { [task.id]: 'one' },
    )
    expect(updated.tasks[0]).toMatchObject({
      layer: 1,
      rule,
      reminder: true,
      remindBefore: 15,
      skip: { [day]: { layer: 3 }, [second]: { start: 675, title: 'Later' } },
    })
    expect(updated.tasks[1]).toEqual(other)
    expect(task.skip).toEqual({ [second]: { start: 675, title: 'Later' } })
    expect(() => bulkPatch(occurrence(task, day), { kind: 'layer', value: 5 as 3 }, day)).toThrow(
      BulkError,
    )
  })
})

it('the list picker counts elapsed minutes in the original zone even across a clock change', () => {
  const day = '2030-03-10'
  const timeZone = 'America/New_York'
  const task = { ...newTask('work', day, 90, 'Check'), timeZone, duration: 45 }
  const data = { ...empty(false), tasks: [task] }
  const change = (duration: number) =>
    applyBulk(data, [occurrence(task)], {
      kind: 'schedule',
      changes: { from: day, start: 90, zone: timeZone, duration },
    })
  expect(change(120).tasks[0]).toMatchObject({ duration: 120, timeZone, start: 90 })
  expect(change(0).tasks[0]).toMatchObject({ duration: 0, timeZone, start: 90 })
  expect(() => change(1e21)).toThrow(BulkError)
})
