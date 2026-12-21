import { invoke, isTauri } from '@tauri-apps/api/core'
import type { Snapshot } from './model'
import { empty, defaults } from './model'

const collections = [
  'lists',
  'tasks',
  'trash',
  'blocks',
  'sources',
  'settings',
  'templates',
  'countdowns',
  'sessions',
  'journal',
  'markers',
] as const
type Bucket = (typeof collections)[number]
type Row = { bucket: Bucket; id: string; data: Snapshot[Bucket][number] | null }
type Stored = { revision: number; rows: Row[] }
export type Store = { revision: number; data: Snapshot }
export const native = typeof window !== 'undefined' && isTauri()

export function changes(prev: Snapshot, next: Snapshot): Row[] {
  const rows: Row[] = []
  for (const bucket of collections) {
    if (prev[bucket] === next[bucket]) continue
    const original = new Map<string, Snapshot[Bucket][number]>()
    for (const v of prev[bucket]) original.set(v.id, v)
    for (const value of next[bucket]) {
      if (value !== original.get(value.id)) rows.push({ bucket, id: value.id, data: value })
      original.delete(value.id)
    }
    for (const id of original.keys()) rows.push({ bucket, id, data: null })
  }
  return rows
}
function webDB() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    // Keep the existing snapshot. Opening an older build with version 1
    // must fail rather than overwrite new fields it cannot represent.
    const req = indexedDB.open('mellorin-web', 2)
    req.onupgradeneeded = (event) => {
      if (event.oldVersion === 0) req.result.createObjectStore('calendar')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function webLoad(): Promise<Stored> {
  const db = await webDB()
  try {
    return await new Promise<Stored>((resolve, reject) => {
      const tx = db.transaction('calendar')
      const get = tx.objectStore('calendar').get('data')
      get.onsuccess = () => resolve(get.result ?? { revision: 0, rows: [] })
      get.onerror = () => reject(get.error)
    })
  } finally {
    db.close()
  }
}
// SQLite tables have no implicit insertion order. First-alpha starter lists
// had stable identifiers, but no explicit order yet.
export function readListOrder(lists: Snapshot['lists']) {
  const defaults = new Map([
    ['inbox', 0],
    ['work', 1],
    ['study', 2],
  ])
  const rank = (l: Snapshot['lists'][number]) => l.order ?? defaults.get(l.id) ?? Number.MAX_SAFE_INTEGER
  return [...lists].sort((a, b) => rank(a) - rank(b))
}
export async function load(ru: boolean): Promise<Store> {
  const stored = native ? await invoke<Stored>('read_calendar') : await webLoad()
  const data: Snapshot = {
    lists: [],
    tasks: [],
    trash: [],
    blocks: [],
    sources: [],
    settings: [],
    templates: [],
    countdowns: [],
    sessions: [],
    journal: [],
    markers: [],
  }
  if (!stored.revision) {
    const initial = empty(ru)
    // New desktop profiles start with the calendar rail and a list tree in
    // Lists. A restored workspace keeps its existing widths and colours.
    if (native)
      Object.assign(initial.settings[0], {
        sidebar: false,
        listSidebar: true,
        sidebarWidth: 232,
        softCards: false,
      })
    return { revision: 0, data: initial }
  }
  for (const row of stored.rows) {
    if (!collections.includes(row.bucket) || !row.data || row.data.id !== row.id)
      throw new Error('Bad record')
    ;(data[row.bucket] as Row['data'][]).push(row.data)
  }
  if (!data.settings.length) data.settings.push(defaults(ru))
  if (!data.lists.length) throw new Error('Missing lists')
  data.lists = readListOrder(data.lists)
  return { revision: stored.revision, data }
}
// Two windows may independently observe the exact same timer deadline.
// Only accept a newer snapshot after proving that it already contains every
// local change. Do not retry conflicting writes or a partial import.
export async function save(store: Store, next: Snapshot): Promise<Store & { refreshed?: boolean }> {
  try {
    return await writeRevision(store, next)
  } catch (e) {
    if (!String(e).includes('stale')) throw e
    const newer = await load(next.settings[0].language === 'ru')
    if (newer.revision <= store.revision) throw e
    const replay = mergeLocalChange(store.data, next, newer.data)
    if (!sameRecord(replay, newer.data)) throw e
    return { ...newer, refreshed: true }
  }
}
// A reviewed replacement or agent proposal is tied to one snapshot. Do not
// replay even apparently independent edits over a newer revision here.
export async function saveReviewed(
  store: Store,
  base: Snapshot,
  next: Snapshot,
  popout: boolean,
  protect?: (current: Snapshot) => Promise<void>,
): Promise<Store> {
  const prior = store.data
  // Navigation belongs to this window. A sibling may have a different view
  // of the same records, but every reviewed calendar row must still match.
  const projected = { ...prior, settings: [{ ...prior.settings[0], ...windowView(base.settings[0]) }] }
  if (prior !== base && !sameRecord(projected, base)) throw Error('stale')
  const payload = popout
    ? { ...next, settings: [{ ...next.settings[0], ...windowView(prior.settings[0], next.lists) }] }
    : next
  await protect?.(prior)
  return writeRevision(store, payload)
}

async function writeRevision(store: Store, next: Snapshot) {
  const { revision: expected, data: prev } = store
  if (next.lists.some((l, i) => l.order !== i)) {
    next = { ...next, lists: next.lists.map((l, i) => (l.order === i ? l : { ...l, order: i })) }
  }
  const start = {
    lists: [],
    tasks: [],
    trash: [],
    blocks: [],
    sources: [],
    settings: [],
    templates: [],
    countdowns: [],
    sessions: [],
    journal: [],
    markers: [],
  }
  const delta = changes(expected ? prev : start, next)
  if (!delta.length) return { revision: expected, data: next }
  if (native) {
    const revision = await invoke<number>('commit_calendar', { expected, changes: delta })
    return { revision, data: next }
  }
  // Development in a browser is intentionally isolated from installed app data.
  const db = await webDB()
  try {
    return await new Promise<Store>((resolve, reject) => {
      const tx = db.transaction('calendar', 'readwrite')
      const bucket = tx.objectStore('calendar'),
        get = bucket.get('data')
      get.onsuccess = () => {
        if ((get.result?.revision ?? 0) !== expected) {
          reject(new Error('stale'))
          tx.abort()
          return
        }
        bucket.put({ revision: expected + 1, rows: changes(start, next) }, 'data')
      }
      tx.oncomplete = () => resolve({ revision: expected + 1, data: next })
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

// Navigation can differ between a task popout and the main calendar.
export function windowView(p: Snapshot['settings'][number], lists?: Snapshot['lists']) {
  const {
    area,
    selectedList,
    selectedFolder,
    selectedTag,
    sidebarWidth,
    listDayWidth,
    arrangeWidth,
    viewport,
    smart,
    sidebar,
    listSidebar,
    drawer,
    arrange,
    collapsed,
    layer,
    zoom,
    allDayHeight,
    compactAllDay,
    count,
    mode,
    showDone,
    minGap,
  } = p
  const missing = (id?: string) => id && lists && !lists.some((l) => l.id === id && !l.archived)
  return {
    area,
    selectedList: missing(selectedList) ? '' : selectedList,
    selectedFolder,
    selectedTag,
    sidebarWidth,
    listDayWidth,
    arrangeWidth,
    viewport,
    smart,
    sidebar,
    listSidebar,
    drawer,
    arrange: arrange && missing(arrange.list) ? { ...arrange, list: '' } : arrange,
    collapsed,
    layer,
    zoom,
    allDayHeight,
    compactAllDay,
    count,
    mode,
    showDone,
    minGap,
  }
}

export function sameRecord(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const key of keys) if (!sameRecord(Reflect.get(a, key), Reflect.get(b, key))) return false
  return true
}
// A dialog may outlive its destination list even if the latest snapshot
// has already arrived. Reject newly orphaned links, but permit edits to
// legacy rows retaining the same unresolved link in the same field.
function checkDestinations(stored: Snapshot, next: Snapshot, before = stored) {
  const buckets = ['tasks', 'templates', 'blocks', 'sources'] as const
  if (
    before.lists === next.lists &&
    stored.lists === next.lists &&
    buckets.every((k) => stored[k] === next[k])
  )
    return next
  const known = new Set(next.lists.map((l) => l.id))
  // A concurrent preference or timer update can be the other half of a
  // deletion race. Historical links already missing in the base are allowed.
  if (before !== stored && before.lists !== next.lists) {
    const lost = new Set(before.lists.filter((l) => !known.has(l.id)).map((l) => l.id))
    if (lost.size) {
      const p = next.settings[0]
      const missing = (id?: string) => id && lost.has(id)
      if (
        missing(p.selectedList) ||
        missing(p.arrange?.list) ||
        missing(p.defaultListId) ||
        p.hiddenSidebarLists?.some(missing) ||
        missing(p.timer?.task?.list) ||
        missing(p.timer?.active?.task?.list) ||
        next.sessions.some((s) => missing(s.task?.list))
      )
        throw Error('stale')
    }
  }
  const removed = stored.lists !== next.lists && stored.lists.some((l) => !known.has(l.id))
  for (const key of buckets) {
    const previous = stored[key]
    if (!removed && previous === next[key]) continue
    type Entry = Snapshot[typeof key][number]
    let originals: Map<string, Entry> | undefined
    function check(id: string, list: string, day?: string) {
      if (known.has(list)) return
      if (removed && stored.lists.some((l) => l.id === list)) throw Error('stale')
      originals ??= new Map(previous.map((r) => [r.id, r]))
      const old = originals.get(id)
      const prior = day && old && 'skip' in old ? old.skip[day]?.list : old?.list
      if (prior !== list) throw Error('stale')
    }
    next[key].forEach((row, i) => {
      if (!removed && row === previous[i]) return
      check(row.id, row.list)
      if ('skip' in row) {
        for (const [day, patch] of Object.entries(row.skip))
          if (patch?.list) check(row.id, patch.list, day)
      }
    })
  }
  return next
}
// Each deletion gets its own ID. Two windows deleting the same task would
// otherwise both see an absent task and leave two independent trash entries.
function changedTrashTasks(before: Snapshot['trash'], after: Snapshot['trash']) {
  const pending = new Map(before.map((r) => [r.id, r]))
  const changed = new Set<string>()
  for (const entry of after) {
    const old = pending.get(entry.id)
    pending.delete(entry.id)
    if (sameRecord(old, entry)) continue
    changed.add(entry.task.id)
    if (old) changed.add(old.task.id)
  }
  for (const old of pending.values()) changed.add(old.task.id)
  return changed
}
// A sibling window may have refreshed while this change was already queued.
// Replay only the user's delta. Never overwrite another editor's changed row.
export function mergeLocalChange(before: Snapshot, desired: Snapshot, stored: Snapshot): Snapshot {
  if (before === stored) return checkDestinations(stored, desired)
  if (before.trash !== desired.trash && before.trash !== stored.trash) {
    const local = changedTrashTasks(before.trash, desired.trash)
    if (local.size)
      for (const id of changedTrashTasks(before.trash, stored.trash))
        if (local.has(id)) throw Error('stale')
  }
  const next = { ...stored }
  for (const collection of collections) {
    if (before[collection] === desired[collection]) continue
    if (stored[collection] === before[collection]) {
      Object.assign(next, { [collection]: desired[collection] })
      continue
    }
    const base = new Map<string, Row['data']>(before[collection].map((r) => [r.id, r]))
    const wanted = new Map<string, Row['data']>(desired[collection].map((r) => [r.id, r]))
    const current = new Map<string, Row['data']>(stored[collection].map((r) => [r.id, r]))
    let changed = false
    for (const id of new Set([...base.keys(), ...wanted.keys()])) {
      const a = base.get(id),
        b = wanted.get(id),
        c = current.get(id)
      if (sameRecord(a, b) || sameRecord(b, c)) continue
      if (collection === 'settings' && a && b && c) {
        const merged = { ...c }
        for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
          const from = Reflect.get(a, key),
            to = Reflect.get(b, key),
            saved = Reflect.get(c, key)
          if (sameRecord(from, to) || sameRecord(to, saved)) continue
          if (!sameRecord(from, saved) && !Object.hasOwn(windowView(before.settings[0]), key))
            throw Error('stale')
          Reflect.set(merged, key, to)
        }
        if (!sameRecord(merged, c)) {
          current.set(id, merged)
          changed = true
        }
        continue
      }
      if (!sameRecord(a, c)) throw Error('stale')
      if (b) current.set(id, b)
      else current.delete(id)
      changed = true
    }
    if (changed) Object.assign(next, { [collection]: [...current.values()] })
  }
  return checkDestinations(stored, next, before)
}
