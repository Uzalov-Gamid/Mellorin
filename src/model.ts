import type { Countdown, Session, Journal, Marker, Timer } from './deskData'
import { RRule } from 'rrule'

export type Day = string
export type Layer = 1 | 2 | 3
export type LayerView = 0 | Layer
export type Mode = 'day' | 'week' | 'multi' | 'month'
export type Role = 'regular' | 'english' | 'college' | 'sport' | 'routine'
export type Kind = 'task' | 'event' | 'note'
export type ListMode = 'list' | 'board' | 'timeline'
export type Arrangement = {
  by: 'list' | 'tag' | 'priority'
  list?: string
  priority?: string
  tag?: string
  hideNotes?: boolean
  flat?: boolean
  overdue?: boolean
}
export type ListOptions = {
  mode?: ListMode
  group?: 'section' | 'date' | 'priority' | 'created' | 'tag' | 'none'
  sort?: 'manual' | 'priority' | 'date' | 'title' | 'created' | 'modified'
  descending?: boolean
  width?: number
  input?: boolean
  details?: boolean
  completed?: boolean
  folded?: string[]
  timelineStart?: Day
  timelineDays?: 7 | 14
  timelineLeft?: number
}
export type Section = { id: string; title: string }
export type Area = 'calendar' | 'lists' | 'countdowns' | 'focus' | 'planner'
export const smartViews = [
  'all',
  'today',
  'tomorrow',
  'week',
  'undated',
  'overdue',
  'completed',
  'abandoned',
] as const
export type Smart = (typeof smartViews)[number]
export const sidebarItems = [
  ...smartViews,
  'planner',
  'countdowns',
  'focus',
  'sources',
  'search',
  'tags',
  'counts',
  'miniCalendar',
] as const
export type SidebarItem = (typeof sidebarItems)[number]
export type List = {
  color?: string
  id: string
  title: string
  provisionalTitle?: string
  mark: Mark
  role: Role
  hidden?: boolean
  archived?: boolean
  folder?: string
  sections?: Section[]
  view?: ListOptions
  order?: number
}
export type Check = { id: string; title: string; done: boolean }
export type Fields = {
  color?: string
  title: string
  notes: string
  meetingUrl?: string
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
  remindBefore?: number
  section?: string
  rank?: number
  parent?: string
  abandoned?: boolean
  completedOn?: Day
  completedUndated?: boolean
  repeatFrom?: 'due' | 'completion'
}
export type WorkInterval = { date: Day; start: number; duration: number }
export type Task = Fields & {
  workHistory?: WorkInterval[]
  templateName?: string
  abandonedOn?: Day
  id: string
  rule: string
  // The choice belongs to the original recurrence date, even after a move.
  skip: Record<Day, (Partial<Fields> & { single?: boolean }) | null>
  source?: string
  uid?: string
  created: number
  modified?: number
  until?: Day
  timeZone?: string
  extra?: Day[]
}
export type Occurrence = Fields & {
  id: string
  key: string
  original: Day | null
  recurring: boolean
  showRepeatIcon: boolean
  source?: string
}
export type Segment = { occ: Occurrence; date: Day; start: number; end: number; offset: number }
export type Block = {
  color?: string
  id: string
  title: string
  date: Day
  start: number
  end: number
  list: string
  layer: Layer
  members: string[] | null
  allLists?: boolean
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
export type CalendarPosition = {
  day: Day
  rollingWeek?: boolean
  recorded: Day
  scroll: number
  left: number
  selected?: string
}
export type Prefs = {
  id: 'ui'
  language: 'ru' | 'en'
  theme?: 'dark' | 'light'
  softCards?: boolean
  cardAppearance?: import('./cardAppearance').CardPreferences
  workStart?: number
  workEnd?: number
  defaultDuration?: number
  defaultListId?: string
  defaultReminder?: number
  remindersEnabled?: boolean
  hourFormat?: '12' | '24'
  weekStartsOn?: 0 | 1 | 6
  showWeekends?: boolean
  swipeNavigation?: boolean
  reduceMotion?: boolean
  dimCompleted?: boolean
  mode: Mode
  count: number
  zoom: number
  allDayHeight?: number
  sidebarWidth?: number
  listDayWidth?: number
  arrangeWidth?: number
  hiddenSidebarItems?: SidebarItem[]
  hiddenSidebarLists?: string[]
  savedTags?: string[]
  savedFolders?: string[]
  selectedTag?: string
  compactAllDay?: boolean
  layer: LayerView
  names: [string, string, string]
  onscreen: boolean
  showDone: boolean
  sidebar: boolean
  listSidebar?: boolean
  drawer: boolean
  arrange?: Arrangement
  selectedList?: string
  selectedFolder?: string
  viewport?: CalendarPosition
  listViews?: Record<string, ListOptions>
  listView?: ListOptions
  area?: Area
  smart?: Smart
  collapsed?: string[]
  minGap?: number
  showCountdowns?: boolean
  showMarkers?: boolean
  timer?: Timer
  recurrence?: 'due' | 'completion'
}
export function defaults(ru = false): Prefs {
  return {
    id: 'ui',
    language: ru ? 'ru' : 'en',
    hourFormat: '24',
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
export type TrashEntry = {
  id: string
  deletedAt: number
  task: Task
  scope: Scope
  original?: Day
  listTitle?: string
  children?: string[]
}
export type Snapshot = {
  tasks: Task[]
  trash: TrashEntry[]
  lists: List[]
  blocks: Block[]
  sources: Source[]
  settings: Prefs[]
  templates: Task[]
  countdowns: Countdown[]
  sessions: Session[]
  journal: Journal[]
  markers: Marker[]
}
export type Scope = 'one' | 'following' | 'all'
export type Patch = Partial<Fields & { rule: string; workHistory: WorkInterval[] }>
export type Edit = { occ: Occurrence; patch: Patch | null; single?: boolean }
export function isSingle(s: Snapshot, o: Occurrence) {
  return !!(o.recurring && o.original && s.tasks.find((t) => t.id === o.id)?.skip[o.original]?.single)
}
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
export const timeLabel = (start: number, length: number) =>
  clock(start) + (length ? '–' + clock(start + length) : '')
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
export const weekStart = (d: Day, first: 0 | 1 | 6 = 1) => sumDays(d, -((weekday(d) + 8 - first) % 7))
export function weekNumber(day: Day) {
  const thursday = sumDays(monday(day), 3)
  return 1 + Math.floor(distance(monday(thursday.slice(0, 4) + '-01-04'), thursday) / 7)
}
// A scrolled week starts at the leftmost visible column. With weekends
// hidden, moving one column from Friday lands on Monday and vice versa.
export function shiftWeekColumn(first: Day, columns: number, showWeekends = true) {
  const skipped = showWeekends ? 0 : 2 * Math.floor((weekday(first) + columns) / 5)
  return sumDays(first, columns + skipped)
}
export function frame(
  anchor: Day,
  mode: Mode,
  n: number,
  prefs?: Pick<Prefs, 'weekStartsOn' | 'showWeekends'>,
  rollingWeek = false,
) {
  if (mode === 'month') return range(weekStart(monthAt(anchor, 0), prefs?.weekStartsOn), 42)
  if (mode === 'week') {
    const dates = range(rollingWeek ? anchor : weekStart(anchor, prefs?.weekStartsOn), 7)
    return prefs?.showWeekends === false ? dates.filter((d) => weekday(d) < 5) : dates
  }
  return range(anchor, mode === 'multi' ? clamp(n, 1, 14) : 1)
}
export function displayTime(minute: number, format: Prefs['hourFormat'] = '24', brief = false) {
  const raw = clock(minute)
  const hours = Number(raw.slice(0, 2))
  const suffix = brief && raw.endsWith(':00') ? '' : raw.slice(2)
  return format === '12'
    ? (hours % 12 || 12) + suffix + (hours >= 12 ? ' PM' : ' AM')
    : brief
      ? hours + suffix
      : raw
}
// Stored wall times are always HH:mm. The UI also accepts pasted AM/PM or four digits.
export function parseClock(text: string): string | undefined {
  const match = /^(?:(\d{1,2}):|(\d{2}))([0-5]\d)\s*(am|pm)?$/i.exec(text.trim())
  if (!match) return
  const hour = Number(match[1] ?? match[2])
  const period = match[4]?.toLowerCase()
  if (period ? hour < 1 || hour > 12 : hour > 23) return
  const hours = period ? (hour % 12) + (period === 'pm' ? 12 : 0) : hour
  return pad(hours) + ':' + match[3]
}
// Only newly timed tasks inherit this value. Stored lengths and a range
// explicitly drawn on the grid take precedence.
export const newTaskMinutes = (prefs: Partial<Prefs>) => prefs.defaultDuration ?? 15

export function newReminder(p: Partial<Prefs>) {
  return p.remindersEnabled !== false && p.defaultReminder !== undefined
    ? { reminder: true, remindBefore: p.defaultReminder }
    : {}
}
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
  trash: [],
  blocks: [],
  sources: [],
  templates: [],
  countdowns: [],
  sessions: [],
  journal: [],
  markers: [],
  settings: [defaults(ru)],
  lists: [
    { id: 'inbox', order: 0, title: ru ? 'Входящие' : 'Inbox', mark: MARKS[0], role: 'regular' },
    { id: 'work', order: 1, title: ru ? 'Работа' : 'Work', mark: MARKS[1], role: 'regular' },
    { id: 'study', order: 2, title: ru ? 'Учёба' : 'Study', mark: MARKS[2], role: 'regular' },
  ],
})
export const keyFor = (task: Task, date: Day | null) => task.id + (task.rule && date ? '@' + date : '')
// A single occurrence can leave the regular schedule without leaving its series.
// Compare effective times, since a later edit can restore the slot while keeping single.
function showRepeatIcon(task: Task, original: Day | null) {
  if (!task.rule) return false
  if (!original) return true
  const edit = task.skip[original]
  if (!edit?.single) return true
  if (edit.duration !== undefined && edit.duration !== task.duration) return false
  if (edit.start === undefined) return edit.date === undefined || edit.date === original
  // Explicit start overrides are device-local. The series uses its own wall clock.
  const scheduled =
    task.timeZone && task.start !== null
      ? inDeviceTime(original, task.start, task.timeZone)
      : { date: original, start: task.start }
  return (edit.date ?? original) === scheduled.date && edit.start === scheduled.start
}

export function occurrence(task: Task, original: Day | null = task.date): Occurrence {
  const {
    id,
    color,
    title,
    notes,
    meetingUrl,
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
    section,
    rank,
    parent,
    abandoned,
    completedOn,
    completedUndated,
    repeatFrom,
    remindBefore,
  } = task
  let override = original && task.skip[original]
  if (override && 'single' in override) {
    // Choice metadata belongs to the series, never to a standalone copy.
    const { single, ...fields } = override
    override = fields
  }
  return {
    id,
    color,
    title,
    notes,
    meetingUrl,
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
    section,
    rank,
    parent,
    abandoned,
    completedOn,
    completedUndated,
    repeatFrom,
    remindBefore,
    original,
    key: keyFor(task, original),
    recurring: !!task.rule,
    showRepeatIcon: showRepeatIcon(task, original),
    date: original,
    ...(override || {}),
    ...(task.rule && task.abandoned && original
      ? {
          abandoned: task.skip[original]?.done ? false : true,
          completedOn:
            task.skip[original]?.done || task.skip[original]?.abandoned
              ? task.skip[original]?.completedOn
              : task.completedOn,
        }
      : {}),
    ...(original && task.skip[original]?.section === '' ? { section: undefined } : {}),
    ...(original && task.skip[original]?.color === '' ? { color: undefined } : {}),
    ...(original && task.skip[original]?.meetingUrl === '' ? { meetingUrl: undefined } : {}),
    ...(original && task.skip[original]?.parent === '' ? { parent: undefined } : {}),
  }
}

// Local dates stay civil: adding one day must not drift an hour at a DST boundary.
const zoned = new Map<string, Intl.DateTimeFormat>()
function zoneFormatter(zone: string) {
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
  return zoned.get(zone)!
}

export function deviceToZone(date: Day, start: number, zone: string) {
  const instant = new Date(date + 'T' + clock(start) + ':00')
  const parts = Object.fromEntries(
    zoneFormatter(zone)
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  )
  return {
    date: parts.year + '-' + parts.month + '-' + parts.day,
    start: +parts.hour * 60 + +parts.minute,
  }
}
export function inDeviceTime(date: Day, start: number, zone: string) {
  const format = zoneFormatter(zone)
  const target = Date.parse(date + 'T' + clock(start) + ':00Z')
  let stamp = target
  for (let n = 0; n < 3; n++) {
    const parts = Object.fromEntries(format.formatToParts(new Date(stamp)).map((p) => [p.type, p.value]))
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
// Exceptions moved in the editor store device-local coordinates, other dates
// still use the wall clock in the original calendar's timezone.
export function localOccurrence(task: Task, original = task.date): Occurrence {
  const o = occurrence(task, original)
  if (o.date && o.start != null && task.timeZone && original && task.skip[original]?.start === undefined)
    Object.assign(o, inDeviceTime(o.date, o.start, task.timeZone))
  return o
}

// The moving grid has a wider projection than the selectable date range.
// Include carry-over from earlier days using exactly the expansion rule.
export function overlapsPeriod(o: Occurrence, first: Day, last: Day) {
  if (!o.date || o.date > last) return false
  if (o.date >= first) return true
  const duration = o.start == null ? Math.max(1440, o.duration) : o.duration
  return distance(o.date, first) * 1440 < (o.start ?? 0) + duration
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
    if (t.rule && t.abandoned) {
      // A stopped series is represented by its terminal occurrence plus
      // earlier, explicitly closed dates, without regenerating the rule.
      dates.add(t.abandonedOn || t.date)
      for (const [at, value] of Object.entries(t.skip))
        if (value?.done || value?.abandoned) dates.add(at)
    } else if (t.rule) {
      const cut = t.until && t.until < right ? t.until : right
      if (t.date <= cut && cut >= left) {
        for (const d of parseRule(t.date, t.rule).between(new Date(left), new Date(cut), true))
          dates.add(iso(d))
      }
      // A detached RDATE can precede the next patterned date after a split.
      for (const d of t.extra ?? []) if (d >= left && d <= cut) dates.add(d)
      // A detached instance may have been moved into the window from much earlier.
      for (const [d, patch] of Object.entries(t.skip))
        if (patch && (patch.date || patch.duration !== undefined) && (!t.until || d <= t.until))
          dates.add(d)
    } else dates.add(t.date)
    for (const d of dates) {
      if (t.skip[d] === null) continue
      const o = localOccurrence(t, d)
      if (!overlapsPeriod(o, first, last)) continue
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
    for (let i = 0; i < Math.max(1, Math.ceil(end / 1440)); i++) {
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

export function firstOpen(t: Task | undefined, day: Day | null): boolean {
  if (!day || !t?.date || !t.rule) return true
  const open = (d: Day) => d < day && t.skip[d] !== null && !t.skip[d]?.done && !t.skip[d]?.abandoned
  // Splitting on an RDATE can leave open extra dates before the new DTSTART.
  if (t.extra?.some(open)) return false
  if (day <= t.date) return true
  const rule = parseRule(t.date, t.rule)
  let d = rule.after(new Date(t.date), true)
  while (d && iso(d) < day) {
    if (open(iso(d))) return false
    d = rule.after(d)
  }
  return true
}
function countTail(t: Task, from: Day) {
  if (!t.date || !t.rule.includes('COUNT=')) return t.rule
  const used = parseRule(t.date, t.rule).between(new Date(t.date), new Date(from), true).length - 1
  return t.rule.replace(/COUNT=(\d+)/, (_, n) => 'COUNT=' + Math.max(1, +n - used))
}
export class UnsupportedShift extends Error {}
function shiftedRule(rule: string, delta: number, from: Day) {
  if (!delta) return rule
  const to = sumDays(from, delta)
  const names = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']
  const parts = (date: Day) => {
    const [year, month, day] = date.split('-').map(Number)
    const length = new Date(Date.UTC(year, month, 0)).getUTCDate()
    const week = Math.floor((day - 1) / 7) + 1
    const reverse = Math.floor((length - day) / 7) + 1
    return { month, day, week, reverse, length }
  }
  const old = parts(from),
    target = parts(to)
  const moveValues = (list: string, move: (value: number) => number) => {
    const values = list.split(',').map((v) => move(Number(v)))
    if (new Set(values).size !== values.length) throw new UnsupportedShift()
    return values.join(',')
  }
  return rule
    .split(';')
    .map((part) => {
      const [field, values] = part.split('=')
      if (field === 'UNTIL')
        return part.replace(
          /UNTIL=(\d{4})(\d{2})(\d{2})/,
          (_match, y, m, d) => 'UNTIL=' + sumDays(y + '-' + m + '-' + d, delta).replaceAll('-', ''),
        )
      if (field === 'BYMONTH')
        return (
          field + '=' + moveValues(values, (n) => 1 + ((n - 1 + target.month - old.month + 12) % 12))
        )
      if (field === 'BYMONTHDAY')
        return (
          field +
          '=' +
          moveValues(values, (n) => {
            const relative =
              n > 0 ? target.day - old.day : target.day - target.length - (old.day - old.length)
            return n > 0
              ? 1 + ((((n + relative - 1) % 31) + 31) % 31)
              : -1 - ((((-n - relative - 1) % 31) + 31) % 31)
          })
        )
      if (field === 'BYDAY')
        return (
          field +
          '=' +
          values
            .split(',')
            .map((code) => {
              const m = /^([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(code)
              if (!m) throw new UnsupportedShift()
              const name = names[(names.indexOf(m[2]) + (delta % 7) + 7) % 7]
              if (!m[1]) return name
              const ordinal = +m[1]
              const n =
                ordinal > 0 ? ordinal + target.week - old.week : ordinal - target.reverse + old.reverse
              if (!n || Math.abs(n) > 5) throw new UnsupportedShift()
              return n + name
            })
            .join(',')
        )
      return part
    })
    .join(';')
}
function closedCopy(task: Task, day: Day): Fields {
  const {
    id: _,
    key,
    recurring,
    showRepeatIcon,
    source,
    original,
    ...fields
  } = localOccurrence(task, day)
  return fields
}

// Shift a detached occurrence by the change to the master, not to the
// occurrence clicked. A deliberate 15-minute offset stays 15 minutes.
function shiftedException(
  t: Task,
  d: Day,
  p: Partial<Fields>,
  delta: number,
  wall: number | null,
  changeTime: boolean,
): Partial<Fields> {
  const keep = { ...p }
  if (!changeTime) return keep
  if (p.start === undefined && p.date === undefined) return keep
  if (wall === null || p.start === null || t.start === null) {
    if (p.date) keep.date = sumDays(p.date, delta)
    if (wall === null) keep.start = null
    return keep
  }
  const old =
    t.timeZone && p.start != null
      ? deviceToZone(p.date || d, p.start, t.timeZone)
      : { date: p.date || d, start: p.start ?? t.start }
  const minutes = old.start + wall - t.start
  const next = {
    date: sumDays(old.date, delta + Math.floor(minutes / 1440)),
    start: (minutes + 1440) % 1440,
  }
  const local = t.timeZone ? inDeviceTime(next.date, next.start, t.timeZone) : next
  return { ...keep, ...local }
}

export function editTasks(data: Snapshot, edits: Edit[], scope: Scope = 'one'): Snapshot {
  if (!edits.length) return data
  const tasks = data.tasks.slice()
  const byId = edits.length > 3 ? new Map(tasks.map((t, i) => [t.id, i])) : null
  const removed = new Set<number>()
  for (const { occ, patch: change, single } of edits) {
    // Only the stored override needs the empty-string marker for "no room today".
    const patch = change?.meetingUrl === '' ? { ...change, meetingUrl: undefined } : change
    const i = byId ? (byId.get(occ.id) ?? -1) : tasks.findIndex((t) => t.id === occ.id)
    if (i < 0 || removed.has(i)) continue
    const t = tasks[i]
    if (!t.rule || !t.date || !occ.original) {
      if (patch === null) removed.add(i)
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
        const { key, original: _, recurring, showRepeatIcon, ...copy } = occ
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
      const fields = { ...patch, ...(single ? { single: true } : {}) }
      delete fields.rule
      // An absent override inherits the series. Use an explicit empty link to detach just one date.
      if (patch && ('parent' in patch || (patch.list && patch.list !== t.list)))
        fields.parent = patch.parent || ''
      if (patch && ('section' in patch || (patch.list && patch.list !== t.list)))
        fields.section = patch.section || ''
      if (patch && 'color' in patch) fields.color = patch.color || ''
      if (patch && 'meetingUrl' in patch) fields.meetingUrl = patch.meetingUrl || ''
      tasks[i] = {
        ...t,
        skip: {
          ...t.skip,
          [original]: patch === null || patch.date === null ? null : { ...t.skip[original], ...fields },
        },
      }
      continue
    }
    const earlier = scope === 'following' ? t.extra?.filter((d) => d < original) : undefined
    const split = scope === 'following' && (original > t.date || !!earlier?.length)
    if (split) {
      // When the head contains only RDATEs, anchor it to the first of them.
      // Otherwise its UNTIL would precede DTSTART and the export could lose it.
      const anchor = original <= t.date ? earlier?.sort()[0] : undefined
      tasks[i] = {
        ...t,
        ...(anchor ? { date: anchor, rule: 'FREQ=DAILY;COUNT=1' } : {}),
        until: sumDays(original, -1),
        skip: Object.fromEntries(Object.entries(t.skip).filter(([d]) => d < original)),
        extra: anchor ? earlier?.filter((d) => d !== anchor) : earlier,
      }
    }
    const frozen = (p: Partial<Fields> | null, d: Day) => p && (p.done || p.abandoned) && d !== original
    const detachHistory = () => {
      for (const [d, p] of Object.entries(t.skip)) {
        if ((split && d < original) || !frozen(p, d)) continue
        const fields = closedCopy(t, d)
        tasks.push({ ...newTask(fields.list), ...fields, created: t.created })
      }
    }
    if (patch === null) {
      detachHistory()
      if (!split) removed.add(i)
      continue
    }
    let base = split ? original : t.date
    let tail = t.rule
    if (split && (!patch.rule || patch.rule === t.rule)) {
      // RDATE is additional. It consumes no COUNT and must not reset a weekly
      // or monthly rule to the weekday of the manually inserted occurrence.
      const following = t.extra?.includes(original)
        ? parseRule(t.date, t.rule).after(new Date(original), true)
        : new Date(original)
      if (following && (!t.until || iso(following) <= t.until)) {
        base = iso(following)
        tail = countTail(t, base)
      } else tail = 'FREQ=DAILY;COUNT=1'
    }
    const changing = 'date' in patch || 'start' in patch
    const requested = patch.date === undefined ? occ.date : patch.date
    const desired = patch.start === undefined ? occ.start : patch.start
    const zone = desired === null && changing ? undefined : t.timeZone
    // A drag is expressed on the device's calendar. Resolve it back to
    // the series zone before moving the rule through a DST boundary.
    const dest =
      zone && requested && desired != null && changing ? deviceToZone(requested, desired, zone) : null
    const delta = dest ? distance(original, dest.date) : patch.date ? distance(original, patch.date) : 0
    const wall = dest?.start ?? (patch.start === undefined ? t.start : patch.start)
    const nextDate = patch.date === null ? null : sumDays(base, delta)
    const changeRule = patch.rule !== undefined && patch.rule !== t.rule
    const rule = nextDate ? (changeRule ? patch.rule! : shiftedRule(tail, delta, original)) : ''
    if (nextDate && rule && delta && !changeRule && !t.extra?.includes(original)) {
      const target = new Date(sumDays(original, delta))
      // Reject a complex imported rule that cannot express the requested
      // occurrence. Never drop it or silently substitute a different day.
      if (!parseRule(nextDate, rule).between(target, target, true).length) throw new UnsupportedShift()
    }
    const skip: Task['skip'] = {}
    if (!rule || changeRule) detachHistory()
    if (rule) {
      for (const [d, p] of Object.entries(t.skip)) {
        if (split && d < original) continue
        const shifted = sumDays(d, delta)
        if (frozen(p, d)) {
          if (!changeRule) {
            const copy = closedCopy(t, d)
            if (!copy.color && (t.color || patch.color)) copy.color = ''
            if (!copy.meetingUrl && (t.meetingUrl || patch.meetingUrl)) copy.meetingUrl = ''
            if (!copy.section && (t.section || patch.section)) copy.section = ''
            if (!copy.parent && (t.parent || patch.parent)) copy.parent = ''
            skip[shifted] = p?.single ? { ...copy, single: true } : copy
          }
          continue
        }
        if (!p) {
          skip[shifted] = null
          continue
        }
        const keep = shiftedException(t, d, p, delta, wall, changing)
        for (const k of Object.keys(patch) as (keyof Fields)[])
          if (d === original || !['date', 'start', 'done', 'checks', 'completedOn'].includes(k))
            delete keep[k]
        if (d === original && changing) {
          delete keep.date
          delete keep.start
        }
        if (Object.keys(keep).length) skip[shifted] = keep
      }
    }
    const updated: Task = {
      ...t,
      ...patch,
      id: split ? id() : t.id,
      uid: split ? undefined : t.uid,
      date: nextDate,
      start: wall,
      rule,
      skip,
      until: rule && t.until ? sumDays(t.until, delta) : undefined,
      extra: rule
        ? t.extra?.filter((d) => !split || d >= original).map((d) => sumDays(d, delta))
        : undefined,
      timeZone: zone,
    }
    if (!nextDate) updated.start = null
    if (split) tasks.push(updated)
    else tasks[i] = updated
  }
  return { ...data, tasks: removed.size ? tasks.filter((_t, i) => !removed.has(i)) : tasks }
}

export const hasDate = (o: Occurrence) => o.date !== null
export const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b)
export function difference(before: Occurrence, after: Fields): Patch {
  const patch: Patch = {}
  for (const k of [
    'title',
    'color',
    'list',
    'kind',
    'layer',
    'date',
    'start',
    'duration',
    'done',
    'priority',
    'notes',
    'meetingUrl',
    'tags',
    'checks',
    'reminder',
    'remindBefore',
    'section',
    'rank',
    'parent',
    'abandoned',
    'completedOn',
    'completedUndated',
    'repeatFrom',
  ] as const) {
    if (differs(before[k], after[k])) Object.assign(patch, { [k]: after[k] })
  }
  // Trash recovery also stores this difference directly as a date override.
  if (before.recurring && 'meetingUrl' in patch && !patch.meetingUrl) patch.meetingUrl = ''
  return patch
}
export function activeTasks(s: Snapshot) {
  const visible = new Set(s.lists.filter((l) => !l.hidden && !l.archived).map((l) => l.id))
  return s.tasks.filter((t) => visible.has(t.list))
}
