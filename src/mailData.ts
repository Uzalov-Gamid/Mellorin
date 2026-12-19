import type { MailAccount, MailMessage, MailThread, MailData, MailProvider } from './mail'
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
export type NativeMessage = {
  id: string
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
export function attachAccount(data: MailData, item: NativeAccount) {
  const old = data.accounts.find((a) => a.id === item.id)
  const account: MailAccount = { ...old, id: item.id, address: item.email, provider: item.provider }
  return {
    ...data,
    accounts: [...data.accounts.filter((a) => a.id !== item.id), account],
    settings: { ...data.settings, defaultAccountId: data.settings.defaultAccountId ?? item.id },
  }
}
export function forgetAccount(data: MailData, id: string): MailData {
  const accounts = data.accounts.filter((a) => a.id !== id)
  const threads = data.threads
    .filter((t) => t.accountId !== id)
    .map((t) => (t.draftFromId === id ? { ...t, draftFromId: undefined } : t))
  const s = data.settings
  return {
    accounts,
    threads,
    settings: {
      ...s,
      briefAccountIds: s.briefAccountIds.filter((x) => x !== id),
      defaultAccountId:
        s.defaultAccountId === id ? accounts.find((a) => !a.localOnly)?.id : s.defaultAccountId,
    },
  }
}
export function ordered(threads: MailThread[]) {
  return [...threads].sort((a, b) => b.messages.at(-1)!.date.localeCompare(a.messages.at(-1)!.date))
}
export function latestIncoming(t: MailThread) {
  return [...t.messages].reverse().find((m) => !m.outgoing)
}
export function mergeInbox(data: MailData, account: MailAccount, rows: NativeMessage[]): MailData {
  const threads = new Map(data.threads.map((t) => [t.id, t]))
  const stamp = new Date().toISOString()
  for (const row of rows) {
    if (row.accountId !== account.id || !Number.isFinite(row.date) || Math.abs(row.date) > 8.64e15)
      continue
    const key = JSON.stringify([account.id, row.threadId ? 'thread' : 'message', row.threadId || row.id])
    const old = threads.get(key)
    const incoming: MailMessage = {
      id: row.id,
      fromName: row.fromName || row.from,
      from: row.from,
      to: account.address,
      date: new Date(row.date).toISOString(),
      body: row.body,
      replyTo: row.replyTo,
      messageId: row.messageId,
    }
    if (old?.messages.some((m) => m.id === row.id)) continue
    const messages = [...(old?.messages ?? []), incoming].sort((a, b) => a.date.localeCompare(b.date))
    threads.set(key, {
      id: key,
      accountId: account.id,
      providerThreadId: row.threadId,
      subject: row.subject || '—',
      folder: 'inbox',
      starred: false,
      ...old,
      unread: row.unread || !!old?.unread,
      messages,
    })
  }
  return {
    ...data,
    threads: ordered([...threads.values()]),
    accounts: data.accounts.map((a) =>
      a.id === account.id ? { ...a, lastSync: stamp, error: undefined } : a,
    ),
  }
}
export async function readEml(file: File): Promise<MailThread> {
  if (!/\.eml$/i.test(file.name) || !file.size || file.size > 12 * 1024 * 1024) throw Error('eml')
  const { default: PostalMime } = await import('postal-mime')
  const raw = await file.arrayBuffer()
  const parsed = await PostalMime.parse(raw, { maxNestingDepth: 24 })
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
  // HTML is never rendered, including tracking pixels and remote attachments.
  const body =
    parsed.text ||
    (parsed.html ?? '')
      .replace(/<(script|style)\b[^>]*>[^]*?<\/\1>/gi, '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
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
        date,
        messageId: parsed.messageId,
      },
    ],
  }
}
