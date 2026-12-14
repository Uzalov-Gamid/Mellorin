import type { Countdown, Marker, Session, Timer } from './deskData'
import { countdownSchema, sessionSchema } from './deskData'
import { legacyText, localId } from './toolsId'
import { distance, id, mins, pad, sumDays, type Day, type Snapshot } from './model'

// Preserve birthday month and day separately from the anniversary shown in the grid.
// A February 29 birthday falls on February 28 in years without a leap day.
export function anniversary(date: string, year: number) {
  const part = date.slice(-5)
  const prefix = String(year).padStart(4, '0') + '-'
  // WebKit rejects an invalid ISO February 29 while other engines normalize it to March.
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  return prefix + (part === '02-29' && !leap ? '02-28' : part)
}
export function eventDate(record: Countdown, from: Day) {
  let on = record.date
  let age: number | null = null
  if (record.kind === 'birthday') {
    const birth = record.date.length === 10 ? Number(record.date.slice(0, 4)) : null
    let y = Math.max(birth ?? 0, +from.slice(0, 4))
    on = anniversary(record.date, y)
    if (on < from) on = anniversary(record.date, ++y)
    if (birth !== null) age = y - birth
  }
  return { on, age, days: distance(from, on) }
}
export function upcoming(events: Countdown[], from: Day) {
  return events
    .map((item) => ({ ...item, ...eventDate(item, from) }))
    .sort(
      (a, b) =>
        +!!b.pinned - +!!a.pinned ||
        +(a.days < 0) - +(b.days < 0) ||
        Math.abs(a.days) - Math.abs(b.days) ||
        a.title.localeCompare(b.title) ||
        a.id.localeCompare(b.id),
    )
}

export function recordsOnDay(data: Snapshot, day: Day, excludedIds?: ReadonlySet<string>) {
  if (!data.settings[0].showCountdowns) return []
  const year = +day.slice(0, 4)
  return data.countdowns
    .filter((item) => {
      if (item.linkedTask && excludedIds?.has(item.linkedTask)) return false
      return item.kind === 'countdown'
        ? item.date === day
        : (item.date.length < 10 || item.date <= day) && anniversary(item.date, year) === day
    })
    .sort((a, b) => +!!b.pinned - +!!a.pinned || a.title.localeCompare(b.title))
}
export function countOnDay(data: Snapshot, day: Day, excludedIds?: ReadonlySet<string>) {
  return recordsOnDay(data, day, excludedIds).length
}

export const prayerNames = [
  ['Fajr', 'Фаджр'],
  ['Dhuhr', 'Зухр'],
  ['Asr', 'Аср'],
  ['Maghrib', 'Магриб'],
  ['Isha', 'Иша'],
] as const
export function prayerKey(day: Day, i: number) {
  return 'prayer.' + day + '.' + i
}
export function readPrayers(content: string): Marker[] {
  const source = JSON.parse(content)
  if (
    !source ||
    typeof source !== 'object' ||
    typeof source.date !== 'string' ||
    !/^\d{4}-\d\d-\d\d$/.test(source.date) ||
    source.date < '1900-01-01' ||
    source.date > '2200-12-31' ||
    !Number.isFinite(Date.parse(source.date)) ||
    new Date(source.date).toISOString().slice(0, 10) !== source.date ||
    !source.times
  )
    throw Error('date')
  return prayerNames.map(([en, ru], i) => {
    const value = source.times[ru] ?? source.times[en] ?? source.times[en.toLowerCase()]
    if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw Error('time')
    return {
      id: prayerKey(source.date, i),
      kind: 'prayer',
      title: ru,
      date: source.date,
      minute: mins(value),
    }
  })
}
export function mergeMarkers(data: Snapshot, rows: Marker[]): Marker[] {
  const markers = new Map(data.markers.map((m) => [m.id, m]))
  for (const row of rows) markers.set(row.id, row)
  return [...markers.values()]
}
export function markerTitle(row: Marker, ru: boolean) {
  if (row.kind !== 'prayer') return row.title
  const p = prayerNames.find(([a, b]) => a === row.title || b === row.title)
  return p ? p[ru ? 1 : 0] : row.title
}

export type Gap = [number, number]
export function firstWindow(free: Gap[], minute: number): Gap | undefined {
  for (const [a, b] of free) {
    const from = Math.max(minute, Math.ceil(a))
    const end = Math.min(1440, Math.floor(b))
    if (from < end) return [from, end]
  }
}

export const initialTimer = (): Timer => ({ mode: 'pomo', minutes: 60, task: null, active: null })
type Active = NonNullable<Timer['active']>
type Recording = Pick<Snapshot, 'settings' | 'sessions'>
type TimerAction =
  | { type: 'mode'; mode: Timer['mode'] }
  | { type: 'duration'; minutes: number }
  | { type: 'task'; task: Timer['task'] }
  | { type: 'start'; mode: Timer['mode'] }
  | { type: 'pause' | 'resume' | 'finish' | 'settle'; id: string }
const ms = 60_000
export function measured(active: Active, now: number) {
  const extra = active.since === null ? 0 : Math.max(now - active.since, 0)
  return active.segments.reduce((sum, [a, b]) => sum + b - a, extra)
}
export function deadline(active: Active) {
  return active.targetMs !== null && active.since !== null
    ? active.since + active.targetMs - measured(active, active.since)
    : null
}
function pause(active: Active, at: number): Active {
  if (active.since === null) return active
  const segments = active.segments.slice()
  if (at > active.since) segments.push([active.since, at])
  return { ...active, segments, since: null }
}
function setTimer<T extends Recording>(s: T, timer: Timer): T {
  return { ...s, settings: [{ ...s.settings[0], timer }] }
}
// Save a single completed record at its actual deadline, even when the app
// was closed. There is no background job. Paused intervals are excluded.
export function advanceTimer<T extends Recording>(
  s: T,
  action: TimerAction,
  now: number,
  makeId = id,
): T {
  const timer = s.settings[0].timer ?? initialTimer()
  const a = timer.active
  const until = a ? deadline(a) : null
  function finish(active: Active, at: number) {
    const { since: _, ...record } = pause(active, at)
    const durationMs = measured(active, at)
    const changed = setTimer(s, { ...timer, active: null })
    if (!durationMs || s.sessions.some((v) => v.id === record.id)) return changed
    const session: Session = {
      ...record,
      endedAt: Math.max(at, record.segments.at(-1)?.[1] ?? at),
      durationMs,
    }
    return { ...changed, sessions: [session, ...s.sessions] }
  }
  if (a && until !== null && now >= until) return finish(a, until)
  switch (action.type) {
    case 'mode':
      return action.mode === timer.mode ? s : setTimer(s, { ...timer, mode: action.mode })
    case 'duration':
      return a ||
        !Number.isInteger(action.minutes) ||
        action.minutes <= 0 ||
        action.minutes > 525600 ||
        timer.minutes === action.minutes
        ? s
        : setTimer(s, { ...timer, minutes: action.minutes })
    case 'task':
      return a ? s : setTimer(s, { ...timer, task: action.task })
    case 'start':
      return a || timer.mode !== action.mode
        ? s
        : setTimer(s, {
            ...timer,
            active: {
              id: makeId(),
              mode: timer.mode,
              targetMs: timer.mode === 'pomo' ? timer.minutes * ms : null,
              task: timer.task,
              startedAt: now,
              since: now,
              segments: [],
            },
          })
    case 'pause':
      return a?.id === action.id && a.since !== null
        ? setTimer(s, { ...timer, active: pause(a, now) })
        : s
    case 'resume':
      return a?.id === action.id && a.since === null
        ? setTimer(s, {
            ...timer,
            active: { ...a, since: Math.max(a.startedAt, a.segments.at(-1)?.[1] ?? 0, now) },
          })
        : s
    case 'finish':
      return a?.id === action.id ? finish(a, now) : s
    case 'settle':
      return s
  }
}
export function timerLabel(timer: Timer, now: number) {
  const active = timer.active
  const match = !!active && active.mode === timer.mode
  const elapsed = match ? measured(active, now) : 0
  const target = match ? active.targetMs : timer.minutes * ms
  const seconds =
    timer.mode === 'pomo'
      ? Math.max(0, Math.ceil(((target || 0) - elapsed) / 1000))
      : Math.floor(elapsed / 1000)
  const minutes = Math.floor(seconds / 60)
  return (
    (minutes >= 60 && timer.mode === 'stopwatch'
      ? Math.floor(minutes / 60) + ':' + pad(minutes % 60)
      : pad(minutes)) +
    ':' +
    pad(seconds % 60)
  )
}

function overlap(segments: Gap[], first: number, next: number) {
  return segments.reduce(
    (total, [a, b]) => total + Math.max(0, Math.min(next, b) - Math.max(first, a)),
    0,
  )
}
export function overview(sessions: Session[], day: Day) {
  // Local midnight boundaries account for days shorter or longer than 24 hours.
  const first = new Date(day + 'T00:00:00').getTime()
  const next = new Date(sumDays(day, 1) + 'T00:00:00').getTime()
  let todayMs = 0,
    totalMs = 0,
    todayPomos = 0,
    totalPomos = 0
  for (const record of sessions) {
    const displayed = record.overviewDurationMs ?? record.durationMs
    totalMs += displayed
    const runs: Gap[] = record.segments.length ? record.segments : [[record.startedAt, record.endedAt]]
    const worked = runs.reduce((sum, [a, b]) => sum + b - a, 0)
    if (worked) todayMs += Math.round(displayed * (overlap(runs, first, next) / worked))
    const count =
      record.pomoCount ??
      +(record.mode === 'pomo' && !!record.targetMs && record.durationMs >= record.targetMs)
    totalPomos += count
    if (record.endedAt >= first && record.endedAt < next) todayPomos += count
  }
  return { todayMs, totalMs, todayPomos, totalPomos, first, next }
}
export function liveTotals(stats: ReturnType<typeof overview>, a: Timer['active'], now: number) {
  if (!a) return stats
  const segments = a.segments.slice()
  if (a.since !== null) segments.push([a.since, Math.min(now, deadline(a) ?? now)])
  return {
    ...stats,
    todayMs: stats.todayMs + overlap(segments, stats.first, stats.next),
    totalMs: stats.totalMs + measured(a, Math.min(now, deadline(a) ?? now)),
  }
}

// Optional, explicit one-off import of the previous desktop calendar's JSON.
// IDs only participate in local deduplication, and existing edits win.
function sourceRows(content: string, keys: string[]) {
  const value = JSON.parse(content)
  if (Array.isArray(value)) return value
  for (const name of keys) if (Array.isArray(value?.[name])) return value[name] as unknown[]
  throw Error('unsupported')
}
export function readSessions(text: string, existing: Session[]) {
  const ids = new Set(existing.map((v) => v.id))
  const sessions: Session[] = []
  for (const raw of sourceRows(text, ['sessions', 'history', 'focusHistory'])) {
    if (!raw || typeof raw !== 'object') throw Error('invalid')
    const row = raw as Record<string, unknown>
    // Some historical records only retain a task title after the linked task disappeared.
    let task = row.task ?? null
    if (task && typeof task === 'object') {
      const old = task as Record<string, unknown>
      task = { ...old, id: old.id ?? row.id, list: old.list ?? old.pid ?? undefined }
    }
    const source = sessionSchema.parse({ segments: [], targetMs: null, ...row, task })
    const value = sessionSchema.parse({
      ...source,
      id: localId('session', source.id),
      task: source.task
        ? {
            id: localId('task', source.task.id),
            list: source.task.list ? localId('list', source.task.list) : undefined,
            title: legacyText(source.task.title, 500),
          }
        : null,
    })
    if (!ids.has(value.id)) sessions.push(value)
    ids.add(value.id)
  }
  return sessions
}
export function readCountdowns(text: string, existing: Countdown[], additional: string[] = []) {
  const current = new Map(existing.map((v) => [v.id, v]))
  const rows: Countdown[] = []
  const base = new Map<string, Countdown>()
  const local = new Map<string, Countdown>()
  const edits = new Map<string, object>()
  for (const file of [text, ...additional]) {
    const source = JSON.parse(file)
    const raw = Array.isArray(source) ? source : (source?.countdowns ?? source?.countdown)
    if (!Array.isArray(raw) && !Array.isArray(source?.local)) throw Error('unsupported')
    for (const row of raw || []) {
      const value = countdownSchema.parse(row)
      base.set(value.id, value)
    }
    for (const row of source.local ?? []) {
      const value = countdownSchema.parse(row)
      local.set(value.id, value)
    }
    for (const patch of source.overrides ?? []) {
      if (!patch || typeof patch.id !== 'string') throw Error('invalid override')
      edits.set(patch.id, patch)
    }
  }
  for (const key of new Set([...base.keys(), ...edits.keys()])) {
    const id = localId('countdown', key)
    const previous = current.get(id)
    const patch = edits.get(key)
    const item = previous ?? base.get(key)
    if (!item || (previous && (previous.modified || !patch))) continue
    const next = countdownSchema.parse({
      ...item,
      ...patch,
      id,
      linkedTask: localId('task', key),
      modified: undefined,
    })
    next.title = legacyText(next.title, 500)
    if (
      !previous ||
      ['title', 'kind', 'date', 'pinned', 'showAge'].some(
        (k) => previous[k as keyof Countdown] !== next[k as keyof Countdown],
      )
    )
      rows.push(countdownSchema.parse(next))
  }
  // Old snapshots and user-created events used independent ID spaces.
  for (const item of local.values()) {
    const id = localId('local-countdown', item.id)
    if (!current.has(id))
      rows.push(
        countdownSchema.parse({
          ...item,
          id,
          title: legacyText(item.title, 500),
          linkedTask: undefined,
          modified: undefined,
        }),
      )
  }
  return rows
}
