import { afterEach, expect, it, vi } from 'vitest'
import { empty, newTask } from '../src/model'
import * as projections from '../src/projections'
import { periodCache } from '../src/usePeriodItems'

const day = '2030-04-15'
function fixture(withIdle: boolean) {
  vi.useFakeTimers()
  const idle = vi.fn((run: IdleRequestCallback) =>
    setTimeout(() => run({ didTimeout: false, timeRemaining: () => 0 }), 1),
  )
  vi.stubGlobal('window', {
    requestAnimationFrame: (run: () => void) => setTimeout(run, 16),
    cancelAnimationFrame: clearTimeout,
    requestIdleCallback: withIdle ? idle : undefined,
    cancelIdleCallback: withIdle ? clearTimeout : undefined,
    setTimeout,
    clearTimeout,
  })
  const data = empty()
  data.tasks = [
    { ...newTask('work', day, 1380, 'Overnight'), duration: 300 },
    {
      ...newTask('work', '2029-01-01', 600, 'Daily'),
      rule: 'FREQ=DAILY',
      skip: { '2030-04-16': { done: true }, '2030-04-17': null },
    },
  ]
  const projection = vi.spyOn(projections, 'calendarItems')
  return { data, cache: periodCache(data), projection, idle }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('warms two periods ahead after paint on WebKit without idle callbacks, preserving exact rows', () => {
  const { data, cache, projection } = fixture(false)
  const current = cache.read(day, day)
  cache.prefetch(day, day, 'day', '2030-04-14')
  vi.advanceTimersByTime(16)
  expect(projection).toHaveBeenCalledTimes(1)
  vi.runAllTimers()
  expect(projection.mock.calls.map(([, first]) => first)).toEqual([
    day,
    '2030-04-16',
    '2030-04-17',
    '2030-04-14',
  ])
  expect(cache.read(day, day)).toBe(current)
  const next = cache.read('2030-04-16', '2030-04-16')
  expect(projection).toHaveBeenCalledTimes(4)
  expect(next).toEqual(projections.calendarItems(data, '2030-04-16', '2030-04-16'))
  expect(next.map((o) => o.done)).toEqual([false, true])
  expect(cache.read('2030-04-17', '2030-04-17')).toEqual([])
})

it('cancels before paint and between rule batches, prioritizing backward weeks on reversal', () => {
  const { cache, projection, idle } = fixture(true)
  cache.prefetch(day, day, 'day')?.()
  vi.runAllTimers()
  expect(idle).not.toHaveBeenCalled()
  const cancel = cache.prefetch(day, day, 'multi')
  vi.advanceTimersByTime(17)
  expect(idle).toHaveBeenCalledTimes(2)
  cancel?.()
  vi.runAllTimers()
  expect(projection).not.toHaveBeenCalled()
  cache.prefetch(day, '2030-04-21', 'week', '2030-04-22')
  vi.runAllTimers()
  expect(projection.mock.calls.map(([, first, last]) => [first, last])).toEqual([
    ['2030-04-08', '2030-04-14'],
    ['2030-04-01', '2030-04-07'],
    ['2030-04-22', '2030-04-28'],
  ])
  expect(cache.prefetch(day, day, 'month')).toBeUndefined()
})

it('keeps only five periods and invalidates rows when visibility changes', () => {
  const { data, cache } = fixture(false)
  const first = cache.read(day, day)
  const oldest = cache.read('2030-04-16', '2030-04-16')
  for (const date of ['2030-04-17', '2030-04-18', '2030-04-19']) cache.read(date, date)
  expect(cache.read(day, day)).toBe(first)
  cache.read('2030-04-20', '2030-04-20')
  expect(cache.read('2030-04-16', '2030-04-16')).not.toBe(oldest)
  const changed = periodCache({ ...data, settings: [{ ...data.settings[0], showDone: false }] })
  expect(changed.read('2030-04-16', '2030-04-16').map((o) => o.title)).toEqual(['Overnight'])
})
