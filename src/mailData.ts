import type {
  MailAccount,
  MailMessage,
  MailPresentation,
  MailThread,
  MailData,
  MailProvider,
  MailFolder,
  RemoteFolder,
} from './mail'
import { emlImages, limitPresentations, plainEmlText, presentation } from './mailMimeParts'
export const emptyMail = (): MailData => ({
  accounts: [],
  threads: [],
  settings: { chatEnabled: false, briefAccountIds: [] },
})
export type NativeAccount = { id: string; email: string; provider: MailProvider }
export type NativeStatus = {
  supported: boolean
  google: boolean
  googleImported?: boolean
  microsoft: boolean
  accounts: NativeAccount[]
}
export type NativeMessage = MailPresentation & {
  id: string
  to?: string
  folder?: RemoteFolder
  starred?: boolean
  previewOnly?: boolean
  alsoInbox?: boolean
  accountId: string
  from: string
  fromName: string
  subject: string
  body: string
  date: number
  unread: boolean
  messageId?: string
  threadId?: string
  replyTo?: string
}
export function canSendFrom(account?: MailAccount) {
  return !!account && !account.localOnly && account.readOnly !== true && account.readOnly !== null
}

function withAccounts(data: MailData, accounts: MailAccount[]) {
  const preferred = data.settings.defaultAccountId
  const defaultAccountId = accounts.some((a) => a.id === preferred && canSendFrom(a))
    ? preferred
    : accounts.find(canSendFrom)?.id
  return { ...data, accounts, settings: { ...data.settings, defaultAccountId } }
}

export function attachAccount(data: MailData, item: NativeAccount, readOnly: boolean | null = false) {
  const old = data.accounts.find((a) => a.id === item.id)
  const account: MailAccount = {
    ...old,
    id: item.id,
    address: item.email,
    provider: item.provider,
    readOnly,
  }
  return withAccounts(
    data,
    old ? data.accounts.map((a) => (a.id === item.id ? account : a)) : [...data.accounts, account],
  )
}
export function forgetAccount(data: MailData, id: string): MailData {
  const accounts = data.accounts.filter((a) => a.id !== id)
  const threads = data.threads
    .filter((t) => t.accountId !== id)
    .map((t) => (t.draftFromId === id ? { ...t, draftFromId: undefined } : t))
  const s = data.settings
  return withAccounts(
    {
      threads,
      accounts,
      settings: { ...s, briefAccountIds: s.briefAccountIds.filter((x) => x !== id) },
    },
    accounts,
  )
}
export function ordered(threads: MailThread[]) {
  return [...threads].sort((a, b) => b.messages.at(-1)!.date.localeCompare(a.messages.at(-1)!.date))
}
function excluded(folder?: MailFolder | RemoteFolder) {
  return folder === 'hidden' || folder === 'trash' || folder === 'spam' || folder === 'drafts'
}

// Provider conversations may span folders. Never let a discarded message
// or an unsent draft participate in replies, inbox review or agent context.
export function conversationMessages(thread: MailThread) {
  if (thread.originalThreadId || excluded(thread.folder)) return []
  return thread.messages.filter((m) => !m.removed && !excluded(m.remoteFolder))
}

export function latestIncoming(t: MailThread) {
  return conversationMessages(t)
    .reverse()
    .find((m) => !m.outgoing)
}

// "All" and "Starred" can be real IMAP folders with their own UIDs. Keep
// that address for downloads, but don't infer Inbox membership from it.
function virtual(folder?: RemoteFolder) {
  return folder === 'all' || folder === 'starred'
}
export function messageFolder(message: MailMessage, fallback: MailFolder): MailFolder {
  const folder = message.remoteFolder
  if (folder === 'drafts' || folder === 'trash' || folder === 'spam') return folder
  if (message.outgoing) return 'sent'
  if (folder === 'all' || folder === 'starred') return 'archive'
  return folder ?? fallback
}

function sameContent(existing: MailMessage, incoming: MailMessage) {
  return (
    (!existing.from || !incoming.from || existing.from.toLowerCase() === incoming.from.toLowerCase()) &&
    (!existing.messageId || !incoming.messageId || existing.messageId === incoming.messageId)
  )
}

// Preserve object identity on metadata refreshes: replacing an identical
// inlineImages array would restart animated images in the mounted reader.
function updateMessage(old: MailMessage, next: MailMessage): MailMessage {
  if (!sameContent(old, next)) return old
  const keepFolder =
    virtual(next.remoteFolder) &&
    !!old.remoteFolder &&
    (!virtual(old.remoteFolder) || next.remoteFolder !== old.remoteFolder)
  const folder = keepFolder ? old.remoteFolder : next.remoteFolder
  const remoteId = keepFolder ? (old.remoteId ?? old.id) : next.id
  const html = next.html ?? old.html
  const images = next.inlineImages ?? (html === old.html ? old.inlineImages : undefined)
  const sameImages =
    images?.length === old.inlineImages?.length &&
    !images?.some((image, i) => {
      const current = old.inlineImages?.[i]
      return current?.cid !== image.cid || current.src !== image.src
    })
  const updates: Partial<MailMessage> = {
    subject: next.subject ?? old.subject,
    from: old.from || next.from,
    fromName: old.fromName || next.fromName,
    to: next.to || old.to,
    replyTo: next.replyTo ?? old.replyTo,
    messageId: next.messageId ?? old.messageId,
    remoteId: remoteId === old.id ? undefined : remoteId,
    remoteFolder: folder,
    alsoInbox: next.alsoInbox ?? old.alsoInbox,
    remoteStarred: next.remoteStarred ?? old.remoteStarred,
    unread: next.unread ?? old.unread,
    outgoing: keepFolder ? old.outgoing : next.outgoing,
    previewOnly: next.previewOnly ? (old.previewOnly ?? !old.html) : next.previewOnly,
    body: old.previewOnly && !next.previewOnly && next.body ? next.body : old.body || next.body,
    html,
    inlineImages: sameImages ? old.inlineImages : images,
  }
  if (Object.entries(updates).every(([key, value]) => old[key as keyof MailMessage] === value))
    return old
  return { ...old, ...updates }
}

function homeFolder(messages: MailMessage[], fallback: MailFolder) {
  const folders = new Set(messages.map((m) => messageFolder(m, fallback)))
  for (const folder of ['inbox', 'archive', 'sent', 'drafts', 'spam', 'trash'] as const) {
    if (folders.has(folder)) return folder
  }
  return fallback
}

function summarize(thread: MailThread, old?: MailThread): MailThread {
  const messages = thread.messages.filter((m) => !m.removed)
  if (!messages.length) return thread
  const previous = old?.messages.filter((m) => !m.removed) ?? []
  // Older caches predate local flags and only ever fetched Inbox. An
  // archived / read / starred conversation there was edited on this device.
  const legacy = previous.length > 0 && !previous.some((m) => m.remoteFolder)
  const localFolder =
    old?.localFolder ??
    (old && old.folder !== 'inbox' && (legacy || previous.every((m) => m.remoteFolder === 'inbox')))
  const localStar = old?.localStar ?? (old?.starred && !previous.some((m) => m.remoteStarred))
  const folder = localFolder ? thread.folder : homeFolder(messages, thread.folder)
  const unreadIn = (m: MailMessage, f: MailFolder) =>
    m.unread && (localFolder || messageFolder(m, f) === f)
  // Loading older pages cannot undo Mark read, but a newly arrived reply can.
  const last = old?.messages.at(-1)?.date
  const arrived = last && messages.some((m) => unreadIn(m, folder) && !m.outgoing && m.date > last)
  const localRead =
    !arrived &&
    (old?.localRead ?? (old && !old.unread && (legacy || previous.some((m) => unreadIn(m, old.folder)))))
  const starred = localStar ? thread.starred : messages.some((m) => m.remoteStarred)
  const unread = localRead ? thread.unread : messages.some((m) => unreadIn(m, folder))
  return {
    ...thread,
    folder,
    starred,
    unread,
    ...(localFolder && { localFolder: true }),
    ...(localStar && { localStar: true }),
    ...(localRead || old?.localRead ? { localRead: !!localRead } : {}),
  }
}

export function mergeHistory(
  data: MailData,
  account: MailAccount,
  rows: NativeMessage[],
  folder: RemoteFolder,
): MailData {
  const threads = new Map(data.threads.map((t) => [t.id, t]))
  const changed = new Map<string, MailThread | undefined>()
  const byId = new Map<string, { key: string; index: number }>()
  const byHeader = new Map<string, { key: string; index: number }>()
  const header = (m: MailMessage) => JSON.stringify([m.messageId, m.from.toLowerCase()])
  function indexMessage(key: string, index: number, message: MailMessage) {
    const ref = { key, index }
    byId.set(message.id, ref)
    if (message.remoteId) byId.set(message.remoteId, ref)
    if (account.provider === 'imap' && message.messageId && message.from)
      byHeader.set(header(message), ref)
  }
  for (const thread of threads.values()) {
    if (thread.accountId !== account.id) continue
    thread.messages.forEach((m, i) => indexMessage(thread.id, i, m))
  }
  let opened: MailMessage | undefined
  for (const row of rows) {
    if (
      !row.id ||
      row.accountId !== account.id ||
      !Number.isFinite(row.date) ||
      Math.abs(row.date) > 8.64e15
    )
      continue
    const source = row.folder ?? folder
    const outgoing =
      source === 'sent' ||
      source === 'drafts' ||
      (virtual(source) && !!row.from && row.from.toLowerCase() === account.address.toLowerCase())
    const incoming: MailMessage = {
      id: row.id,
      subject: row.subject || undefined,
      fromName: row.fromName || row.from,
      from: row.from,
      to: row.to || (outgoing ? '' : account.address),
      date: new Date(row.date).toISOString(),
      body: row.body,
      ...presentation(row.html, row.inlineImages),
      replyTo: row.replyTo,
      messageId: row.messageId,
      remoteFolder: source,
      alsoInbox: row.alsoInbox,
      remoteStarred: row.starred ?? (folder === 'starred' || source === 'starred' ? true : undefined),
      unread: row.unread,
      previewOnly: row.previewOnly,
      outgoing: outgoing || undefined,
    }
    const match = byId.get(row.id) ?? (row.messageId ? byHeader.get(header(incoming)) : undefined)
    const key =
      match?.key ??
      JSON.stringify([account.id, row.threadId ? 'thread' : 'message', row.threadId || row.id])
    const old = threads.get(key)
    const existing = match && old?.messages[match.index]
    if (existing?.to && !row.to) incoming.to = existing.to
    const message = existing ? updateMessage(existing, incoming) : incoming
    if (rows.length === 1 && !row.previewOnly) opened = message
    if (message === existing) continue
    if (!changed.has(key)) {
      changed.set(key, old)
      threads.set(
        key,
        old
          ? { ...old, messages: [...old.messages] }
          : {
              id: key,
              accountId: account.id,
              providerThreadId: row.threadId,
              subject: row.subject || '—',
              folder: messageFolder(incoming, 'inbox'),
              unread: false,
              starred: false,
              messages: [],
            },
      )
    }
    const thread = threads.get(key)!
    // On the first page a draft or spam item can precede the real thread.
    // Don't retain its subject on an ordinary conversation.
    if (
      excluded(thread.folder) &&
      !thread.localFolder &&
      !excluded(message.remoteFolder) &&
      !message.removed &&
      thread.messages.every((m) => excluded(m.remoteFolder))
    ) {
      thread.subject = row.subject || '—'
      thread.folder = messageFolder(message, 'inbox')
    }
    const index = match?.index ?? thread.messages.length
    thread.messages[index] = message
    indexMessage(key, index, message)
  }
  for (const [key, old] of changed) {
    const thread = threads.get(key)!
    thread.messages.sort((a, b) => a.date.localeCompare(b.date))
    threads.set(key, summarize(thread, old))
  }
  // History scans can contain thousands of header-only rows. Neither the
  // presentation budget nor any of its occupants changed on those pages.
  const sorted = changed.size ? ordered([...threads.values()]) : data.threads
  const needsBudget = changed.size > 0 && rows.some((row) => row.html)
  const stamp = new Date().toISOString()
  return withAccounts(
    {
      ...data,
      threads: needsBudget ? limitPresentations(sorted, undefined, opened) : sorted,
    },
    data.accounts.map((a) =>
      a.id === account.id ? { ...a, lastSync: stamp, error: undefined, readOnly: account.readOnly } : a,
    ),
  )
}

export function mergeInbox(data: MailData, account: MailAccount, rows: NativeMessage[]): MailData {
  return mergeHistory(data, account, rows, 'inbox')
}

export function mergeImports(current: MailThread[], incoming: MailThread[]) {
  const threads = new Map(current.map((t) => [t.id, t]))
  for (const item of incoming) {
    const old = threads.get(item.id)
    if (!old) threads.set(item.id, item)
    else if (old.accountId === 'import') {
      // File IDs hash the entire input, including its body and inline images.
      const duplicate = old.messages.find((m) => m.id === item.id)
      if (duplicate) {
        const updated = updateMessage(duplicate, item.messages[0])
        if (updated !== duplicate)
          threads.set(item.id, {
            ...old,
            messages: old.messages.map((m) => (m === duplicate ? updated : m)),
          })
      }
    }
  }
  return limitPresentations(ordered([...threads.values()]))
}

export async function readEml(file: File): Promise<MailThread> {
  if (!/\.eml$/i.test(file.name) || !file.size || file.size > 12 * 1024 * 1024) throw Error('eml')
  const { default: PostalMime } = await import('postal-mime')
  const raw = await file.arrayBuffer()
  const parsed = await PostalMime.parse(raw, {
    maxNestingDepth: 24,
    forceRfc822Attachments: true,
    attachmentEncoding: 'base64',
  })
  const addr = parsed.from
  const from = addr && 'address' in addr ? addr.address : undefined
  if (!from || (!parsed.subject && !parsed.text && !parsed.html)) throw Error('eml')
  const reply = parsed.replyTo?.[0]
  const replyTo = reply && 'address' in reply ? reply.address : undefined
  const recipient = parsed.to?.[0]
  const to = recipient && 'address' in recipient ? recipient.address : ''
  const id =
    'eml-' +
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)))
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
  const body = parsed.text || (parsed.html ? await plainEmlText(parsed.html) : '')
  const sent = Date.parse(parsed.date ?? '')
  const date = new Date(Number.isFinite(sent) ? sent : file.lastModified).toISOString()
  return {
    id,
    subject: (parsed.subject || file.name).slice(0, 1000),
    unread: true,
    starred: false,
    accountId: 'import',
    folder: 'inbox',
    messages: [
      {
        id,
        replyTo,
        fromName: addr?.name || from,
        from,
        to: to || '',
        body: body.slice(0, 250000),
        ...presentation(parsed.html, emlImages(parsed.attachments)),
        date,
        messageId: parsed.messageId,
      },
    ],
  }
}
