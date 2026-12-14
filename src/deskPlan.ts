import { TIME_BLOCKS_ENABLED } from './features'
import type { Journal } from './deskData'
import type { Gap } from './deskLogic'
import { visibleBlocks } from './layout'
import { calendarItems } from './projections'
import { applyEdits } from './lists'
import {
  activeTasks,
  expand,
  splitDays,
  today,
  type Day,
  type Snapshot,
  type Occurrence,
  nowMins,
  monday,
  sumDays,
  range,
  occurrence,
  type Scope,
  clock,
} from './model'

type Span = { start: number; end: number; allDay?: boolean }
export function freeWindows(timed: Span[], zones: Span[], from = 0): Gap[] {
  const busy = [...timed, ...zones]
    .filter((b) => !b.allDay && b.end > b.start)
    .sort((a, b) => a.start - b.start)
  let cursor = Math.max(0, Math.ceil(from))
  const result: Gap[] = []
  for (const period of busy) {
    if (cursor >= 1440) break
    if (period.end <= cursor) continue
    const to = Math.min(1440, Math.floor(period.start))
    if (cursor < to) result.push([cursor, to])
    cursor = Math.max(cursor, Math.ceil(period.end))
  }
  if (cursor < 1440) result.push([cursor, 1440])
  return result
}
export const endLabel = (minute: number) => (minute === 1440 ? '24:00' : clock(minute))
export const spanLabel = (start: number, end: number) =>
  start === end ? clock(start) : clock(start) + '–' + endLabel(end)
export const journalRow = (s: Snapshot, id: string): Journal =>
  s.journal.find((row) => row.id === id) || { id }
export const writeJournal = (s: Snapshot, value: Journal): Snapshot => ({
  ...s,
  journal: [...s.journal.filter((row) => row.id !== value.id), value],
})

export function durationKey(item: Pick<Occurrence, 'list' | 'title'>) {
  return item.list + '/' + item.title.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 500)
}
export function estimate(pref: Journal, item: Occurrence) {
  return pref.durations?.[durationKey(item)] ?? pref.estimates?.[item.id]
}
export const planFrom = (day: Day, earliest = 480) =>
  day < today() ? 1440 : Math.max(earliest, day === today() ? nowMins() + 1 : 0)
type Window = { start: number; end: number; before: number; after: number; parent?: string }
export function dayPlan(s: Snapshot, day: Day, from = planFrom(day)) {
  const tasks = activeTasks(s)
  const expanded = calendarItems(s, day, day)
  const { timed, allDay } = splitDays(expanded, [day]).get(day)!
  const zones = visibleBlocks(s, day, timed)
  const roles = new Map(s.lists.map((l) => [l.id, l.role]))
  const major = timed.filter(
    (t) =>
      t.end - t.start >= 45 &&
      (!TIME_BLOCKS_ENABLED || !['college', 'routine'].includes(roles.get(t.occ.list) || '')),
  )
  const gaps: Window[] = freeWindows(timed, zones, from).map(([start, end]) => ({
    start,
    end,
    before: Math.max(
      0,
      ...major.filter((v) => v.end <= start && v.end > start - 15).map((v) => v.end + 15 - start),
    ),
    after: major.some((v) => v.start === end) ? 15 : 0,
  }))
  const parents = new Set(tasks.flatMap((t) => (t.parent && !t.done && !t.abandoned ? [t.parent] : [])))
  // Subtasks can use their parent's own reserved time when nothing else overlaps.
  for (const reserved of timed) {
    if (reserved.end <= reserved.start || !parents.has(reserved.occ.id) || reserved.occ.done) continue
    for (const [a, b] of freeWindows(
      timed.filter((t) => t !== reserved),
      zones,
      Math.max(from, reserved.start),
    )) {
      const end = Math.min(reserved.end, b)
      if (a < end) gaps.push({ start: a, end, parent: reserved.occ.id, before: 0, after: 0 })
    }
  }
  gaps.sort((a, b) => a.start - b.start || a.end - b.end)
  const steps = new Map<string, number>()
  for (const t of tasks) {
    const step = t.title.match(/^(?:шаг|step)\s+(\d+)[.\s]/i)
    if (t.parent && step && !t.date && !t.done && !t.abandoned)
      steps.set(t.parent, Math.min(steps.get(t.parent) ?? Infinity, Number(step[1])))
  }
  function nextStep(t: Occurrence) {
    if (t.date || !t.parent || !steps.has(t.parent)) return true
    const step = t.title.match(/^(?:шаг|step)\s+(\d+)[.\s]/i)
    return !step || Number(step[1]) === steps.get(t.parent)
  }
  const candidates = [
    ...allDay.filter((o) => o.date === day),
    ...tasks.filter((t) => !t.date).map((t) => occurrence(t)),
  ]
    .filter(
      (t) =>
        t.kind === 'task' && !t.done && !t.abandoned && (!!t.date || !parents.has(t.id)) && nextStep(t),
    )
    .sort(
      (a, b) =>
        +!!b.date - +!!a.date ||
        b.priority - a.priority ||
        (a.rank ?? 0) - (b.rank ?? 0) ||
        a.title.localeCompare(b.title),
    )
  return { timed, zones, gaps, candidates }
}

export function fitTask(item: Occurrence, gap: Window, estimate?: number) {
  if (gap.parent && item.parent !== gap.parent) return null
  const room = gap.end - gap.start
  const useDefault = item.duration === 0 || item.duration === 60 || item.duration >= 1440
  const duration = estimate ?? (useDefault ? (room >= 30 ? 30 : 15) : item.duration)
  if (!Number.isInteger(duration) || duration < 1) return null
  const start = gap.start + (duration >= 45 ? gap.before : 0)
  const end = start + duration
  return end <= gap.end - (duration >= 45 ? gap.after : 0) ? { start, end, duration } : null
}
export function book(
  s: Snapshot,
  day: Day,
  key: string,
  slot: { start: number; end: number },
  parent: string | undefined,
  from?: number,
  options: { scope?: Scope; remindAtStart?: boolean } = {},
) {
  const current = dayPlan(s, day, from)
  const gap = current.gaps.find((g) => g.parent === parent && g.start <= slot.start && g.end >= slot.end)
  const task = current.candidates.find((o) => o.key === key)
  if (!gap || !task) return null
  const valid = fitTask(task, gap, slot.end - slot.start)
  if (!valid || valid.start !== slot.start || valid.end !== slot.end) return null
  const patch = {
    date: day,
    start: valid.start,
    duration: valid.duration,
    ...(options.remindAtStart && !task.reminder ? { reminder: true, remindBefore: 0 } : {}),
  }
  return applyEdits(s, [{ occ: task, patch, single: options.scope === 'one' }], options.scope ?? 'one')
}

export function summarizeSleep(intervals: Gap[]) {
  const spans: Gap[] = []
  let total = 0
  for (const [a, b] of [...intervals].sort(([a], [b]) => a - b)) {
    if (a >= b) continue
    const previous = spans.at(-1)
    if (previous && a <= previous[1]) previous[1] = Math.max(previous[1], b)
    else spans.push([a, b])
  }
  const groups: { start: number; end: number; length: number }[] = []
  for (const [start, end] of spans) {
    const previous = groups.at(-1)
    if (previous && start - previous.end <= 60) {
      previous.end = end
      previous.length += end - start
    } else groups.push({ start, end, length: end - start })
    total += end - start
  }
  const night = groups
    .filter((g) => {
      const a = ((g.start % 1440) + 1440) % 1440
      return a < 720 || a >= 1080
    })
    .sort((a, b) => b.length - a.length)[0]
  return { spans, total, bed: night?.start, wake: night?.end }
}
export function sleepWeek(s: Snapshot, day: Day) {
  const first = monday(day)
  const rows = range(first, 7).map((date) => ({ date, recorded: [] as Gap[], planned: [] as Gap[] }))
  const wanted = s.tasks.filter(
    (t) => /^(сон|sleep)$/i.test(t.title.trim()) || t.tags.some((tag) => /^(сон|sleep)$/i.test(tag)),
  )
  for (const o of expand(wanted, sumDays(first, -1), sumDays(first, 6))) {
    if (!o.date || o.start === null || o.duration === 0 || o.abandoned) continue
    const shift = Math.floor((o.start + o.duration) / 1440)
    const row = rows.find((r) => r.date === sumDays(o.date!, shift))
    if (!row) continue
    const start = o.start - shift * 1440
    row[o.done ? 'recorded' : 'planned'].push([start, start + o.duration])
  }
  return rows.map(({ date, recorded, planned }) => {
    const { sleep: manual, sleepSpans } = journalRow(s, date)
    const own: Gap[] = manual
      ? [[manual.bed > manual.wake ? manual.bed - 1440 : manual.bed, manual.wake]]
      : []
    return {
      date,
      recorded: summarizeSleep(manual ? own : recorded.length ? recorded : (sleepSpans ?? [])),
      planned: summarizeSleep(planned),
    }
  })
}
export function sleepSummary(rows: ReturnType<typeof sleepWeek>) {
  const recorded = rows.filter((r) => r.recorded.total).map((r) => r.recorded)
  const total = recorded.reduce((n, r) => n + r.total, 0)
  const average = (k: 'bed' | 'wake') => {
    const times = recorded.map((r) => r[k]).filter((v): v is number => v !== undefined)
    if (!times.length) return
    return Math.round(times.reduce((n, t) => n + (t >= 1080 ? t - 1440 : t), 0) / times.length)
  }
  return {
    total,
    count: recorded.length,
    mean: recorded.length ? Math.round(total / recorded.length) : 0,
    bed: average('bed'),
    wake: average('wake'),
  }
}

export function energyTarget(value: Journal['energy'], date: Day) {
  if (!value || date < value.effective) return null
  const age = +date.slice(0, 4) - +value.birth.slice(0, 4) - +(date.slice(5) < value.birth.slice(5))
  if (age < 19) return null
  const n =
    Math.round(
      ((10 * value.weight + 6.25 * value.height - 5 * age + 5) * value.factor + value.extra) / 50,
    ) * 50
  return n > 0 ? n : null
}

export function activityMap(data: Snapshot, from: Day, to: Day, list = '') {
  const byDay = new Map<Day, Occurrence[]>()
  function push(o: Occurrence) {
    const d = o.completedOn || o.date
    if (!d || d < from || d > to || !o.done || o.abandoned || (list && o.list !== list)) return
    const group = byDay.get(d) || []
    group.push(o)
    byDay.set(d, group)
  }
  for (const task of data.tasks) {
    if (!task.rule) push(occurrence(task))
    else
      for (const [date, patch] of Object.entries(task.skip))
        if (patch?.done) push(occurrence(task, date))
  }
  return byDay
}

type Item = { title: string; occ?: Occurrence; area?: string }
export function activityRecords(data: Snapshot, from: Day, to: Day, list: string, area: string) {
  const records = new Map<Day, Item[]>()
  const areas = new Set<string>()
  const local = activityMap(data, from, to, list)
  if (!area)
    for (const [date, rows] of local)
      records.set(
        date,
        rows.map((occ) => ({ title: occ.title, occ })),
      )
  for (const entry of data.journal) {
    if (!entry.activity || entry.id < from || entry.id > to) continue
    for (const item of entry.activity) {
      areas.add(item.area)
      if (list || (area && item.area !== area)) continue
      const occ = item.id ? local.get(entry.id)?.find((o) => o.id === item.id) : undefined
      if (occ && !area) continue
      const rows = records.get(entry.id) ?? []
      rows.push({ title: item.title, area: item.area, occ })
      records.set(entry.id, rows)
    }
  }
  return { records, areas: [...areas].sort() }
}
