import { expect, test } from 'vitest'
import { needsReview, threadAnswer, threadContext } from '../src/briefModel'
import { requestsFor, reviewInbox } from '../src/mailReviewModel'
import type { MailAccount, MailData, RemoteFolder } from '../src/mail'
import { emptyMail, latestIncoming, mergeHistory, mergeInbox, type NativeMessage } from '../src/mailData'
import { limitPresentations } from '../src/mailMimeParts'
import { mailViews, removeMessage, restoreMessage } from '../src/mailTrash'
import { inBox, readerThread, matchingThreads, visibleMessages, type MailBox } from '../src/mailView'

const account: MailAccount = { id: 'a', address: 'user@example.test', provider: 'google' }
const imap: MailAccount = { id: 'b', address: 'mail@example.test', provider: 'imap' }
const seed = () => ({ ...emptyMail(), accounts: [account, imap] })
function row(
  id: string,
  folder: RemoteFolder,
  date: number,
  patch: Partial<NativeMessage> = {},
): NativeMessage {
  const outgoing = folder === 'sent' || folder === 'drafts'
  return {
    id,
    accountId: account.id,
    threadId: 'conversation',
    subject: 'Meeting',
    from: outgoing ? account.address : 'sender@example.test',
    fromName: outgoing ? 'Me' : 'Sender',
    to: outgoing ? 'client@example.test' : account.address,
    body: id + ' snippet',
    date,
    unread: !outgoing,
    messageId: '<' + id + '@example.test>',
    folder,
    starred: false,
    previewOnly: true,
    ...patch,
  }
}
function find(data: MailData, folder: MailBox, query = '', id = '') {
  return [...matchingThreads(data.threads, folder, id, query).values()].flat()
}
const inbox = row('received', 'inbox', 1000)
const sent = row('reply', 'sent', 2000, { starred: true })
const draft = row('draft', 'drafts', 3000)

test('brief, agent and reply source ignore drafts, removed messages, spam and trash in a mixed thread', () => {
  const request = { ...inbox, subject: 'Plans', body: 'Please confirm our meeting.' }
  const hidden = row('secretHidden', 'inbox', 2200)
  const excluded = (['spam', 'trash', 'drafts'] as const).map((folder, i) =>
    row('private' + i, folder, 3000 + i, {
      subject: 'Private subject',
      from: 'private@example.test',
      body: 'Please confirm a private matter.',
    }),
  )
  const data = mergeHistory(seed(), account, [...excluded, hidden, request], 'all')
  data.settings.briefAccountIds = [account.id]
  const thread = data.threads[0]
  thread.messages.find((m) => m.id === hidden.id)!.removed = { folder: 'hidden', at: 10 }
  expect(latestIncoming(thread)?.id).toBe(inbox.id)
  expect(threadAnswer(thread, 'Who sent this?', false)).toContain(inbox.from)
  expect(threadContext(thread)).toEqual({
    subject: request.subject,
    messages: [{ author: 'Sender', message: request.body }],
  })
  const reviewed = needsReview(data)
  expect(reviewed).toHaveLength(1)
  expect(reviewed[0].messages.map((m) => m.id)).toEqual([inbox.id])
  expect(reviewInbox(data, '').total).toBe(1)
  expect(requestsFor(thread).map((r) => r.quote)).toEqual([request.body])
  const replied = mergeHistory(data, account, [sent], 'sent')
  expect(needsReview(replied)).toEqual([])
  expect(reviewInbox(replied, '').total).toBe(0)
})

test.each(['spam', 'trash', 'drafts', 'hidden'] as const)(
  'no excluded %s thread enters the mail agent',
  (folder) => {
    const data = mergeHistory(seed(), account, [{ ...inbox, body: 'Please confirm.' }], 'inbox')
    data.settings.briefAccountIds = [account.id]
    const thread = data.threads[0]
    thread.folder = folder
    expect(threadContext(thread)).toEqual({ subject: '', messages: [] })
    expect(latestIncoming(thread)).toBeUndefined()
    expect(needsReview(data)).toEqual([])
    expect(requestsFor(thread)).toEqual([])
  },
)

test('folder membership, recipients, stars, and excerpts follow individual messages within a thread', () => {
  const first = mergeHistory(seed(), account, [sent, sent], 'sent')
  const data = mergeHistory(first, account, [draft, inbox, sent], 'all')
  expect(first.threads[0].messages).toHaveLength(1)
  expect(data.threads).toHaveLength(1)
  const thread = data.threads[0]
  expect(thread.folder).toBe('inbox')
  expect(thread.draft).toBeUndefined()
  expect(thread.messages[1]).toMatchObject({ outgoing: true, to: sent.to })
  expect(latestIncoming(thread)?.id).toBe(inbox.id)
  expect(visibleMessages(thread, 'all').map((m) => m.id)).toEqual([inbox.id, sent.id, draft.id])
  expect(visibleMessages(thread, 'inbox').map((m) => m.id)).toEqual([inbox.id])
  expect(visibleMessages(thread, 'sent').map((m) => m.id)).toEqual([sent.id])
  expect(visibleMessages(thread, 'starred').map((m) => m.id)).toEqual([sent.id])
  expect(visibleMessages(thread, 'drafts').map((m) => m.id)).toEqual([draft.id])
  expect(find(data, 'sent', 'client')).toEqual([thread])
  expect(find(data, 'inbox', 'client')).toEqual([])
  expect(find(data, 'sent', 'draft')).toEqual([])
  expect(find(data, 'drafts', 'draft')).toEqual([thread])
})

test('All excludes spam, trash and hidden messages even when the conversation also contains inbox mail', () => {
  const spam = row('junk', 'spam', 4000, { starred: true })
  const trash = row('trash', 'trash', 5000)
  const data = mergeHistory(seed(), account, [spam, inbox, trash], 'all')
  const thread = data.threads[0]
  expect(visibleMessages(thread, 'all').map((m) => m.id)).toEqual([inbox.id])
  expect(visibleMessages(thread, 'spam').map((m) => m.id)).toEqual([spam.id])
  expect(visibleMessages(thread, 'trash').map((m) => m.id)).toEqual([trash.id])
  expect(latestIncoming(thread)?.id).toBe(inbox.id)
  expect(inBox(thread, 'starred')).toBe(false)
  const moved = mergeHistory(data, account, [{ ...inbox, folder: 'archive' }], 'archive')
  expect(find(moved, 'inbox')).toEqual([])
  expect(find(moved, 'archive')).toHaveLength(1)
})

test('a later unread message in Spam cannot change the active inbox sender or read state', () => {
  const normal = { ...inbox, unread: false }
  const spam = row('spam', 'spam', 2000, { from: 'junk@example.test' })
  const data = mergeHistory(seed(), account, [normal, spam], 'all')
  expect(data.threads[0].unread).toBe(false)
  expect(latestIncoming(data.threads[0])?.from).toBe(inbox.from)
  const updated = mergeHistory(data, account, [inbox], 'inbox')
  expect(updated.threads[0].unread).toBe(true)
})

test('an older sent reply sorts by its send date, not by a later incoming message from the same thread', () => {
  const other = row('later', 'sent', 3000, { threadId: 'other' })
  const data = mergeHistory(seed(), account, [{ ...inbox, date: 1e9 }, sent, other], 'all')
  const matches = matchingThreads(data.threads, 'sent', '', '')
  expect(matches.size).toBe(1)
  expect([...matches.values()].flat().map((t) => t.providerThreadId)).toEqual(['other', 'conversation'])
})

test('a later metadata page cannot displace the full body, headers, or the stable references for inline images', () => {
  const first = mergeHistory(seed(), account, [inbox], 'inbox')
  const full = {
    ...inbox,
    body: 'More than a snippet',
    previewOnly: false,
    html: '<img src="cid:test">',
    inlineImages: [
      { cid: 'test', src: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' },
    ],
  }
  const next = mergeHistory(first, account, [full], 'inbox')
  const again = mergeHistory(next, account, [inbox], 'all')
  expect(again.threads[0]).toBe(next.threads[0])
  expect(again.threads[0].messages[0]).toMatchObject({
    body: full.body,
    html: full.html,
    inlineImages: full.inlineImages,
    previewOnly: false,
  })
  const plain = mergeHistory(
    mergeHistory(seed(), account, [sent], 'sent'),
    account,
    [{ ...sent, previewOnly: false, body: 'My complete reply' }],
    'sent',
  )
  expect(plain.threads[0].messages[0].body).toBe('My complete reply')
})

test('IMAP merges virtual folder UIDs in both directions while keeping the physical detail address and task links', () => {
  const flagged = {
    ...inbox,
    accountId: imap.id,
    id: 'starred-20-10',
    folder: 'starred' as const,
    starred: true,
  }
  const actual = { ...flagged, id: '30-200', folder: 'inbox' as const }
  const initial = mergeHistory(seed(), imap, [flagged], 'starred')
  initial.threads[0].taskId = 'task'
  const first = mergeHistory(initial, imap, [actual, flagged], 'inbox')
  expect(first.threads[0].messages).toHaveLength(1)
  expect(first.threads[0].messages[0]).toMatchObject({
    id: flagged.id,
    remoteId: actual.id,
    remoteFolder: 'inbox',
  })
  const detail = mergeHistory(
    first,
    imap,
    [{ ...actual, previewOnly: false, body: 'Complete' }],
    'inbox',
  )
  expect(detail.threads[0].messages[0].body).toBe('Complete')
  expect(detail.threads[0].taskId).toBe('task')
  const opposite = mergeHistory(seed(), imap, [actual, flagged], 'starred')
  expect(opposite.threads[0].messages).toHaveLength(1)
  expect(opposite.threads[0].messages[0]).toMatchObject({ id: actual.id, remoteFolder: 'inbox' })
  const both = mergeHistory(detail, account, [{ ...inbox, id: actual.id }, actual], 'inbox')
  expect(find(both, 'all')).toHaveLength(2)
  expect(find(both, 'inbox', '', account.id)).toHaveLength(1)
  expect(find(both, 'starred', '', imap.id)).toHaveLength(1)
})

test('older pages preserve local moves, draft, unread and star overrides, including a locally removed sibling', () => {
  const data = mergeHistory(seed(), account, [sent, inbox], 'all')
  const first = data.threads[0]
  const removed = removeMessage(data, first.id, sent.id, 'hidden', 20)
  Object.assign(removed.threads[0], {
    localFolder: true,
    folder: 'archive',
    localRead: true,
    unread: false,
    localStar: true,
    starred: false,
    draft: 'A local reply',
    taskId: 'linked',
  })
  const older = row('older', 'inbox', 500)
  const next = mergeHistory(removed, account, [sent, inbox, older], 'inbox')
  const views = mailViews(next.threads)
  const visible = views.find((t) => t.id === first.id)!
  const hidden = views.find((t) => t.originalThreadId)!
  expect(visible).toMatchObject({
    folder: 'archive',
    unread: false,
    starred: false,
    draft: 'A local reply',
    taskId: 'linked',
  })
  expect(inBox(visible, 'drafts')).toBe(true)
  expect(inBox(visible, 'inbox')).toBe(false)
  expect(inBox(visible, 'starred')).toBe(false)
  expect(inBox(hidden, 'hidden')).toBe(true)
  expect(inBox(hidden, 'all')).toBe(false)
  expect(inBox(hidden, 'sent')).toBe(false)
  expect(restoreMessage(next, hidden).threads[0].messages.at(-1)?.removed).toBeUndefined()
  const fresh = mergeHistory(next, account, [row('new', 'inbox', 5000)], 'inbox')
  expect(fresh.threads[0].unread).toBe(true)
})

test('older Inbox records keep their edits and can still load details after a metadata refresh', () => {
  const before = mergeInbox(seed(), account, [inbox])
  const thread = before.threads[0]
  const message = thread.messages[0]
  delete message.remoteFolder
  delete message.previewOnly
  delete message.unread
  thread.folder = 'archive'
  thread.unread = false
  thread.starred = true
  const merged = mergeHistory(before, account, [inbox], 'inbox')
  expect(merged.threads[0]).toMatchObject({
    localFolder: true,
    folder: 'archive',
    localRead: true,
    unread: false,
    localStar: true,
    starred: true,
    messages: [{ remoteFolder: 'inbox', previewOnly: true }],
  })
})

test('eviction protects the newly opened older message and only marks remote content as reloadable', () => {
  const data = mergeHistory(
    seed(),
    account,
    [
      { ...inbox, previewOnly: false, html: '1234' },
      { ...sent, previewOnly: false, html: '5678' },
    ],
    'all',
  )
  const [old, newer] = data.threads[0].messages
  const [limited] = limitPresentations(data.threads, 4, old)
  expect(limited.messages[0]).toBe(old)
  expect(limited.messages[1]).toMatchObject({ previewOnly: true, body: newer.body })
  expect(limited.messages[1].html).toBeUndefined()
  const [local] = limitPresentations(
    [{ ...data.threads[0], messages: [{ ...old, remoteFolder: undefined }] }],
    0,
  )
  expect(local.messages[0].previewOnly).toBe(false)
})

test('selecting Inbox or Sent never opens quarantined messages or draft content', () => {
  const data = mergeHistory(
    seed(),
    account,
    [inbox, sent, draft, row('blocked', 'spam', 4000), row('deleted', 'trash', 5000)],
    'all',
  )
  const thread = data.threads[0]
  expect(readerThread(thread, 'inbox')!.messages.map((m) => m.id)).toEqual(['received', 'reply'])
  expect(readerThread(thread, 'sent')!.messages.map((m) => m.id)).toEqual(['received', 'reply'])
  expect(readerThread(thread, 'trash')!.messages.map((m) => m.id)).toEqual(['deleted'])
  expect(readerThread(thread, 'spam')!.messages.map((m) => m.id)).toEqual(['blocked'])
})
test('Gmail message to myself can be in Inbox and Sent but counts once in All mail', () => {
  const data = mergeHistory(seed(), account, [{ ...sent, alsoInbox: true }], 'inbox')
  for (const folder of ['inbox', 'sent', 'all'] as const)
    expect(visibleMessages(data.threads[0], folder)).toHaveLength(1)
})
