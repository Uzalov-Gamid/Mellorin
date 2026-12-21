import { draftKey, linkFor, linkedIds, sourceFor } from '../src/mailTaskLinks'
import { requestsFor } from '../src/mailReviewModel'
import { expect, test } from 'vitest'
import type { MailAccount, MailData } from '../src/mail'
import { emptyMail, mergeInbox, type NativeMessage } from '../src/mailData'
import { mailViews, removeMessage, restoreMessage } from '../src/mailTrash'
import { inBox } from '../src/mailView'

const account: MailAccount = { id: 'one', address: 'one@example.org', provider: 'google' }
function message(id: string, date: number): NativeMessage {
  return {
    id,
    accountId: account.id,
    subject: 'Meeting',
    threadId: 'shared',
    date,
    body: id,
    from: 'sender@example.org',
    fromName: 'Sender',
    unread: true,
  }
}
const pair = [message('a', 100), message('b', 200)]
const seed = (): MailData => {
  const data = mergeInbox({ ...emptyMail(), accounts: [account] }, account, pair)
  data.threads[0].taskId = 'task'
  data.threads[0].starred = true
  return data
}

test('removing the latest message survives duplicate imports and new mail without removing siblings or the task link', () => {
  const data = seed()
  const id = data.threads[0].id
  const trash = removeMessage(data, id, 'b', 'trash', 321)
  expect(data.threads[0].messages[1].removed).toBeUndefined()
  const refreshed = mergeInbox(trash, account, [...pair, message('c', 300)])
  const views = mailViews(refreshed.threads)
  expect(views).toHaveLength(2)
  expect(views.find((v) => v.id === id)?.messages.map((m) => m.id)).toEqual(['a', 'c'])
  const entry = views.find((v) => v.folder === 'trash')!
  expect(entry.messages.map((m) => m.id)).toEqual(['b'])
  expect(entry.taskId).toBe('task')
  const restored = restoreMessage(refreshed, entry)
  expect(restored.threads).toHaveLength(1)
  expect(restored.threads[0].messages.map((m) => m.id)).toEqual(['a', 'b', 'c'])
  expect(restored.threads[0].taskId).toBe('task')
  expect(restoreMessage(restored, entry)).toBe(restored)
})

test('hidden and trashed messages restore independently in either order and never leak into Starred or Sent', () => {
  const data = seed()
  const thread = data.threads[0]
  thread.folder = 'archive'
  thread.messages[1].outgoing = true
  const hidden = removeMessage(data, thread.id, 'b', 'hidden', 9)
  const trash = removeMessage(hidden, thread.id, 'a', 'trash', 10)
  const views = mailViews(trash.threads)
  expect(views.map((v) => v.folder)).toEqual(['hidden', 'trash'])
  for (const v of views) {
    expect(inBox(v, 'starred')).toBe(false)
    expect(inBox(v, 'sent')).toBe(false)
  }
  for (const [first, second] of [views, [...views].reverse()]) {
    const one = restoreMessage(trash, first)
    const both = restoreMessage(one, second)
    expect(both).toEqual(data)
    expect(mailViews(both.threads)).toEqual([thread])
  }
})

test('drafts, stale targets and same message id from another account are protected', () => {
  const data = seed()
  const thread = data.threads[0]
  expect(removeMessage(data, thread.id, 'a', 'trash', 20)).toBe(data)
  const trash = removeMessage(data, thread.id, 'b', 'trash', 20)
  const entry = mailViews(trash.threads).find((t) => t.folder === 'trash')!
  expect(restoreMessage(trash, { ...entry, accountId: 'two' })).toBe(trash)
  const again = removeMessage(restoreMessage(trash, entry), thread.id, 'b', 'trash', 30)
  expect(restoreMessage(again, entry)).toBe(again)
  thread.draft = 'Keep this'
  expect(removeMessage(data, thread.id, 'b', 'hidden', 20)).toBe(data)
})

test('old whole-conversation Trash keeps the original task and returns to Inbox without a removal date', () => {
  const data = seed()
  data.threads[0].folder = 'trash'
  const restored = restoreMessage(data, data.threads[0])
  expect(restored.threads[0]).toMatchObject({ folder: 'inbox', taskId: 'task' })
  expect(restored.threads[0].messages).toHaveLength(2)
})

test('two requests have independent drafts and links, even across trash, refresh and restore', () => {
  const data = seed()
  const thread = data.threads[0]
  thread.messages[1].body = 'Please send the slides. Could you also prepare the minutes?'
  const [first, second] = requestsFor(thread)
  expect(draftKey(thread.id, first.id)).not.toBe(draftKey(thread.id, second.id))
  expect(draftKey(thread.id)).not.toBe(draftKey(thread.id, first.id))
  Object.assign(thread, linkFor(thread, 'slides', first.id))
  Object.assign(thread, linkFor(thread, 'minutes', second.id))
  expect(thread.taskId).toBe('task')
  expect(linkedIds(thread)).toEqual(['slides', 'minutes', 'task'])
  const moved = removeMessage(data, thread.id, 'b', 'trash', 300)
  const refreshed = mergeInbox(moved, account, [...pair, message('c', 500)])
  const views = mailViews(refreshed.threads)
  const removed = views.find((t) => t.folder === 'trash')!
  expect(removed.messages.map((m) => m.id)).toEqual(['b'])
  expect(sourceFor(views, 'slides')?.id).toBe(removed.id)
  expect(sourceFor(views, 'minutes')?.id).toBe(removed.id)
  expect(sourceFor(views, 'task')?.id).toBe(thread.id)
  expect(linkedIds(views.find((t) => t.id === thread.id)!)).toEqual(['task'])
  const restored = mailViews(restoreMessage(refreshed, removed).threads)
  expect(restored).toHaveLength(1)
  expect(restored[0].requestTasks).toEqual({ [first.id]: 'slides', [second.id]: 'minutes' })
  expect(sourceFor(restored, 'slides')?.id).toBe(thread.id)
  expect(sourceFor(restored, 'minutes')?.id).toBe(thread.id)
})
