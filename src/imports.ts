import { backup, download } from './backup'
export { backup } from './backup'
import ICAL from 'ical.js'
import { timerSchema, countdownSchema, sessionSchema, journalSchema, markerSchema } from './deskData'
import { z } from 'zod'
import { invoke } from '@tauri-apps/api/core'
import {
  type Task,
  type Day,
  type Snapshot,
  type Source,
  type Fields,
  type List,
  id,
  newTask,
  validDay,
  parseRule,
  clock,
  pad,
  distance,
  MARKS,
  HOUR_LEVELS,
  smartViews,
  sidebarItems,
  sumDays,
  inDeviceTime,
  deviceToZone,
} from './model'
import { native } from './storage'
import { meetingLink, meetingLinks } from './meeting'
import { validMeetingUrl } from './customMeeting'

const cardOptions = z
  .object({
    fill: z.enum(['solid', 'muted', 'outline']),
    opacity: z.number().int().min(0).max(100),
    stripe: z.boolean(),
    completion: z.enum(['fit', 'hover', 'hidden']),
    time: z.enum(['range', 'start', 'duration', 'hidden']),
    planned: z.enum(['solid', 'striped']),
    suggested: z.enum(['solid', 'dotted', 'striped']),
    completed: z.enum(['solid', 'striped']),
    font: z.enum(['system', 'helvetica', 'arial', 'mono']),
    weight: z.enum(['regular', 'medium', 'semibold', 'bold']),
    size: z.number().int().min(11).max(15),
    lines: z.union([z.literal(1), z.literal(2)]),
    spacing: z.enum(['compact', 'relaxed']),
  })
  .partial()
const key = z
  .string()
  .min(1)
  .max(128)
  .refine((k) => !['__proto__', 'constructor', 'prototype'].includes(k) && !/[\r\n\u0000]/.test(k))
const date = z.string().refine(validDay)
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const meetingUrl = z.string().refine(validMeetingUrl)
const time = z.number().int().min(0).max(1439)
const layer = z.union([z.literal(1), z.literal(2), z.literal(3)])
const view = z.object({
  mode: z.enum(['list', 'board', 'timeline']).optional(),
  sort: z.enum(['manual', 'priority', 'date', 'title', 'created', 'modified']).optional(),
  group: z.enum(['section', 'date', 'priority', 'created', 'tag', 'none']).optional(),
  descending: z.boolean().optional(),
  width: z.number().min(160).max(600).optional(),
  folded: z.array(z.string()).optional(),
  timelineStart: date.optional(),
  timelineDays: z.union([z.literal(7), z.literal(14)]).optional(),
  timelineLeft: z.number().min(0).optional(),
  input: z.boolean().optional(),
  details: z.boolean().optional(),
  completed: z.boolean().optional(),
})
const fields = z.object({
  color: color.optional(),
  title: z.string().min(1).max(500),
  date: date.nullable(),
  start: time.nullable(),
  duration: z
    .number()
    .int()
    .min(0)
    .max(1440 * 366),
  list: key,
  layer,
  done: z.boolean(),
  priority: z.number().int().min(0).max(3),
  notes: z.string().max(100000),
  meetingUrl: meetingUrl.optional(),
  kind: z.enum(['task', 'event', 'note']),
  checks: z.array(z.object({ id: key, title: z.string(), done: z.boolean() })).max(500),
  tags: z.array(z.string()).max(250),
  reminder: z.boolean(),
  remindBefore: z.number().int().min(0).max(10069920).optional(),
  parent: key.optional(),
  section: key.optional(),
  rank: z.number().optional(),
  abandoned: z.boolean().optional(),
  completedOn: date.optional(),
  completedUndated: z.boolean().optional(),
  repeatFrom: z.enum(['due', 'completion']).optional(),
})
const taskSchema = fields.extend({
  workHistory: z
    .array(z.object({ date, start: time, duration: fields.shape.duration.positive() }))
    .max(5000)
    .optional(),
  templateName: z.string().max(160).optional(),
  abandonedOn: date.optional(),
  id: key,
  rule: z.string(),
  skip: z.record(
    date,
    fields
      .partial()
      .extend({
        single: z.boolean().optional(),
        parent: key.or(z.literal('')).optional(),
        section: key.or(z.literal('')).optional(),
        color: color.or(z.literal('')).optional(),
        meetingUrl: meetingUrl.or(z.literal('')).optional(),
      })
      .nullable(),
  ),
  source: key.optional(),
  uid: z.string().optional(),
  created: z.number(),
  modified: z.number().optional(),
  extra: z.array(date).optional(),
  until: date.optional(),
  timeZone: z.string().optional(),
  parent: key.optional(),
})
const schema = z.object({
  lists: z
    .array(
      z.object({
        id: key,
        title: z.string().trim().min(1).max(160),
        provisionalTitle: z.string().trim().min(1).max(160).optional(),
        mark: z.enum(MARKS),
        color: color.optional(),
        role: z.enum(['regular', 'sport', 'english', 'college', 'routine']),
        hidden: z.boolean().optional(),
        archived: z.boolean().optional(),
        folder: z.string().max(120).optional(),
        order: z.number().optional(),
        view: view.optional(),
        sections: z.array(z.object({ id: key, title: z.string().trim().min(1).max(160) })).optional(),
      }),
    )
    .min(1),
  tasks: z.array(taskSchema),
  trash: z.array(
    z.object({
      id: key,
      deletedAt: z.number().int().nonnegative().max(8_640_000_000_000_000),
      task: taskSchema,
      scope: z.enum(['one', 'following', 'all']),
      original: date.optional(),
      listTitle: z.string().max(160).optional(),
      children: z.array(key).optional(),
    }),
  ),
  templates: z.array(taskSchema).default([]),
  countdowns: z.array(countdownSchema).default([]),
  sessions: z.array(sessionSchema).default([]),
  journal: z.array(journalSchema).default([]),
  markers: z.array(markerSchema).default([]),
  blocks: z.array(
    z.object({
      id: key,
      title: z.string().min(1),
      date,
      start: time,
      end: z.number().int().min(1).max(1440),
      list: key,
      layer,
      members: z.array(z.string()).nullable(),
      allLists: z.boolean().optional(),
      replaces: z.string().optional(),
      hidden: z.boolean().optional(),
      mark: z.enum(MARKS).optional(),
      color: color.optional(),
    }),
  ),
  sources: z.array(
    z.object({
      id: key,
      title: z.string(),
      kind: z.enum(['ics', 'md']),
      updated: z.number(),
      list: key,
    }),
  ),
  settings: z
    .array(
      z
        .object({
          id: z.literal('ui'),
          language: z.enum(['en', 'ru']),
          workStart: time.optional(),
          workEnd: time.optional(),
          defaultDuration: z.number().int().min(5).max(240).optional(),
          defaultListId: key.optional(),
          defaultReminder: z
            .number()
            .int()
            .refine((n) => [0, 5, 10, 15, 30, 60, 1440].includes(n))
            .optional(),
          remindersEnabled: z.boolean().optional(),
          hourFormat: z.enum(['12', '24']).optional(),
          weekStartsOn: z.union([z.literal(0), z.literal(1), z.literal(6)]).optional(),
          showWeekends: z.boolean().optional(),
          swipeNavigation: z.boolean().optional(),
          reduceMotion: z.boolean().optional(),
          dimCompleted: z.boolean().optional(),
          theme: z.enum(['dark', 'light']).optional(),
          softCards: z.boolean().optional(),
          cardAppearance: z
            .object({
              calendar: cardOptions,
              day: cardOptions,
              month: cardOptions,
              arrange: cardOptions,
            })
            .partial()
            .optional(),
          mode: z.enum(['day', 'multi', 'month', 'week']),
          count: z.number().int().min(1).max(14),
          compactAllDay: z.boolean().optional(),
          allDayHeight: z.number().int().min(24).max(65535).optional(),
          sidebarWidth: z.number().int().min(176).max(360).optional(),
          listDayWidth: z.number().int().min(256).max(65535).optional(),
          arrangeWidth: z.number().int().min(264).max(640).optional(),
          hiddenSidebarItems: z.array(z.enum(sidebarItems)).optional(),
          hiddenSidebarLists: z.array(key).optional(),
          selectedTag: z.string().max(120).optional(),
          savedTags: z.array(z.string().trim().min(1).max(120)).optional(),
          savedFolders: z.array(z.string().trim().min(1).max(120)).optional(),
          zoom: z
            .number()
            .int()
            .refine((n) => HOUR_LEVELS.includes(n)),
          layer: z.union([layer, z.literal(0)]),
          names: z.tuple([
            z.string().min(1).max(24),
            z.string().min(1).max(24),
            z.string().min(1).max(24),
          ]),
          onscreen: z.boolean(),
          sidebar: z.boolean(),
          listSidebar: z.boolean().optional(),
          drawer: z.boolean(),
          showDone: z.boolean(),
          arrange: z
            .object({
              by: z.enum(['list', 'tag', 'priority']),
              list: z.string().optional(),
              priority: z.string().optional(),
              tag: z.string().optional(),
              hideNotes: z.boolean().optional(),
              flat: z.boolean().optional(),
              overdue: z.boolean().optional(),
            })
            .optional(),
          selectedList: z.string().optional(),
          listView: view.optional(),
          viewport: z
            .object({
              day: date,
              recorded: date,
              rollingWeek: z.boolean().optional(),
              scroll: z.number().min(0),
              left: z.number().min(0),
              selected: z.string().max(640).optional(),
            })
            .optional(),
          selectedFolder: z.string().max(120).optional(),
          listViews: z.record(z.string().regex(/^(folder:|smart:|tag:).+/), view).optional(),
          area: z.enum(['calendar', 'lists', 'countdowns', 'focus', 'planner']).optional(),
          smart: z.enum(smartViews).optional(),
          collapsed: z.array(z.string()).optional(),
          minGap: z.number().int().min(0).max(1440).optional(),
          showCountdowns: z.boolean().optional(),
          showMarkers: z.boolean().optional(),
          timer: timerSchema.optional(),
          recurrence: z.enum(['due', 'completion']).optional(),
        })
        .refine((p) => (p.workStart ?? 9 * 60) < (p.workEnd ?? 18 * 60)),
    )
    .length(1),
})
export function restore(text: string): Snapshot {
  const { version, data } = JSON.parse(text)
  if (version !== 1 && version !== 2 && version !== 3) throw Error('version')
  // Only older backups can omit the trash collection. A partial new backup
  // must not silently empty it during a full restore.
  const s = schema.parse(version < 3 ? { trash: [], ...data } : data)
  const active = s.lists.find((l) => !l.archived)
  if (!active) throw Error('missing list')
  for (const rows of Object.values(s))
    if (new Set(rows.map((r) => r.id)).size !== rows.length) throw Error('duplicate key')
  const known = new Set(s.lists.map((l) => l.id))
  // Older exports allowed a content-only template to keep a removed list.
  // Applying a template always uses the draft's list, so its content is safe.
  for (const template of s.templates) if (!known.has(template.list)) template.list = active.id
  const sources = new Set(s.sources.map((x) => x.id))
  for (const list of s.lists)
    if (list.sections && new Set(list.sections.map((v) => v.id)).size !== list.sections.length)
      throw Error('duplicate section')
  for (const item of [...s.tasks, ...s.blocks, ...s.sources])
    if (!known.has(item.list)) throw Error('unknown list')
  for (const b of s.blocks) if (b.end <= b.start) throw Error('invalid block')
  function validateTask(t: Task) {
    if (t.rule && !t.date) throw Error('repeat without date')
    if (!t.date && t.start !== null) throw Error('time without date')
    if (new Set(t.checks.map((c) => c.id)).size !== t.checks.length)
      throw Error('duplicate checklist key')
    if (t.rule && t.date) parseRule(t.date, t.rule)
    if (t.timeZone) new Intl.DateTimeFormat('en', { timeZone: t.timeZone })
  }
  // Deleted entries describe the original task. Its list, source, parent or
  // date-specific destination may since have been removed from the workspace.
  for (const entry of s.trash) {
    validateTask(entry.task)
    if (entry.scope !== 'all' && (!entry.original || !entry.task.rule)) throw Error('missing repeat')
  }
  for (const t of [...s.tasks, ...s.templates]) {
    validateTask(t)
    if (t.source && !sources.has(t.source)) throw Error('unknown source')
    for (const p of Object.values(t.skip)) if (p?.list && !known.has(p.list)) throw Error('unknown list')
  }
  return s
}
// An occurrence is keyed by its civil date in the master zone. Timed durations
// are elapsed minutes. A VALUE=DATE boundary, by contrast, stays a civil day.

type Component = InstanceType<typeof ICAL.Component>
type Property = InstanceType<typeof ICAL.Property>
type Time = InstanceType<typeof ICAL.Time>
type ImportIssue = {
  reason: 'cancelled' | 'duplicate' | 'invalid' | 'date'
  line?: number
  title: string
}
type Preview = {
  kind: Source['kind']
  name: string
  items: Task[]
  skipped: number
  issues: ImportIssue[]
  lines?: Map<string, number>
  duplicateLines?: Set<string>
}
type Point = { date: Day; start: number | null; zone?: string }
function readDate(t: Time): Day {
  const day = t.year + '-' + pad(t.month) + '-' + pad(t.day)
  if (!validDay(day)) throw Error('invalid date')
  return day
}
const val = (c: Component, key: string) => String(c.getFirstPropertyValue(key) ?? '')
function point(prop: Property, value = prop.getFirstValue() as Time): Point {
  if (!(value instanceof ICAL.Time)) throw Error('unsupported date')
  const date = readDate(value)
  if (value.isDate) return { date, start: null }
  const start = value.hour * 60 + value.minute
  if (!Number.isInteger(start) || start < 0 || start >= 1440) throw Error('invalid time')
  const tz = prop.getParameter('tzid')
  const zone = typeof tz === 'string' ? tz : value.toString().endsWith('Z') ? 'UTC' : undefined
  if (zone) inDeviceTime(date, start, zone)
  return { date, start, zone }
}
function instant({ date, start, zone }: Point) {
  if (start === null) throw Error('missing time')
  if (zone === 'UTC') return Date.parse(date + 'T' + clock(start) + ':00Z')
  const local = zone ? inDeviceTime(date, start, zone) : { date, start }
  return Date.parse(local.date + 'T' + clock(local.start) + ':00')
}
function wallAt(ms: number, zone?: string) {
  const d = new Date(ms)
  if (zone === 'UTC')
    return { date: d.toISOString().slice(0, 10), start: d.getUTCHours() * 60 + d.getUTCMinutes() }
  const date = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
  const start = d.getHours() * 60 + d.getMinutes()
  return zone ? deviceToZone(date, start, zone) : { date, start }
}
function inSeries(value: Point, zone?: string): Point {
  if (value.start === null || !value.zone || value.zone === zone) return value
  return { ...wallAt(instant(value), zone), zone }
}
function elapsed(first: Point, last: Point) {
  if (first.start === null || last.start === null) {
    if (first.start !== last.start) throw Error('incompatible end')
    return distance(first.date, last.date) * 1440
  }
  if (!first.zone && !last.zone) return distance(first.date, last.date) * 1440 + last.start - first.start
  return (instant({ ...last, zone: last.zone || first.zone }) - instant(first)) / 60000
}
function localRule(rule: string, zone: string | undefined, minute: number | null) {
  // The model expands RRULE on a date-only axis. Normalize an instant cutoff
  // before expansion, so local midnight does not add or remove a final repeat.
  return rule.replace(/UNTIL=(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)\d\d(Z?)(?=;|$)/, (_, y, m, d, h, n, z) => {
    const stop = inSeries(
      { date: y + '-' + m + '-' + d, start: +h * 60 + +n, zone: z ? 'UTC' : zone },
      zone,
    )
    const day =
      minute !== null && stop.start !== null && minute > stop.start ? sumDays(stop.date, -1) : stop.date
    return 'UNTIL=' + day.replaceAll('-', '')
  })
}
const meetingProperty = 'x-mellorin-meeting-url'
const invitationProperties = ['conference', 'x-telemost-conference', 'url']
function invitationNotes(c: Component, task: Task, base?: Task) {
  const description = val(c, 'description')
  const location = val(c, 'location')
  const manual = task.meetingUrl ?? base?.meetingUrl
  const room = meetingLink(location.trim())
  let notes =
    (manual && location.trim() === manual) || (room && meetingLinks(description).has(room.url))
      ? description
      : [location, description].filter(Boolean).join('\n')
  notes = notes.slice(0, 100000)
  if (task.kind === 'note' || !invitationProperties.some((name) => c.hasProperty(name))) return notes
  const explicitRoom = manual && meetingLink(manual)?.url
  const extra = new Set<string>()
  for (const prop of invitationProperties.flatMap((name) => c.getAllProperties(name))) {
    const link = meetingLink(String(prop.getFirstValue() ?? '').trim())
    if (link && link.url !== explicitRoom) extra.add(link.url)
  }
  if (!extra.size) return notes
  // An override can change just the room. Keep inherited prose, replacing
  // only standalone meeting links, never editing an inline description.
  if (base && !c.hasProperty('description') && !c.hasProperty('location'))
    notes = base.notes
      .split('\n')
      .filter((s) => !meetingLink(s.trim()))
      .join('\n')
  const present = meetingLinks(task.title + '\n' + notes)
  for (const url of extra) {
    const suffix = (notes ? '\n' : '') + url
    if (!present.has(url) && notes.length + suffix.length <= 100000) notes += suffix
  }
  return notes
}
function metadata(c: Component, t: Task, base?: Task) {
  const kind = val(c, 'x-mellorin-kind').toLowerCase()
  if (kind === 'task' || kind === 'note' || kind === 'event') t.kind = kind
  // An ordinary URL is often a homepage. Only the dedicated field can
  // designate a room at a provider not recognized by meetingLink.
  if (c.hasProperty(meetingProperty)) {
    const url = val(c, meetingProperty)
    if ((base && url === '') || validMeetingUrl(url)) t.meetingUrl = url
  }
  t.notes = invitationNotes(c, t, base)
  const tint = val(c, 'x-mellorin-color')
  if (/^#[0-9A-Fa-f]{6}$/.test(tint)) t.color = tint
  const state = val(c, 'x-mellorin-status').toUpperCase() || val(c, 'status').toUpperCase()
  t.done = state === 'COMPLETED'
  if (state === 'ABANDONED') {
    t.abandoned = true
    const terminal = val(c, 'x-mellorin-abandoned-on')
    if (validDay(terminal)) t.abandonedOn = terminal
  }
  const finished = val(c, 'x-mellorin-completed-on')
  if (validDay(finished)) t.completedOn = finished
  if (val(c, 'x-mellorin-completed-undated') === 'TRUE') t.completedUndated = true
  if (val(c, 'x-mellorin-repeat-from') === 'COMPLETION') t.repeatFrom = 'completion'
  const value = Number(val(c, 'priority'))
  t.priority = !(value >= 1 && value <= 9) ? 0 : value <= 4 ? 3 : value === 5 ? 2 : 1
  t.tags = [
    ...new Set(
      c
        .getAllProperties('categories')
        .flatMap((p) => p.getValues().map(String))
        .filter(Boolean),
    ),
  ].slice(0, 250)
  if (t.start !== null)
    for (const alarm of c.getAllSubcomponents('valarm')) {
      const trigger = alarm.getFirstProperty('trigger')
      if (!trigger || trigger.getParameter('related') === 'END') continue
      const amount = trigger.getFirstValue()
      if (!(amount instanceof ICAL.Duration)) continue
      const minutes = -amount.toSeconds() / 60
      if (!Number.isInteger(minutes) || minutes < 0 || minutes > 10069920) continue
      t.reminder = true
      t.remindBefore = minutes || 0
      break
    }
}
function event(c: Component, uid: string, base?: { task: Task; day: Day }) {
  const from = c.getFirstProperty('dtstart')
  const due = c.getFirstProperty('due')
  const first = from || due
  const start = first
    ? point(first)
    : base
      ? { date: base.day, start: base.task.start, zone: base.task.timeZone }
      : null
  if (!start && c.name !== 'vtodo') throw Error('missing date')
  const t = newTask(
    'pending',
    start?.date ?? null,
    start?.start ?? null,
    val(c, 'summary').trim().slice(0, 500) || base?.task.title || 'Untitled',
    1,
    c.name === 'vevent' ? 'event' : 'task',
  )
  t.uid = uid
  if (start?.zone) t.timeZone = start.zone
  metadata(c, t, base?.task)
  const end = c.getFirstProperty('dtend') || (from && due)
  const dur = c.getFirstPropertyValue('duration')
  const length =
    end && start
      ? elapsed(start, point(end))
      : dur instanceof ICAL.Duration
        ? Math.round(dur.toSeconds() / 60)
        : val(c, 'x-mellorin-point') === 'TRUE'
          ? 0
          : base
            ? base.task.duration
            : !start
              ? 60
              : start.start === null
                ? 1440
                : 0
  if (!Number.isInteger(length) || length < 0 || length > 366 * 1440) throw Error('invalid duration')
  t.duration = length || (t.start === null ? 1440 : 0)
  t.rule = localRule(val(c, 'rrule'), t.timeZone, t.start)
  if (t.rule && !t.date) throw Error('repeat without date')
  if (t.rule && t.date) {
    parseRule(t.date, t.rule)
    const points = (name: string) =>
      c
        .getAllProperties(name)
        .flatMap((p) => p.getValues().map((v) => inSeries(point(p, v), t.timeZone)))
    for (const { date } of points('exdate')) t.skip[date] = null
    const extra = new Set<Day>()
    for (const { date, start } of points('rdate')) {
      extra.add(date)
      if (start !== null && start !== t.start && t.skip[date] !== null)
        t.skip[date] = t.timeZone ? inDeviceTime(date, start, t.timeZone) : { date, start }
    }
    if (extra.size) t.extra = [...extra]
  }
  return t
}

function exception(c: Component, t: Task) {
  const source = c.getFirstProperty('recurrence-id')!
  const day = inSeries(point(source), t.timeZone).date
  if (val(c, 'status').toUpperCase() === 'CANCELLED') {
    t.skip[day] = null
    return
  }
  const next = event(c, t.uid!, { task: t, day })
  const patch: Partial<Fields> = {}
  // Metadata-only exceptions inherit future zone transitions. Explicit moved
  // instances use the model's device-local override representation.
  if (next.date) {
    const value = inSeries({ date: next.date, start: next.start, zone: next.timeZone }, t.timeZone)
    if (value.date !== day || value.start !== t.start) {
      const zone = next.timeZone || t.timeZone
      if (zone && next.start !== null) Object.assign(patch, inDeviceTime(next.date, next.start, zone))
      else Object.assign(patch, { date: next.date, start: next.start })
    }
  }
  const own = c.hasProperty('x-mellorin-kind')
  if (next.title !== t.title) patch.title = next.title
  if (next.meetingUrl !== undefined) patch.meetingUrl = next.meetingUrl
  if (own && next.color !== t.color) patch.color = next.color || ''
  if (next.duration !== t.duration) patch.duration = next.duration
  if (
    next.notes !== t.notes &&
    (next.notes || own || c.hasProperty('description') || c.hasProperty('location'))
  )
    patch.notes = next.notes
  if (own && next.kind !== t.kind) patch.kind = next.kind
  if (own || c.hasProperty('status')) {
    if (next.done !== t.done) patch.done = next.done
    if (!!next.abandoned !== !!t.abandoned) patch.abandoned = !!next.abandoned
    if (next.completedOn) patch.completedOn = next.completedOn
  }
  if ((own || c.hasProperty('priority')) && next.priority !== t.priority) patch.priority = next.priority
  if ((own || c.hasProperty('categories')) && JSON.stringify(next.tags) !== JSON.stringify(t.tags))
    patch.tags = next.tags
  if ((own || next.reminder) && (next.reminder !== t.reminder || next.remindBefore !== t.remindBefore)) {
    patch.reminder = next.reminder
    patch.remindBefore = next.remindBefore ?? 0
  }
  t.skip[day] = patch
}
export function readSource(text: string, name: string): Preview {
  if (text.length > 12 * 1024 * 1024) throw Error('too large')
  text = text.replace(/^\uFEFF/, '')
  const items: Task[] = []
  const issues: ImportIssue[] = []
  if (/^\s*BEGIN:VCALENDAR/i.test(text)) {
    const calendar = new ICAL.Component(ICAL.parse(text.trim()))
    function skip(c: Component, reason: ImportIssue['reason']) {
      issues.push({ reason, title: val(c, 'summary').trim().slice(0, 500) })
    }
    const events = calendar
      .getAllSubcomponents()
      .filter((c) => c.name === 'vevent' || c.name === 'vtodo')
    const byId = new Map<string, Task>()
    const overrides: Component[] = []
    for (const c of events) {
      if (c.hasProperty('recurrence-id')) {
        overrides.push(c)
        continue
      }
      if (val(c, 'status').toUpperCase() === 'CANCELLED') {
        skip(c, 'cancelled')
        continue
      }
      try {
        const uid =
          val(c, 'uid') || [c.name, val(c, 'summary'), val(c, 'dtstart'), val(c, 'due')].join(':')
        if (!byId.has(uid)) byId.set(uid, event(c, uid))
        else skip(c, 'duplicate')
      } catch {
        skip(c, 'invalid')
      }
    }
    for (const c of overrides) {
      try {
        const t = byId.get(val(c, 'uid'))
        if (!t?.rule) {
          skip(c, val(c, 'status').toUpperCase() === 'CANCELLED' ? 'cancelled' : 'invalid')
          continue
        }
        exception(c, t)
      } catch {
        skip(c, 'invalid')
      }
    }
    items.push(...byId.values())
    return {
      kind: 'ics',
      name: (
        val(calendar, 'x-wr-calname').trim() ||
        name.replace(/\.ics$/i, '').trim() ||
        'Calendar'
      ).slice(0, 120),
      items,
      skipped: issues.length,
      issues,
    }
  }
  let fenced = false
  const counts = new Map<string, number>()
  const lines = new Map<string, number>()
  const seen = new Set<string>()
  const duplicateLines = new Set<string>()
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced
      continue
    }
    const m = /^\s*(?:[-*+]|\d+\.)\s+\[([ xX])\]\s+(.+)$/.exec(line)
    if (fenced || !m) continue
    const raw = m[2].trim()
    const due = /(?:📅\s*|@due\()(\d{4}-\d\d-\d\d)\)?/.exec(raw)
    const title = raw
      .replace(due?.[0] ?? '', '')
      .trim()
      .slice(0, 500)
    const n = (counts.get(title) || 0) + 1
    counts.set(title, n)
    if (!title || (due && !validDay(due[1]))) {
      issues.push({ reason: title ? 'date' : 'invalid', line: index + 1, title: raw.slice(0, 500) })
      continue
    }
    const t = newTask('pending', due?.[1] ?? null, null, title)
    t.done = m[1].toLowerCase() === 'x'
    const key = JSON.stringify([title, t.date, t.done])
    if (seen.has(key)) duplicateLines.add(t.id)
    seen.add(key)
    lines.set(t.id, index + 1)
    t.uid = title + '#' + n
    items.push(t)
  }
  return {
    kind: 'md',
    name:
      name
        .replace(/\.(md|txt)$/i, '')
        .trim()
        .slice(0, 120) || 'Checklist',
    items,
    skipped: issues.length,
    issues,
    lines,
    duplicateLines,
  }
}
export type ImportPreview = ReturnType<typeof readSource>
export function importSource(s: Snapshot, p: Preview, existing?: Source, destination?: string) {
  const chosen = destination && s.lists.find((row) => row.id === destination && !row.archived)
  if (destination && !chosen) throw Error('missing list')
  // A calendar UID spans copies of the same feed under different filenames.
  // Markdown lacks that identity, so equal titles in different lists stay separate.
  const sourceById = new Map(s.sources.map((v) => [v.id, v]))
  const found = existing || s.sources.find((x) => x.title === p.name && x.kind === p.kind)
  const known = new Set<string>()
  const local = new Set<string>()
  const owners = new Map<string, Source>()
  for (const t of s.tasks) {
    local.add(t.id)
    if (p.kind === 'ics') known.add(t.id + '@mellorin.local')
    if (!t.uid) continue
    const owner = t.source ? sourceById.get(t.source) : undefined
    if (p.kind === 'ics' ? !owner || owner.kind === 'ics' : found && owner?.id === found.id) {
      known.add(t.uid)
      if (owner) owners.set(t.uid, owner)
    }
  }
  const matches = new Set<Source>()
  const extra: Task[] = []
  const already: Task[] = []
  for (const item of p.items) {
    const uid = item.uid
    if (uid && known.has(uid)) {
      already.push(item)
      const match = owners.get(uid)
      if (match) matches.add(match)
      continue
    }
    if (uid) known.add(uid)
    extra.push(item)
  }
  const count = extra.length
  if (!count)
    return { data: s, added: 0, existing: p.items.length, already, extra, defaultList: found?.list }
  const target = found || (matches.size === 1 ? [...matches][0] : undefined)
  const list: List = {
    id: target?.list || destination || id(),
    title: p.name || 'Import',
    order: s.lists.length,
    role: 'regular',
    mark: MARKS[s.lists.length % MARKS.length],
  }
  const source: Source = {
    id: target?.id || id(),
    list: list.id,
    title: target?.title || list.title,
    updated: Date.now(),
    kind: p.kind,
  }
  const tasks = extra.map((t) => ({
    ...t,
    id: local.has(t.id) ? id() : t.id,
    source: source.id,
    list: destination || list.id,
  }))
  return {
    data: {
      ...s,
      tasks: [...s.tasks, ...tasks],
      lists: target || chosen ? s.lists : [...s.lists, list],
      sources: [...s.sources.filter((x) => x.id !== source.id), source],
    },
    added: count,
    existing: p.items.length - count,
    extra,
    already,
    defaultList: target?.list,
  }
}

const clean = (s: string) =>
  s
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/[,;]/g, '\\$&')
const stamp = (d: Day, n: number | null, utc = false) =>
  d.replaceAll('-', '') + (n == null ? '' : 'T' + clock(n).replace(':', '') + '00' + (utc ? 'Z' : ''))
function textLine(name: string, date: Day, n: number | null, zone?: string) {
  const tz = zone && zone !== 'UTC' && /^[a-zA-Z0-9_+/-]+$/.test(zone) ? ';TZID=' + zone : ''
  return name + (n == null ? ';VALUE=DATE' : tz) + ':' + stamp(date, n, zone === 'UTC')
}
function fold(s: string) {
  const enc = new TextEncoder()
  let line = '',
    result = '',
    bytes = 0
  for (const ch of s) {
    const n = enc.encode(ch).length
    if (bytes + n > 75) {
      result += line + '\r\n'
      line = ' '
      bytes = 1
    }
    bytes += n
    line += ch
  }
  return result + line
}
function ruleForExport(t: Task) {
  const local = localRule(t.rule, t.timeZone, t.start)
  const limit = local
    .match(/(?:^|;)UNTIL=(\d{4})(\d\d)(\d\d)(?=;|$)/)
    ?.slice(1)
    .join('-')
  const until = t.until && (!limit || t.until < limit) ? t.until : limit
  if (!until) return local
  // Splitting a counted series adds a separate cutoff. Never extend the
  // original count if the branch already ended before that cutoff.
  const counted = local.match(/(?:^|;)COUNT=(\d+)(?:;|$)/)
  if (
    counted &&
    t.date &&
    parseRule(t.date, local).between(new Date(t.date), new Date(until), true).length >=
      Number(counted[1])
  )
    return local
  const stop =
    t.start !== null && t.timeZone
      ? wallAt(instant({ date: until, start: t.start, zone: t.timeZone }), 'UTC')
      : { date: until, start: t.start }
  const parts = local.split(';').filter((p) => !p.startsWith('COUNT=') && !p.startsWith('UNTIL='))
  return [...parts, 'UNTIL=' + stamp(stop.date, stop.start, !!t.timeZone)].join(';')
}
function endLine(date: Day, start: number | null, duration: number, zone?: string) {
  if (start === null)
    return textLine('DTEND', sumDays(date, Math.max(1, Math.ceil(duration / 1440))), null)
  if (zone) {
    const ms = instant({ date, start, zone }) + duration * 60000
    const end = wallAt(ms, zone)
    // An ambiguous local end during the autumn clock change is exported as UTC.
    if (instant({ ...end, zone }) !== ms) {
      const utc = wallAt(ms, 'UTC')
      return textLine('DTEND', utc.date, utc.start, 'UTC')
    }
    return textLine('DTEND', end.date, end.start, zone)
  }
  const finish = start + duration
  return textLine('DTEND', sumDays(date, Math.floor(finish / 1440)), finish % 1440)
}
export function exportIcs(s: Snapshot) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Mellorin//Calendar//EN',
    'CALSCALE:GREGORIAN',
  ]
  const now = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z'
  const sourceById = new Map(s.sources.map((v) => [v.id, v.kind]))
  const emitted = new Set<string>()
  function block(t: Task, uid: string, part?: { day: Day; fields: Partial<Fields> }) {
    const row = { ...t, ...part?.fields }
    const type = row.date ? 'VEVENT' : 'VTODO'
    lines.push(
      'BEGIN:' + type,
      'UID:' + clean(uid),
      'DTSTAMP:' + now,
      'SUMMARY:' + clean(row.title),
      'X-MELLORIN-KIND:' + row.kind.toUpperCase(),
    )
    if (row.color) lines.push('X-MELLORIN-COLOR:' + row.color)
    // An absent property on a recurrence inherits the series. VALUE=TEXT
    // lets the iCalendar parser unescape punctuation in this extension.
    const room = part ? part.fields.meetingUrl : t.meetingUrl
    if (room !== undefined) lines.push(meetingProperty.toUpperCase() + ';VALUE=TEXT:' + clean(room))
    if (row.notes) lines.push('DESCRIPTION:' + clean(row.notes))
    if (row.tags.length) lines.push('CATEGORIES:' + row.tags.map(clean).join(','))
    if (row.priority) lines.push('PRIORITY:' + [0, 9, 5, 1][row.priority])
    if (row.done) lines.push(row.date ? 'X-MELLORIN-STATUS:COMPLETED' : 'STATUS:COMPLETED')
    else if (row.abandoned) lines.push('X-MELLORIN-STATUS:ABANDONED')
    if (!part && t.rule && t.abandoned && t.abandonedOn)
      lines.push('X-MELLORIN-ABANDONED-ON:' + t.abandonedOn)
    if (row.completedOn) lines.push('X-MELLORIN-COMPLETED-ON:' + row.completedOn)
    if (row.completedUndated) lines.push('X-MELLORIN-COMPLETED-UNDATED:TRUE')
    if (row.repeatFrom === 'completion') lines.push('X-MELLORIN-REPEAT-FROM:COMPLETION')
    if (part) lines.push(textLine('RECURRENCE-ID', part.day, t.start, t.timeZone))
    if (row.date) {
      const zone = t.timeZone
      const start =
        part && part.fields.start != null && zone
          ? deviceToZone(row.date, part.fields.start, zone)
          : { date: row.date, start: row.start }
      lines.push(textLine('DTSTART', start.date, start.start, zone))
      if (row.duration || start.start === null)
        lines.push(endLine(start.date, start.start, row.duration, zone))
      else if (part)
        // A detached occurrence can have a different length from its master.
        lines.push('X-MELLORIN-POINT:TRUE')
      if (!part && t.rule) {
        lines.push('RRULE:' + ruleForExport(t))
        for (const [d, p] of Object.entries(t.skip))
          if (!p) lines.push(textLine('EXDATE', d, t.start, t.timeZone))
        for (const d of t.extra ?? [])
          if (!t.until || d <= t.until) lines.push(textLine('RDATE', d, t.start, t.timeZone))
      }
      if (row.start !== null && row.reminder)
        lines.push(
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          'DESCRIPTION:' + clean(row.title),
          'TRIGGER:' + (row.remindBefore ? '-PT' + row.remindBefore + 'M' : 'PT0S'),
          'END:VALARM',
        )
    }
    lines.push('END:' + type)
  }
  for (const t of s.tasks) {
    const candidate = t.uid && (!t.source || sourceById.get(t.source) === 'ics') ? t.uid : undefined
    const uid = candidate && !emitted.has(candidate) ? candidate : t.id + '@mellorin.local'
    emitted.add(uid)
    block(t, uid)
    for (const [day, p] of Object.entries(t.skip))
      if (p && (!t.until || day <= t.until)) block(t, uid, { day, fields: { date: day, ...p } })
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
export async function exportFile(kind: 'ics' | 'json', s: Snapshot) {
  const text = kind === 'ics' ? exportIcs(s) : backup(s)
  return download(kind, text)
}
export async function feed(url: string) {
  if (!native) throw Error('native-only')
  const text = await invoke<string>('read_feed', { value: url })
  return readSource(text, new URL(url).hostname)
}
