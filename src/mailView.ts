import { searchKey } from './lists'
import type { MailAccount, MailFolder, MailThread } from './mail'
import { ymd } from './model'

export type MailBox = MailFolder | 'drafts' | 'starred'

export function accountName(account: MailAccount, ru: boolean) {
  if (account.localOnly) return ru ? 'Импортированные письма' : 'Imported mail'
  if (account.name) return account.name
  if (account.provider === 'google') return 'Google'
  if (account.provider === 'microsoft') return 'Microsoft'
  return account.address.toLowerCase().endsWith('@mail.ru') ? 'Mail.ru' : 'IMAP'
}

export function preview(text: string) {
  return text
    .slice(0, 800)
    .replace(/^(?:hi|hello|привет|здравствуйте)(?=[ ,!])[^\n]{0,40}\r?\n\s*/i, '')
    .replace(/\s+/gu, ' ')
    .trim()
}

export function inBox(thread: MailThread, folder: MailBox) {
  if (folder === 'drafts') return Boolean(thread.draft)
  if (folder === 'starred') return thread.starred && thread.folder !== 'trash'
  if (folder === 'sent')
    return (
      thread.folder === 'sent' || (thread.folder !== 'trash' && thread.messages.some((m) => m.outgoing))
    )
  return thread.folder === folder
}

export function matchingThreads(
  threads: MailThread[],
  folder: MailBox,
  accountId: string,
  query: string,
) {
  const words = searchKey(query).split(/\s+/).filter(Boolean)
  const days = new Map<string, MailThread[]>()
  for (const thread of threads) {
    if (
      !thread.messages.length ||
      (accountId && thread.accountId !== accountId) ||
      !inBox(thread, folder)
    )
      continue
    if (words.length) {
      const corpus = searchKey(
        [
          thread.subject,
          thread.draft,
          ...thread.messages.flatMap((m) => [m.fromName, m.from, m.to, m.body]),
        ].join(' '),
      )
      if (!words.every((word) => corpus.includes(word))) continue
    }
    const instant = new Date(thread.messages.at(-1)!.date)
    const day = Number.isFinite(instant.getTime()) ? ymd(instant) : ''
    const group = days.get(day)
    if (group) group.push(thread)
    else days.set(day, [thread])
  }
  return days
}
