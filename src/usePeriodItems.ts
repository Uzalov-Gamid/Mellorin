import { useEffect, useMemo, useRef } from 'react'
import {
  expand,
  distance,
  overlapsPeriod,
  sumDays,
  type Day,
  type Mode,
  type Occurrence,
  type Snapshot,
} from './model'
import { calendarItems } from './projections'

// Start after paint. WKWebView versions without idle callbacks use short
// timer slices so the browser can deliver input between expensive rules.
function afterPaint(work: Generator<void>) {
  const idle =
    typeof window.requestIdleCallback === 'function' && typeof window.cancelIdleCallback === 'function'
  let callback: number | undefined
  function schedule() {
    callback = idle ? window.requestIdleCallback(run, { timeout: 10 }) : window.setTimeout(run, 0)
  }
  function run(deadline?: IdleDeadline) {
    callback = undefined
    const until = performance.now() + Math.min(5, deadline?.timeRemaining() ?? 5)
    do {
      if (work.next().done) return
    } while (performance.now() < until)
    schedule()
  }
  const frame = window.requestAnimationFrame(schedule)
  return () => {
    window.cancelAnimationFrame(frame)
    if (callback === undefined) return
    if (idle) window.cancelIdleCallback(callback)
    else window.clearTimeout(callback)
  }
}

// Keep five exact projections, including recently visited periods on reversal.
// The projected rows depend only on tasks, list visibility and the done filter.
export function periodCache(data: Snapshot) {
  const windows = new Map<string, Occurrence[]>()
  function read(first: Day, last: Day) {
    const key = first + ':' + last
    const saved = windows.get(key)
    const items = saved ?? calendarItems(data, first, last)
    if (saved) windows.delete(key)
    else if (windows.size >= 5) windows.delete(windows.keys().next().value!)
    windows.set(key, items)
    return items
  }

  let repeats: Snapshot['tasks'] | undefined
  function* warm(first: Day, last: Day, offsets: number[]) {
    for (const offset of offsets) {
      const from = sumDays(first, offset),
        to = sumDays(last, offset)
      const key = from + ':' + to
      if (windows.has(key)) continue
      // RRule memoizes date intervals. Warm its internal cache in small groups,
      // then use the normal projection for visibility, exceptions and ordering.
      repeats ??= data.tasks.filter((task) => task.rule && !task.abandoned)
      for (let i = 0; i < repeats.length && !windows.has(key); i += 2) {
        expand(repeats.slice(i, i + 2), from, to)
        yield
      }
      if (!windows.has(key)) read(from, to)
      yield
    }
  }

  function prefetch(first: Day, last: Day, mode: Mode, previous?: Day) {
    if (mode === 'month' || !data.tasks.length) return
    const stride = mode === 'week' && previous && Math.abs(distance(previous, first)) >= 7 ? 7 : 1
    const step = previous && previous !== first ? (previous < first ? stride : -stride) : 0
    return afterPaint(warm(first, last, step ? [step, 2 * step, -step] : [-stride, stride]))
  }
  return { read, prefetch }
}

export function usePeriodItems(data: Snapshot, days: Day[], mode: Mode, active: boolean) {
  const buffered =
    active &&
    mode !== 'month' &&
    data.settings[0].swipeNavigation !== false &&
    !data.settings[0].reduceMotion
  const trackDays = useMemo(() => {
    if (!buffered) return days
    // A week with weekends hidden still advances seven calendar days.
    const stride = mode === 'week' ? 7 : days.length
    return [...days.map((d) => sumDays(d, -stride)), ...days, ...days.map((d) => sumDays(d, stride))]
  }, [days, mode, buffered])
  const first = trackDays[0]
  const last = trackDays[trackDays.length - 1]
  const previous = useRef<{ first: Day; mode: Mode } | null>(null)
  const cache = useMemo(() => periodCache(data), [data.tasks, data.lists, data.settings[0].showDone])
  useEffect(() => {
    const prior = previous.current
    previous.current = active ? { first, mode } : null
    if (active) return cache.prefetch(first, last, mode, prior?.mode === mode ? prior.first : undefined)
  }, [active, first, last, mode, cache])
  const trackItems = cache.read(first, last)
  const shown = useMemo(() => {
    // A shifted work week can straddle a hidden weekend. Batch selection
    // must only include entries that intersect an actual visible column.
    if (mode === 'week' && days.length === 5 && distance(days[0], days[4]) > 4)
      return trackItems.filter((item) => days.some((d) => overlapsPeriod(item, d, d)))
    return buffered
      ? trackItems.filter((item) => overlapsPeriod(item, days[0], days[days.length - 1]))
      : trackItems
  }, [days, trackItems, buffered, mode])
  return { shown, trackItems, trackDays }
}
