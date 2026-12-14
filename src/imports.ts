import ICAL from 'ical.js'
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
  sumDays,
  inDeviceTime,
} from './model'
import { native } from './storage'

const key = z
  .string()
  .min(1)
  .max(128)
  .refine((k) => !['__proto__', 'constructor', 'prototype'].includes(k) && !/[\r\n\u0000]/.test(k))
const date = z.string().refine(validDay)
const time = z.number().int().min(0).max(1439)
const layer = z.union([z.literal(1), z.literal(2), z.literal(3)])
const fields = z.object({
  title: z.string().min(1).max(500),
  date: date.nullable(),
  start: time.nullable(),
  duration: z
    .number()
    .int()
    .min(1)
    .max(1440 * 366),
  list: key,
  layer,
  done: z.boolean(),
  priority: z.number().int().min(0).max(3),
  notes: z.string().max(100000),
  kind: z.enum(['task', 'event']),
  checks: z.array(z.object({ id: key, title: z.string(), done: z.boolean() })).max(500),
  tags: z.array(z.string()).max(250),
  reminder: z.boolean(),
})
const taskSchema = fields.extend({
  id: key,
  rule: z.string(),
  skip: z.record(date, fields.partial().nullable()),
  source: key.optional(),
  uid: z.string().optional(),
  created: z.number(),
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
        mark: z.enum(MARKS),
        role: z.enum(['regular', 'sport', 'english', 'college', 'routine']),
        hidden: z.boolean().optional(),
        archived: z.boolean().optional(),
      }),
    )
    .min(1),
  tasks: z.array(taskSchema).max(50000),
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
      replaces: z.string().optional(),
      hidden: z.boolean().optional(),
      mark: z.enum(MARKS).optional(),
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
      z.object({
        id: z.literal('ui'),
        language: z.enum(['en', 'ru']),
        mode: z.enum(['day', 'multi', 'month', 'week']),
        count: z.number().int().min(1).max(14),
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
        drawer: z.boolean(),
        showDone: z.boolean(),
      }),
    )
    .length(1),
})
export function restore(text: string): Snapshot {
  const { version, data } = JSON.parse(text)
  if (version !== 1) throw Error('version')
  const s = schema.parse(data)
  if (!s.lists.some((l) => !l.archived)) throw Error('missing list')
  for (const rows of Object.values(s))
    if (new Set(rows.map((r) => r.id)).size !== rows.length) throw Error('duplicate key')
  const known = new Set(s.lists.map((l) => l.id))
  const sources = new Set(s.sources.map((x) => x.id))
  for (const item of [...s.tasks, ...s.blocks, ...s.sources])
    if (!known.has(item.list)) throw Error('unknown list')
  for (const b of s.blocks) if (b.end <= b.start) throw Error('invalid block')
  for (const t of s.tasks) {
    if (t.rule && !t.date) throw Error('repeat without date')
    if (!t.date && t.start !== null) throw Error('time without date')
    if (t.source && !sources.has(t.source)) throw Error('unknown source')
    if (new Set(t.checks.map((c) => c.id)).size !== t.checks.length)
      throw Error('duplicate checklist key')
    if (t.rule && t.date) parseRule(t.date, t.rule)
    if (t.timeZone) new Intl.DateTimeFormat('en', { timeZone: t.timeZone })
    for (const p of Object.values(t.skip)) if (p?.list && !known.has(p.list)) throw Error('unknown list')
  }
  return s
}
export const backup = (data: Snapshot) =>
  JSON.stringify(
    { version: 1, data: { ...data, sources: data.sources.map(({ url, ...s }) => s) } },
    null,
    2,
  )

type Component = InstanceType<typeof ICAL.Component>
type Time = InstanceType<typeof ICAL.Time>
type Preview = { kind: Source['kind']; name: string; items: Task[]; skipped: number }
function readDate(t: Time): Day {
  const day = t.year + '-' + pad(t.month) + '-' + pad(t.day)
  if (!validDay(day)) throw Error('invalid date')
  return day
}
const val = (c: Component, key: string) => String(c.getFirstPropertyValue(key) ?? '')
function event(c: Component, uid: string) {
  const first = c.getFirstProperty('dtstart') || c.getFirstProperty('due')
  const start = first?.getFirstValue() as Time | undefined
  if (!start && c.name !== 'vtodo') throw Error('missing date')
  const date = start ? readDate(start) : null
  const minutes = start && !start.isDate ? start.hour * 60 + start.minute : null
  if (minutes !== null && (!Number.isInteger(minutes) || minutes < 0 || minutes >= 1440))
    throw Error('invalid time')
  const t = newTask(
    'pending',
    date,
    minutes,
    val(c, 'summary').trim().slice(0, 500) || 'Untitled',
    1,
    c.name === 'vevent' ? 'event' : 'task',
  )
  t.uid = uid
  const tz = first?.getParameter('tzid')
  if (start && minutes !== null && date) {
    t.timeZone = typeof tz === 'string' ? tz : start.toString().endsWith('Z') ? 'UTC' : undefined
    if (t.timeZone) inDeviceTime(date, minutes, t.timeZone)
  }
  t.notes = [val(c, 'location'), val(c, 'description')].filter(Boolean).join('\n').slice(0, 100000)
  t.done = val(c, 'status') === 'COMPLETED'
  const end = c.getFirstPropertyValue('dtend') as Time | null
  const dur = c.getFirstPropertyValue('duration') as InstanceType<typeof ICAL.Duration> | null
  const length =
    end && date
      ? distance(date, readDate(end)) * 1440 + end.hour * 60 + end.minute - (minutes ?? 0)
      : dur
        ? Math.round(dur.toSeconds() / 60)
        : minutes === null
          ? 1440
          : 60
  if (length < 0 || length > 366 * 1440) throw Error('invalid duration')
  t.duration = length || 15
  t.rule = val(c, 'rrule')
  if (t.rule && !date) throw Error('repeat without date')
  if (t.rule && date) {
    parseRule(date, t.rule)
    for (const ex of c.getAllProperties('exdate'))
      for (const d of ex.getValues()) t.skip[readDate(d)] = null
    t.extra = c.getAllProperties('rdate').flatMap((p) => p.getValues().map((d) => readDate(d)))
  }
  return t
}
export function readSource(text: string, name: string): Preview {
  if (text.length > 12 * 1024 * 1024) throw Error('too large')
  text = text.replace(/^\uFEFF/, '').trim()
  const items: Task[] = []
  let skipped = 0
  if (/^BEGIN:VCALENDAR/i.test(text)) {
    const calendar = new ICAL.Component(ICAL.parse(text))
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
      if (val(c, 'status') === 'CANCELLED') {
        skipped++
        continue
      }
      const uid = val(c, 'uid') || [val(c, 'summary'), val(c, 'dtstart')].join(':')
      try {
        if (!byId.has(uid)) byId.set(uid, event(c, uid))
        else skipped++
      } catch {
        skipped++
      }
    }
    for (const c of overrides) {
      try {
        const t = byId.get(val(c, 'uid'))
        if (!t?.rule) {
          skipped++
          continue
        }
        const d = readDate(c.getFirstPropertyValue('recurrence-id') as Time)
        if (val(c, 'status') === 'CANCELLED') {
          t.skip[d] = null
          continue
        }
        const next = event(c, t.uid!)
        let { date, start } = next
        if (next.timeZone && date && start != null)
          ({ date, start } = inDeviceTime(date, start, next.timeZone))
        t.skip[d] = { date, start, duration: next.duration, title: next.title, notes: next.notes }
      } catch {
        skipped++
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
      skipped,
    }
  }
  let fenced = false
  const counts = new Map<string, number>()
  for (const line of text.split(/\r?\n/)) {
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
    if (!title) {
      skipped++
      continue
    }
    const t = newTask('pending', due && validDay(due[1]) ? due[1] : null, null, title)
    t.done = m[1].toLowerCase() === 'x'
    const n = (counts.get(title) || 0) + 1
    counts.set(title, n)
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
    skipped,
  }
}
export type ImportPreview = ReturnType<typeof readSource>
export function importSource(s: Snapshot, p: Preview, existing?: Source) {
  const found = existing || s.sources.find((x) => x.title === p.name && x.kind === p.kind)
  const list: List = {
    id: found?.list || id(),
    title: p.name || 'Import',
    role: 'regular',
    mark: MARKS[s.lists.length % MARKS.length],
  }
  const source: Source = {
    id: found?.id || id(),
    list: list.id,
    title: found?.title || list.title,
    updated: Date.now(),
    kind: p.kind,
  }
  // Import is additive. Re-reading a source must never undo a local schedule.
  const known = new Set(s.tasks.filter((t) => t.source === source.id).map((t) => t.uid))
  const extra = p.items
    .filter((t) => !known.has(t.uid))
    .map((t) => ({ ...t, source: source.id, list: list.id }))
  return {
    data: {
      ...s,
      tasks: [...s.tasks, ...extra],
      lists: found ? s.lists : [...s.lists, list],
      sources: [...s.sources.filter((x) => x.id !== source.id), source],
    },
    added: extra.length,
    existing: p.items.length - extra.length,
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
export function exportIcs(s: Snapshot) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Mellorin//Calendar//EN',
    'CALSCALE:GREGORIAN',
  ]
  const now = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z'
  function block(t: Task, part?: { day: Day; fields: Partial<Fields> }) {
    const row = { ...t, ...part?.fields }
    const type = row.date ? 'VEVENT' : 'VTODO'
    const zone = part && part.fields.start !== undefined ? undefined : t.timeZone
    lines.push(
      'BEGIN:' + type,
      'UID:' + clean(t.id) + '@mellorin.local',
      'DTSTAMP:' + now,
      'SUMMARY:' + clean(row.title),
    )
    if (row.notes) lines.push('DESCRIPTION:' + clean(row.notes))
    if (part) lines.push(textLine('RECURRENCE-ID', part.day, t.start, t.timeZone))
    if (row.date) {
      const end = (row.start ?? 0) + (row.start === null ? Math.max(1440, row.duration) : row.duration)
      lines.push(
        textLine('DTSTART', row.date, row.start, zone),
        textLine(
          'DTEND',
          sumDays(row.date, Math.floor(end / 1440)),
          row.start === null ? null : end % 1440,
          zone,
        ),
      )
      if (!part && t.rule) {
        const rule = t.until
          ? t.rule
              .split(';')
              .filter((p) => !p.startsWith('COUNT=') && !p.startsWith('UNTIL='))
              .concat('UNTIL=' + stamp(t.until, t.start, t.timeZone === 'UTC'))
              .join(';')
          : t.rule
        lines.push('RRULE:' + rule)
        for (const [d, p] of Object.entries(t.skip))
          if (!p) lines.push(textLine('EXDATE', d, t.start, t.timeZone))
        for (const d of t.extra ?? []) lines.push(textLine('RDATE', d, t.start, t.timeZone))
      }
    } else if (row.done) lines.push('STATUS:COMPLETED')
    lines.push('END:' + type)
  }
  for (const t of s.tasks) {
    block(t)
    for (const [day, p] of Object.entries(t.skip)) if (p) block(t, { day, fields: { date: day, ...p } })
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
export async function exportFile(kind: 'ics' | 'json', s: Snapshot) {
  const text = kind === 'ics' ? exportIcs(s) : backup(s)
  if (native) return invoke<boolean>('export_file', { kind, text })
  const url = URL.createObjectURL(
    new Blob([text], { type: kind === 'ics' ? 'text/calendar' : 'application/json' }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = 'Mellorin.' + kind
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  return true
}
export async function feed(url: string) {
  if (!native) throw Error('native-only')
  const text = await invoke<string>('read_feed', { value: url })
  return readSource(text, new URL(url).hostname)
}
