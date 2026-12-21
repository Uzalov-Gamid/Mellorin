import {
  type Snapshot,
  type Day,
  type Occurrence,
  type Scope,
  type Task,
  type TrashEntry,
  id,
  newTask,
  occurrence,
  localOccurrence,
  editTasks,
  difference,
} from './model'
import { normaliseTree, branchIds } from './lists'
import { sameRecord } from './storage'

// Only explicit deletions go through here. Replacing a backup, splitting a
// series, undoing an edit or removing a date must never populate Trash.
export function collectDeleted(
  before: Snapshot,
  after: Snapshot,
  groups: Occurrence[][],
  scopes: Record<string, Scope>,
): Snapshot {
  const remaining = new Map(after.tasks.map((t) => [t.id, t]))
  const selected = new Map(groups.map((g) => [g[0].id, g]))
  const lists = new Map(before.lists.map((l) => [l.id, l.title]))
  const children = new Map<string, string[]>()
  for (const t of before.tasks)
    if (t.parent && !remaining.has(t.parent)) {
      if (!children.has(t.parent)) children.set(t.parent, [])
      children.get(t.parent)!.push(t.id)
    }
  const deletedAt = Date.now()
  const entries: TrashEntry[] = []
  function save(task: Task, scope: Scope, original?: Day) {
    const list = original ? task.skip[original]?.list || task.list : task.list
    entries.push({
      id: id(),
      deletedAt,
      task,
      scope,
      original,
      listTitle: lists.get(list),
      children: children.get(task.id),
    })
  }
  for (const t of before.tasks) {
    const group = selected.get(t.id)
    const current = remaining.get(t.id)
    if (current && !group) continue
    const original = group?.[0].original
    if (current && scopes[t.id] !== 'following') {
      for (const { original: d } of group!) {
        if (!d || current.skip[d] !== null || t.skip[d] === null) continue
        save({ ...t, skip: t.skip[d] ? { [d]: t.skip[d] } : {} }, 'one', d)
      }
      continue
    }
    // editTasks preserves completed history as standalone tasks for a
    // broad deletion. Reopening its series must not duplicate that history.
    const skip = { ...t.skip }
    if (original && t.rule && scopes[t.id] !== 'one') {
      for (const [d, p] of Object.entries(skip))
        if (d !== original && (!current || d > original) && (p?.done || p?.abandoned)) skip[d] = null
    }
    if (current && original) save({ ...t, skip }, 'following', original)
    else save({ ...t, skip }, 'all')
  }
  return entries.length ? { ...after, trash: [...after.trash, ...entries] } : after
}

function repairLinks(s: Snapshot, t: Task) {
  const lists = new Map(s.lists.filter((l) => !l.archived).map((l) => [l.id, l]))
  const fallback = lists.get('inbox') || lists.values().next().value || s.lists[0]
  const target = lists.get(t.list) || fallback
  const parents = new Map(s.tasks.map((task) => [task.id, task]))
  const skip = { ...t.skip }
  for (const [d, p] of Object.entries(skip))
    if (p) {
      const list = p.list ? lists.get(p.list) || fallback : target
      const parent = p.parent ? parents.get(p.parent) : undefined
      const orphan =
        p.parent && (!parent || parent.list !== list.id || parent.kind !== 'task' || parent.id === t.id)
      skip[d] = {
        ...p,
        ...(p.list ? { list: list.id } : {}),
        ...(p.section && !list.sections?.some((v) => v.id === p.section) ? { section: '' } : {}),
        ...(orphan ? { parent: '' } : {}),
      }
    }
  const source = s.sources.some((v) => v.id === t.source) ? t.source : undefined
  return { ...t, list: target.id, source, skip }
}

function restoreOne(t: Task, current: Task | undefined, d: Day): Task {
  const saved = localOccurrence(t, d)
  if (
    current &&
    current.rule === t.rule &&
    current.date === t.date &&
    current.skip[d] === null &&
    (!current.until || d <= current.until) &&
    (!t.extra?.includes(d) || current.extra?.includes(d))
  ) {
    const skip = { ...current.skip }
    delete skip[d]
    const patch = { ...t.skip[d], ...difference(localOccurrence({ ...current, skip }, d), saved) }
    if (Object.keys(patch).length) skip[d] = patch
    return { ...current, skip }
  }
  // The original slot may have disappeared or been reused in the meantime.
  const { key, original, recurring, showRepeatIcon, source, id: oldId, ...fields } = saved
  return { ...newTask(fields.list), ...fields }
}

function restoreTail(s: Snapshot, t: Task, current: Task | undefined, d: Day) {
  const base = { ...s, tasks: [t] }
  const occ = occurrence(t, d)
  const head = editTasks(base, [{ occ, patch: null }], 'following').tasks.find((v) => v.id === t.id)
  if (
    current &&
    head &&
    sameRecord({ ...head, modified: current.modified, skip: current.skip }, current)
  ) {
    const skip = Object.fromEntries(Object.entries(t.skip).filter(([day]) => day >= d))
    return { ...t, skip: { ...current.skip, ...skip } }
  }
  // Preserve any edits to the retained series. Reuse the recurrence engine
  // for COUNT, RDATE, time zones and the remaining overrides.
  const tail = editTasks(base, [{ occ, patch: {} }], 'following').tasks.at(-1)!
  return { ...tail, id: id(), uid: undefined }
}

export function restoreTrashed(s: Snapshot, entryId: string): Snapshot {
  const entry = s.trash.find((v) => v.id === entryId)
  if (!entry) return s
  const { scope, original, children } = entry
  const saved = repairLinks(s, entry.task)
  const current = s.tasks.find((t) => t.id === saved.id)
  let restored: Task = saved
  if (scope === 'one' && original) restored = restoreOne(saved, current, original)
  else if (scope === 'following' && original) restored = restoreTail(s, saved, current, original)
  else if (current || (saved.uid && s.tasks.some((t) => t.uid === saved.uid)))
    restored = { ...saved, id: id(), uid: undefined, source: undefined }
  let tasks =
    current && restored.id === current.id
      ? s.tasks.map((v) => (v === current ? restored : v))
      : [...s.tasks, restored]
  if (children?.length && restored.kind === 'task') {
    const links = new Set(children)
    const unsafe = branchIds(tasks, children).has(restored.id)
    if (!unsafe)
      tasks = tasks.map((v) =>
        links.has(v.id) && !v.parent && v.list === restored.list ? { ...v, parent: restored.id } : v,
      )
  }
  return normaliseTree({ ...s, tasks, trash: s.trash.filter((v) => v.id !== entryId) })
}
