import { searchKey } from './lists'
import type { MailAccount, MailFolder, MailMessage, MailThread, RemoteFolder } from './mail'
import { messageFolder } from './mailData'
import { ymd } from './model'

export type MailBox = RemoteFolder | 'hidden'

export function isMailRu(address: string) {
  return /@(mail|inbox|list|bk|internet)\.ru$/i.test(address.trim())
}

export function canEnableSending(account: MailAccount) {
  return (
    account.provider === 'imap' &&
    account.readOnly === true &&
    !account.localOnly &&
    !account.gmailAppPassword &&
    isMailRu(account.address)
  )
}

export function accountName(account: MailAccount, ru: boolean) {
  if (account.localOnly) return ru ? 'Импортированные письма' : 'Imported mail'
  const name = providerName(account)
  return account.readOnly ? name + (ru ? ' · Только чтение' : ' · Read only') : name
}

function providerName(account: MailAccount) {
  if (account.name) return account.name
  if (account.provider === 'google') return 'Google'
  if (account.provider === 'microsoft') return 'Microsoft'
  if (account.gmailAppPassword ?? /@(gmail|googlemail)\.com$/i.test(account.address)) return 'Gmail'
  return isMailRu(account.address) ? 'Mail.ru' : 'IMAP'
}

export function preview(text: string) {
  let firstHost = ''
  // Look past the excerpt boundary so a tracking URL cannot hide the next sentence.
  const excerpt = text
    .slice(0, 8192)
    .replace(/[\s\u034f\u200b-\u200f\u2060\u2800]{3,}/gu, ' ')
    .replace(/^(?:hi|hello|привет|здравствуйте)(?=[ ,!])[^\n]{0,40}\r?\n\s*/i, '')
    .replace(/(?:([<(])\s*)?(https?:\/\/[^\s<>()]+)(?:\s*([>)]))?/giu, (match, open, url, close) => {
      if (url.length <= 76) return match
      let host
      try {
        host = new URL(url).hostname
      } catch {
        return match
      }
      firstHost ||= host
      if ((open === '<' && close === '>') || (open === '(' && close === ')')) return ' '
      return open && !close ? host : match.replace(url, host)
    })
    .replace(/\s+/gu, ' ')
    .trim()
  if (!firstHost) return excerpt.slice(0, 800)
  return /[\p{L}\p{N}]/u.test(excerpt) ? excerpt.replace(/ ([.,!?])/gu, '$1').slice(0, 800) : firstHost
}

// Membership comes from each message. A Gmail conversation can, for
// instance, have a received message, a sent reply and a server-side draft.
export function visibleMessages(thread: MailThread, folder: MailBox): MailMessage[] {
  if (thread.originalThreadId || thread.folder === 'hidden')
    return folder === thread.folder ? thread.messages : []
  const active = thread.messages.filter((m) => !m.removed)
  if (thread.localFolder && thread.folder === 'trash') return folder === 'trash' ? active : []
  const inFolder = (m: MailMessage): MailFolder => {
    if (thread.localFolder) return thread.folder
    if (!m.remoteFolder && (thread.folder === 'trash' || thread.folder === 'spam')) return thread.folder
    return messageFolder(m, thread.folder)
  }
  const visible = active.filter((m) => {
    const source = inFolder(m)
    if (folder === 'spam' || folder === 'trash') return source === folder
    if (source === 'spam' || source === 'trash') return false
    if (folder === 'all') return true
    if (!thread.localFolder && folder === 'inbox' && source === 'sent' && m.alsoInbox) return true
    if (folder === 'starred')
      return thread.localStar ? thread.starred : (m.remoteStarred ?? thread.starred)
    return source === folder
  })
  // A local reply is saved on the conversation, never as a provider message.
  if (folder === 'drafts' && thread.draft && !visible.length)
    return active.filter((m) => inFolder(m) !== 'trash').slice(-1)
  return visible
}

// Keep conversation context, but never expand a later reply, draft or
// quarantined message when the user selected an inbox row.
export function readerThread(thread: MailThread, folder: MailBox) {
  const match = visibleMessages(thread, folder)
  if (thread.originalThreadId || thread.localFolder || !thread.messages.some((m) => m.remoteFolder))
    return thread
  const group = match.length ? folder : thread.folder
  const messages =
    group === 'spam' || group === 'trash' || group === 'hidden'
      ? visibleMessages(thread, group)
      : visibleMessages(thread, 'all').filter(
          (m) =>
            m.remoteFolder !== 'drafts' || group === 'drafts' || group === 'all' || group === 'starred',
        )
  if (!messages.length) return undefined
  return { ...thread, messages, folder: group === 'spam' || group === 'trash' ? group : thread.folder }
}

export function inBox(thread: MailThread, folder: MailBox) {
  return visibleMessages(thread, folder).length > 0
}

export function matchingThreads(
  threads: MailThread[],
  folder: MailBox,
  accountId: string,
  query: string,
) {
  const words = searchKey(query).split(/\s+/).filter(Boolean)
  const matches: { thread: MailThread; date: string }[] = []
  for (const thread of threads) {
    if (accountId && thread.accountId !== accountId) continue
    const messages = visibleMessages(thread, folder)
    if (!messages.length) continue
    if (words.length) {
      const corpus = searchKey(
        [
          thread.subject,
          thread.draft,
          ...messages.flatMap((m) => [m.fromName, m.from, m.to, m.body]),
        ].join(' '),
      )
      if (!words.every((word) => corpus.includes(word))) continue
    }
    matches.push({ thread, date: messages.at(-1)!.date })
  }
  const days = new Map<string, MailThread[]>()
  for (const { thread, date } of matches.sort((a, b) => b.date.localeCompare(a.date))) {
    const instant = new Date(date)
    const day = Number.isFinite(instant.getTime()) ? ymd(instant) : ''
    const group = days.get(day)
    if (group) group.push(thread)
    else days.set(day, [thread])
  }
  return days
}
