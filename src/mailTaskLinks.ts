import type { MailThread } from './mail'

// A thread-level task and individual requests coexist. The mailbox owns
// these references so addresses and message bodies never become task IDs.
export function linkFor(thread: MailThread, taskId: string, requestId?: string): Partial<MailThread> {
  if (!requestId) return { taskId }
  return { requestTasks: { ...thread.requestTasks, [requestId]: taskId } }
}
export function linkedIds(thread: MailThread) {
  const ids = new Set(Object.values(thread.requestTasks ?? {}))
  if (thread.taskId) ids.add(thread.taskId)
  return Array.from(ids)
}
export function requestLinks(thread: MailThread, messageIds: Set<string>) {
  if (!thread.requestTasks) return undefined
  const entries = Object.entries(thread.requestTasks).filter(([id]) => {
    try {
      const key: unknown = JSON.parse(id)
      return Array.isArray(key) && messageIds.has(key[0])
    } catch {
      return false
    }
  })
  return entries.length ? Object.fromEntries(entries) : undefined
}
export function sourceFor(threads: MailThread[], taskId: string) {
  return (
    threads.find((t) => Object.values(t.requestTasks ?? {}).includes(taskId)) ??
    threads.find((t) => !t.originalThreadId && t.taskId === taskId) ??
    threads.find((t) => t.taskId === taskId)
  )
}
export function draftKey(threadId: string, requestId?: string) {
  return JSON.stringify([threadId, requestId ?? null])
}
