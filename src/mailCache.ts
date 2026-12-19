import type { MailData } from './mail'

// Keep mail out of calendar exports, rollback, undo and imports. App-specific
// WebView storage is used for the cache. Credentials live outside the WebView.
export type MailRecord = { revision: number; data: MailData }
let connection: Promise<IDBDatabase> | undefined
function database() {
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('mellorin-mail', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('mailboxes')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  }))
}
export async function readCache() {
  const db = await database()
  return new Promise<MailRecord | undefined>((resolve, reject) => {
    const req = db.transaction('mailboxes').objectStore('mailboxes').get('local')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
export async function writeCache(record: MailRecord) {
  const db = await database()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('mailboxes', 'readwrite')
    const store = tx.objectStore('mailboxes')
    const read = store.get('local')
    read.onsuccess = () => {
      if ((read.result?.revision ?? 0) !== record.revision - 1) {
        tx.abort()
        return
      }
      store.put(record, 'local')
    }
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(Error('mail-cache'))
    tx.onerror = () => reject(Error('mail-cache'))
  })
}
