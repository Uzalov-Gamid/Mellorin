import { collectDeleted } from './trashModel'
import {
  type Day,
  type Layer,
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
  isSingle,
  localOccurrence,
  parseRule,
  inDeviceTime,
  deviceToZone,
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
  sectionResolver,
  transfer,
} from './lists'

export type BulkSchedule = {
  from?: Day
  to?: Day
  start?: number
  end?: number
  // Elapsed minutes from the list picker, independent of civil clock transitions.
  duration?: number
  noEnd?: boolean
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
  | ({ kind: 'drag'; fields?: Omit<Patch, 'date' | 'start' | 'rule'> } & BulkDrag)
  | { kind: 'priority'; value: number }
  | { kind: 'layer'; value: Layer }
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

export function principal(group: Occurrence[], action: BulkAction | null, source?: Task): Occurrence {
  if (action?.kind === 'status') {
    if (action.value === 'abandoned') return group.find((o) => !closed(o)) ?? group[0]
    if (action.value === 'open' && source?.abandoned)
      return group.find((o) => o.original === (source.abandonedOn || source.date)) ?? group[0]
  }
  return group[0]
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
  if (change.duration !== undefined)
    requireTrue(
      Number.isInteger(change.duration) &&
        change.duration >= 0 &&
        change.duration <= 1440 * 366 &&
        change.start !== undefined &&
        !change.allDay &&
        !change.noEnd &&
        change.end === undefined &&
        !change.to,
      'Check the duration.',
      'Проверьте длительность.',
    )
  const allDay =
    change.allDay ??
    (change.start === undefined && change.end === undefined && !change.noEnd && o.start === null)
  const start = allDay ? null : (change.start ?? o.start ?? 540)
  const noEnd =
    !allDay &&
    (change.duration !== undefined
      ? change.duration === 0
      : (change.noEnd ?? (!o.duration && o.start !== null && change.end === undefined && !change.to)))
  if (noEnd) return { date, start, end: null, to: null }
  const duration =
    change.duration ??
    (allDay
      ? o.start === null
        ? Math.max(o.duration, 1440)
        : 1440
      : !o.duration || (o.start === null && o.duration >= 1440)
        ? 60
        : o.duration)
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
    change.noEnd !== undefined ||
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
      else if (o.start !== null) patch.duration = o.duration ? 1440 : 60
    } else if (change.duration !== undefined) patch.duration = change.duration
    else if (end === null) patch.duration = 0
    else if (change.to || change.end !== undefined) {
      patch.duration = (wallStamp(dateOK(to!), minuteOK(end), zone) - stamp) / 60000
    } else if (!o.duration || (o.start === null && o.duration >= 1440)) patch.duration = 60
    if (patch.duration !== undefined)
      requireTrue(
        (patch.duration > 0 || (patch.duration === 0 && start !== null && end === null)) &&
          patch.duration <= 1440 * 366,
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

type TagChange = Extract<BulkAction, { kind: 'tags' }>
function changedTags(tags: string[], action: TagChange) {
  const remove = new Set(action.remove)
  const result = [
    ...new Set([
      ...tags.filter((t) => !remove.has(t)),
      ...action.add.map((t) => t.trim()).filter(Boolean),
    ]),
  ]
  requireTrue(result.length <= 250, 'Too many tags.', 'Слишком много тегов.')
  return result
}

// A broad tag change is a delta on each distinct set, not a replacement
// with the tags of whichever occurrence happened to be selected first.
function seriesTags(before: Task, updated: Task, from: Day, scope: Scope, action: TagChange): Task {
  const skip = { ...updated.skip }
  for (const [date, patch] of Object.entries(before.skip)) {
    if (!patch || (scope === 'following' && date < from)) continue
    if (patch.done || patch.abandoned) skip[date] = { ...skip[date], tags: patch.tags ?? before.tags }
    else if (patch.tags) skip[date] = { ...skip[date], tags: changedTags(patch.tags, action) }
  }
  return { ...updated, skip }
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
        ...(!o.duration ? { duration: 60 } : {}),
        reminder: false,
        remindBefore: 0,
        rule: '',
        ...(o.kind === 'event' ? { kind: 'task' } : {}),
      }
    case 'shift':
    case 'drag': {
      const minutes = action.kind === 'drag' && o.start === null ? action.days * 1440 : action.minutes
      const slot = minutes ? shiftTime(o, minutes) : {}
      return action.kind === 'drag' && action.fields ? { ...action.fields, ...slot } : slot
    }
    case 'layer':
      requireTrue([1, 2, 3].includes(action.value), 'Choose a layer.', 'Выберите слой.')
      return { layer: action.value }
    case 'priority':
      requireTrue([0, 1, 2, 3].includes(action.value), 'Check the priority.', 'Проверьте приоритет.')
      return { priority: action.value }
    case 'list':
      return {
        list: action.list,
        section: action.section,
        parent: o.list === action.list ? o.parent : undefined,
      }
    case 'tags':
      return { tags: changedTags(o.tags, action) }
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
  if (action.kind === 'parent') return ['all']
  if (
    action.kind !== 'status' &&
    !(action.kind === 'schedule' && action.changes.repeat !== undefined) &&
    isSingle(s, o)
  )
    return ['one']
  if (action.kind === 'duplicate') return ['one', 'all']
  if (action.kind === 'status') {
    if (action.value === 'abandoned' && !closed(o)) return ['one', 'all']
    if (action.value === 'open' && o.abandoned) {
      const source = s.tasks.find((t) => t.id === o.id)
      if (source?.abandoned && (source.abandonedOn || source.date) === o.original) return ['all']
    }
    return ['one']
  }
  const first = firstOpen(
    s.tasks.find((t) => t.id === o.id),
    o.original,
  )
  const rule = action.kind === 'schedule' && action.changes.repeat !== undefined
  return [...(rule ? [] : (['one'] as const)), ...(first ? [] : (['following'] as const)), 'all']
}

// Keep the rule and moved dates intact so reopening a stopped series is lossless.
// Closed exceptions are history and must not inherit the new master status.
export function setSeriesAbandoned(task: Task, original: Day | null, day = today()): Task {
  if (!original) return { ...task, abandoned: false, abandonedOn: undefined, completedOn: undefined }
  const skip: Task['skip'] = {}
  for (const [at, patch] of Object.entries(task.skip)) {
    if (!patch || patch.done || patch.abandoned) {
      skip[at] = patch?.done ? { ...patch, abandoned: false } : patch
      continue
    }
    const { done, abandoned, completedOn, completedUndated, ...rest } = patch
    if (Object.keys(rest).length) skip[at] = rest
  }
  return { ...task, abandoned: true, abandonedOn: original, completedOn: day, skip }
}

function restoreOffsets(
  before: Task,
  updated: Task,
  at: Day,
  scope: Scope,
  action: Extract<BulkAction, { kind: 'drag' | 'shift' }>,
): Task {
  // editTasks already applied the non-time fields and froze completed items.
  // Only restore the local time offsets of moved, open exceptions.
  const skip = { ...updated.skip }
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
    if (!value || (!('date' in value) && !('start' in value))) continue
    if ((value.done || value.abandoned) && date !== at) continue
    const next = dateOK(sumDays(date, delta))
    const o = localOccurrence(before, date)
    if (!o.date) continue
    const shifted = shiftTime(
      o,
      action.kind === 'drag' && o.start === null ? action.days * 1440 : action.minutes,
    )
    skip[next] = { ...skip[next], ...shifted }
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
        actual.section === row.section &&
        actual.parent === row.parent &&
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

// The patch for a drag describes the drop target in local time. If the
// user grabbed an exception, its date and length do not describe the master.
// Pass the movement between the two displayed slots through the same path
// as a group drag so previously moved occurrences keep their own offsets.
export function applyScopedEdit(data: Snapshot, edit: Edit, scope: Scope) {
  const { occ, patch } = edit
  if (
    scope !== 'one' &&
    occ.recurring &&
    occ.date &&
    patch &&
    (patch.date !== undefined || patch.start !== undefined) &&
    patch.date !== null &&
    patch.rule === undefined &&
    patch.done === undefined &&
    patch.abandoned === undefined &&
    (patch.start === undefined || (patch.start === null) === (occ.start === null))
  ) {
    const { date, start, ...fields } = patch
    // Grid drags also send the original length. A resize changes it explicitly.
    if (fields.duration === occ.duration) delete fields.duration
    const days = distance(occ.date, date ?? occ.date)
    const minutes = days * 1440 + (start ?? occ.start ?? 0) - (occ.start ?? 0)
    return applyBulk(data, [occ], { kind: 'drag', minutes, days, fields }, { [occ.id]: scope })
  }
  const next = applyEdits(data, [edit], scope)
  return patch === null ? collectDeleted(data, next, [[occ]], { [occ.id]: scope }) : next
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
    const whole = new Set<string>()
    for (const [o] of groups) {
      const scope = Object.hasOwn(scopes, o.id) ? scopes[o.id] : 'one'
      requireTrue(
        permittedScopes(data, o, action).includes(scope),
        'Choose which occurrences to copy.',
        'Выберите повторы для копирования.',
      )
      if (scope === 'all') whole.add(o.id)
    }
    const next = duplicate(
      data,
      groups.map(([o]) => o),
      whole,
    )
    const extra = groups.flatMap((g) => (whole.has(g[0].id) ? [] : g.slice(1)))
    if (!extra.length) return next
    // A selected child series already copied in full must not be copied a
    // second time as part of another occurrence of its parent.
    const original = whole.size ? { ...data, tasks: data.tasks.filter((t) => !whole.has(t.id)) } : data
    for (const o of extra)
      next.tasks.push(...duplicate(original, [o]).tasks.slice(original.tasks.length))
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
  let next = data
  let movedTasks: Map<string, Task> | undefined
  if (action.kind === 'list') {
    const list = data.lists.find((l) => l.id === action.list && !l.archived)
    requireTrue(
      list && (!action.section || list.sections?.some((sec) => sec.id === action.section)),
      'Select an existing list and section.',
      'Выберите существующий список и секцию.',
    )
    // The first column includes older tasks without a section. Choosing the
    // same destination must not move those tasks to the end of the column.
    const resolve = sectionResolver(list)
    const target = resolve(action.section)
    const roots = groups
      .filter(([o]) =>
        o.recurring ? scopes[o.id] === 'all' : o.list !== list.id || resolve(o.section) !== target,
      )
      .map(([o]) => o.id)
    // Transfer the entire selection once, including descendants. A task in
    // an independent section stays linked when its parent moves within a list.
    if (roots.length) next = transfer(data, roots, action.list, action.section)
    if (rows.every((o) => !o.recurring)) return next
    if (roots.length) {
      movedTasks = new Map(next.tasks.map((t) => [t.id, t]))
      // Only a real change of the series destination conflicts. A child in
      // its own section can stay there while its parent moves in the list.
      for (const [row] of groups) {
        if (!row.recurring || scopes[row.id] === 'all') continue
        const before = sources.get(row.id)!
        const moved = movedTasks.get(row.id)!
        requireTrue(
          before.list === moved.list && resolve(before.section) === resolve(moved.section),
          'Moving the parent would move the entire subtask series. Select just the subtask or choose its entire series.',
          'Вместе с родителем переместится вся серия подзадачи. Оставьте в выделении только подзадачу или выберите для неё всю серию.',
        )
      }
    }
  }
  const common: Edit[] = []
  const plain = new Map<string, Task | null>()
  for (const group of groups) {
    const source = sources.get(group[0].id)!
    const row: Occurrence = principal(group, action, source)
    if (!row.recurring && action.kind === 'list') continue
    const allowed = permittedScopes(data, row, action)
    const scope: Scope =
      (Object.hasOwn(scopes, row.id) ? scopes[row.id] : undefined) ||
      (action.kind === 'status' ? allowed[0] : 'one')
    requireTrue(
      allowed.includes(scope),
      'Choose which occurrences to change.',
      'Выберите область изменения повтора.',
    )
    const broad: boolean = row.recurring && scope !== 'one'
    if (broad && action.kind === 'status') {
      requireTrue(
        row.kind === 'task' && row.original,
        'Choose a recurring task.',
        'Выберите повторяющуюся задачу.',
      )
      plain.set(row.id, setSeriesAbandoned(source, action.value === 'open' ? null : row.original, day))
      continue
    }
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
        const patch: Patch | null =
          broad && action.kind === 'tags'
            ? { tags: changedTags(source.tags, action) }
            : bulkPatch(base, action, first, day)
        if (action.kind === 'list' && scope === 'all' && patch)
          patch.parent = movedTasks?.get(o.id)?.parent
        if (source.timeZone && patch?.date && !('start' in patch)) patch.start = o.start
        if (action.kind === 'schedule' && action.changes.zone && patch?.date && patch.start != null) {
          if (o.recurring && !broad)
            Object.assign(patch, inDeviceTime(patch.date, patch.start, action.changes.zone))
          else {
            explicitlyZoned = true
            // editTasks expects device time and converts it back to the original
            // series zone. Preserve the requested wall clock through that step
            // before assigning the new zone to just the edited series or tail.
            if (broad && source.timeZone)
              Object.assign(patch, inDeviceTime(patch.date, patch.start, source.timeZone))
          }
        }
        const single = o.recurring && scopes[o.id] === 'one' && action.kind !== 'status'
        return { occ: base, patch, single }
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
        if (action.kind === 'date' && source.timeZone && patch.date && patch.start != null) {
          // The chosen day is in device time. Keep the task anchored to its calendar zone.
          Object.assign(updated, deviceToZone(patch.date, patch.start, source.timeZone))
        } else if ('start' in patch || 'date' in patch)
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
    const split: boolean = broad && scope === 'following' && next.tasks.length > length
    const index = split ? next.tasks.length - 1 : next.tasks.findIndex((t) => t.id === row.id)
    let target = next.tasks[index]
    if (!target || action.kind === 'remove') continue
    if (explicitlyZoned && action.kind === 'schedule')
      target = { ...target, timeZone: action.changes.zone }
    if (broad && action.kind === 'tags')
      target = seriesTags(source, target, row.original!, scope, action)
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
    requireTrue(
      !groups.some(([o]) => o.recurring && scopes[o.id] !== 'all' && branches.has(o.id)),
      'Deleting the parent would delete the entire subtask series. Turn off “Include subtasks of removed parents” or choose the entire series.',
      'Вместе с родителем удалится вся серия подзадачи. Снимите флажок «Включая подзадачи удалённых родителей» или выберите для неё всю серию.',
    )
    next = normaliseTree({ ...next, tasks: next.tasks.filter((t) => !branches.has(t.id)) })
  }
  return action.kind === 'remove' ? collectDeleted(data, next, groups, scopes) : next
}
