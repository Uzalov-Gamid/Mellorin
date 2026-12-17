import { type Task, type Fields, type Snapshot, type Edit, type Scope, id, isSingle } from './model'
import { sameRecord } from './storage'
import { applyScopedEdit, setSeriesAbandoned } from './toolsBulk'
import { childTasks } from './editorModel'
import { branchIds } from './lists'

// Build candidates only while the link picker is open. The owner's unsaved
// parent choice matters too, otherwise two edits could close a cycle.
export function subtaskChoices(tasks: Task[], owner: string, list: string, parent?: string) {
  const excluded = branchIds(tasks, [owner])
  const byId = new Map(tasks.map((row) => [row.id, row]))
  while (parent && !excluded.has(parent)) {
    excluded.add(parent)
    parent = byId.get(parent)?.parent
  }
  return tasks.filter((row) => row.kind === 'task' && row.list === list && !excluded.has(row.id))
}

// Hold only the records touched inside the card. Other windows can update
// unrelated tasks while a draft is open, including while it is stashed.
export type CardChanges = {
  rows: Map<string, { before?: Task; after?: Task }>
  trash: Snapshot['trash']
  // Identity matters if a stashed card is reopened and edited independently.
  usedDrafts?: Map<string, { task: Task }>
}

// A choice that was valid when the menu opened may no longer be valid
// after edits in another level or window. Check just the affected paths.
export function validCardLinks(view: Snapshot, owner: string, fields: Fields, changes?: CardChanges) {
  if (!changes && !fields.parent) return true
  const rows = new Map<string, Fields>(view.tasks.map((row) => [row.id, row]))
  rows.set(owner, fields)
  const checked = new Set<string>()
  function acyclic(key: string) {
    const path = new Set<string>()
    while (!checked.has(key)) {
      if (path.has(key)) return false
      path.add(key)
      const current = rows.get(key)
      if (!current?.parent) break
      const parent = rows.get(current.parent)
      if (!parent || parent.kind !== 'task' || parent.list !== current.list) return false
      key = current.parent
    }
    for (const id of path) checked.add(id)
    return true
  }
  if (!acyclic(owner)) return false
  if (changes)
    for (const { before, after } of changes.rows.values()) {
      if (!after) continue
      const list = view.lists.find((l) => l.id === after.list)
      if (!list || (list.archived && before?.list !== list.id)) return false
      if (after.section && !list.sections?.some((section) => section.id === after.section)) return false
      if (!acyclic(after.id)) return false
    }
  return true
}

export function cardChanges(
  base: Snapshot,
  next: Snapshot,
  owner: string,
  prior?: CardChanges,
): CardChanges | undefined {
  const rows: CardChanges['rows'] = new Map()
  const old = new Map(base.tasks.map((task) => [task.id, task]))
  // A sibling may have changed remotely while we were inside a child. Do
  // not let returning from the child silently accept the new baseline.
  if (prior)
    for (const [key, row] of prior.rows) {
      if (row.before) old.set(key, row.before)
      else old.delete(key)
    }
  for (const after of next.tasks) {
    const before = old.get(after.id)
    old.delete(after.id)
    if (after.id !== owner && !sameRecord(before, after)) rows.set(after.id, { before, after })
  }
  for (const [id, before] of old) if (id !== owner) rows.set(id, { before })
  const trash = next.trash.slice(base.trash.length).filter((entry) => rows.get(entry.task.id)?.before)
  return rows.size || trash.length ? { rows, trash, usedDrafts: prior?.usedDrafts } : undefined
}

export function cardConflict(data: Snapshot, changes?: CardChanges) {
  if (!changes) return false
  const current = new Map(data.tasks.map((task) => [task.id, task]))
  for (const [id, { before }] of changes.rows) if (!sameRecord(before, current.get(id))) return true
  return false
}

export function withCardChanges(data: Snapshot, changes?: CardChanges): Snapshot {
  if (!changes) return data
  const tasks: Task[] = []
  const pending = new Map(changes.rows)
  for (const task of data.tasks) {
    const row = pending.get(task.id)
    if (!row) tasks.push(task)
    else {
      pending.delete(task.id)
      if (row.after) tasks.push(row.after)
    }
  }
  for (const { after } of pending.values()) if (after) tasks.push(after)
  return { ...data, tasks, trash: changes.trash.length ? [...data.trash, ...changes.trash] : data.trash }
}

// Conflict recovery is insert-only. Keep local work and the ancestors needed
// to reach it, never replay a deletion or edit against the other window's IDs.
export function copyCardChanges(
  view: Snapshot,
  owner: string,
  copy: Task,
  changes?: CardChanges,
  pending?: string,
): CardChanges | undefined {
  const rows: CardChanges['rows'] = new Map()
  if (changes) {
    const stored = new Map(view.tasks.map((t) => [t.id, t]))
    const copies = new Map<string, Task>()
    for (const { after } of changes.rows.values()) {
      if (!after) continue
      copies.set(after.id, after)
      const path = new Map<string, Task>()
      let next = after.parent
      while (next && next !== owner && !copies.has(next) && !path.has(next)) {
        const ancestor = stored.get(next)
        if (!ancestor) break
        path.set(next, ancestor)
        next = ancestor.parent
      }
      if (next === owner || (next && copies.has(next))) {
        for (const [key, ancestor] of path) copies.set(key, ancestor)
      }
    }
    const ids = new Map([[owner, copy.id]])
    for (const key of copies.keys()) ids.set(key, id())
    const parent = (key?: string) => (key ? ids.get(key) : undefined)
    for (const original of copies.values()) {
      const after = structuredClone(original)
      after.id = ids.get(original.id)!
      after.parent = parent(original.parent)
      after.modified = after.uid = after.source = undefined
      after.rank = undefined
      after.created = Date.now() + rows.size
      if (after.parent) after.list = copy.list
      if (!view.lists.find((l) => l.id === after.list)?.sections?.some((s) => s.id === after.section))
        after.section = undefined
      for (const patch of Object.values(after.skip)) {
        if (patch?.parent) patch.parent = parent(patch.parent) || ''
      }
      rows.set(after.id, { after })
    }
  }
  if (pending?.trim()) for (const after of childTasks(copy, [pending])) rows.set(after.id, { after })
  if (rows.size) return { rows, trash: [] }
}

export function needsScope(data: Snapshot, { occ, patch }: Edit) {
  return (
    occ.recurring &&
    (patch?.rule !== undefined || !isSingle(data, occ)) &&
    !(
      patch &&
      Object.keys(patch).every((key) =>
        ['done', 'abandoned', 'completedOn', 'completedUndated', 'checks'].includes(key),
      )
    )
  )
}

// Calendar edits and edits made from a parent must resolve repeats identically.
export function applyCardEdit(data: Snapshot, edit: Edit, scope: Scope = 'one') {
  const { occ, patch } = edit
  if (patch && !Object.keys(patch).length) return data
  const master =
    occ.recurring && occ.abandoned && patch?.abandoned === false
      ? data.tasks.find(
          (v) => v.id === occ.id && v.abandoned && (v.abandonedOn || v.date) === occ.original,
        )
      : undefined
  const base = master
    ? { ...data, tasks: data.tasks.map((t) => (t === master ? setSeriesAbandoned(t, null) : t)) }
    : data
  return applyScopedEdit(base, edit, scope)
}

export function cardReminder(changes?: CardChanges) {
  if (changes)
    for (const { before, after } of changes.rows.values()) {
      if (!after) continue
      if (after.reminder && (!before?.reminder || after.remindBefore !== before.remindBefore))
        return true
      for (const [date, patch] of Object.entries(after.skip)) {
        const old = before?.skip[date]
        if (patch?.reminder && (!old?.reminder || patch.remindBefore !== old.remindBefore)) return true
      }
    }
  return false
}
