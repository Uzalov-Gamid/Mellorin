import { type Task, type Snapshot, type Edit, type Scope, isSingle } from './model'
import { sameRecord } from './storage'
import { applyScopedEdit, setSeriesAbandoned } from './toolsBulk'

// Hold only the records touched inside the card. Other windows can update
// unrelated tasks while a draft is open, including while it is stashed.
export type CardChanges = {
  rows: Map<string, { before?: Task; after?: Task }>
  trash: Snapshot['trash']
}

export function cardChanges(base: Snapshot, next: Snapshot, owner: string): CardChanges | undefined {
  const rows: CardChanges['rows'] = new Map()
  const old = new Map(base.tasks.map((task) => [task.id, task]))
  for (const after of next.tasks) {
    const before = old.get(after.id)
    old.delete(after.id)
    if (after.id !== owner && !sameRecord(before, after)) rows.set(after.id, { before, after })
  }
  for (const [id, before] of old) if (id !== owner) rows.set(id, { before })
  const trash = next.trash.slice(base.trash.length).filter((entry) => rows.get(entry.task.id)?.before)
  return rows.size || trash.length ? { rows, trash } : undefined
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
  for (const task of data.tasks) {
    const row = changes.rows.get(task.id)
    if (!row) tasks.push(task)
    else if (row.after) tasks.push(row.after)
  }
  for (const { before, after } of changes.rows.values()) if (!before && after) tasks.push(after)
  return { ...data, tasks, trash: changes.trash.length ? [...data.trash, ...changes.trash] : data.trash }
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
    for (const { after } of changes.rows.values()) {
      if (after && (after.reminder || Object.values(after.skip).some((day) => day?.reminder)))
        return true
    }
  return false
}
