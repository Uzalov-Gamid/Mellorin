import { invoke, isTauri } from '@tauri-apps/api/core'
import type { Snapshot } from './model'
import { empty, defaults } from './model'

const collections = ['lists', 'tasks', 'blocks', 'sources', 'settings'] as const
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
    const req = indexedDB.open('mellorin-web', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('calendar')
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
export async function load(ru: boolean): Promise<Store> {
  const stored = native ? await invoke<Stored>('read_calendar') : await webLoad()
  const data: Snapshot = { lists: [], tasks: [], blocks: [], sources: [], settings: [] }
  if (!stored.revision) return { revision: 0, data: empty(ru) }
  for (const row of stored.rows) {
    if (!collections.includes(row.bucket) || !row.data || row.data.id !== row.id)
      throw new Error('Bad record')
    ;(data[row.bucket] as Row['data'][]).push(row.data)
  }
  if (!data.settings.length) data.settings.push(defaults(ru))
  if (!data.lists.length) throw new Error('Missing lists')
  data.lists.sort((a, b) => +(b.id === 'inbox') - +(a.id === 'inbox'))
  return { revision: stored.revision, data }
}
export async function save(store: Store, next: Snapshot) {
  const { revision: expected, data: prev } = store
  const start = { lists: [], tasks: [], blocks: [], sources: [], settings: [] }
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
