import {
  type Day,
  type Task,
  type Fields,
  type Prefs,
  type Check,
  type Occurrence,
  type List,
  type Snapshot,
  validDay,
  sumDays,
  distance,
  newTask,
  newTaskMinutes,
  newReminder,
  nextHour,
  today,
  occurrence,
  id,
  duration,
} from './model'

import { sameRecord } from './storage'

export const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']
export const presets = [
  '',
  'FREQ=DAILY',
  'FREQ=WEEKLY',
  'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
  'FREQ=MONTHLY',
  'FREQ=YEARLY',
]
export const reminderSteps = [0, 5, 10, 15, 30, 60, 1440]
export const units = [1, 60, 1440, 10080]
export const maxDuration = 366 * 1440

export function repeated(rule: string) {
  const values = new Map(rule.split(';').map((part) => part.split('=') as [string, string]))
  const freq = values.get('FREQ') || ''
  const days = values.get('BYDAY')?.split(',') || []
  const stop = values.get('UNTIL')?.match(/^(\d{4})(\d\d)(\d\d)$/)
  const until = stop ? stop.slice(1).join('-') : ''
  const every = Number(values.get('INTERVAL') || 1)
  const weekdays = days.join(',') === 'MO,TU,WE,TH,FR'
  const editable =
    !!freq &&
    ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq) &&
    [...values.keys()].every((k) => ['FREQ', 'INTERVAL', 'BYDAY', 'UNTIL'].includes(k)) &&
    (!values.has('UNTIL') || validDay(until)) &&
    (!days.length || (freq === 'WEEKLY' && days.every((d) => WEEKDAYS.includes(d))))
  const choice = !rule ? '' : !editable ? 'source' : weekdays ? presets[3] : 'FREQ=' + freq
  return { freq, days, every, until, editable, choice }
}
export function changeRule(rule: string, part: 'INTERVAL' | 'UNTIL' | 'BYDAY', value: string) {
  const base = rule.split(';').filter((p) => !p.startsWith(part + '='))
  if (value && !(part === 'INTERVAL' && value === '1')) base.push(part + '=' + value)
  return base.join(';')
}
// Keep the end and interval when changing only the frequency. Existing
// imported rules are opaque, including their property order and exceptions.
export function repeatPreset(rule: string, preset: string) {
  const { choice, editable } = repeated(rule)
  if (preset === choice || !presets.includes(preset)) return rule
  if (!preset || !editable) return preset
  return [preset, ...rule.split(';').filter((part) => /^(INTERVAL|UNTIL)=/.test(part))].join(';')
}
export function toggleWeekday(rule: string, day: string) {
  const { days } = repeated(rule)
  const wanted = new Set(days)
  if (wanted.has(day)) wanted.delete(day)
  else wanted.add(day)
  return changeRule(rule, 'BYDAY', WEEKDAYS.filter((code) => wanted.has(code)).join(','))
}

export function asReminder(minutes: number) {
  const size = minutes > 0 ? [...units].reverse().find((unit) => minutes % unit === 0) || 1 : 1
  return { amount: minutes / size, size }
}
export function reminderOffset(amount: number, unit: number) {
  if (!Number.isInteger(amount) || amount < 1 || amount > 999 || !units.includes(unit)) return null
  return amount * unit
}
export function parseTags(source: string) {
  const seen = new Set<string>()
  return source
    .split(',')
    .map((s) => s.trim().replace(/^#+/, '').trim())
    .filter((tag) => {
      const key = tag.toLocaleLowerCase()
      if (!tag || seen.has(key)) return false
      seen.add(key)
      return true
    })
}
export function reordered(checks: Check[], i: number, offset: number) {
  const j = i + offset
  if (j < 0 || j >= checks.length || !checks[i]) return checks
  const next = checks.slice()
  next.splice(j, 0, next.splice(i, 1)[0])
  return next
}
export function withChecklist(fields: Fields, step: string, tags: string): Fields {
  const title = step.trim()
  const checks = fields.checks.map((item) => ({ ...item, title: item.title.trim() }))
  if (title) checks.push({ id: id(), title, done: false })
  return { ...fields, title: fields.title.trim(), tags: parseTags(tags), checks }
}

export function cleanFields(fields: Fields): Fields {
  const out = { ...fields }
  if ('meetingUrl' in out) out.meetingUrl = out.meetingUrl?.trim() || undefined
  if (out.kind !== 'task') {
    out.done = false
    out.abandoned = undefined
    out.completedOn = undefined
    out.completedUndated = undefined
    out.parent = undefined
  }
  if (out.kind === 'note') {
    out.priority = 0
    out.checks = []
    out.reminder = false
  }
  if (!out.date) out.reminder = false
  if (!out.reminder) out.remindBefore = undefined
  if (!out.date) out.start = null
  return out
}
export function asFields(o: Occurrence) {
  const { id: _, key, original, recurring, showRepeatIcon, source, ...fields } = o
  return fields
}
export function emptyContent(f: Fields) {
  return (
    !f.title.trim() &&
    !f.notes.trim() &&
    !f.meetingUrl?.trim() &&
    !f.tags.length &&
    !f.checks.length &&
    !f.priority &&
    !f.color
  )
}
export function copyChecks(checks: Check[]): Check[] {
  return checks.map((c) => ({ id: id(), title: c.title, done: false }))
}
export function createTemplate(name: string, fields: Fields): Task {
  const source = cleanFields(fields)
  return {
    ...newTask(source.list),
    templateName: name.trim(),
    color: source.color,
    meetingUrl: source.meetingUrl,
    title: source.title.trim(),
    kind: source.kind,
    priority: source.priority,
    tags: [...source.tags],
    checks: copyChecks(source.checks),
    notes: source.notes,
  }
}
export function applyTemplate(fields: Fields, template: Task): Fields {
  return {
    ...fields,
    title: template.title,
    color: template.color || fields.color,
    meetingUrl: template.meetingUrl,
    notes: template.notes,
    priority: template.priority,
    kind: template.kind,
    tags: [...template.tags],
    checks: copyChecks(template.checks),
  }
}
export function timedFields(fields: Fields, prefs: Partial<Prefs>, template?: Task) {
  // Content-only templates and undated tasks store newTask's placeholder of 60 minutes.
  const saved =
    template && (template.start != null || template.duration !== 60) ? template.duration : undefined
  const minutes =
    fields.duration > 0 && fields.duration !== 60 && fields.duration < 1440
      ? fields.duration
      : newTaskMinutes(prefs)
  return {
    date: fields.date || today(),
    start: fields.start ?? nextHour(),
    duration: saved ?? minutes,
    ...(fields.kind !== 'note' && !fields.reminder ? newReminder(prefs) : {}),
  }
}
export function duplicateTask(fields: Fields): Task {
  const source = cleanFields(fields)
  return {
    ...newTask(source.list),
    ...source,
    done: false,
    completedOn: undefined,
    abandoned: undefined,
    rank: undefined,
    completedUndated: undefined,
    checks: copyChecks(source.checks),
  }
}
export function childTasks(task: Task, titles: string[]): Task[] {
  if (task.kind !== 'task') return []
  const created = Date.now()
  return titles
    .map((title) => title.trim())
    .filter(Boolean)
    .map((title, i) => ({
      ...newTask(task.list, null, null, title, task.layer),
      section: task.section,
      parent: task.id,
      created: created + i,
    }))
}
export function validLocation(fields: Fields, data: Snapshot, original?: Occurrence) {
  const list = data.lists.find((l) => l.id === fields.list)
  if (!list || (list.archived && original?.list !== list.id)) return false
  if (fields.section && !list.sections?.some((s) => s.id === fields.section)) return false
  if (
    fields.parent &&
    !data.tasks.some((t) => t.id === fields.parent && t.list === list.id && t.kind === 'task')
  )
    return false
  return true
}
export function listLabel(list: List) {
  return list.folder ? list.folder + ' / ' + list.title : list.title
}
export function changedTask(task: Task, data: Snapshot) {
  const current = data.tasks.find((t) => t.id === task.id)
  return !current || !sameRecord(current, task)
}
export function daySpan(fields: Fields) {
  if (fields.start === null) return Math.max(0, Math.ceil(fields.duration / 1440) - 1)
  return Math.floor((fields.start + fields.duration) / 1440)
}
export function endDate(f: Fields) {
  return f.date ? sumDays(f.date, daySpan(f)) : null
}
// For a timed task a 00:00 end is exclusive. An all-day date range is inclusive.
export function spanDuration(f: Fields, last: Day, ending?: number) {
  if (!f.date || !validDay(last)) return null
  const days = distance(f.date, last)
  if (days < 0) return null
  const result =
    f.start === null
      ? (days + 1) * 1440
      : days * 1440 + (ending ?? (f.start + f.duration) % 1440) - f.start
  return result > 0 && result <= maxDuration ? result : null
}
export function editedEnd(f: Fields, minutes: number) {
  if (f.start === null || !f.date) return f.duration
  const last = endDate(f)!
  // Handle an ordinary overnight task like a clock, keep an explicit long range intact.
  return f.duration > 1440 ? (spanDuration(f, last, minutes) ?? f.duration) : duration(f.start, minutes)
}
export function initialFields(task: Task, instance?: Occurrence) {
  return asFields(instance || occurrence(task))
}
