import { invoke } from '@tauri-apps/api/core'
import type { Snapshot } from './model'
import { native } from './storage'
import { backup, restore } from './imports'

// The browser preview is independent of every native profile. A download
// request alone cannot tell us whether the user actually saved the file.
async function localCopy<T>(
  mode: IDBTransactionMode,
  request: (store: IDBObjectStore) => IDBRequest<T>,
) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open('mellorin-recovery', 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore('copies')
    opening.onsuccess = () => resolve(opening.result)
    opening.onerror = () => reject(opening.error)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('copies', mode)
      const pending = request(tx.objectStore('copies'))
      tx.oncomplete = () => resolve(pending.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export function readCopy(name: string): Promise<string> {
  return native ? invoke('read_safety_copy', { name }) : localCopy('readonly', (s) => s.get(name))
}

export async function listCopies() {
  const keys = native
    ? await invoke<string[]>('list_safety_copies')
    : await localCopy('readonly', (s) => s.getAllKeys())
  return keys.map(String).sort((a, b) => parseInt(b, 10) - parseInt(a, 10))
}

export async function protectCalendar(current: Snapshot) {
  try {
    const text = backup(current)
    // Invalid legacy rows must never become the only copy of a calendar.
    restore(text)
    if (native) return await invoke<void>('save_safety_copy', { text })
    const name = Date.now() + '-' + crypto.randomUUID() + '.json'
    await localCopy('readwrite', (s) => s.add(text, name))
    if ((await readCopy(name)) !== text) throw Error()
  } catch {
    throw Error('recovery-failed')
  }
}

export type BackupReview = {
  calendar: Snapshot
  version: number
  savedAt?: string
  file: string
}

export function reviewBackup(text: string, file: string, metadata = JSON.parse(text)): BackupReview {
  const calendar = restore(text)
  const { version, savedAt } = metadata
  return {
    calendar,
    version,
    file,
    savedAt: typeof savedAt === 'string' && Number.isFinite(Date.parse(savedAt)) ? savedAt : undefined,
  }
}
