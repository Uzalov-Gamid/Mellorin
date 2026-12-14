import {
  type Snapshot,
  type Day,
  type Task,
  type List,
  type ListOptions,
  type Smart,
  type Patch,
  type Occurrence,
  type Section,
  type Scope,
  type Edit,
  id,
  today,
  sumDays,
  editTasks,
  occurrence,
  expand,
  parseRule,
  iso,
  distance,
  keyFor,
  clock,
  newTask,
  localOccurrence,
  validDay,
} from './model'

export const smartViews: Smart[] = [
  'all',
  'today',
  'tomorrow',
  'week',
  'undated',
  'overdue',
  'completed',
  'abandoned',
]
export const smartLabels: Record<Smart, [string, string]> = {
  all: ['All tasks', 'Все задачи'],
  today: ['Today', 'Сегодня'],
  tomorrow: ['Tomorrow', 'Завтра'],
  week: ['Next 7 days', 'Ближайшие 7 дней'],
  undated: ['Unscheduled', 'Без даты'],
  overdue: ['Overdue', 'Просрочено'],
  completed: ['Completed', 'Выполненные'],
  abandoned: ['Won’t do', 'Не буду делать'],
}
export const priorityLabels: [string, string][] = [
  ['No priority', 'Без приоритета'],
  ['Low', 'Низкий'],
  ['Medium', 'Средний'],
  ['High', 'Высокий'],
]
export const closed = (t: Pick<Task, 'done' | 'abandoned'>) => !!(t.done || t.abandoned)
export const searchKey = (s: string) => s.toLocaleLowerCase().replaceAll('ё', 'е').trim()
export const searchable = (v: Task | Occurrence) =>
  searchKey([v.title, v.notes, ...v.tags, ...v.checks.map((c) => c.title)].join(' '))
export function smartMatch(o: Occurrence, smart: Smart, day: Day) {
  switch (smart) {
    case 'today':
      return o.date === day
    case 'tomorrow':
      return o.date === sumDays(day, 1)
    case 'week':
      return !!o.date && o.date >= day && o.date <= sumDays(day, 6)
    case 'undated':
      return !o.date && !closed(o)
    case 'overdue':
      return !!o.date && o.date < day && !closed(o) && o.kind === 'task'
    case 'completed':
      return o.done
    case 'abandoned':
      return !!o.abandoned
    case 'all':
      return true
  }
}

// Lists show one active representative of a series. A dated view shows actual occurrences.
export function representative(task: Task, day = today()): Occurrence {
  if (!task.rule || !task.date) return localOccurrence(task)
  const rule = parseRule(task.date, task.rule)
  const first = task.timeZone ? sumDays(day, -1) : day
  let d = rule.after(new Date(first), true)
  const extras = task.extra?.filter((x) => x >= first).sort() || []
  let next: Occurrence | undefined
  const limit = Object.keys(task.skip).length + (task.timeZone ? 2 : 0)
  for (let n = 0; d && n <= limit; n++) {
    const date = iso(d)
    if (task.until && date > task.until) break
    const o = localOccurrence(task, date)
    if (task.skip[date] !== null && !closed(o) && o.date && o.date >= day) {
      if (!next?.date || next.date > o.date) next = o
      if (!task.skip[date]?.date) break
    }
    d = rule.after(d)
  }
  for (const date of new Set([...Object.keys(task.skip), ...extras])) {
    if (task.skip[date] === null || (task.until && date > task.until)) continue
    const o = localOccurrence(task, date)
    if (!closed(o) && o.date && o.date >= day && (!next?.date || next.date > o.date)) next = o
  }
  if (next) return next
  let last = rule.before(new Date(task.until && task.until < day ? task.until : day), true)
  while (last && task.skip[iso(last)] === null) last = rule.before(last)
  const extra = task.extra
    ?.filter((d) => d <= day && task.skip[d] !== null && (!task.until || d <= task.until))
    .sort()
    .at(-1)
  if (extra && (!last || extra > iso(last))) return localOccurrence(task, extra)
  if (last) return localOccurrence(task, iso(last))
  const firstDate = rule.after(new Date(task.date), true)
  return localOccurrence(task, firstDate ? iso(firstDate) : task.date)
}
export function catalogue(data: Snapshot, smart: Smart = 'all', day = today()) {
  const names = new Set(data.lists.filter((l) => !l.archived).map((l) => l.id))
  const live = data.tasks.filter(
    (v) =>
      names.has(v.list) || (v.rule && Object.values(v.skip).some((p) => p?.list && names.has(p.list))),
  )
  if (smart === 'today' || smart === 'tomorrow' || smart === 'week') {
    const first = smart === 'tomorrow' ? sumDays(day, 1) : day
    return expand(live, first, smart === 'week' ? sumDays(day, 6) : first).filter(
      (o) => names.has(o.list) && smartMatch(o, smart, day),
    )
  }
  if (smart === 'completed' || smart === 'abandoned')
    return live.flatMap((task) =>
      (task.rule
        ? Object.keys(task.skip)
            .filter((d) => task.skip[d] !== null)
            .map((d) => localOccurrence(task, d))
        : [localOccurrence(task)]
      ).filter((o) => names.has(o.list) && smartMatch(o, smart, day)),
    )
  return live.flatMap((t) => {
    const o = representative(t, day)
    if (t.rule && o.original && (t.skip[o.original] === null || (t.until && o.original > t.until)))
      return []
    return names.has(o.list) && smartMatch(o, smart, day) ? [o] : []
  })
}
export function groupedLists(lists: List[]) {
  const folders = new Map<string, List[]>()
  for (const list of lists.filter((l) => !l.archived)) {
    const name = list.folder || ''
    if (!folders.has(name)) folders.set(name, [])
    folders.get(name)!.push(list)
  }
  return [...folders].sort(([a], [b]) => +!!a - +!!b)
}
export function replaceList(s: Snapshot, list: List) {
  return { ...s, lists: s.lists.map((l) => (l.id === list.id ? list : l)) }
}
export function reorder<T extends { id: string }>(values: T[], item: T, before?: string): T[] {
  if (item.id === before) return values
  const rest = values.filter((v) => v.id !== item.id)
  const index = rest.findIndex((v) => v.id === before)
  rest.splice(index < 0 ? rest.length : index, 0, item)
  return rest
}
export function saveSection(list: List, section: Section, before?: string) {
  const sections = list.sections || []
  return {
    ...list,
    sections: sections.some((s) => s.id === section.id)
      ? sections.map((s) => (s.id === section.id ? section : s))
      : reorder(sections, section, before),
  }
}
export function removeSection(s: Snapshot, list: List, key: string): Snapshot {
  const result = replaceList(s, { ...list, sections: list.sections?.filter((v) => v.id !== key) })
  return {
    ...result,
    tasks: s.tasks.map((t) =>
      t.list === list.id && t.section === key ? { ...t, section: undefined } : t,
    ),
  }
}
export function branchIds(tasks: Task[], ids: string[]) {
  const selected = new Set(ids)
  const children = new Map<string, string[]>()
  for (const t of tasks)
    if (t.parent) {
      let values = children.get(t.parent)
      if (!values) children.set(t.parent, (values = []))
      values.push(t.id)
    }
  for (const item of selected) for (const child of children.get(item) || []) selected.add(child)
  return selected
}
export function parentsFor(tasks: Task[], ids: string[], list: string) {
  const invalid = branchIds(tasks, ids)
  return tasks.filter((t) => t.list === list && t.kind === 'task' && !invalid.has(t.id))
}
export function linkTasks(s: Snapshot, ids: string[], parent?: string): Snapshot {
  const selection = new Set(ids)
  const link = s.tasks.find((t) => t.id === parent)
  if (
    parent &&
    (!link ||
      link.kind !== 'task' ||
      branchIds(s.tasks, ids).has(parent) ||
      s.tasks.some((t) => selection.has(t.id) && t.list !== link.list))
  )
    return s
  const next = link ? branchIds(s.tasks, ids) : selection
  return {
    ...s,
    tasks: s.tasks.map((t) =>
      next.has(t.id)
        ? {
            ...t,
            ...(link ? { section: link.section } : {}),
            ...(selection.has(t.id) ? { parent } : {}),
          }
        : t,
    ),
  }
}
export function transfer(
  s: Snapshot,
  ids: string[],
  list: string,
  section?: string,
  before?: string,
  preserveRank = false,
): Snapshot {
  const dest = s.lists.find((l) => l.id === list && !l.archived)
  if (!dest || (section && !dest.sections?.some((v) => v.id === section))) return s
  const selected = branchIds(s.tasks, ids)
  if (before && selected.has(before)) return s
  const tasks = s.tasks.map((t) => {
    if (!selected.has(t.id)) return t
    const same = t.list === list && (t.section || '') === (section || '')
    return {
      ...t,
      list,
      section: section || undefined,
      parent: t.parent && (same || selected.has(t.parent)) ? t.parent : undefined,
    }
  })
  if (preserveRank) return { ...s, tasks }
  const compare = (a: Task, b: Task) => (a.rank ?? a.created) - (b.rank ?? b.created)
  const order = tasks
    .filter((t) => t.list === list && (t.section || '') === (section || '') && !selected.has(t.id))
    .sort(compare)
  const index = order.findIndex((t) => t.id === before)
  order.splice(
    index < 0 ? order.length : index,
    0,
    ...tasks.filter((t) => selected.has(t.id)).sort(compare),
  )
  const ranks = new Map(order.map((v, i) => [v.id, i]))
  return {
    ...s,
    tasks: tasks.map((t) =>
      ranks.has(t.id) && ranks.get(t.id) !== t.rank ? { ...t, rank: ranks.get(t.id) } : t,
    ),
  }
}
export function duplicate(s: Snapshot, items: Occurrence[]) {
  const selected = branchIds(
    s.tasks,
    items.map((o) => o.id),
  )
  const ids = new Map(Array.from(selected, (v) => [v, id()]))
  const roots = new Map(items.map((o) => [o.id, o]))
  const copies = s.tasks
    .filter((t) => selected.has(t.id))
    .map((task, i): Task => {
      const row = roots.get(task.id) || occurrence(task)
      const { recurring: _, original, key, ...fields } = row
      return {
        ...newTask(task.list),
        ...fields,
        id: ids.get(task.id)!,
        parent: task.parent ? (ids.get(task.parent) ?? task.parent) : undefined,
        rank: undefined,
        source: undefined,
        created: Date.now() + i,
        done: false,
        abandoned: false,
        completedOn: undefined,
        completedUndated: undefined,
        checks: row.checks.map((c) => ({ ...c, id: id(), done: false })),
      }
    })
  return { ...s, tasks: [...s.tasks, ...copies] }
}
export function normaliseTree(s: Snapshot): Snapshot {
  const tasks = new Map(s.tasks.map((t) => [t.id, t]))
  const lists = new Map(s.lists.map((l) => [l.id, new Set(l.sections?.map((section) => section.id))]))
  let modified = false
  const next = s.tasks.map((t) => {
    const parent = t.parent ? tasks.get(t.parent) : undefined
    const unbind =
      t.parent && (!parent || parent.list !== t.list || t.parent === t.id || parent.kind !== 'task')
    const invalid = t.section && !lists.get(t.list)?.has(t.section)
    if (!unbind && !invalid) return t
    modified = true
    return { ...t, ...(unbind ? { parent: undefined } : {}), ...(invalid ? { section: undefined } : {}) }
  })
  return modified ? { ...s, tasks: next } : s
}

export function completion(o: Occurrence, status: 'done' | 'abandoned' | 'open', day = today()): Patch {
  const complete = status !== 'open'
  return {
    done: status === 'done',
    abandoned: status === 'abandoned',
    completedOn: complete ? day : undefined,
    ...(!o.date && complete
      ? { date: day, start: null, completedUndated: true }
      : !complete && o.completedUndated
        ? { date: null, start: null, completedUndated: false }
        : {}),
  }
}
export function applyEdits(s: Snapshot, edits: Edit[], scope: Scope = 'one', day = today()): Snapshot {
  let next = editTasks(s, edits, scope)
  const lookup = edits.length > 3 ? new Map(s.tasks.map((t) => [t.id, t])) : null
  const completedThrough = new Map<Task, Day>()
  for (const { occ, patch } of edits) {
    const original = lookup ? lookup.get(occ.id) : s.tasks.find((t) => t.id === occ.id)
    if (!original) continue
    if (patch && !original.rule && (patch.list !== undefined || 'section' in patch)) {
      next = transfer(next, [occ.id], patch.list || occ.list, patch.section)
    }
    if (patch && 'parent' in patch && !original.rule) next = linkTasks(next, [occ.id], patch.parent)
    if (
      patch?.done &&
      occ.recurring &&
      occ.original &&
      original.date &&
      (occ.repeatFrom || s.settings[0].recurrence) === 'completion'
    ) {
      const last = completedThrough.get(original)
      if (!last || occ.original > last) completedThrough.set(original, occ.original)
    }
  }
  // Splitting changes the tail's ID. Split each series once, after its last
  // selected completion, so earlier marks and unselected gaps stay in place.
  const tails: Edit[] = []
  for (const [task, last] of completedThrough) {
    if (!task.date || last === day) continue
    const following = parseRule(task.date, task.rule).after(new Date(last))
    if (!following) continue
    const date = iso(following)
    if (task.until && date > task.until) continue
    tails.push({ occ: occurrence(task, date), patch: { date: sumDays(date, distance(last, day)) } })
  }
  if (tails.length) next = editTasks(next, tails, 'following')
  return normaliseTree(next)
}
export function asText(items: Occurrence[]) {
  return items
    .map((o) =>
      [
        o.date,
        o.start != null ? clock(o.start) : '',
        o.title,
        o.tags.map((v) => '#' + v).join(' '),
        o.notes,
      ]
        .filter(Boolean)
        .join(' '),
    )
    .join('\n')
}
export function taskRef(o: Occurrence) {
  return (
    'mellorin://task/' +
    encodeURIComponent(o.id) +
    (o.recurring && o.original ? '?date=' + o.original : '')
  )
}
export function resolveRef(s: Snapshot, value: string): Occurrence | undefined {
  const target = /^mellorin:\/\/task\/([^?]+)(?:\?date=(\d{4}-\d{2}-\d{2}))?$/.exec(value.trim())
  if (!target || (target[2] && !validDay(target[2]))) return
  let key
  try {
    key = decodeURIComponent(target[1])
  } catch {
    return
  }
  const task = s.tasks.find((t) => t.id === key)
  if (!task) return
  if (!target[2]) return localOccurrence(task)
  if (!task.rule) return
  const date = task.skip[target[2]]?.date || target[2]
  return expand([task], sumDays(date, -1), sumDays(date, 1)).find(
    (o) => o.key === keyFor(task, target[2]),
  )
}

export type TreeRow = { o: Occurrence; depth: number }
export function hierarchy(rows: Occurrence[], flat = false): TreeRow[] {
  if (flat) return rows.map((o) => ({ o, depth: 0 }))
  const parents = new Set(rows.map((o) => o.id))
  const children = new Map<string, Occurrence[]>()
  for (const row of rows)
    if (row.parent && parents.has(row.parent)) {
      if (!children.has(row.parent)) children.set(row.parent, [])
      children.get(row.parent)!.push(row)
    }
  const seen = new Set<string>(),
    result: TreeRow[] = []
  function append(root: Occurrence) {
    const queue = [{ o: root, depth: 0 }]
    while (queue.length) {
      const node = queue.pop()!
      if (seen.has(node.o.key)) continue
      seen.add(node.o.key)
      result.push(node)
      const branch = children.get(node.o.id)
      if (!branch) continue
      // Multiple occurrences of a repeating parent share a single subtree.
      children.delete(node.o.id)
      for (let i = branch.length - 1; i >= 0; i--) queue.push({ o: branch[i], depth: node.depth + 1 })
    }
  }
  for (const o of rows) if (!o.parent || !parents.has(o.parent)) append(o)
  // Cycles in imported data must not hide an entire branch.
  if (result.length !== rows.length) for (const o of rows) if (!seen.has(o.key)) append(o)
  return result
}
export type Column = { id: string; title: string; items: Occurrence[]; list?: string; section?: string }

function due(o: Occurrence) {
  if (!o.date) return null
  // The range of an all-day task is inclusive in the editor. Its storage
  // duration ends at midnight on the day *after* the final day.
  return (
    Date.parse(o.date) / 60000 +
    (o.start === null ? Math.max(0, Math.ceil(o.duration / 1440) - 1) * 1440 : o.start + o.duration)
  )
}

export function columnsFor(
  s: Snapshot,
  rows: Occurrence[],
  list: List | undefined,
  view: ListOptions,
  ru: boolean,
  day = today(),
  folder?: string,
): Column[] {
  const columns = new Map<string, Column>()
  const get = (id: string, title: string, owner?: string, section?: string) => {
    const col: Column = columns.get(id) || {
      id,
      title,
      items: [],
      ...(owner ? { list: owner, section } : {}),
    }
    columns.set(id, col)
    return col
  }
  const text = (en: string, r: string) => (ru ? r : en)
  const groups = view.group || 'section'
  const records = new Map(s.tasks.map((t) => [t.id, t]))
  const index = new Map(rows.map((o) => [o.id, o]))
  const ownerGroups = new Map<string, Map<string, Column>>()
  if (groups === 'section') {
    for (const l of list ? [list] : s.lists) {
      if (l.archived || (folder && l.folder !== folder)) continue
      const group = new Map<string, Column>()
      group.set('', get(list ? '' : l.id, list ? text('Unsectioned', 'Без секции') : l.title, l.id))
      for (const section of l.sections || []) {
        const key = list ? section.id : l.id + ':' + section.id
        group.set(
          section.id,
          get(key, list ? section.title : l.title + ' · ' + section.title, l.id, section.id),
        )
      }
      ownerGroups.set(l.id, group)
    }
  } else if (groups === 'priority') {
    for (const n of [3, 2, 1, 0]) get('' + n, text(...priorityLabels[n]))
  } else if (groups === 'none') get('all', text('Tasks', 'Задачи'))
  // Resolve each parent chain once. A reverse-ordered chain of thousands of
  // imported subtasks must not walk back to its root for every single row.
  const roots = new Map<string, Occurrence>()
  function rootOf(row: Occurrence) {
    if (!row.parent) return row
    const parent = index.get(row.parent)
    if (!parent) return row
    const known = roots.get(parent.id)
    if (known) return known
    let root = parent
    const path = new Set<string>()
    while (!path.has(root.id)) {
      const cached = roots.get(root.id)
      if (cached) {
        root = cached
        break
      }
      path.add(root.id)
      const next = root.parent ? index.get(root.parent) : undefined
      if (!next) break
      root = next
    }
    for (const id of path) roots.set(id, root)
    return root
  }
  for (const row of rows) {
    const root = rootOf(row)
    if (groups === 'section') {
      const owner = ownerGroups.get(root.list)
      const group = owner?.get(root.section || '') || owner?.get('')
      group?.items.push(row)
    } else if (groups === 'none') get('all', text('Tasks', 'Задачи')).items.push(row)
    else if (groups === 'priority')
      get('' + root.priority, text(...priorityLabels[root.priority])).items.push(row)
    else if (groups === 'tag') {
      const tags = new Set(root.tags.map((t) => t.trim()).filter(Boolean))
      if (!tags.size) get('', text('No tag', 'Без метки')).items.push(row)
      for (const tag of tags) get(tag, '#' + tag).items.push(row)
    } else if (groups === 'date') {
      const end = due(root)
      const delta = end === null ? null : Math.floor((end - Date.parse(day) / 60000) / 1440)
      const [key, title] =
        delta === null
          ? ['9', text('No date', 'Без даты')]
          : delta < 0
            ? closed(root)
              ? ['5', text('Earlier', 'Раньше')]
              : ['0', text('Overdue', 'Просрочено')]
            : delta === 0
              ? ['1', text('Today', 'Сегодня')]
              : delta === 1
                ? ['2', text('Tomorrow', 'Завтра')]
                : delta <= 7
                  ? ['3', text('Next 7 days', 'Ближайшие 7 дней')]
                  : ['4', text('Later', 'Позже')]
      get(key, title).items.push(row)
    } else {
      const ms = records.get(root.id)?.created
      const delta = ms ? distance(day, localDay(ms)) : null
      const [key, title] =
        delta === null
          ? ['9', text('No creation date', 'Нет даты создания')]
          : delta === 0
            ? ['0', text('Today', 'Сегодня')]
            : delta === -1
              ? ['1', text('Yesterday', 'Вчера')]
              : delta > 0
                ? ['4', text('Future', 'Будущие')]
                : delta >= -7
                  ? ['2', text('Last 7 days', 'Последние 7 дней')]
                  : ['3', text('Earlier', 'Раньше')]
      get(key, title).items.push(row)
    }
  }
  const titleOrder = new Intl.Collator(ru ? 'ru' : 'en', { numeric: true, sensitivity: 'base' })
  const result = [...columns.values()]
  if (groups === 'date' || groups === 'created') result.sort((a, b) => a.id.localeCompare(b.id))
  if (groups === 'tag') result.sort((a, b) => +!a.id - +!b.id || titleOrder.compare(a.id, b.id))
  const dir = (view.descending ?? ['created', 'priority', 'modified'].includes(view.sort || '')) ? -1 : 1
  const time = (o: Occurrence) => records.get(o.id)?.created || 0
  const compare = (x: number | null | undefined, y: number | null | undefined) =>
    x == null || y == null ? +(x == null) - +(y == null) : dir * (x - y)
  const rank = (a: Occurrence, b: Occurrence) => (a.rank ?? time(a)) - (b.rank ?? time(b))
  const chronological = !view.sort && !list && !folder && s.settings[0].smart === 'today'
  for (const group of result)
    group.items.sort((a, b) => {
      const delta = +closed(a) - +closed(b)
      if (delta) return delta
      let sorted = 0
      switch (view.sort) {
        case 'date':
          sorted = compare(due(a), due(b))
          break
        case 'priority':
          sorted = compare(a.priority || null, b.priority || null)
          break
        case 'created':
          sorted = compare(time(a) || null, time(b) || null)
          break
        case 'modified':
          sorted = compare(records.get(a.id)?.modified, records.get(b.id)?.modified)
          break
        case 'title':
          sorted = dir * titleOrder.compare(a.title, b.title)
          break
        default:
          if (chronological) sorted = (a.start ?? -1) - (b.start ?? -1)
      }
      return sorted || rank(a, b)
    })
  return result
}
function localDay(ms: number) {
  const date = new Date(ms)
  return new Date(ms - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}
