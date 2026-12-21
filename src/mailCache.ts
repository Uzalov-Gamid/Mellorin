import type { MailData, MailPresentation } from './mail'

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

// Keep the existing record readable by older versions. The extra entry is
// replaced in the same transaction on refresh, import or disconnect. Typing
// a reply or toggling a star must not re-read and re-write all attachments.
type Local = MailRecord & { hasPresentation?: boolean }
type Presentations = Map<string, MailPresentation>

export function plainRecord(record: MailRecord, displays?: Presentations): MailRecord {
  const threads = record.data.threads.map((thread) => ({
    ...thread,
    messages: thread.messages.map((message) => {
      if (!message.html && !message.inlineImages) return message
      const { html, inlineImages, ...plain } = message
      if (html) displays?.set(JSON.stringify([thread.id, message.id]), { html, inlineImages })
      return plain
    }),
  }))
  return { ...record, data: { ...record.data, threads } }
}

export function restoreRecord(record: Local, displays?: Presentations): MailRecord {
  if (!record.hasPresentation || !(displays instanceof Map)) return record
  const threads = record.data.threads.map((thread) => ({
    ...thread,
    messages: thread.messages.map((message) => {
      const match = displays.get(JSON.stringify([thread.id, message.id]))
      return match?.html ? { ...message, html: match.html, inlineImages: match.inlineImages } : message
    }),
  }))
  return { revision: record.revision, data: { ...record.data, threads } }
}

export async function readCache() {
  const db = await database()
  return new Promise<MailRecord | undefined>((resolve, reject) => {
    const tx = db.transaction('mailboxes')
    const store = tx.objectStore('mailboxes')
    const local = store.get('local')
    const displays = store.get('presentation')
    tx.oncomplete = () => resolve(local.result && restoreRecord(local.result, displays.result))
    tx.onabort = () => reject(Error('mail-cache'))
  })
}

function save(db: IDBDatabase, record: MailRecord, displays?: Presentations) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('mailboxes', 'readwrite')
    const store = tx.objectStore('mailboxes')
    const read = store.get('local')
    read.onsuccess = () => {
      const previous: Local | undefined = read.result
      if ((previous?.revision ?? 0) !== record.revision - 1) {
        tx.abort()
        return
      }
      if (displays) {
        if (displays.size) store.put(displays, 'presentation')
        else store.delete('presentation')
      }
      const hasPresentation = displays ? !!displays.size : previous?.hasPresentation
      store.put({ ...record, hasPresentation }, 'local')
    }
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? Error('mail-cache'))
  })
}

export async function writeCache(record: MailRecord, replacePresentation = true) {
  const db = await database()
  const displays: Presentations | undefined = replacePresentation ? new Map() : undefined
  const local = plainRecord(record, displays)
  try {
    await save(db, local, displays)
  } catch (error) {
    // When the WebView runs short of space, retry just the text and user
    // edits. This is still subject to the same multi-window revision check.
    if (!(error instanceof DOMException) || error.name !== 'QuotaExceededError') throw error
    await save(db, local, new Map())
  }
}
