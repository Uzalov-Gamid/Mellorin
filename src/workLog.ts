import {
  clock,
  localOccurrence,
  splitDays,
  ymd,
  type Day,
  type Occurrence,
  type Snapshot,
  type Task,
  type WorkInterval,
} from './model'
import type { Session } from './deskData'

const minute = 60_000
type Span = [number, number]
function span(slot: WorkInterval): Span {
  const start = new Date(slot.date + 'T' + clock(slot.start)).getTime()
  return [start, start + slot.duration * minute]
}
export function elapsed(slot: WorkInterval, now = Date.now()) {
  return span(slot)[1] <= now
}
export function timedSlot(task: Pick<Task, 'date' | 'start' | 'duration'>): WorkInterval | undefined {
  const { date, start, duration } = task
  return date && start !== null && duration > 0 ? { date, start, duration } : undefined
}
export function overlaps(slot: WorkInterval, row: WorkInterval) {
  const [a, b] = span(slot)
  const [c, d] = span(row)
  return a < d && c < b
}

// Focus owns its own history. Do not copy timer records to tasks, count pauses,
// or charge the same minute twice if a manual entry overlaps a finished timer.
export function workedSlots(task: Task, sessions: Session[]) {
  const ranges = (task.workHistory ?? []).map(span)
  for (const session of sessions) {
    if (session.task?.id !== task.id) continue
    if (session.segments.length) {
      for (const [a, b] of session.segments) ranges.push([a, b])
    } else ranges.push([session.startedAt, session.startedAt + session.durationMs])
  }
  const merged: Span[] = []
  for (const row of ranges.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1)
    if (last && row[0] < last[1]) last[1] = Math.max(last[1], row[1])
    else merged.push(row)
  }
  return merged.map(([a, b]) => {
    const start = new Date(a)
    return {
      date: ymd(start),
      start: start.getHours() * 60 + start.getMinutes(),
      duration: (b - a) / minute,
    }
  })
}

// Read-only paint layer. These intervals are never tasks, selection targets,
// availability constraints, reminder sources or independent drag handles.
export function workedCalendar(data: Snapshot, days: Day[]) {
  const source = new Map<string, Occurrence>()
  const rows: Occurrence[] = []
  const lists = new Map(data.lists.map((l) => [l.id, l]))
  const linked = new Map<string, Session[]>()
  for (const s of data.sessions)
    if (s.task) {
      const records = linked.get(s.task.id) ?? []
      records.push(s)
      linked.set(s.task.id, records)
    }
  for (const task of data.tasks) {
    if (!task.workHistory || task.kind !== 'task' || task.rule || task.source || task.abandoned) continue
    const list = lists.get(task.list)
    if (!list || list.hidden || (task.done ? !data.settings[0].showDone : list.archived)) continue
    const original = localOccurrence(task)
    const current = timedSlot(original)
    for (const slot of workedSlots(task, linked.get(task.id) ?? [])) {
      if (current && overlaps(slot, current)) continue
      const duration = Math.max(1, Math.round(slot.duration))
      if (duration > 1440 * 366) continue
      if (slot.date > days[days.length - 1] || (slot.date < days[0] && slot.start + duration <= 1440))
        continue
      const key = 'worked:' + rows.length + ':' + task.id
      source.set(key, original)
      rows.push({ ...original, ...slot, duration, key, meetingUrl: undefined, notes: '' })
    }
  }
  return { source, byDay: splitDays(rows, days) }
}
