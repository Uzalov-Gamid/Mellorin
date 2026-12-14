import {
  type Snapshot,
  type Day,
  type Occurrence,
  type Task,
  expand,
  sumDays,
  today,
  nowMins,
  distance,
  keyFor,
} from './model'

// A single occurrence can be moved to another list. Decide visibility after
// expanding the series. Archived lists retain their completed calendar history.
export function calendarItems(
  data: Snapshot,
  first: Day,
  last: Day,
  includeDone = data.settings[0].showDone,
) {
  const visible = new Map(data.lists.map((l) => [l.id, l]))
  const candidates = data.tasks.filter((task) => {
    if (task.rule) return true
    const l = visible.get(task.list)
    return l && !l.hidden && (!l.archived || task.done) && (!task.done || includeDone) && !task.abandoned
  })
  return expand(candidates, first, last).filter((o) => {
    const l = visible.get(o.list)
    return !!l && !l.hidden && (!l.archived || o.done) && (includeDone || !o.done) && !o.abandoned
  })
}

// Group by lead time. A reminder weeks in advance must not expand intervening days.
export function dueAlerts(data: Snapshot, day: Day = today(), minute = nowMins()): Occurrence[] {
  const groups = new Map<number, Task[]>()
  const active = new Set(data.lists.filter((l) => !l.archived).map((l) => l.id))
  for (const task of data.tasks) {
    const offsets = new Set<number>()
    if (task.reminder) offsets.add(task.remindBefore ?? 0)
    if (task.rule)
      for (const p of Object.values(task.skip))
        if (p && (p.reminder ?? task.reminder)) offsets.add(p.remindBefore ?? task.remindBefore ?? 0)
    for (const offset of offsets) {
      let values = groups.get(offset)
      if (!values) groups.set(offset, (values = []))
      values.push(task)
    }
  }
  const matches: Occurrence[] = []
  for (const [offset, tasks] of groups) {
    const due = sumDays(day, Math.floor((minute + offset) / 1440))
    for (const o of expand(tasks, due, due)) {
      if (
        !o.date ||
        !active.has(o.list) ||
        o.abandoned ||
        o.done ||
        !o.reminder ||
        (o.remindBefore ?? 0) !== offset
      )
        continue
      if (distance(day, o.date) * 1440 + (o.start ?? 0) === minute + offset) matches.push(o)
    }
  }
  return matches
}
export function findInCalendar(s: Snapshot, id: string, original?: Day | null) {
  const task = s.tasks.find((t) => t.id === id)
  if (!task) return
  const d = original || task.date
  if (!d) return
  const date = task.skip[d]?.date || d
  return expand([task], sumDays(date, -1), sumDays(date, 1)).find((o) => o.key === keyFor(task, d))
}
