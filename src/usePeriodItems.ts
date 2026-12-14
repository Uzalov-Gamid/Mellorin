import { useEffect, useMemo } from 'react'
import { sumDays, type Day, type Mode, type Occurrence, type Snapshot } from './model'
import { calendarItems } from './projections'

// Keep the current window and its neighbours in memory, never in the database.
// The projected rows depend only on tasks, list visibility and the done filter.
export function usePeriodItems(data: Snapshot, days: Day[], mode: Mode, active: boolean) {
  const first = days[0]
  const last = days[days.length - 1]
  const showDone = data.settings[0].showDone
  const read = useMemo(() => {
    const windows = new Map<string, Occurrence[]>()
    return (from: Day, to: Day) => {
      const key = from + ':' + to
      let items = windows.get(key)
      if (!items) {
        items = calendarItems(data, from, to, showDone)
        if (windows.size >= 5) windows.delete(windows.keys().next().value!)
        windows.set(key, items)
      }
      return items
    }
  }, [data.tasks, data.lists, showDone])
  useEffect(() => {
    if (!active || mode === 'month' || !data.tasks.length) return
    const stride = mode === 'week' ? 7 : 1
    // Skip intermediate positions when several gestures arrive together.
    const timers = [-stride, stride].map((n, i) =>
      window.setTimeout(() => read(sumDays(first, n), sumDays(last, n)), 180 + i * 70),
    )
    return () => timers.forEach(clearTimeout)
  }, [active, first, last, mode, read, data.tasks.length])
  return read(first, last)
}
