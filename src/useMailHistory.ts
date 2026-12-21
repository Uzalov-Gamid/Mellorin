import { useEffect, useRef, useState, type RefObject } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { MailData, MailMessage, MailStore, RemoteFolder, MailSync } from './mail'
import { mergeHistory, type NativeMessage } from './mailData'

type Page = {
  minIntervalMs?: number
  items: NativeMessage[]
  next?: string | null
  total?: number | null
  readOnly: boolean
}
type Options = {
  enabled: boolean
  active: boolean
  data: RefObject<MailData>
  failed: RefObject<boolean>
  processing: RefObject<boolean>
  put: (data: MailData, replace: boolean) => void
  report: (reason: unknown) => string
  pending: RefObject<Promise<void>>
}

// One connection at a time per account, both accounts in parallel. Give
// foreground reads a turn between pages. Never lock the UI for a history scan.
export function useMailHistory(options: Options) {
  const latest = useRef(options)
  latest.current = options
  const runningReads = useRef(new Set<Promise<unknown>>())
  const nextPageAt = useRef(new Map<string, number>())
  const queues = useRef(new Map<string, Promise<void>>())
  const scans = useRef(new Map<string, Promise<boolean>>())
  const fetching = useRef(new Map<string, Promise<string>>())
  const [states, setStates] = useState<Record<string, string>>({})
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const key = (id: string, folder: RemoteFolder) => JSON.stringify([id, folder])
  function account(id: string) {
    return latest.current.data.current.accounts.find((a) => a.id === id && !a.localOnly)
  }
  async function enqueue<T>(id: string, run: () => Promise<T>) {
    const before = queues.current.get(id) ?? Promise.resolve()
    const result = before.then(async () => {
      while (latest.current.processing.current && alive.current)
        await new Promise((resolve) => setTimeout(resolve, 80))
      if (!alive.current || !account(id) || latest.current.failed.current)
        throw Error('mail-unavailable')
      const work = run()
      runningReads.current.add(work)
      try {
        return await work
      } finally {
        runningReads.current.delete(work)
      }
    })
    const done = result.then(
      () => {},
      () => {},
    )
    queues.current.set(id, done)
    try {
      return await result
    } finally {
      if (queues.current.get(id) === done) queues.current.delete(id)
    }
  }
  // Pace only page requests. Reads of individual letters can use the
  // queue while a large inbox is waiting for its next quota window.
  async function fetchPage(id: string, folder: RemoteFolder, cursor?: string) {
    let retries = 0
    while (alive.current && latest.current.active && account(id)) {
      const remaining = (nextPageAt.current.get(id) ?? 0) - Date.now()
      if (remaining > 0) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(remaining, 1000)))
        continue
      }
      try {
        const result = await enqueue(id, async () => {
          const start = Date.now()
          if ((nextPageAt.current.get(id) ?? 0) > start) return null
          const page = await invoke<Page>('mail_page', { accountId: id, folder, cursor: cursor ?? null })
          if (page?.minIntervalMs) nextPageAt.current.set(id, start + page.minIntervalMs)
          return page
        })
        if (result !== null) return result
      } catch (error) {
        const limited = error === 'mail-rate'
        const temporary = error === 'mail-network' || error === 'mail-timeout'
        if ((!limited && !temporary) || retries >= (limited ? 5 : 1)) throw error
        nextPageAt.current.set(id, Date.now() + (limited ? 3000 : 1000) * 2 ** retries++)
      }
    }
    return undefined
  }
  async function update(id: string, folder: RemoteFolder, force: boolean, optional: boolean) {
    const token = key(id, folder)
    const running = scans.current.get(token)
    if (running) return running
    const saved = account(id)?.pages?.[folder]
    if (!force && saved?.finished && Date.now() - saved.finished < 300000) return true
    const scan = async () => {
      setStates((s) => ({ ...s, [token]: 'loading' }))
      // Once the first complete pass is on disk, an automatic check only
      // needs the newest pages until a whole page is already present.
      // An explicit refresh still checks every page for flag changes.
      const known =
        !force && saved?.finished
          ? new Set(
              latest.current.data.current.threads
                .filter((t) => t.accountId === id)
                .flatMap((t) =>
                  t.messages.filter((m) => m.remoteFolder === folder).map((m) => m.remoteId ?? m.id),
                ),
            )
          : undefined
      let cursor = saved?.cursor
      let count = cursor ? (saved?.count ?? 0) : 0
      let total = cursor ? saved?.total : undefined
      let issue = ''
      const seen = new Set<string>()
      try {
        while (alive.current && latest.current.active && account(id) && !latest.current.failed.current) {
          if (cursor) {
            if (seen.has(cursor)) throw Error('mail-network')
            seen.add(cursor)
          }
          let page: Page
          try {
            const received = await fetchPage(id, folder, cursor)
            if (!received) return false
            page = received
          } catch (e) {
            // Expired page token or IMAP UIDVALIDITY change. Reconcile again
            // from the newest message without clearing local edits or drafts.
            if (
              cursor &&
              (e === 'mail-invalid' || e === 'mail-missing') &&
              saved?.cursor &&
              count === saved.count
            ) {
              count = 0
              cursor = undefined
              total = undefined
              seen.clear()
              continue
            }
            throw e
          }
          const current = account(id)
          if (!current || !alive.current || latest.current.failed.current) return false
          if (
            !Array.isArray(page?.items) ||
            typeof page.readOnly !== 'boolean' ||
            (page.next != null && (typeof page.next !== 'string' || !page.next || page.next === cursor))
          )
            throw Error('mail-network')
          count += page.items.length
          const caughtUp = known && page.items.length && page.items.every((m) => known.has(m.id))
          cursor = caughtUp ? undefined : (page.next ?? undefined)
          total = page.total ?? total
          const progress: MailSync = { cursor, count, total, finished: cursor ? undefined : Date.now() }
          const data = latest.current.data.current
          const merged = mergeHistory(data, { ...current, readOnly: page.readOnly }, page.items, folder)
          latest.current.put(
            {
              ...merged,
              accounts: merged.accounts.map((a) =>
                a.id !== id
                  ? a
                  : {
                      ...a,
                      readOnly: page.readOnly,
                      lastSync: folder === 'inbox' ? new Date().toISOString() : current.lastSync,
                      error: folder === 'inbox' ? undefined : current.error,
                      pages: { ...current.pages, [folder]: progress },
                    },
              ),
            },
            page.items.some((row) => !!row.html),
          )
          await latest.current.pending.current
          if (!cursor) return true
        }
        return false
      } catch (e) {
        if (!alive.current || !account(id)) return false
        if (e === 'mail-folder' && optional) return true
        const msg = latest.current.report(e)
        issue = msg
        if (folder === 'inbox') {
          const data = latest.current.data.current
          latest.current.put(
            { ...data, accounts: data.accounts.map((a) => (a.id === id ? { ...a, error: msg } : a)) },
            false,
          )
        }
        return false
      } finally {
        scans.current.delete(token)
        if (alive.current) setStates((s) => ({ ...s, [token]: issue }))
      }
    }
    const job = Promise.resolve().then(scan)
    scans.current.set(token, job)
    return job
  }
  const sources = (id?: string) =>
    latest.current.data.current.accounts.filter((a) => !a.localOnly && (!id || a.id === id))
  function folders(provider: string, folder: RemoteFolder): RemoteFolder[] {
    if (provider === 'imap' && (folder === 'all' || folder === 'starred'))
      return ['inbox', 'sent', 'archive', 'drafts', folder]
    return [folder]
  }
  async function open(folder: RemoteFolder, id?: string, force = false) {
    const jobs = sources(id).map(async (a) => {
      const list = folders(a.provider, folder)
      let ok = true
      for (const actual of list) {
        if (!alive.current || !latest.current.active) return false
        const optional = list.length > 1 && actual !== 'inbox'
        if (!(await update(a.id, actual, force, optional))) ok = false
      }
      return ok
    })
    return (await Promise.all(jobs)).every(Boolean)
  }
  async function read(accountId: string, message: MailMessage) {
    if (!message.previewOnly || !message.remoteFolder) return ''
    const id = message.remoteId ?? message.id
    const folder = message.remoteFolder
    const request = JSON.stringify([accountId, folder, id])
    const running = fetching.current.get(request)
    if (running) return running
    const job = enqueue(accountId, async () => {
      const row = await invoke<NativeMessage>('mail_detail', { accountId, id, folder })
      const found = account(accountId)
      if (!found || !alive.current) return ''
      if (!row || row.id !== id || row.accountId !== accountId || row.previewOnly)
        throw Error('mail-missing')
      const data = latest.current.data.current
      const next = mergeHistory(data, found, [row], folder)
      const loaded = next.threads.some(
        (t) =>
          t.accountId === accountId && t.messages.some((m) => m.id === message.id && !m.previewOnly),
      )
      if (!loaded) throw Error('mail-missing')
      latest.current.put({ ...next, accounts: data.accounts }, true)
      return ''
    })
      .catch((e) => latest.current.report(e))
      .finally(() => fetching.current.delete(request))
    fetching.current.set(request, job)
    return job
  }
  const status = (folder: RemoteFolder, id?: string) =>
    sources(id).flatMap((a) =>
      folders(a.provider, folder).map((f) => ({ account: a.address, state: states[key(a.id, f)] })),
    )
  const history: MailStore['history'] = options.enabled
    ? {
        open,
        read,
        loading: (folder, id) => status(folder, id).some((x) => x.state === 'loading'),
        issue: (folder, id) => {
          const failed = status(folder, id).find((x) => x.state && x.state !== 'loading')
          return failed ? failed.account + ' · ' + failed.state : ''
        },
      }
    : undefined
  return { history, waitForReads: () => Promise.allSettled(Array.from(runningReads.current)) }
}
