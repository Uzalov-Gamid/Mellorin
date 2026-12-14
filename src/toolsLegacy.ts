import { legacyText, localId } from './toolsId'
import {
  type Snapshot,
  type Task,
  type List,
  type Block,
  type Day,
  MARKS,
  validDay,
  parseRule,
  sumDays,
  distance,
  keyFor,
  newTask,
} from './model'
import { readCountdowns, readSessions } from './deskLogic'
import { readJournal, mergeJournal } from './deskHistory'

// Only the selected JSON string is inspected. No paths, provider configuration,
// sync payloads, or original records cross the boundary into the new database.
export type LegacyPreview = {
  data: Snapshot
  added: number
  existing: number
  skipped: number
  lists: number
  listUpdates: { id: string; previousTitle: string; title: string; sections: string[] }[]
  blocks: number
  templates: number
  savedTags: string[]
  savedFolders: string[]
  countdowns: number
  sessions: number
  journal: number
  warnings: string[]
  pending: boolean
}

type Row = Record<string, unknown>
const object = (v: unknown): v is Row => typeof v === 'object' && !!v && !Array.isArray(v)
const map = (v: unknown): Row => (object(v) ? v : {})
const array = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const string = (v: unknown): string => (typeof v === 'string' ? v : '')
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v)
const identifier = (v: unknown): string => {
  const name = string(v).trim()
  return name.length <= 500 && !['__proto__', 'prototype', 'constructor'].includes(name) ? name : ''
}
const projected = (r: Row) =>
  !!(r.pending || r.seriesEditPending || r.pendingMoveKey || r.localStatus || r.conflict)
const legacyZone = 'Europe/Moscow'

// Obsidian stored each named template as a separate schema-1 file. Selecting
// several of them together is supported, but never mix in another file type.
type OldTemplate = {
  schema: 1
  id: string
  name: string
  content: {
    kind: 'TASK' | 'NOTE'
    title: string
    body: string
    priority: number
    tags: string[]
    items: string[]
  }
}
function isTemplate(value: unknown): value is OldTemplate {
  if (!object(value) || value.schema !== 1 || !identifier(value.id) || !string(value.name).trim())
    return false
  const c = map(value.content)
  const strings = (v: unknown) =>
    Array.isArray(v) && v.every((item) => typeof item === 'string' && item.trim())
  return (
    (c.kind === 'TASK' || c.kind === 'NOTE') &&
    !!string(c.title).trim() &&
    typeof c.body === 'string' &&
    integer(c.priority) &&
    [0, 1, 3, 5].includes(c.priority) &&
    strings(c.tags) &&
    strings(c.items)
  )
}

const zoneCache = new Map<string, Intl.DateTimeFormat>()
function formatter(zone: string) {
  let fmt = zoneCache.get(zone)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    zoneCache.set(zone, fmt)
  }
  return fmt
}
type Civil = { date: Day; minute: number; ms?: number }
function civil(value: unknown, zone: string): Civil | undefined {
  let ms: number
  if (typeof value === 'string') {
    // ISO dates in the old catalogue may be naive wall times or absolute instants.
    const m = /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/.exec(
      value,
    )
    if (!m || !validDay(m[1]) || +m[2] > 23 || +m[3] > 59 || +m[4] > 59) return
    if (!m[5]) return { date: m[1], minute: Number(m[2] || 0) * 60 + Number(m[3] || 0) }
    ms = Date.parse(value)
  } else if (integer(value)) ms = value
  else return
  if (!Number.isFinite(ms) || Math.abs(ms) > 8640000000000000) return
  const p = Object.fromEntries(
    formatter(zone)
      .formatToParts(ms)
      .map((v) => [v.type, v.value]),
  )
  const date = p.year + '-' + p.month + '-' + p.day
  if (validDay(date)) return { date, minute: +p.hour * 60 + +p.minute, ms }
}
function epoch(value: unknown, zone: string) {
  if (typeof value !== 'string' && !integer(value)) return
  const n = Number(value)
  if (String(value).trim() && Number.isSafeInteger(n)) return civil(n * 1000, zone)
}
function duration(start: Civil, end: Civil | undefined, allDay: boolean) {
  if (!end) return allDay ? 1440 : 0
  const delta = distance(start.date, end.date) * 1440
  if (allDay) return Math.max(delta, 1440)
  return start.ms !== undefined && end.ms !== undefined
    ? Math.round((end.ms - start.ms) / 60000)
    : delta + end.minute - start.minute
}

function recurrence(raw: string, date: Day, zone: string, start: number | null) {
  const fields = raw
    .toUpperCase()
    .replace(/^RRULE:/, '')
    .split(';')
  let until: Day | undefined
  const parts: string[] = []
  const seen = new Set<string>()
  if (raw.length > 530) return
  for (const field of fields) {
    const key = field.split('=')[0]
    if (seen.has(key)) return
    seen.add(key)
    const limit = /^UNTIL=(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/.exec(field)
    if (limit) {
      const day = limit.slice(1, 4).join('-')
      const wall = limit[4]
        ? civil(day + 'T' + limit.slice(4, 7).join(':') + limit[7], zone)
        : civil(day, zone)
      if (!wall) return
      until = limit[4] && start != null && start > wall.minute ? sumDays(wall.date, -1) : wall.date
      if (until < date) return
    } else {
      if (
        !/^(?:FREQ=(?:DAILY|WEEKLY|MONTHLY|YEARLY)|(?:COUNT|INTERVAL)=\d+|WKST=(?:SU|MO|TU|WE|TH|FR|SA)|BYDAY=(?:[+-]?[1-5]?(?:SU|MO|TU|WE|TH|FR|SA),)*[+-]?[1-5]?(?:SU|MO|TU|WE|TH|FR|SA)|(?:BYMONTHDAY|BYMONTH|BYSETPOS|BYYEARDAY|BYWEEKNO)=[+-]?\d{1,3}(?:,[+-]?\d{1,3})*)$/.test(
          field,
        )
      )
        return
      if (key.startsWith('BY') && key !== 'BYDAY') {
        const max = (
          { BYMONTHDAY: 31, BYMONTH: 12, BYSETPOS: 366, BYYEARDAY: 366, BYWEEKNO: 53 } as Record<
            string,
            number
          >
        )[key]
        if (
          field
            .slice(key.length + 1)
            .split(',')
            .some((n) => !+n || Math.abs(+n) > max || (key === 'BYMONTH' && +n < 1))
        )
          return
      }
      parts.push(field)
    }
  }
  const rule = parts.join(';')
  try {
    parseRule(date, rule)
  } catch {
    return
  }
  return { rule, until }
}
function beforeMinutes(value: unknown) {
  const m = /^TRIGGER:(-?)P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(string(value))
  if (!m || !m.slice(2).some(Boolean)) return
  const n =
    Number(m[2] || 0) * 1440 + Number(m[3] || 0) * 60 + Number(m[4] || 0) + Number(m[5] || 0) / 60
  if (integer(n) && n <= 10069920 && (m[1] || !n)) return n
}

// A history day is a view of one occurrence, never evidence of a future series.
function formats(raw: unknown) {
  const files = Array.isArray(raw) ? raw : [raw]
  const templates = files.length && files.every(isTemplate) ? files : []
  const root = templates.length ? ({} as Row) : map(raw)
  if (root.calendarSchema !== undefined && root.calendarSchema !== 1) return
  const model = root.calendarSchema === 1 && object(root.tasks)
  const week = object(root.tasks) && object(root.projects) && Array.isArray(root.days)
  const archive =
    root.schema === 1 && object(root.tasks) && object(root.day) && Array.isArray(root.day.entries)
  const completed = root.schema === 2 && object(root.periods)
  const queue = root.schema === 1 && Array.isArray(root.entries) && object(root.aliases)
  const extras =
    root.version === 1 &&
    typeof root.inbox === 'string' &&
    (Array.isArray(root.countdown) || Array.isArray(root.focusHistory))
  const frames =
    Array.isArray(raw) && !templates.length
      ? raw
      : (root['jery-calendar-blocks'] ?? root.calendarBlocks ?? root.blocks)
  const manual =
    Array.isArray(frames) &&
    frames.length > 0 &&
    frames.every(
      (r) => object(r) && typeof r.label === 'string' && 'start' in r && 'end' in r && 'date' in r,
    )
  if (!model && !week && !archive && !completed && !queue && !extras && !manual && !templates.length)
    return
  const calendar = model ? map(root.week) : root
  const days = (archive ? [root.day] : array(calendar.days)).filter(object)
  return { root, calendar, days, archive, completed, queue, frames: array(frames), model, templates }
}

type Frame = { row: Row; date: string }
function archiveRows(days: Row[]) {
  const events = new Map<string, Frame[]>()
  const zones: Row[] = []
  for (const day of days) {
    if (!validDay(day.date) || day.pending || day.forecast || day.historyPreview) continue
    for (const row of array(day.entries).filter(object)) {
      if (projected(row)) continue
      const id = identifier(row.id)
      if (!id) continue
      if (!events.has(id)) events.set(id, [])
      events.get(id)!.push({ date: day.date, row })
    }
    for (const z of array(day.zones).filter(object)) zones.push({ ...z, date: day.date })
  }
  return { events, zones }
}
function records(source: NonNullable<ReturnType<typeof formats>>) {
  const { root, completed, model, queue, archive, calendar } = source
  if (completed)
    return Object.values(map(root.periods)).flatMap((group) =>
      array(group).map((item) => ['', map(item)] as const),
    )
  if (!model && !archive && (queue || !Array.isArray(calendar.days))) return []
  return Object.entries(map(root.tasks)).map(([key, v]) => [key, map(v)] as const)
}
function unresolved(root: Row, queue: boolean) {
  const journal = queue ? root : map(root.calendarOutbox ?? root.outbox)
  const entries = Array.isArray(root.outbox) ? root.outbox : array(journal.entries)
  const aliases = map(journal.aliases)
  const ids = new Set<string>()
  for (const item of entries.filter(object)) {
    const req = map(item.req)
    for (const value of [item.remoteId, req.id, aliases[string(req.id)]])
      if (identifier(value)) ids.add(identifier(value))
  }
  return { ids, entries, blocks: array(journal.blocks) }
}

function unlinkInvalidParents(incoming: Task[], all: Map<string, Task>) {
  let broken = false
  const seen = new Set<string>()
  const incomingSet = new Set(incoming.map((t) => t.id))
  // A stale local row may have moved lists, or a legacy relationship may cycle.
  // Cut only incoming links. Existing trees always retain their exact state.
  for (const row of incoming) {
    if (seen.has(row.id)) continue
    const path = new Set<string>()
    let current: Task | undefined = row
    while (current?.parent && !seen.has(current.id)) {
      path.add(current.id)
      const parent: Task | undefined = all.get(current.parent)
      if (!parent || parent.kind !== 'task' || parent.list !== current.list || path.has(parent.id)) {
        if (incomingSet.has(current.id)) delete current.parent
        else delete row.parent
        broken = true
        break
      }
      current = parent
    }
    path.forEach((key) => seen.add(key))
  }
  return broken
}

export function previewLegacy(
  s: Snapshot,
  text: string,
  { includeBlocks = true } = {},
): LegacyPreview | null {
  if (text.length > 60 * 1024 * 1024) return null
  let value: unknown
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
  const source = formats(value)
  if (!source) return null
  const { root, calendar, days, archive, completed, queue, model } = source
  const pickers = map(root.calendarPickers)
  const projects = map(calendar.projects)
  const archived = map(pickers.archivedProjects)
  const folders = map(pickers.folders)
  const { events, zones } = archiveRows(days)
  const unresolvedEdits = unresolved(root, queue)
  const messages = new Set<string>()
  const t = (en: string, ru: string) => (s.settings[0].language === 'ru' ? ru : en)
  const warn = (en: string, ru: string) => messages.add(t(en, ru))
  let pending = !!(
    unresolvedEdits.entries.length ||
    days.some((d) => d.pending || array(d.entries).filter(object).some(projected))
  )
  let existing = 0,
    skipped = queue ? unresolvedEdits.entries.length : 0
  const lists: List[] = []
  const tasks: Task[] = []
  const blocks: Block[] = []
  const originalLists = new Map(s.lists.map((l) => [l.id, l]))
  const byListId = new Map(originalLists)
  const byTaskId = new Map(s.tasks.map((t) => [t.id, t]))
  const byBlockId = new Set(s.blocks.map((b) => b.id))
  const hasProvisional = model && s.lists.some((l) => l.provisionalTitle)
  const names = new Set(s.lists.map((l) => l.title))
  let temporaryNumber = 0
  const originals = new Map<string, Task>()
  const zoneByTask = new Map<string, string>()
  const listSections = new Map<string, Map<string, string>>()
  const clean = (raw: unknown, limit: number) => {
    const result = legacyText(raw, limit)
    if (result !== string(raw).trim())
      warn(
        'Links, private fields or text beyond the size limit were removed.',
        'Ссылки, приватные данные или текст сверх лимита исключены.',
      )
    return result
  }
  function section(list: List, key: string, title?: unknown) {
    if (!key) return
    const local = localId('section', list.id, key)
    let available = listSections.get(list.id)
    if (!available) {
      available = new Map((list.sections || []).map((s) => [s.id, s.title]))
      listSections.set(list.id, available)
    }
    if (!available.has(local)) {
      const label = clean(title, 160)
      if (!label || originalLists.get(list.id) === list) return
      ;(list.sections ??= []).push({ id: local, title: label })
      available.set(local, label)
    }
    return local
  }
  function withSections(list: List, key: string) {
    byListId.set(list.id, list)
    for (const [k, v] of Object.entries(map(map(pickers.sections)[key]))) section(list, identifier(k), v)
    return list
  }
  function ensureList(key: string, label?: unknown) {
    const id = localId('list', key)
    const current = byListId.get(id)
    if (current && (!model || !current.provisionalTitle)) return current
    const name = clean(projects[key], 160) || clean(archived[key], 160) || clean(label, 160)
    if (current) {
      // History files can contain a project ID without its name or sections.
      // Enrich that list once. A renamed list keeps its local title, even when
      // the application language changed since the placeholder was created.
      const { provisionalTitle, ...existing } = current
      const list: List = {
        ...existing,
        title: current.title === provisionalTitle && name ? name : current.title,
        ...(current.sections ? { sections: [...current.sections] } : {}),
      }
      return withSections(list, key)
    }
    const folder = clean(folders[identifier(map(pickers.projectFolders)[key])], 120)
    const view = map(pickers.listViews)[key]
    let title = name
    if (!title) {
      do {
        temporaryNumber++
        title = t('Imported list ', 'Импортированный список ') + temporaryNumber
      } while (names.has(title))
    }
    names.add(title)
    const list: List = {
      id,
      title,
      ...(!name && (archive || completed) ? { provisionalTitle: title } : {}),
      order: s.lists.length + lists.length,
      mark: MARKS[(s.lists.length + lists.length) % MARKS.length],
      role: 'regular',
      ...(Object.hasOwn(archived, key) ? { archived: true } : {}),
      ...(folder ? { folder } : {}),
      ...(view === 'list' || view === 'board' || view === 'timeline' ? { view: { mode: view } } : {}),
    }
    if (!name)
      warn(
        'Some lists had no name. They received temporary names.',
        'У части списков не было названий. Им даны временные имена.',
      )
    lists.push(list)
    return withSections(list, key)
  }
  const partial = archive && (days[0]?.pending || days[0]?.forecast || days[0]?.historyPreview)
  if (model || (!partial && (archive || Array.isArray(calendar.days)))) {
    for (const v of [
      ...array(pickers.projectOrder),
      ...Object.keys(projects),
      ...Object.keys(archived),
    ]) {
      const key = identifier(v)
      if (key && (typeof projects[key] === 'string' || typeof archived[key] === 'string'))
        ensureList(key)
    }
  }
  if (pickers.inboxComplete === false)
    warn(
      'The original inbox snapshot was incomplete.',
      'В исходном снимке нет полных данных о входящих задачах.',
    )
  if (archive && !partial)
    warn(
      'The history file contains a single day. Future repeats will not be generated.',
      'Файл истории содержит один день. Будущие повторы созданы не будут.',
    )
  if (partial)
    warn(
      'An unconfirmed history preview was ignored.',
      'Неподтверждённый предварительный просмотр истории пропущен.',
    )
  if (completed)
    warn(
      'This history file contains completed tasks only.',
      'Файл истории содержит только выполненные задачи.',
    )

  for (const [key, record] of records(source)) {
    const raw = map(record.ticktickSnapshot)
    const series = map(record.recurrence)
    const uid = identifier(record.id ?? key)
    const pid = identifier(record.pid ?? record.projectId ?? raw.projectId)
    const status = completed ? 2 : (record.status ?? raw.status ?? 0)
    const title = clean(record.title, 500)
    const framed = events.get(uid) || []
    const evidence = framed[0]
    const uncertain = projected(record) || unresolvedEdits.ids.has(uid)
    if (uncertain) pending = true
    if (
      !uid ||
      !pid ||
      !title ||
      (key && key !== uid) ||
      ![0, 2, -1].some((v) => v === status) ||
      record.deleted ||
      raw.deleted ||
      uncertain ||
      partial ||
      (archive && !evidence) ||
      (Object.hasOwn(archived, pid) && status === 0)
    ) {
      skipped++
      continue
    }
    let zone = string(record.timeZone ?? series.timeZone ?? raw.timeZone) || legacyZone
    try {
      zone = formatter(zone).resolvedOptions().timeZone
    } catch {
      zone = legacyZone
      warn(
        'Unknown time zones were replaced with Moscow time.',
        'Неизвестные часовые пояса заменены московским временем.',
      )
    }
    zoneByTask.set(uid, zone)
    const rule = string(record.repeatFlag ?? series.repeatFlag ?? raw.repeatFlag)
    const occurs = archive && !!rule
    const from =
      record.start ?? record.startDate ?? raw.startDate ?? record.end ?? record.dueDate ?? raw.dueDate
    const to = record.end ?? record.dueDate ?? raw.dueDate
    let start = civil(from, zone)
    const end = civil(to, zone)
    const allDay = !!(
      record.allDay ??
      record.isAllDay ??
      raw.isAllDay ??
      evidence?.row.allDay ??
      validDay(from)
    )
    const finish = civil(record.completedTime ?? raw.completedTime, zone)
    let length = start ? duration(start, end, allDay) : 60
    if (evidence && (!start || occurs)) {
      const event = evidence.row
      start =
        epoch(event.at, zone) ??
        (integer(event.start) && event.start >= 0 && event.start < 1440
          ? { date: evidence.date, minute: event.start }
          : undefined)
      if (!allDay && integer(event.occurrenceMinutes)) length = event.occurrenceMinutes
      else if (!from) {
        length = allDay ? 1440 : integer(event.end) && integer(event.start) ? event.end - event.start : 0
      }
    }
    if ((from && !start) || (to && !end) || length < 0 || length > 366 * 1440 || (occurs && !start)) {
      skipped++
      continue
    }
    const done = status === 2 || (archive && evidence?.row.completed === true)
    const closed = done || status === -1
    const date = start?.date ?? (closed ? finish?.date : null) ?? null
    const minute = start && !allDay ? start.minute : null
    // A series can contribute multiple historical rows with the same base ID.
    // Key those by the saved occurrence, never by the title or display order.
    const base = localId('task', uid)
    const old = byTaskId.get(base)
    // A bulk completion can give several due dates exactly the same timestamp.
    // Retain the existing key for same-day and undated completions.
    const when =
      finish?.ms !== undefined && date !== finish.date
        ? date + '/' + finish.ms
        : String(finish?.ms ?? date)
    const historyId = localId('history', uid, when, String(minute ?? ''))
    const id = occurs || completed ? historyId : base
    // A previous occurrence can be completed on the next one's due day.
    // A shared series ID and finish date alone do not identify a completion.
    const sameCompletion =
      done &&
      old?.done &&
      old.date === date &&
      old.start === minute &&
      (old.completedOn ?? old.date) === (finish?.date ?? date)
    const known =
      byTaskId.get(id) ??
      (sameCompletion ? old : undefined) ??
      (done && !completed ? byTaskId.get(historyId) : undefined)
    if (known) {
      if (hasProvisional && byListId.get(localId('list', pid))?.provisionalTitle)
        ensureList(pid, record.project)
      existing++
      originals.set(uid, known)
      continue
    }
    if (byTaskId.size >= 50000) {
      warn(
        'Task limit reached. Remaining tasks were skipped.',
        'Достигнут лимит задач. Оставшиеся задачи пропущены.',
      )
      skipped++
      continue
    }
    const list = ensureList(pid, record.project)
    const parent = identifier(record.parent ?? raw.parentId)
    const column = identifier(record.columnId ?? raw.columnId)
    const sectionId = section(list, column, raw.columnName ?? record.columnName)
    if (column && !sectionId)
      warn(
        'Tasks from missing sections appear in the first column of their list.',
        'Задачи из отсутствующих секций показаны в первой колонке списка.',
      )
    const priority = record.priority ?? raw.priority
    const order = record.sortOrder ?? raw.sortOrder
    const created = civil(
      record.createdTime ?? raw.createdTime ?? record.modifiedTime ?? raw.modifiedTime,
      zone,
    )?.ms
    const note = (record.kind ?? raw.kind) === 'NOTE'
    const items = array(record.checklist ?? raw.items ?? record.items).filter(object)
    if (items.every((c) => integer(c.sortOrder)))
      items.sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder))
    const checks = items
      .map((c, i) => ({
        id: localId('check', id, '' + i),
        title: clean(c.title, 500),
        done: !!c.done || c.status === 1 || c.status === 2,
      }))
      .filter((c) => c.title)
    const tags = [
      ...new Set(
        array(record.tags ?? raw.tags)
          .map((v) => clean(v, 160))
          .filter(Boolean),
      ),
    ]
    if (checks.length > 500 || tags.length > 250)
      warn(
        'Long checklists or tag lists were shortened.',
        'Слишком длинные чек-листы или списки тегов сокращены.',
      )
    const reminders = array(record.reminders ?? raw.reminders)
    const remindBefore =
      minute === null ? undefined : reminders.map(beforeMinutes).find((v) => v !== undefined)
    if (reminders.length > (remindBefore === undefined ? 0 : 1))
      warn(
        'Only one supported reminder per timed task was retained.',
        'Сохранено по одному поддерживаемому напоминанию для задач со временем.',
      )
    const row: Task = {
      id,
      title,
      list: list.id,
      date,
      start: minute,
      duration: length,
      layer: 1,
      kind: note ? 'note' : 'task',
      done,
      created: created ?? 0,
      notes: clean(
        record.editBody || record.body || raw.content || raw.desc || record.content || record.desc,
        100000,
      ),
      priority: priority === 5 ? 3 : priority === 3 ? 2 : priority === 1 ? 1 : 0,
      checks: checks.slice(0, 500),
      tags: tags.slice(0, 250),
      reminder: remindBefore !== undefined,
      rule: '',
      skip: {},
      ...(status === -1 ? { abandoned: true } : {}),
      ...(closed && finish ? { completedOn: finish.date } : {}),
      ...(closed && finish && !start ? { completedUndated: true } : {}),
      ...(parent ? { parent: localId('task', parent) } : {}),
      ...(sectionId ? { section: sectionId } : {}),
      ...(integer(order) ? { rank: order } : {}),
      ...(minute !== null ? { timeZone: zone } : {}),
      ...(remindBefore !== undefined ? { remindBefore } : {}),
    }
    if (rule && !done && !occurs) {
      const seriesRule = date && recurrence(rule, date, zone, minute)
      if (!seriesRule)
        warn(
          'Unsupported repeats were kept as single tasks.',
          'Неподдерживаемые повторы сохранены как отдельные задачи.',
        )
      else {
        row.rule = seriesRule.rule
        if (seriesRule.until) row.until = seriesRule.until
        const basis = record.repeatFrom ?? series.repeatFrom ?? raw.repeatFrom
        row.repeatFrom = basis === 1 || basis === '1' ? 'completion' : 'due'
        for (const name of ['exDate', 'exDates']) {
          const values = record[name] ?? series[name] ?? raw[name]
          for (const d of typeof values === 'string' ? [values] : array(values)) {
            const value = civil(d, zone)
            if (value) row.skip[value.date] = null
            else
              warn(
                'An invalid exception date was ignored.',
                'Некорректная дата исключения повтора пропущена.',
              )
          }
        }
        for (const { row: entry, date } of framed) {
          if (entry.completed !== true) continue
          const at = epoch(entry.sourceAt ?? entry.at, zone)?.date ?? date
          row.skip[at] = {
            done: true,
            completedOn: date,
            ...(row.abandoned ? { abandoned: false } : {}),
          }
        }
        if (row.abandoned && row.date) row.abandonedOn = row.date
      }
    }
    originals.set(uid, row)
    tasks.push(row)
    byTaskId.set(id, row)
  }
  // Some snapshots have sections for an empty list but no project catalogue.
  if (hasProvisional)
    for (const key of Object.keys(map(pickers.sections))) {
      if (identifier(key) && byListId.get(localId('list', key))?.provisionalTitle) ensureList(key)
    }
  if (unlinkInvalidParents(tasks, byTaskId))
    warn(
      'Unavailable or cyclic parent links were omitted.',
      'Недоступные или циклические связи с родителями пропущены.',
    )

  const frames = includeBlocks
    ? [...source.frames, ...(queue ? [] : unresolvedEdits.blocks), ...zones]
    : []
  for (const frame of frames) {
    const row = map(frame)
    const { date, start, end } = row
    const title = clean(row.label, 500)
    const pid = identifier(row.pid)
    if (
      !title ||
      !validDay(date) ||
      !integer(start) ||
      !integer(end) ||
      start < 0 ||
      end > 1440 ||
      start >= end ||
      projected(row)
    ) {
      skipped++
      continue
    }
    const key = identifier(row.blockId ?? row.id)
    const id = key
      ? localId('block', key)
      : localId('zone', pid, date, title, String(start), String(end))
    if (byBlockId.has(id)) continue
    const list = pid ? ensureList(pid) : s.lists.find((l) => !l.archived)
    if (!list) {
      skipped++
      continue
    }
    const members: string[] | null = Array.isArray(row.members) ? [] : null
    if (members)
      for (const member of array(row.members)) {
        const pair = array(member)
        const key = identifier(pair[0])
        const task = originals.get(key) ?? byTaskId.get(localId('task', key))
        if (!task) {
          warn('Some block members were unavailable.', 'Некоторые задачи из блоков недоступны.')
          continue
        }
        const at = epoch(pair[1], zoneByTask.get(key) || legacyZone)
        members.push(keyFor(task, at?.date || date))
      }
    blocks.push({
      id,
      title,
      date,
      start,
      end,
      list: list.id,
      layer: 1,
      members: members ? [...new Set(members)] : null,
      ...(!members && !row.listOnly ? { allLists: true } : {}),
    })
    byBlockId.add(id)
  }

  // Auxiliary calendar records use the same validated readers and ID namespaces
  // as the separate countdown, focus, and journal importers.
  const extras = <T extends { id: string }>(
    field: string,
    read: (text: string, existing: T[]) => T[],
    existingRows: T[],
  ) => {
    const input = array(root[field])
    if (!input.length) return []
    try {
      const additions = read(JSON.stringify({ [field]: input }), existingRows)
      existing += input.length - additions.length
      return additions
    } catch {
      const keys = new Set(existingRows.map((r) => r.id))
      const additions: T[] = []
      for (const raw of input) {
        try {
          const [row] = read(JSON.stringify({ [field]: [raw] }), [])
          if (!row) {
            skipped++
            continue
          }
          if (keys.has(row.id)) {
            existing++
            continue
          }
          keys.add(row.id)
          additions.push(row)
        } catch {
          skipped++
        }
      }
      return additions
    }
  }
  const countdowns = extras('countdown', readCountdowns, s.countdowns)
  const sessions = extras('focusHistory', readSessions, s.sessions)
  const templates: Task[] = []
  if (source.templates.length) {
    const known = new Set(s.templates.map((t) => t.id))
    const list = s.lists.find((l) => !l.archived)
    if (!list) return null
    for (const { id: key, name, content } of source.templates) {
      const id = localId('template', identifier(key))
      if (known.has(id)) {
        existing++
        continue
      }
      const templateName = clean(name, 160)
      const title = clean(content.title, 500)
      const note = content.kind === 'NOTE'
      const tags = [...new Set(content.tags.map((v) => clean(v, 120)).filter(Boolean))]
      const checks = note
        ? []
        : content.items.map((v, i) => ({
            id: localId('check', id, String(i)),
            title: clean(v, 500),
            done: false,
          }))
      if (
        !templateName ||
        !title ||
        checks.some((c) => !c.title) ||
        checks.length > 500 ||
        tags.length > 250
      ) {
        skipped++
        continue
      }
      known.add(id)
      templates.push({
        ...newTask(list.id, null, null, title, 1, note ? 'note' : 'task'),
        id,
        templateName,
        tags,
        checks,
        created: 0,
        notes: clean(content.body, 100000),
        priority: note ? 0 : [0, 1, 3, 5].indexOf(content.priority),
      })
    }
  }
  const prefs = s.settings[0]
  function additions(names: unknown[], existing: string[] = []) {
    const known = new Set(existing)
    const next: string[] = []
    for (const raw of names) {
      const value = clean(raw, 120)
      if (!value || value === '[…]' || known.has(value)) continue
      known.add(value)
      next.push(value)
    }
    return next
  }
  const savedTags = model ? additions(Object.keys(map(pickers.tags)), prefs.savedTags) : []
  const assigned = new Set(Object.values(map(pickers.projectFolders)))
  const savedFolders = model
    ? additions(
        Object.entries(folders)
          .filter(([id]) => !assigned.has(id))
          .map(([, name]) => name),
        prefs.savedFolders,
      )
    : []
  const listUpdates: LegacyPreview['listUpdates'] = []
  const prior = hasProvisional
    ? s.lists.map((original) => {
        const updated = byListId.get(original.id)!
        if (updated !== original)
          listUpdates.push({
            id: original.id,
            previousTitle: original.title,
            title: updated.title,
            sections: (updated.sections ?? []).slice(original.sections?.length ?? 0).map((v) => v.title),
          })
        return updated
      })
    : s.lists
  let data =
    tasks.length ||
    lists.length ||
    listUpdates.length ||
    blocks.length ||
    sessions.length ||
    countdowns.length
      ? {
          ...s,
          tasks: tasks.length ? [...s.tasks, ...tasks] : s.tasks,
          lists: lists.length ? [...prior, ...lists] : listUpdates.length ? prior : s.lists,
          blocks: blocks.length ? [...s.blocks, ...blocks] : s.blocks,
          sessions: sessions.length ? [...s.sessions, ...sessions] : s.sessions,
          countdowns: countdowns.length ? [...s.countdowns, ...countdowns] : s.countdowns,
        }
      : s
  if (templates.length) data = { ...data, templates: [...s.templates, ...templates] }
  if (savedTags.length || savedFolders.length)
    data = {
      ...data,
      settings: [
        {
          ...prefs,
          ...(savedTags.length ? { savedTags: [...(prefs.savedTags ?? []), ...savedTags] } : {}),
          ...(savedFolders.length
            ? { savedFolders: [...(prefs.savedFolders ?? []), ...savedFolders] }
            : {}),
        },
      ],
    }
  const updatedDays = new Set<string>()
  if (model)
    for (const key of ['sleepWeek', 'activity']) {
      if (!root[key]) continue
      try {
        const entries = readJournal(JSON.stringify({ [key]: root[key] }), data.journal)
        if (entries.length) {
          data = mergeJournal(data, entries)
          entries.forEach((e) => updatedDays.add(e.id))
        }
      } catch {
        warn(
          'Part of the calendar journal could not be read.',
          'Часть записей дневника не удалось прочитать.',
        )
      }
    }
  if (pending)
    warn(
      'Unconfirmed edits and conflicts were skipped. The queue is never replayed.',
      'Неподтверждённые правки и конфликты пропущены. Очередь не выполняется.',
    )
  if (skipped)
    warn(
      'Some records were unavailable, deleted, or invalid.',
      'Часть записей недоступна, удалена или содержит ошибки.',
    )
  return {
    data,
    added: tasks.length,
    existing,
    skipped,
    lists: lists.length,
    listUpdates,
    blocks: blocks.length,
    templates: templates.length,
    savedTags,
    savedFolders,
    countdowns: countdowns.length,
    sessions: sessions.length,
    journal: updatedDays.size,
    warnings: [...messages],
    pending,
  }
}
