import { afterEach, describe, expect, it, vi } from 'vitest'
import { empty, expand, newTask, occurrence, type Task } from '../src/model'
import { applyEdits, completion } from '../src/lists'
import { applyBulk } from '../src/toolsBulk'

const date = (n: number) => '2030-04-' + n
const series = (count = 4): Task => ({
  ...newTask('work', date(12), 540, 'Practice'),
  rule: 'FREQ=DAILY;COUNT=' + count,
  repeatFrom: 'completion',
})
function mark(task: Task, n: number, day: number) {
  const occ = occurrence(task, date(n))
  return { occ, patch: completion(occ, 'done', date(day)) }
}
function dates(tasks: Task[]) {
  return expand(tasks, date(10), date(30)).map((o) => [o.date, o.done])
}

describe('bulk completion of a series scheduled from completion', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps both completed occurrences on their dates and splits the remaining repetition only once', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2030-04-14T12:00:00'))
    const task = series()
    const rows = expand([task], date(12), date(13))
    const result = applyBulk({ ...empty(), tasks: [task] }, rows, { kind: 'status', value: 'done' })
    expect(result.tasks).toHaveLength(2)
    expect(dates(result.tasks)).toEqual([
      [date(12), true],
      [date(13), true],
      [date(15), false],
      [date(16), false],
    ])
    expect(result.tasks[0].skip).toMatchObject({
      [date(12)]: { done: true, completedOn: date(14) },
      [date(13)]: { done: true, completedOn: date(14) },
    })
    expect(task.skip).toEqual({})
  })

  it('preserves gaps and shifts from the latest selection irrespective of input order', () => {
    const task = series(6)
    for (const order of [
      [15, 12, 14],
      [14, 15, 12],
      [12, 14, 15],
    ]) {
      const result = applyEdits(
        { ...empty(), tasks: [task] },
        order.map((n) => mark(task, n, 18)),
        'one',
        date(18),
      )
      expect(result.tasks).toHaveLength(2)
      expect(dates(result.tasks)).toEqual([
        [date(12), true],
        [date(13), false],
        [date(14), true],
        [date(15), true],
        [date(19), false],
        [date(20), false],
      ])
    }
  })

  it('creates no tail at the end of a counted or time-limited series', () => {
    for (const task of [series(), { ...series(8), until: date(15) }]) {
      const result = applyEdits(
        { ...empty(), tasks: [task] },
        [mark(task, 12, 18), mark(task, 15, 18)],
        'one',
        date(18),
      )
      expect(result.tasks).toHaveLength(1)
      expect(dates(result.tasks)).toEqual([
        [date(12), true],
        [date(13), false],
        [date(14), false],
        [date(15), true],
      ])
    }
  })

  it('a final selection completed on its due day cancels the need to shift earlier ones', () => {
    const task = series()
    const result = applyEdits(
      { ...empty(), tasks: [task] },
      [mark(task, 14, 14), mark(task, 12, 14)],
      'one',
      date(14),
    )
    expect(result.tasks).toHaveLength(1)
    expect(dates(result.tasks)).toEqual([
      [date(12), true],
      [date(13), false],
      [date(14), true],
      [date(15), false],
    ])
  })

  it('calculates independent anchors for interleaved series and respects a due-based override', () => {
    const a = series(),
      b = { ...series(), title: 'Reading', repeatFrom: undefined },
      c = { ...series(), title: 'Exercise', repeatFrom: 'due' as const }
    const data = { ...empty(), tasks: [a, b, c] }
    data.settings[0].recurrence = 'completion'
    const result = applyEdits(
      data,
      [mark(b, 14, 18), mark(a, 12, 18), mark(c, 12, 18), mark(a, 13, 18), mark(b, 12, 18)],
      'one',
      date(18),
    )
    expect(result.tasks).toHaveLength(5)
    expect(dates(result.tasks.filter((t) => t.title === a.title))).toEqual([
      [date(12), true],
      [date(13), true],
      [date(19), false],
      [date(20), false],
    ])
    expect(dates(result.tasks.filter((t) => t.title === b.title))).toEqual([
      [date(12), true],
      [date(13), false],
      [date(14), true],
      [date(19), false],
    ])
    expect(dates(result.tasks.filter((t) => t.title === c.title))).toEqual([
      [date(12), true],
      [date(13), false],
      [date(14), false],
      [date(15), false],
    ])
  })
})
