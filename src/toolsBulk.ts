import {
  type Day,
  type Occurrence,
  type Snapshot,
  type Task,
  type Scope,
  type Patch,
  type Edit,
  today,
  sumDays,
  distance,
  validDay,
  occurrence,
  firstOpen,
  localOccurrence,
  parseRule,
  inDeviceTime,
  differs,
} from './model'
import {
  applyEdits,
  branchIds,
  closed,
  completion,
  duplicate,
  linkTasks,
  normaliseTree,
  transfer,
} from './lists'

export type BulkSchedule = {
  from?: Day
  to?: Day
  start?: number
  end?: number
  allDay?: boolean
  zone?: string
  reminder?: number
  repeat?: string
}
export type BulkDrag = { minutes: number; days: number }
export type BulkAction =
  | { kind: 'date'; date: Day; evening?: boolean; keepGaps?: boolean }
  | { kind: 'schedule'; changes: BulkSchedule }
  | { kind: 'shift'; minutes: number }
  | ({ kind: 'drag' } & BulkDrag)
  | { kind: 'priority'; value: number }
  | { kind: 'list'; list: string; section?: string }
  | { kind: 'tags'; add: string[]; remove: string[] }
  | { kind: 'parent'; parent?: string }
  | { kind: 'status'; value: 'done' | 'abandoned' | 'open' }
  | { kind: 'remove'; children?: boolean }
  | { kind: 'duplicate' | 'clear' }

export type SeriesScopes = Record<string, Scope>
export class BulkError extends Error {
  constructor(
    public en: string,
    public ru: string,
  ) {
    super(en)
  }
}
function requireTrue(value: unknown, en: string, ru: string): asserts value {
  if (!value) throw new BulkError(en, ru)
}

export function selectionGroups(items: Occurrence[]) {
  const groups = new Map<string, Map<string, Occurrence>>()
  for (const item of items) {
    if (!groups.has(item.id)) groups.set(item.id, new Map())
    groups.get(item.id)!.set(item.key, item)
  }
  return [...groups.values()].map((group) =>
    [...group.values()].sort((a, b) => (a.original || '').localeCompare(b.original || '')),
  )
}

function dateOK(day: Day) {
  requireTrue(
    validDay(day),
    'Choose a valid date between 1900 and 2200.',
    'Выберите корректную дату с 1900 по 2200 год.',
  )
  return day
}
function minuteOK(n: number) {
  requireTrue(Number.isInteger(n) && n >= 0 && n < 1440, 'Check the time.', 'Проверьте время.')
  return n
}
export function shiftTime(o: Pick<Occurrence, 'date' | 'start'>, minutes: number) {
  requireTrue(o.date, 'Schedule undated tasks first.', 'Сначала назначьте делам дату.')
  requireTrue(
    Number.isSafeInteger(minutes) && Math.abs(minutes) <= 36500 * 10080,
    'Check the interval.',
    'Проверьте сдвиг.',
  )
  const sum = (o.start ?? 0) + minutes
  const days = Math.floor(sum / 1440)
  return {
    date: dateOK(sumDays(o.date, days)),
    start: o.start === null && minutes % 1440 === 0 ? null : sum - days * 1440,
  }
}

const zoneCache = new Map<string, Intl.DateTimeFormat>()
// Converting the instant back to civil time detects a nonexistent DST hour.
function wallStamp(day: Day, minute: number, zone: string) {
  let formatter = zoneCache.get(zone)
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat('sv-SE', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      })
      zoneCache.set(zone, formatter)
    } catch {
      throw new BulkError('Unknown time zone.', 'Часовой пояс не найден.')
    }
  }
  const wall = Date.parse(day + 'T00:00:00Z') + minute * 60000
  let stamp = wall
  for (let n = 0; n < 4; n++) {
    const parts = Object.fromEntries(
      formatter.formatToParts(stamp).map(({ type, value }) => [type, Number(value)]),
    )
    const offset = wall - Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute)
    if (!offset) return stamp
    stamp += offset
  }
  throw new BulkError(
    'This time does not exist due to a clock change.',
    'При переводе часов это время пропускается.',
  )
}

// The form projection and the saved patch share the same overnight and duration rules.
export function scheduleValues(o: Occurrence, change: BulkSchedule) {
  const date = change.from ?? o.date
  const allDay =
    change.allDay ?? (change.start === undefined && change.end === undefined && o.start === null)
  const start = allDay ? null : (change.start ?? o.start ?? 540)
  const duration = allDay
    ? o.start === null
      ? Math.max(o.duration, 1440)
      : 1440
    : o.start === null && o.duration >= 1440
      ? 60
      : o.duration
  const finish = (start ?? 0) + duration
  const end = start === null ? null : (change.end ?? finish % 1440)
  const days =
    end === null || change.end === undefined
      ? Math.floor(finish / 1440)
      : Math.max(Math.floor(duration / 1440), end <= start! ? 1 : 0)
  return { date, start, end, to: change.to ?? (date && validDay(date) ? sumDays(date, days) : null) }
}

export function timing(o: Occurrence, change: BulkSchedule): Patch {
  const patch: Patch = {}
  const { date, start, end, to } = scheduleValues(o, change)
  if (start !== null) minuteOK(start)
  if (
    change.from !== undefined ||
    change.to !== undefined ||
    change.start !== undefined ||
    change.end !== undefined ||
    change.allDay !== undefined ||
    change.zone !== undefined
  ) {
    requireTrue(date, 'Choose a start date.', 'Укажите дату начала.')
    dateOK(date)
    const zone = change.zone || Intl.DateTimeFormat().resolvedOptions().timeZone
    const stamp = start !== null ? wallStamp(date, start, zone) : 0
    patch.date = date
    patch.start = start
    if (start === null) {
      patch.reminder = false
      patch.remindBefore = 0
      if (change.to) patch.duration = distance(date, dateOK(change.to)) * 1440
      else if (o.start !== null) patch.duration = 1440
    } else if (change.to || change.end !== undefined) {
      patch.duration = (wallStamp(dateOK(to!), minuteOK(end!), zone) - stamp) / 60000
    } else if (o.start === null && o.duration >= 1440) patch.duration = 60
    if (patch.duration !== undefined)
      requireTrue(
        patch.duration > 0 && patch.duration <= 1440 * 366,
        'End must be after start and within one year.',
        'Конец должен быть позже начала, в пределах года.',
      )
  }
  if (change.reminder !== undefined) {
    requireTrue(
      Number.isInteger(change.reminder) && change.reminder >= -1 && change.reminder <= 10069920,
      'Check the reminder.',
      'Проверьте напоминание.',
    )
    requireTrue(
      change.reminder < 0 || (date && start !== null),
      'Choose a time for reminders.',
      'Для напоминания нужно указать время.',
    )
    patch.reminder = change.reminder >= 0
    patch.remindBefore = Math.max(0, change.reminder)
  }
  if (change.repeat !== undefined) {
    requireTrue(
      !change.repeat || (date && !closed(o)),
      'Only scheduled open tasks can start a series.',
      'Для повтора нужна незавершённая запись с датой.',
    )
    if (change.repeat && date) {
      try {
        parseRule(date, change.repeat)
      } catch {
        throw new BulkError('Check the repeat rule.', 'Проверьте настройки повтора.')
      }
    }
    patch.rule = change.repeat
  }
  return patch
}

export function bulkPatch(o: Occurrence, action: BulkAction, first: Day, day = today()): Patch | null {
  switch (action.kind) {
    case 'date': {
      const date = dateOK(action.date)
      if (action.keepGaps) {
        requireTrue(
          o.date,
          'Choose scheduled entries to keep their gaps.',
          'Сохранить интервалы можно у записей с датой.',
        )
        return { date: dateOK(sumDays(o.date, distance(first, date))) }
      }
      return {
        date,
        ...(action.evening
          ? { start: 1200, ...(o.start === null && o.duration >= 1440 ? { duration: 60 } : {}) }
          : {}),
      }
    }
    case 'schedule':
      return timing(o, action.changes)
    case 'clear':
      return {
        date: null,
        start: null,
        reminder: false,
        remindBefore: 0,
        rule: '',
        ...(o.kind === 'event' ? { kind: 'task' } : {}),
      }
    case 'shift':
    case 'drag': {
      const minutes = action.kind === 'drag' && o.start === null ? action.days * 1440 : action.minutes
      return !minutes ? {} : shiftTime(o, minutes)
    }
    case 'priority':
      requireTrue([0, 1, 2, 3].includes(action.value), 'Check the priority.', 'Проверьте приоритет.')
      return { priority: action.value }
    case 'list':
      return { list: action.list, section: action.section, parent: undefined }
    case 'tags': {
      const remove = new Set(action.remove)
      const tags = [
        ...new Set([
          ...o.tags.filter((t) => !remove.has(t)),
          ...action.add.map((t) => t.trim()).filter(Boolean),
        ]),
      ]
      requireTrue(tags.length <= 250, 'Too many tags.', 'Слишком много тегов.')
      return { tags }
    }
    case 'status':
      requireTrue(
        o.kind === 'task',
        'Only tasks have a completion status.',
        'Статус выполнения есть только у задач.',
      )
      if ((action.value === 'open') !== closed(o)) return {}
      return completion(o, action.value, day)
    case 'remove':
      return null
    default:
      return {}
  }
}

export function permittedScopes(s: Snapshot, o: Occurrence, action: BulkAction): Scope[] {
  if (!o.recurring) return ['one']
  const first = firstOpen(
    s.tasks.find((t) => t.id === o.id),
    o.original,
  )
  if (action.kind === 'parent') return ['all']
  if (action.kind === 'status' || action.kind === 'duplicate') return ['one']
  const rule = action.kind === 'schedule' && action.changes.repeat !== undefined
  return [...(rule ? [] : (['one'] as const)), ...(first ? [] : (['following'] as const)), 'all']
}

function restoreOffsets(
  before: Task,
  updated: Task,
  at: Day,
  scope: Scope,
  action: Extract<BulkAction, { kind: 'drag' | 'shift' }>,
): Task {
  const skip: Task['skip'] = {}
  const first =
    scope === 'following' && before.extra?.includes(at) && before.date
      ? parseRule(before.date, before.rule).after(new Date(at), true)
      : null
  const delta = distance(
    scope === 'following' ? first?.toISOString().slice(0, 10) || at : before.date!,
    updated.date!,
  )
  for (const [date, value] of Object.entries(before.skip)) {
    if (scope === 'following' && date < at) continue
    const next = dateOK(sumDays(date, delta))
    if ((value?.done || value?.abandoned) && date !== at) {
      skip[next] = updated.skip[next] ?? value
      continue
    }
    if (value === null || (!('date' in value) && !('start' in value))) {
      skip[next] = value
      continue
    }
    const o = localOccurrence(before, date)
    if (!o.date) {
      skip[next] = value
      continue
    }
    const shifted = shiftTime(
      o,
      action.kind === 'drag' && o.start === null ? action.days * 1440 : action.minutes,
    )
    skip[next] = { ...value, ...shifted }
  }
  return { ...updated, skip }
}

function assertSelection(s: Snapshot, selection: Occurrence[], tasks: Map<string, Task>) {
  const lists = new Set(s.lists.filter((l) => !l.archived).map((l) => l.id))
  for (const row of selection) {
    const t = tasks.get(row.id)
    requireTrue(
      t && lists.has(row.list) && (!row.original || t.skip[row.original] !== null),
      'An entry is no longer available. Select again.',
      'Одной из записей больше нет. Выберите заново.',
    )
    const actual = occurrence(t, row.original)
    const sameTime = (o: Pick<Occurrence, 'start' | 'date'>) =>
      o.date === row.date && o.start === row.start
    const zoned =
      t.timeZone && actual.date && actual.start !== null && t.skip[row.original!]?.start === undefined
    requireTrue(
      actual.key === row.key &&
        actual.title === row.title &&
        actual.done === row.done &&
        actual.list === row.list &&
        actual.abandoned === row.abandoned &&
        actual.duration === row.duration &&
        actual.priority === row.priority &&
        !differs(actual.tags, row.tags) &&
        actual.recurring === row.recurring &&
        (t.rule ? !!row.original && (!t.until || row.original <= t.until) : row.original === t.date) &&
        (sameTime(actual) ||
          (zoned && sameTime(inDeviceTime(actual.date!, actual.start!, t.timeZone!)))),
      'An entry changed. Select again.',
      'Запись изменилась. Выберите заново.',
    )
  }
}

// Work exclusively on immutable snapshots until every part is valid. The caller
// commits the result once, so a failed group can never partially shift a week.
export function applyBulk(
  data: Snapshot,
  items: Occurrence[],
  action: BulkAction,
  scopes: SeriesScopes = {},
): Snapshot {
  const groups = selectionGroups(items)
  const rows = groups.flat()
  if (!rows.length) return data
  const sources = new Map(data.tasks.map((t) => [t.id, t]))
  assertSelection(data, rows, sources)
  const ids = groups.map((g) => g[0].id)
  const day = today()
  const first = rows.flatMap((o) => (o.date ? [o.date] : [])).sort()[0] || day
  if (action.kind === 'duplicate') {
    let next = duplicate(
      data,
      groups.map((g) => g[0]),
    )
    for (const group of groups) for (const o of group.slice(1)) next = duplicate(next, [o])
    return next
  }
  if (action.kind === 'parent') {
    const result = linkTasks(data, ids, action.parent)
    requireTrue(
      result !== data,
      'Select a parent outside the selected branches in the same list.',
      'Выберите родителя в том же списке, за пределами выбранных веток.',
    )
    return result
  }
  if (action.kind === 'list') {
    const list = data.lists.find((l) => l.id === action.list && !l.archived)
    requireTrue(
      list && (!action.section || list.sections?.some((sec) => sec.id === action.section)),
      'Select an existing list and section.',
      'Выберите существующий список и секцию.',
    )
    if (rows.every((o) => !o.recurring)) return transfer(data, ids, action.list, action.section)
  }
  const common: Edit[] = []
  const plain = new Map<string, Task | null>()
  // A single transfer keeps a selected parent and its descendants together even
  // when the same selection contains exceptions from a repeating series.
  const roots = action.kind === 'list' ? rows.filter((o) => !o.recurring).map((o) => o.id) : []
  let next =
    action.kind === 'list' && roots.length ? transfer(data, roots, action.list, action.section) : data
  for (const group of groups) {
    const row = group[0]
    const source = sources.get(row.id)!
    if (!row.recurring && action.kind === 'list') continue
    const scope = (Object.hasOwn(scopes, row.id) ? scopes[row.id] : undefined) || 'one'
    requireTrue(
      permittedScopes(data, row, action).includes(scope),
      'Choose which occurrences to change.',
      'Выберите область изменения повтора.',
    )
    const broad = row.recurring && scope !== 'one'
    if (
      group.length > 1 &&
      ((action.kind === 'date' && !action.keepGaps) ||
        (action.kind === 'schedule' && (action.changes.from || action.changes.to)))
    ) {
      throw new BulkError(
        'Set a date on one occurrence or shift the group together.',
        'Укажите дату у одного повтора или сдвиньте всю группу.',
      )
    }
    let explicitlyZoned = false
    const edits = (broad ? group.slice(0, 1) : group)
      .map((o) => {
        const preservingOffset =
          broad &&
          (action.kind === 'drag' ||
            action.kind === 'shift' ||
            (action.kind === 'date' && action.keepGaps))
        const base = preservingOffset ? localOccurrence({ ...source, skip: {} }, o.original) : o
        const patch = bulkPatch(base, action, first, day)
        if (source.timeZone && patch?.date && !('start' in patch)) patch.start = o.start
        if (action.kind === 'schedule' && action.changes.zone && patch?.date && patch.start != null) {
          if (o.recurring && !broad)
            Object.assign(patch, inDeviceTime(patch.date, patch.start, action.changes.zone))
          else explicitlyZoned = true
        }
        return { occ: base, patch }
      })
      .filter((e) => e.patch === null || Object.keys(e.patch).length > 0)
    if (!edits.length) continue
    if (!row.recurring) {
      // Plain tasks need no expansion, branch splits, or exception records.
      // Keep the full-list traversal linear even for "select all".
      const patch = edits[0].patch
      if (!patch) plain.set(row.id, null)
      else {
        const updated = { ...source, ...patch }
        if ('start' in patch || 'date' in patch)
          updated.timeZone =
            explicitlyZoned && action.kind === 'schedule' ? action.changes.zone : undefined
        if (
          Object.keys(patch).some((k) => differs(source[k as keyof Task], updated[k as keyof Task])) ||
          updated.timeZone !== source.timeZone
        )
          plain.set(row.id, updated)
      }
      continue
    }
    if (!broad && !explicitlyZoned) {
      common.push(...edits)
      continue
    }
    const length = next.tasks.length
    next = applyEdits(next, edits, scope, day)
    const split = broad && scope === 'following' && next.tasks.length > length
    const index = split ? next.tasks.length - 1 : next.tasks.findIndex((t) => t.id === row.id)
    let target = next.tasks[index]
    if (!target || action.kind === 'remove') continue
    if (explicitlyZoned && action.kind === 'schedule')
      target = { ...target, timeZone: action.changes.zone }
    if (broad && (action.kind === 'shift' || action.kind === 'drag'))
      target = restoreOffsets(source, target, row.original!, scope, action)
    if (broad && action.kind === 'date' && action.keepGaps)
      target = restoreOffsets(source, target, row.original!, scope, {
        kind: 'shift',
        minutes: distance(first, action.date) * 1440,
      })
    if (target !== next.tasks[index])
      next = { ...next, tasks: next.tasks.map((t, i) => (i === index ? target : t)) }
  }
  if (plain.size) {
    const tasks: Task[] = []
    for (const t of next.tasks) {
      const changed = plain.get(t.id)
      if (changed !== null) tasks.push(changed ?? t)
    }
    next = { ...next, tasks }
    if (action.kind === 'remove') next = normaliseTree(next)
  }
  if (common.length) next = applyEdits(next, common, 'one', day)
  if (action.kind === 'remove' && action.children) {
    const remaining = new Set(next.tasks.map((t) => t.id))
    const removed = ids.filter((key) => !remaining.has(key))
    const branches = branchIds(data.tasks, removed)
    next = normaliseTree({ ...next, tasks: next.tasks.filter((t) => !branches.has(t.id)) })
  }
  return next
}
