import type { Snapshot, Task, Prefs, List } from './model'
import { sameRecord } from './storage'

export type Change = { before: Snapshot; after: Snapshot; restore?: boolean }

// A navigation change, a timer tick or a template saved inside the editor is
// independent of the last calendar edit. Undo only what that edit changed.
function priorRows<T extends { id: string }>(current: T[], expected: T[], target: T[]) {
  if (expected === target) return current
  if (current === expected) return target
  const old = new Map(expected.map((v) => [v.id, v]))
  const pending = new Map(target.map((v) => [v.id, v]))
  const rows: T[] = []
  for (const item of current) {
    const was = old.get(item.id)
    const replacement = pending.get(item.id)
    pending.delete(item.id)
    if (!was || !sameRecord(item, was) || sameRecord(was, replacement)) rows.push(item)
    else if (replacement) rows.push(replacement)
  }
  for (const row of pending.values()) if (!old.has(row.id)) rows.push(row)
  return rows
}
function priorLists(current: List[], expected: List[], target: List[], restore?: boolean) {
  if (target === expected) return current
  const views = new Map(current.map((l) => [l.id, l]))
  const earlier = new Map(expected.map((l) => [l.id, l]))
  return target.map((row) => {
    const active = views.get(row.id),
      was = earlier.get(row.id)
    if (!active || !was) return row
    if (row === was) return active
    const view = restore && sameRecord(active.view, was.view) ? row.view : active.view
    const hidden = active.hidden === was.hidden ? row.hidden : active.hidden
    return { ...row, view, hidden }
  })
}
export function replay(current: Snapshot, change: Change, redo = false): Snapshot {
  const { before, after, restore } = change
  const from = redo ? before : after,
    to = redo ? after : before
  const prefs: Prefs = { ...current.settings[0] }
  if (restore) {
    const a = from.settings[0],
      b = to.settings[0]
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Prefs>) {
      if (sameRecord(prefs[key], a[key]) && !sameRecord(a[key], b[key])) Reflect.set(prefs, key, b[key])
    }
  }
  if (!restore) {
    // Merged files may contribute folders or tags without adding a task. They
    // are part of the undoable import, unlike the current view and scroll.
    for (const key of ['savedTags', 'savedFolders'] as const) {
      const expected = from.settings[0][key],
        target = to.settings[0][key]
      if (sameRecord(prefs[key], expected) && !sameRecord(expected, target)) prefs[key] = target
    }
  }
  const lists = priorLists(current.lists, from.lists, to.lists, restore)
  if (prefs.selectedList && !lists.some((l) => l.id === prefs.selectedList && !l.archived))
    prefs.selectedList = ''
  if (
    prefs.selectedFolder &&
    !prefs.savedFolders?.includes(prefs.selectedFolder) &&
    !lists.some((l) => l.folder === prefs.selectedFolder && !l.archived)
  )
    prefs.selectedFolder = ''
  if (prefs.arrange?.list && !lists.some((l) => l.id === prefs.arrange?.list && !l.archived))
    prefs.arrange = { ...prefs.arrange, list: '' }
  return {
    ...to,
    lists,
    settings: [prefs],
    sessions: priorRows(current.sessions, from.sessions, to.sessions),
    templates: priorRows(current.templates, from.templates, to.templates),
  }
}

export function recordChanges(before: Snapshot, after: Snapshot, now = Date.now()): Snapshot {
  if (after.tasks === before.tasks) return after
  const originals = new Map(before.tasks.map((t) => [t.id, t]))
  const tasks = after.tasks.map((t): Task => {
    const original = originals.get(t.id)
    if (t === original || sameRecord(t, original)) return original || t
    return { ...t, modified: now }
  })
  return { ...after, tasks }
}
