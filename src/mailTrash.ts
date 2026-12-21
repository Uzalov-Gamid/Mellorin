import { requestLinks } from './mailTaskLinks'
import type { MailData, MailMessage, MailThread } from './mail'
import { ordered } from './mailData'

export type RemovedFolder = 'hidden' | 'trash'

// A message stays in its original thread in the local cache. This lets inbox
// refresh deduplicate it without re-exposing it or splitting its task link.
export function mailViews(threads: MailThread[]): MailThread[] {
  const rows: MailThread[] = []
  for (const thread of threads) {
    if (!thread.messages.some((m) => m.removed)) {
      rows.push(thread)
      continue
    }
    const visible: MailMessage[] = []
    for (const message of thread.messages) {
      if (!message.removed) {
        visible.push(message)
        continue
      }
      rows.push({
        id: JSON.stringify(['removed', thread.id, message.id]),
        originalThreadId: thread.id,
        previousFolder: thread.folder,
        subject: thread.subject,
        accountId: thread.accountId,
        taskId: thread.taskId,
        requestTasks: requestLinks(thread, new Set([message.id])),
        folder: message.removed.folder,
        messages: [message],
        unread: false,
        starred: false,
      })
    }
    if (visible.length)
      rows.push({
        ...thread,
        messages: visible,
        requestTasks: requestLinks(thread, new Set(visible.map((m) => m.id))),
      })
  }
  return ordered(rows)
}

export function removeMessage(
  data: MailData,
  threadId: string,
  messageId: string,
  folder: RemovedFolder,
  at: number,
): MailData {
  const thread = data.threads.find((t) => t.id === threadId)
  if (!thread || thread.folder === 'trash' || thread.folder === 'hidden' || thread.draft) return data
  // Never apply an action to a different message if the thread has changed.
  const last = [...thread.messages].reverse().find((m) => !m.removed)
  if (!last || last.id !== messageId) return data
  const messages = thread.messages.map((m) => (m === last ? { ...m, removed: { folder, at } } : m))
  return { ...data, threads: data.threads.map((t) => (t === thread ? { ...thread, messages } : t)) }
}

export function restoreMessage(data: MailData, entry: MailThread): MailData {
  if (entry.folder !== 'hidden' && entry.folder !== 'trash') return data
  const thread = data.threads.find((t) => t.id === (entry.originalThreadId ?? entry.id))
  if (!thread || thread.accountId !== entry.accountId) return data
  // Older builds moved whole conversations. Keep the scope of those entries.
  if (!entry.originalThreadId) {
    if (thread.folder !== entry.folder) return data
    return {
      ...data,
      threads: data.threads.map((t) =>
        t === thread
          ? {
              ...t,
              folder: t.previousFolder ?? 'inbox',
              localFolder: true,
              previousFolder: undefined,
              trashedAt: undefined,
            }
          : t,
      ),
    }
  }
  const item = entry.messages[0]
  const target = thread.messages.find((m) => m.id === item.id)
  if (
    !target?.removed ||
    target.removed.folder !== entry.folder ||
    target.removed.at !== item.removed?.at
  )
    return data
  const { removed: _, ...message } = target
  const messages = thread.messages.map((m) => (m === target ? message : m))
  return { ...data, threads: data.threads.map((t) => (t === thread ? { ...thread, messages } : t)) }
}
