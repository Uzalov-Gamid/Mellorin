import type { Snapshot, Task, Prefs, List } from './model'
import { sameRecord } from './storage'
import { redirectListLinks } from './listRemoval'

export type Change = { before: Snapshot; after: Snapshot; restore?: boolean; listDestination?: string }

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
  // A deleted list also redirects the default destination, the timer and
  // sidebar preferences. Restore only values untouched since that action.
  const listRemoval = before.lists.length > after.lists.length
  if (restore || listRemoval) {
    const a = from.settings[0],
      b = to.settings[0]
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Prefs>) {
      if (sameRecord(prefs[key], a[key]) && !sameRecord(a[key], b[key])) Reflect.set(prefs, key, b[key])
    }
  } else {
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
  let links = {
    settings: [prefs],
    sessions: priorRows(current.sessions, from.sessions, to.sessions),
    templates: priorRows(current.templates, from.templates, to.templates),
  }
  // A template, timer or preference saved after undo can point to the
  // restored list. Redo must redirect those references without discarding
  // independent edits. Undoing list creation has no explicit destination.
  if (from.lists !== to.lists) {
    const kept = new Set(lists.map((l) => l.id))
    const target =
      lists.find((l) => l.id === change.listDestination && !l.archived) ||
      lists.find((l) => l.id === 'inbox' && !l.archived) ||
      lists.find((l) => !l.archived)
    if (target)
      for (const list of from.lists)
        if (!kept.has(list.id)) links = redirectListLinks(links, list.id, target.id)
  }
  return {
    ...to,
    lists,
    tasks: priorRows(current.tasks, from.tasks, to.tasks),
    trash: priorRows(current.trash, from.trash, to.trash),
    ...links,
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
