import {
  type Snapshot,
  type Day,
  type Occurrence,
  type Smart,
  type Arrangement,
  today,
  newTask,
  validDay,
} from './model'
import {
  type TreeRow,
  catalogue,
  closed,
  hierarchy,
  priorityLabels,
  resolveRef,
  searchKey,
  searchable,
  smartLabels,
  smartViews,
} from './lists'
import { displayTitle, meetingFor } from './meeting'

type Route = { list?: string; smart?: Smart; query?: string }
export type SearchHit = {
  id: string
  name: string
  hint: string
  snippet: string
  target: Occurrence | Route
  rank: number
}
export type SearchGroup = 'tasks' | 'notes' | 'lists' | 'tags' | 'filters'
export const groupLabels: Record<SearchGroup, [string, string]> = {
  tasks: ['Tasks', 'Задачи'],
  notes: ['Notes', 'Заметки'],
  lists: ['Lists', 'Списки'],
  tags: ['Tags', 'Теги'],
  filters: ['Filters', 'Фильтры'],
}
function matchText(value: string) {
  return searchKey(value).replace(/\s+/gu, ' ')
}
function detailsFor(o: Occurrence, notes = o.notes) {
  return [notes, ...o.checks.map((v) => v.title), ...o.tags.map((v) => '#' + v)].join(' ')
}
export function excerpt(details: string, words: string[]) {
  const line = details.replace(/\s+/gu, ' ').trim()
  const key = matchText(line)
  const hits = words.map((word) => key.indexOf(word)).filter((n) => n >= 0)
  if (!hits.length) return ''
  const first = Math.max(0, Math.min(...hits) - 30),
    last = Math.min(line.length, first + 115)
  return (first ? '…' : '') + line.slice(first, last) + (last < line.length ? '…' : '')
}
export function findEntries(s: Snapshot, q: string, ru = false, day = today()) {
  const needle = matchText(q)
  const words = needle.split(' ')
  const groups = new Map<SearchGroup, SearchHit[]>()
  function add(
    group: SearchGroup,
    id: string,
    name: string,
    target: Occurrence | Route,
    hint = '',
    details = '',
  ) {
    const label = matchText(name),
      haystack = label + ' ' + matchText(details)
    if (!words.every((word) => haystack.includes(word))) return
    const rank = label === needle ? 0 : label.startsWith(needle) ? 1 : label.includes(needle) ? 2 : 3
    // Match the original text, then hide meeting URLs before a snippet can split a token.
    if ('notes' in target) {
      const meeting = meetingFor(target, true)
      if (meeting) {
        name = meeting.title
        details = detailsFor(target, meeting.preview)
      }
    }
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group)!.push({ id, name, target, hint, rank, snippet: excerpt(details, words) })
  }
  const linkDate = /^mellorin:\/\/task\/[^?]+\?date=(.+)$/.exec(q.trim())
  if (linkDate && !validDay(linkDate[1])) return groups
  const route = resolveRef(s, q)
  if (route) {
    const l = s.lists.find((l) => l.id === route.list && !l.archived)
    if (l)
      groups.set(route.kind === 'note' ? 'notes' : 'tasks', [
        { id: route.key, name: displayTitle(route), target: route, hint: l.title, rank: 0, snippet: '' },
      ])
    return groups
  }
  if (!needle) return groups
  const lists = new Map(s.lists.filter((l) => !l.archived).map((l) => [l.id, l]))
  const tags = new Set(s.settings[0].savedTags),
    folders = new Set(s.settings[0].savedFolders)
  for (const o of catalogue(s, 'all', day)) {
    o.tags.forEach((v) => tags.add(v))
    // Completed entries stay reachable by name in a local calendar.
    const details = detailsFor(o)
    add(o.kind === 'note' ? 'notes' : 'tasks', o.key, o.title, o, lists.get(o.list)?.title, details)
  }
  for (const l of lists.values()) {
    add('lists', 'list:' + l.id, l.title, { list: l.id }, l.folder)
    if (l.folder) folders.add(l.folder)
  }
  for (const name of folders)
    add('lists', 'folder:' + name, name, { query: 'folder:' + name }, ru ? 'Папка' : 'Folder')
  for (const tag of tags) add('tags', tag, '#' + tag, { query: '#' + tag })
  for (const smart of smartViews) {
    add(
      'filters',
      smart,
      smartLabels[smart][ru ? 1 : 0],
      { smart },
      '',
      smart === 'undated' && !ru ? 'No date' : '',
    )
  }
  const compare = new Intl.Collator(ru ? 'ru' : 'en', { sensitivity: 'base', numeric: true })
  const sortName = (hit: SearchHit) => ('title' in hit.target ? hit.target.title : hit.name)
  const sorted = new Map<SearchGroup, SearchHit[]>()
  for (const group of Object.keys(groupLabels) as SearchGroup[]) {
    const hits = groups.get(group)
    if (hits)
      sorted.set(
        group,
        hits.sort(
          (a, b) =>
            a.rank - b.rank || compare.compare(sortName(a), sortName(b)) || a.id.localeCompare(b.id),
        ),
      )
  }
  return sorted
}
export type ArrangeGroup = { key: string; label: string; rows: TreeRow[] }
export type Choice = { key: string; label: string }
export function arrangeGroups(
  s: Snapshot,
  prefs: Arrangement,
  q: string,
  ru = false,
  day: Day = today(),
) {
  const lists = s.lists.filter((l) => !l.archived)
  const by = prefs.by
  const choice = prefs[by]
  const groups: ArrangeGroup[] = []
  const tags = new Set(s.settings[0].savedTags)
  const rows = catalogue(s, 'all', day)
  const words = matchText(q).split(' ')
  const map = new Map<string, Occurrence[]>()
  for (const row of rows) {
    row.tags.forEach((v) => tags.add(v))
    if (
      closed(row) ||
      (row.date && (!prefs.overdue || row.date >= day || row.kind !== 'task')) ||
      (prefs.hideNotes && row.kind === 'note')
    )
      continue
    if (q) {
      const text = searchable(row)
      if (!words.every((word) => text.includes(word))) continue
    }
    const keys =
      by === 'tag'
        ? row.tags.length
          ? new Set(row.tags)
          : ['']
        : [by === 'list' ? row.list : '' + row.priority]
    for (const key of keys) {
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(row)
    }
  }
  if (by === 'tag' && choice) tags.add(choice)
  const choices: Choice[] =
    by === 'list'
      ? lists.map((l) => ({ key: l.id, label: l.folder ? [l.folder, l.title].join(' / ') : l.title }))
      : by === 'priority'
        ? [3, 2, 1, 0].map((n) => ({ key: '' + n, label: priorityLabels[n][ru ? 1 : 0] }))
        : [
            ...[...tags].sort((a, b) => a.localeCompare(b)).map((v) => ({ key: v, label: '#' + v })),
            { key: '', label: ru ? 'Без тега' : 'No tag' },
          ]
  const value = choices.find((c) => c.key === choice)?.key
  const created = new Map(s.tasks.map((t) => [t.id, t.created]))
  for (const { key, label } of choices) {
    if (value !== undefined && key !== value) continue
    const rows = map.get(key)
    if (!rows) continue
    rows.sort((a, b) => b.priority - a.priority || (created.get(b.id) || 0) - (created.get(a.id) || 0))
    groups.push({ key, label, rows: hierarchy(rows, !!prefs.flat) })
  }
  return { groups, choices, value }
}
export function arrangementTask(s: Snapshot, selection: Arrangement, title: string) {
  const active = s.lists.filter((l) => !l.archived)
  const list =
    (selection.by === 'list' ? active.find((l) => l.id === selection.list) : undefined) ||
    active.find((l) => l.id === s.settings[0].defaultListId) ||
    active.find((l) => !l.hidden) ||
    active[0]
  const task = newTask(list.id, null, null, title, s.settings[0].layer || 1)
  if (selection.by === 'tag' && selection.tag) task.tags = [selection.tag]
  if (selection.by === 'priority' && selection.priority && /^[0-3]$/.test(selection.priority))
    task.priority = Number(selection.priority)
  return task
}
export function foldedRows(rows: TreeRow[], folded: Set<string>, group: string) {
  let limit = Infinity
  return rows.filter(({ o, depth }) => {
    if (depth > limit) return false
    limit = folded.has(JSON.stringify([group, o.key])) ? depth : Infinity
    return true
  })
}
