import {
  type Day,
  type Edit,
  type Mark,
  type Occurrence,
  type Segment,
  type Snapshot,
  type Task,
  distance,
  sumDays,
  localOccurrence,
  validDay,
} from './model'
import { representative } from './lists'
import { overlaps, quarter } from './layout'
import { displayTitle } from './meeting'

// Let a deliberate first pull reach the next grid line even at a large
// zoom. Returning to the original edge preserves an off-grid minute.
export function resizeMinute(original: number, delta: number, scale: number) {
  if (Math.abs(delta * scale) < 3) return original
  const nearest = quarter(original + delta)
  if ((nearest - original) * delta > 0) return nearest
  return (delta > 0 ? Math.floor(original / 15) + 1 : Math.ceil(original / 15) - 1) * 15
}

export type Ribbon = {
  date: Day
  start: number
  end: number
  title: string
  mark: Mark
  key?: string
  allDay?: boolean
  group?: { minutes: number; days: number }
  edge?: 'start' | 'end'
  from?: [number, number]
  left?: number
  width?: number
}
type MarkOf = (list: string) => Mark

export function ghostOf(edit: Edit, get: MarkOf): Ribbon | null {
  const { occ, patch } = edit
  if (!patch || !('date' in patch || 'start' in patch || 'duration' in patch)) return null
  const o = { ...occ, ...patch }
  if (!o.date) return null
  return {
    date: o.date,
    start: o.start ?? 0,
    end: (o.start ?? 0) + o.duration,
    title: displayTitle(o),
    key: o.key,
    mark: get(o.list),
    allDay: o.start === null,
  }
}

export function previewSelection(
  items: Occurrence[],
  delta: { days: number; minutes: number },
  get: MarkOf,
): Ribbon[] {
  return items.flatMap((o) => {
    if (!o.date) return []
    const raw = o.start === null ? 0 : o.start + delta.minutes
    const start = ((raw % 1440) + 1440) % 1440
    return [
      {
        date: sumDays(o.date, o.start === null ? delta.days : Math.floor(raw / 1440)),
        start,
        end: start + o.duration,
        title: displayTitle(o),
        key: o.key,
        mark: get(o.list),
        allDay: o.start === null,
      },
    ]
  })
}

export function visibleParts(rows: Ribbon[], date: Day) {
  return rows.flatMap((r) => {
    if (r.allDay) return []
    if (date !== r.date && r.start >= 0 && r.end <= 1440) return []
    const offset = distance(r.date, date) * 1440
    const begin = Math.max(0, r.start - offset)
    const finish = Math.min(1440, r.end - offset)
    const point = r.start === r.end && r.start >= offset && r.start < offset + 1440
    return finish > begin || point ? [{ ...r, begin, finish }] : []
  })
}

export function conflictMinutes(rows: Segment[], view: Ribbon, excluded: Set<string>) {
  const front = rows.filter((s) => !excluded.has(s.occ.key))
  if (view.edge && view.from) {
    // For a resize only count the new material. Two simultaneous conflicts
    // are two separate reservations affected by the new edge.
    const a = view.edge === 'start' ? view.start : view.from[1]
    const b = view.edge === 'start' ? view.from[0] : view.end
    if (b <= a) return 0
    return front.reduce((v, s) => v + Math.max(0, Math.min(s.end, b) - Math.max(s.start, a)), 0)
  }
  return overlaps(front, view.start, view.end, view.key)
}

// The calendar can be opened *during* a drag. Use the exact occurrence
// from that list or search, including one originally outside this week.
export function draggedOccurrence(s: Snapshot, dt: DataTransfer): Occurrence | undefined {
  const id = dt.getData('application/x-mellorin')
  const key = dt.getData('application/x-mellorin-key') || dt.getData('application/x-mellorin-day')
  const task =
    s.tasks.find((t) => t.id === id) ||
    s.tasks.find((t) => t.id === key) ||
    s.tasks.find((t) => key.startsWith(t.id + '@') && t.rule)
  return task ? draggedTask(task, key) : undefined
}
export function draggedTask(task: Task, key: string) {
  const day = key.startsWith(task.id + '@') ? key.slice(task.id.length + 1) : ''
  if (task.rule && validDay(day) && task.skip[day] !== null) return localOccurrence(task, day)
  return representative(task)
}
