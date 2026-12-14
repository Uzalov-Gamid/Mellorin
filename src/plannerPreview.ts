import {
  type Day,
  type Occurrence,
  type Snapshot,
  occurrence,
  expand,
  splitDays,
  sumDays,
  range,
  weekday,
  ymd,
  validDay,
} from './model'
import { visibleBlocks } from './layout'
import { applyEdits, representative } from './lists'
import { estimate, freeWindows, journalRow } from './deskPlan'
import { sameRecord } from './storage'

type Move = { key: string; date: Day; start: number }
export type PlannerDraft = {
  days: number
  breakMinutes: number
  defaultMinutes?: number
  weekends: boolean
  list?: string
  moves: Move[]
  skipped: string[]
}
export function plannerDefaults(): PlannerDraft {
  return { days: 4, breakMinutes: 5, weekends: true, moves: [], skipped: [] }
}

export function resetProposal(draft: PlannerDraft, key: string): PlannerDraft {
  return {
    ...draft,
    moves: draft.moves.filter((m) => m.key !== key),
    skipped: draft.skipped.filter((k) => k !== key),
  }
}

export function moveProposal(draft: PlannerDraft, key: string, date: Day, start: number): PlannerDraft {
  const clean = resetProposal(draft, key)
  return { ...clean, moves: [...clean.moves, { key, date, start }] }
}

export function skipProposal(draft: PlannerDraft, key: string): PlannerDraft {
  const clean = resetProposal(draft, key)
  return { ...clean, skipped: [...clean.skipped, key] }
}

export type Proposal = { key: string; occ: Occurrence; duration: number }
export type PlannerSlot = Proposal & Move & { end: number }
export type Unplaced = Proposal & {
  reason: 'past' | 'weekend' | 'length' | 'busy' | 'date' | 'hours'
  manual: boolean
}
export type PlannerPreview = {
  slots: PlannerSlot[]
  unplaced: Unplaced[]
  skipped: Proposal[]
}

type Gap = { date: Day; offset: number; start: number; end: number }

export function workingHours(data: Snapshot) {
  return { start: data.settings[0].workStart ?? 540, end: data.settings[0].workEnd ?? 1080 }
}

// Compute occupancy over all layers and include hidden lists. Hiding an event
// on the grid doesn't make the interval available for an automatic booking.
function available(data: Snapshot, items: Occurrence[], days: Day[], draft: PlannerDraft, now: Date) {
  const { start, end } = workingHours(data)
  const calendar = { ...data, lists: data.lists.map((l) => ({ ...l, hidden: false })) }
  const busy: { start: number; end: number }[] = []
  const byDay = splitDays(items, days)
  const pause = draft.breakMinutes
  for (const [i, date] of days.entries()) {
    const { timed, allDay } = byDay.get(date)!
    const offset = (i - 1) * 1440
    if (allDay.some((o) => o.kind === 'event')) {
      busy.push({ start: offset - pause, end: offset + 1440 + pause })
      continue
    }
    for (const span of [...timed, ...visibleBlocks(calendar, date, timed)]) {
      if (span.end <= span.start) continue
      busy.push({ start: offset + span.start - pause, end: offset + span.end + pause })
    }
  }
  const today = ymd(now)
  const earliest = now.getHours() * 60 + now.getMinutes() + 1
  const windows: Gap[] = []
  for (const [i, date] of days.slice(1, -1).entries()) {
    if (date < today || (!draft.weekends && weekday(date) >= 5)) continue
    const from = date === today ? Math.max(start, earliest) : start
    const offset = i * 1440
    const spans = busy
      .filter((b) => b.start < offset + end && b.end > offset + from)
      .map((b) => ({ start: b.start - offset, end: b.end - offset }))
    for (const [a, b] of freeWindows(spans, [], from)) {
      if (a < end) windows.push({ date, offset, start: a, end: Math.min(end, b) })
    }
  }
  return windows
}

// The buffer is shared between neighbours, including across midnight.
function reserve(windows: Gap[], slot: PlannerSlot, offset: number, pause: number) {
  const left = offset + slot.start - pause
  const right = offset + slot.end + pause
  const result: Gap[] = []
  for (const w of windows) {
    if (left >= w.offset + w.end || right <= w.offset + w.start) result.push(w)
    else {
      if (w.offset + w.start < left) result.push({ ...w, end: left - w.offset })
      if (w.offset + w.end > right) result.push({ ...w, start: right - w.offset })
    }
  }
  return result
}

function candidates(data: Snapshot, items: Occurrence[], draft: PlannerDraft, anchor: Day, today: Day) {
  const lists = new Set(data.lists.filter((l) => !l.archived && !l.hidden).map((l) => l.id))
  const { layer, defaultDuration } = data.settings[0]
  const pref = journalRow(data, 'preferences')
  const parents = new Set<string>()
  const steps = new Map<string, number>()
  const step = (title: string) => title.match(/^(?:шаг|step)\s+(\d+)[.\s]/i)?.[1]
  for (const task of data.tasks) {
    if (!task.parent || task.done || task.abandoned || !lists.has(task.list)) continue
    parents.add(task.parent)
    const n = step(task.title)
    if (!task.date && n) steps.set(task.parent, Math.min(steps.get(task.parent) ?? Infinity, +n))
  }
  const result: Proposal[] = []
  const add = (occ: Occurrence) => {
    if (
      occ.kind !== 'task' ||
      occ.done ||
      occ.abandoned ||
      occ.start !== null ||
      !lists.has(occ.list) ||
      (layer && occ.layer !== layer) ||
      (draft.list && draft.list !== occ.list)
    )
      return
    if (!occ.date) {
      if (parents.has(occ.id)) return
      const n = occ.parent && step(occ.title)
      if (occ.parent && n && Number(n) !== steps.get(occ.parent)) return
    }
    // Untimed entries use the same placeholder values as Day planner.
    // Keep actual durations intact, including odd lengths and multi-day work.
    const unspecified = [0, 60, 1440].includes(occ.duration)
    const duration = unspecified
      ? (estimate(pref, occ) ?? draft.defaultMinutes ?? defaultDuration ?? 60)
      : occ.duration
    result.push({ key: occ.key, occ, duration })
  }
  for (const o of items) add(o)
  for (const task of data.tasks) {
    if (!task.date && !task.rule) add(occurrence(task))
    // Use the same representative as the Overdue list, rather than regenerating
    // every missed repetition. Earlier dates are offered for review only.
    if (task.date && task.date < anchor && task.date < today && !task.abandoned && task.start === null) {
      const o = representative(task, today)
      if (
        o.date &&
        o.date < anchor &&
        o.date < today &&
        o.original &&
        task.skip[o.original] !== null &&
        (!task.until || o.original <= task.until)
      )
        add(o)
    }
  }
  return result.sort(
    ({ occ: a }, { occ: b }) =>
      Number(!!b.date) - Number(!!a.date) ||
      (a.date || '').localeCompare(b.date || '') ||
      b.priority - a.priority ||
      (a.rank ?? 0) - (b.rank ?? 0) ||
      a.title.localeCompare(b.title) ||
      a.key.localeCompare(b.key),
  )
}

export function plannerPreview(
  data: Snapshot,
  anchor: Day,
  draft: PlannerDraft,
  now = new Date(),
): PlannerPreview {
  const slots: PlannerSlot[] = []
  const unplaced: Unplaced[] = []
  const skipped: Proposal[] = []
  const { start, end } = workingHours(data)
  if (
    !Number.isInteger(draft.days) ||
    draft.days < 1 ||
    draft.days > 4 ||
    !Number.isInteger(draft.breakMinutes) ||
    draft.breakMinutes < 0 ||
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end > 1440 ||
    start >= end
  )
    return { slots, unplaced, skipped }

  // Include adjacent dates for overnight work and pauses at the edge of the preview.
  const days = range(sumDays(anchor, -1), draft.days + 2)
  const through = days.at(-2)!
  const today = ymd(now)
  const live = new Set(data.lists.filter((l) => !l.archived).map((l) => l.id))
  const expanded = expand(data.tasks, days[0], days.at(-1)!).filter(
    (o) => !o.abandoned && (live.has(o.list) || o.done),
  )
  let windows = available(data, expanded, days, draft, now)
  const rows = candidates(
    data,
    expanded.filter((o) => o.date && o.date >= anchor && o.date <= through),
    draft,
    anchor,
    today,
  )
  const earliest = Math.ceil((now.getHours() * 60 + now.getMinutes() + 1) / 5) * 5
  const ignored = new Set(draft.skipped)
  const moves = new Map(draft.moves.map((m, i) => [m.key, { ...m, order: i }]))
  // Place user adjustments before automatic choices. If a pinned time becomes
  // unavailable, report the conflict instead of silently shifting that task.
  if (moves.size)
    rows.sort(
      (a, b) => (moves.get(a.key)?.order ?? moves.size) - (moves.get(b.key)?.order ?? moves.size),
    )
  for (const row of rows) {
    const { key, occ, duration } = row
    if (ignored.has(key)) {
      skipped.push(row)
      continue
    }
    const move = moves.get(key)
    const date = move?.date ?? occ.date
    const reject = (reason: Unplaced['reason']) => unplaced.push({ ...row, reason, manual: !!move })
    if ((date ?? through) < today) reject('past')
    else if (
      move &&
      (!validDay(move.date) ||
        move.date < anchor ||
        move.date > through ||
        (occ.date && move.date !== occ.date))
    )
      reject('date')
    else if (date && !draft.weekends && weekday(date) >= 5) reject('weekend')
    else if (!Number.isInteger(duration) || duration <= 0 || duration > end - start) reject('length')
    else if (
      move &&
      (!Number.isInteger(move.start) || move.start < start || move.start + duration > end)
    )
      reject('hours')
    else if (move && date === today && move.start <= now.getHours() * 60 + now.getMinutes())
      reject('past')
    else {
      const startAt = (w: Gap) =>
        move?.start ?? (w.date === today ? Math.max(w.start, earliest) : w.start)
      const window = windows.find(
        (w) =>
          (!date || date === w.date) &&
          (!move || move.start >= w.start) &&
          startAt(w) + duration <= w.end,
      )
      if (!window) reject('busy')
      else {
        const at = startAt(window)
        const slot = { ...row, date: window.date, start: at, end: at + duration }
        slots.push(slot)
        windows = reserve(windows, slot, window.offset, draft.breakMinutes)
      }
    }
  }
  slots.sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start)
  return { slots, unplaced, skipped }
}

// Generate a single undoable patch using only a freshly validated preview.
// A recurring task is edited by original occurrence, never by its master rule.
export function applyPlannerPreview(
  data: Snapshot,
  anchor: Day,
  draft: PlannerDraft,
  displayed: PlannerPreview,
  now = new Date(),
): Snapshot | null {
  const fresh = plannerPreview(data, anchor, draft, now)
  if (
    !fresh.slots.length ||
    fresh.unplaced.some((v) => v.manual) ||
    !sameRecord(fresh.slots, displayed.slots)
  )
    return null
  return applyEdits(
    data,
    fresh.slots.map(({ occ, date, start, duration }) => ({
      occ,
      patch: { date, start, duration },
    })),
    'one',
  )
}
