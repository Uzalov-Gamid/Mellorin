import { RRule } from 'rrule'

export type Day = string
export type Layer = 1 | 2 | 3
export type LayerView = 0 | Layer
export type Mode = 'day' | 'week' | 'multi' | 'month'
export type Role = 'regular' | 'english' | 'college' | 'sport' | 'routine'
export type Kind = 'task' | 'event'
export type List = {
  id: string
  title: string
  mark: Mark
  role: Role
  hidden?: boolean
  archived?: boolean
}
export type Check = { id: string; title: string; done: boolean }
export type Fields = {
  title: string
  notes: string
  list: string
  layer: Layer
  kind: Kind
  date: Day | null
  start: number | null
  duration: number
  done: boolean
  priority: number
  tags: string[]
  checks: Check[]
  reminder: boolean
}
export type Task = Fields & {
  id: string
  rule: string
  skip: Record<Day, Partial<Fields> | null>
  source?: string
  uid?: string
  created: number
  until?: Day
  timeZone?: string
  extra?: Day[]
  parent?: string
}
export type Occurrence = Fields & {
  id: string
  key: string
  original: Day | null
  recurring: boolean
  source?: string
}
export type Segment = { occ: Occurrence; date: Day; start: number; end: number; offset: number }
export type Block = {
  id: string
  title: string
  date: Day
  start: number
  end: number
  list: string
  layer: Layer
  members: string[] | null
  replaces?: string
  hidden?: boolean
  mark?: Mark
}
export type Source = {
  id: string
  title: string
  kind: 'ics' | 'md'
  updated: number
  list: string
  url?: string
}
export type Prefs = {
  id: 'ui'
  language: 'ru' | 'en'
  mode: Mode
  count: number
  zoom: number
  layer: LayerView
  names: [string, string, string]
  onscreen: boolean
  showDone: boolean
  sidebar: boolean
  drawer: boolean
}
export function defaults(ru = false): Prefs {
  return {
    id: 'ui',
    language: ru ? 'ru' : 'en',
    mode: 'week',
    count: 3,
    zoom: 64,
    layer: 0,
    names: ru ? ['Слой 1', 'Слой 2', 'Слой 3'] : ['Layer 1', 'Layer 2', 'Layer 3'],
    onscreen: true,
    showDone: true,
    sidebar: true,
    drawer: false,
  }
}
export type Snapshot = {
  tasks: Task[]
  lists: List[]
  blocks: Block[]
  sources: Source[]
  settings: Prefs[]
}
export type Scope = 'one' | 'following' | 'all'
export type Patch = Partial<Fields & { rule: string }>
export type Edit = { occ: Occurrence; patch: Patch | null }
export const HOUR_LEVELS = [36, 40, 44, 48, 52, 56, 64, 72, 84, 96, 112, 128, 144, 152]
export const MARKS = ['solid', 'double', 'dashed', 'dotted', 'hatched'] as const
export type Mark = (typeof MARKS)[number]
export const id = () => crypto.randomUUID() as string
export const pad = (n: number) => String(n).padStart(2, '0')
export const ymd = (d: Date) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
export const today = () => ymd(new Date())
export const iso = (d: Date) => d.toISOString().slice(0, 10)
export const asDate = (date: Day) => new Date(date + 'T12:00:00')
export const sumDays = (date: Day, n: number) =>
  iso(new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000))
export const distance = (from: Day, to: Day) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86400000)
export const weekday = (date: Day) => (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7
export const monday = (date: Day) => sumDays(date, -weekday(date))
export const range = (first: Day, n: number) => Array.from({ length: n }, (_, i) => sumDays(first, i))
export const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(n, b))
export const clock = (minute: number) =>
  pad(Math.floor((((minute % 1440) + 1440) % 1440) / 60)) + ':' + pad(((minute % 60) + 60) % 60)
export const mins = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
export const nowMins = () => new Date().getHours() * 60 + new Date().getMinutes()
export const nextHour = () => Math.min(Math.ceil((nowMins() + 2) / 30) * 30, 1410)
export const duration = (a: number, b: number) => (b > a ? b - a : 1440 + b - a)
export const validDay = (v: unknown): v is Day =>
  typeof v === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  iso(new Date(v)) === v &&
  v >= '1900-01-01' &&
  v <= '2200-12-31'
export function monthAt(date: Day, offset: number) {
  const d = new Date(date.slice(0, 7) + '-01T12:00:00Z')
  d.setUTCMonth(d.getUTCMonth() + offset)
  return iso(d)
}
export const frame = (anchor: Day, mode: Mode, n: number) =>
  mode === 'month'
    ? range(monday(monthAt(anchor, 0)), 42)
    : mode === 'week'
      ? range(monday(anchor), 7)
      : range(anchor, mode === 'multi' ? clamp(n, 1, 14) : 1)
export function newTask(
  list: string,
  date: Day | null = null,
  start: number | null = null,
  title = '',
  layer: Layer = 1,
  kind: Kind = 'task',
): Task {
  return {
    id: id(),
    title,
    notes: '',
    list,
    layer,
    kind,
    date,
    start: date ? start : null,
    duration: 60,
    done: false,
    priority: 0,
    tags: [],
    checks: [],
    reminder: false,
    rule: '',
    skip: {},
    created: Date.now(),
  }
}
export const empty = (ru = false): Snapshot => ({
  tasks: [],
  blocks: [],
  sources: [],
  settings: [defaults(ru)],
  lists: [
    { id: 'inbox', title: ru ? 'Личные' : 'Personal', mark: MARKS[0], role: 'regular' },
    { id: 'work', title: ru ? 'Работа' : 'Work', mark: MARKS[1], role: 'regular' },
    { id: 'study', title: ru ? 'Учёба' : 'Study', mark: MARKS[2], role: 'regular' },
  ],
})
export const keyFor = (task: Task, date: Day | null) => task.id + (task.rule && date ? '@' + date : '')
export function occurrence(task: Task, original: Day | null = task.date): Occurrence {
  const {
    id,
    title,
    notes,
    list,
    layer,
    kind,
    start,
    duration,
    done,
    priority,
    tags,
    checks,
    reminder,
    source,
  } = task
  return {
    id,
    title,
    notes,
    list,
    layer,
    kind,
    start,
    duration,
    done,
    priority,
    tags,
    checks,
    reminder,
    source,
    original,
    key: keyFor(task, original),
    recurring: !!task.rule,
    date: original,
    ...(original ? task.skip[original] : {}),
  }
}

// Local dates stay civil: adding one day must not drift an hour at a DST boundary.
const zoned = new Map<string, Intl.DateTimeFormat>()
export function inDeviceTime(date: Day, start: number, zone: string) {
  if (!zoned.has(zone))
    zoned.set(
      zone,
      new Intl.DateTimeFormat('sv-SE', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
    )
  const target = Date.parse(date + 'T' + clock(start) + ':00Z')
  let stamp = target
  for (let n = 0; n < 3; n++) {
    const parts = Object.fromEntries(
      zoned
        .get(zone)!
        .formatToParts(new Date(stamp))
        .map((p) => [p.type, p.value]),
    )
    const delta =
      target - Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute)
    if (!delta) break
    stamp += delta
  }
  const d = new Date(stamp)
  return { date: ymd(d), start: d.getHours() * 60 + d.getMinutes() }
}
const ruleCache = new Map<string, RRule>()
export function parseRule(day: Day, rule: string) {
  const key = day + '|' + rule
  if (ruleCache.has(key)) return ruleCache.get(key)!
  if (
    rule.length > 512 ||
    !/(^|;)FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;|$)/.test(rule) ||
    /BY(SECOND|MINUTE|HOUR)=|DTSTART|TZID|[\r\n]/.test(rule)
  )
    throw new Error('Unsupported repeat')
  const opts = RRule.parseString(rule)
  if (
    (opts.interval != null &&
      (!Number.isInteger(opts.interval) || opts.interval < 1 || opts.interval > 1000)) ||
    (opts.count != null && (!Number.isInteger(opts.count) || opts.count <= 0 || opts.count > 100000))
  )
    throw new Error('Invalid repeat')
  const r = new RRule({ ...opts, dtstart: new Date(day + 'T00:00:00Z') })
  if (ruleCache.size >= 1000) ruleCache.clear()
  ruleCache.set(key, r)
  return r
}
export function expand(tasks: Task[], first: Day, last: Day): Occurrence[] {
  const results: Occurrence[] = []
  const starts = new Map<number, Day>()
  const next = sumDays(last, 1)
  for (const t of tasks) {
    if (!t.date) continue
    const days = Math.max(1, Math.ceil(t.duration / 1440)) + (t.timeZone ? 1 : 0)
    if (!starts.has(days)) starts.set(days, sumDays(first, -days))
    const left = starts.get(days)!
    const right = t.timeZone ? next : last
    if (!t.rule && (t.date < left || t.date > right)) continue
    const dates = new Set<Day>()
    if (t.rule) {
      const cut = t.until && t.until < right ? t.until : right
      if (t.date <= cut && cut >= left) {
        for (const d of parseRule(t.date, t.rule).between(new Date(left), new Date(cut), true))
          dates.add(iso(d))
        for (const d of t.extra ?? []) if (d >= left && d <= cut) dates.add(d)
      }
      // A detached instance may have been moved into the window from much earlier.
      for (const [d, patch] of Object.entries(t.skip))
        if (patch && (patch.date || patch.duration) && (!t.until || d <= t.until)) dates.add(d)
    } else dates.add(t.date)
    for (const d of dates) {
      if (t.skip[d] === null) continue
      const o = occurrence(t, d)
      if (!o.date) continue
      if (t.timeZone && o.start != null && t.skip[d]?.start === undefined)
        Object.assign(o, inDeviceTime(o.date, o.start, t.timeZone))
      if (o.date > last) continue
      if (
        distance(o.date, first) * 1440 >=
        (o.start ?? 0) + (o.start == null ? Math.max(1440, o.duration) : o.duration)
      )
        continue
      results.push(o)
    }
  }
  return results.sort(
    (a, b) =>
      a.date!.localeCompare(b.date!) ||
      (a.start ?? -1) - (b.start ?? -1) ||
      b.duration - a.duration ||
      a.key.localeCompare(b.key),
  )
}
export function splitDays(items: Occurrence[], days: Day[]) {
  const byDay = new Map(days.map((d) => [d, { timed: [] as Segment[], allDay: [] as Occurrence[] }]))
  for (const occ of items) {
    if (!occ.date) continue
    const length = occ.start === null ? Math.max(1440, occ.duration) : occ.duration
    const end = (occ.start ?? 0) + length
    for (let i = 0; i < Math.ceil(end / 1440); i++) {
      const date = sumDays(occ.date, i),
        day = byDay.get(date)
      if (!day) continue
      if (occ.start === null) day.allDay.push(occ)
      else
        day.timed.push({
          occ,
          date,
          start: i === 0 ? occ.start : 0,
          end: Math.min(1440, end - 1440 * i),
          offset: i * 1440,
        })
    }
  }
  return byDay
}

function countTail(t: Task, from: Day) {
  if (!t.date || !t.rule.includes('COUNT=')) return t.rule
  const used = parseRule(t.date, t.rule).between(new Date(t.date), new Date(from), true).length - 1
  return t.rule.replace(/COUNT=(\d+)/, (_, n) => 'COUNT=' + Math.max(1, +n - used))
}
function shiftedRule(rule: string, delta: number) {
  const names = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']
  return rule.replace(
    /BYDAY=([A-Z,]+)/,
    (_, days: string) =>
      'BYDAY=' +
      days
        .split(',')
        .map((d) => names[(names.indexOf(d) + (delta % 7) + 7) % 7])
        .join(','),
  )
}
export function editTasks(data: Snapshot, edits: Edit[], scope: Scope = 'one'): Snapshot {
  if (!edits.length) return data
  let tasks = data.tasks.slice()
  for (const { occ, patch } of edits) {
    const i = tasks.findIndex((t) => t.id === occ.id)
    if (i < 0) continue
    const t = tasks[i]
    if (!t.rule || !t.date || !occ.original) {
      if (patch === null) tasks.splice(i, 1)
      else
        tasks[i] = {
          ...t,
          ...patch,
          ...(patch.date === null ? { start: null, rule: '' } : {}),
          ...('start' in patch || 'date' in patch ? { timeZone: undefined } : {}),
        }
      continue
    }
    const original = occ.original
    if (scope === 'one') {
      if (patch?.date === null) {
        const { key, original: _, recurring, ...copy } = occ
        tasks.push({
          ...copy,
          ...patch,
          id: id(),
          date: null,
          start: null,
          rule: '',
          skip: {},
          created: Date.now(),
        })
      }
      const fields = { ...patch }
      delete fields.rule
      tasks[i] = {
        ...t,
        skip: {
          ...t.skip,
          [original]: patch === null || patch.date === null ? null : { ...t.skip[original], ...fields },
        },
      }
      continue
    }
    const split = scope === 'following' && original > t.date
    if (split)
      tasks[i] = {
        ...t,
        until: sumDays(original, -1),
        skip: Object.fromEntries(Object.entries(t.skip).filter(([d]) => d < original)),
      }
    if (patch === null) {
      if (!split) tasks.splice(i, 1)
      continue
    }
    const base = split ? original : t.date
    const delta = patch.date ? distance(original, patch.date) : 0
    const nextDate = patch.date === null ? null : sumDays(base, delta)
    const rule = nextDate
      ? (patch.rule ?? shiftedRule(split ? countTail(t, original) : t.rule, delta))
      : ''
    const skip: Task['skip'] = {}
    if (rule) {
      for (const [d, p] of Object.entries(t.skip)) {
        if (split && d < original) continue
        const shifted = sumDays(d, delta)
        if (!p) {
          skip[shifted] = null
          continue
        }
        const keep = { ...p }
        for (const k of Object.keys(patch) as (keyof Fields)[])
          if (d === original || !['date', 'start', 'done', 'checks'].includes(k)) delete keep[k]
        if (Object.keys(keep).length) skip[shifted] = keep
      }
    }
    const updated: Task = {
      ...t,
      ...patch,
      id: split ? id() : t.id,
      date: nextDate,
      rule,
      skip,
      until: rule && t.until ? sumDays(t.until, delta) : undefined,
      extra: t.extra?.filter((d) => !split || d >= original).map((d) => sumDays(d, delta)),
      timeZone: 'start' in patch || 'date' in patch ? undefined : t.timeZone,
    }
    if (!nextDate) updated.start = null
    if (split) tasks.push(updated)
    else tasks[i] = updated
  }
  return { ...data, tasks }
}

export const hasDate = (o: Occurrence) => o.date !== null
export const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b)
export function difference(before: Occurrence, after: Fields): Patch {
  const patch: Patch = {}
  for (const k of [
    'title',
    'list',
    'kind',
    'layer',
    'date',
    'start',
    'duration',
    'done',
    'priority',
    'notes',
    'tags',
    'checks',
    'reminder',
  ] as const) {
    if (differs(before[k], after[k])) Object.assign(patch, { [k]: after[k] })
  }
  return patch
}
export function activeTasks(s: Snapshot) {
  const visible = new Set(s.lists.filter((l) => !l.hidden && !l.archived).map((l) => l.id))
  return s.tasks.filter((t) => visible.has(t.list))
}
