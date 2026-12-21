import { expect, test } from 'vitest'
import type { MailPresentation } from '../src/mail'
import { threadContext } from '../src/briefModel'
import { plainRecord, restoreRecord } from '../src/mailCache'
import {
  attachAccount,
  emptyMail,
  forgetAccount,
  mergeImports,
  mergeInbox,
  readEml,
  type NativeMessage,
} from '../src/mailData'
import { limitPresentations, presentation } from '../src/mailMimeParts'
import { mailViews, removeMessage, restoreMessage } from '../src/mailTrash'

const account = { id: 'a', provider: 'google' as const, email: 'reader@example.test' }
const initial = attachAccount(emptyMail(), account)
const row: NativeMessage = {
  id: 'one',
  threadId: 'original',
  accountId: account.id,
  fromName: 'Sender',
  from: 'sender@example.test',
  subject: 'Test',
  body: 'Plain text',
  date: 1000,
  unread: true,
  messageId: '<one@example.test>',
}
const gif = 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
const image = { cid: 'image@local', src: 'data:image/gif;base64,' + gif }
const rich = { html: '<p>Formatted</p><img src="cid:image@local">', inlineImages: [image] }

test('a refresh upgrades legacy rows without duplicating mail or replacing user edits', () => {
  const cached = mergeInbox(initial, initial.accounts[0], [row])
  Object.assign(cached.threads[0], {
    unread: false,
    folder: 'archive',
    starred: true,
    taskId: 'linked',
    draft: 'My draft',
    requestTasks: { first: 'second' },
  })
  const updated = mergeInbox(cached, initial.accounts[0], [
    { ...row, ...rich, body: '' },
    { ...row, ...rich, inlineImages: [] },
    { ...row, html: '<p>wrong</p>', from: 'different@example.test' },
    { ...row, html: '<p>wrong</p>', messageId: '<other@example.test>' },
    row,
  ])
  expect(updated.threads).toHaveLength(1)
  expect(updated.threads[0]).toMatchObject({
    ...cached.threads[0],
    messages: [{ ...cached.threads[0].messages[0], ...rich }],
  })
  expect(cached.threads[0].messages[0].html).toBeUndefined()
  expect(threadContext(updated.threads[0])).toEqual(threadContext(cached.threads[0]))
  const again = mergeInbox(updated, initial.accounts[0], [{ ...row, ...rich }])
  expect(again.threads[0]).toBe(updated.threads[0])
})

test('refresh enriches removed mail in place and preserves its removal state', () => {
  const original = mergeInbox(initial, initial.accounts[0], [row])
  const removed = removeMessage(original, original.threads[0].id, row.id, 'trash', 9)
  const updated = mergeInbox(removed, initial.accounts[0], [{ ...row, ...rich }])
  const views = mailViews(updated.threads)
  expect(views).toHaveLength(1)
  expect(views[0]).toMatchObject({
    folder: 'trash',
    messages: [{ ...rich, removed: { folder: 'trash', at: 9 } }],
  })
  expect(restoreMessage(updated, views[0]).threads[0].messages[0]).toMatchObject(rich)
})

test('cache keeps the plain format and scopes layouts to each account, thread and message', () => {
  const first = mergeInbox(initial, initial.accounts[0], [{ ...row, ...rich }])
  const both = attachAccount(first, { ...account, id: 'b', email: 'other@example.test' })
  const data = mergeInbox(both, both.accounts[1], [{ ...row, accountId: 'b', html: '<p>Other</p>' }])
  const layouts = new Map<string, MailPresentation>()
  const local = plainRecord({ revision: 2, data }, layouts)
  expect(JSON.stringify(local)).not.toMatch(/html|Formatted|image@local|data:image|<p>/)
  expect(layouts.size).toBe(2)
  expect(restoreRecord(local, layouts)).toEqual(local)
  const restored = restoreRecord({ ...local, hasPresentation: true }, structuredClone(layouts))
  expect(restored).toEqual({ revision: 2, data })
  const remaining = new Map<string, MailPresentation>()
  plainRecord({ revision: 3, data: forgetAccount(restored.data, 'a') }, remaining)
  expect([...remaining.values()]).toEqual([{ html: '<p>Other</p>' }])
})

test('size pressure sheds display fields without discarding text, drafts or linked tasks', () => {
  const data = mergeInbox(initial, initial.accounts[0], [
    { ...row, html: '<p>Old</p>' },
    { ...row, ...rich, id: 'two', date: 2000 },
  ])
  const thread = { ...data.threads[0], draft: 'Keep', taskId: 'id' }
  const limited = limitPresentations([thread], rich.html.length)
  expect(limited[0]).toMatchObject({
    draft: 'Keep',
    taskId: 'id',
    messages: [{ body: row.body }, { body: row.body, html: rich.html }],
  })
  expect(limited[0].messages[0].html).toBeUndefined()
  expect(limited[0].messages[1].inlineImages).toBeUndefined()
  expect(thread.messages[1]).toMatchObject(rich)
})

test('presentation enforces the UTF-8 limit and only keeps a bounded set of unique raster CIDs', () => {
  expect(presentation('я'.repeat(256 * 1024 + 1), [image])).toEqual({})
  expect(presentation(undefined, [image])).toEqual({})
  expect(
    presentation(rich.html, [
      { cid: 'test', src: 'data:image/png;base64,PHN2Zy8+' },
      { cid: 'test2', src: 'https://example.test/a.gif' },
      { cid: 'test3', src: 'data:image/svg+xml;base64,PHN2Zy8+' },
      { ...image, cid: 'bad id' },
      { ...image, cid: '<image@local>' },
      image,
    ]),
  ).toEqual(rich)
  const large = { ...image, src: 'data:image/gif;base64,R0lGODlh' + 'A'.repeat(1024 * 1024 - 8) }
  expect(presentation(rich.html, [large, { ...image, cid: 'other' }]).inlineImages).toEqual([large])
  const many = Array.from({ length: 40 }, (_, n) => ({ ...image, cid: String(n) }))
  expect(presentation(rich.html, many).inlineImages).toHaveLength(32)
})

function eml(contents: string[]) {
  return new File(
    [
      ['From: Sender <sender@example.test>', 'Subject: A sample', 'MIME-Version: 1.0', ...contents].join(
        '\r\n',
      ),
    ],
    'sample.eml',
  )
}
test('local .eml keeps inline GIF and HTML, with decoded, non-network plain text for search and chat', async () => {
  const data = await readEml(
    eml([
      'Content-Type: multipart/related; boundary="demo"',
      '',
      '--demo',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<style>p{content:"hidden"}</style><p>Учёба &amp; <strong>практика</strong></p><p><a href="https://example.test/tracker">Перейти</a></p>',
      '<img src="cid:image@local"><script>hidden</script><span hidden>hidden</span><p style="display: none">Preheader</p>',
      '--demo',
      'Content-Type: image/gif',
      'Content-ID: <image@local>',
      'Content-Transfer-Encoding: base64',
      '',
      gif,
      '--demo',
      'Content-Type: image/gif',
      'Content-ID: <unused>',
      'Content-Disposition: attachment',
      'Content-Transfer-Encoding: base64',
      '',
      gif,
      '--demo--',
      '',
    ]),
  )
  const message = data.messages[0]
  expect(message.body).toBe('Учёба & практика\nПерейти')
  expect(message.html).toContain('cid:image@local')
  expect(message.inlineImages).toEqual([image])
  expect(JSON.stringify(threadContext(data))).not.toMatch(/hidden|tracker|data:image|cid:|<p>/)
  const legacy = plainRecord({
    revision: 1,
    data: { ...initial, threads: [{ ...data, draft: 'Draft', starred: true }] },
  })
  const merged = mergeImports(legacy.data.threads, [data, data])
  expect(merged).toHaveLength(1)
  expect(merged[0]).toEqual({ ...data, draft: 'Draft', starred: true })
})

test('plain mail and HTML attachments do not create an alternate rendered body', async () => {
  const message = await readEml(
    eml([
      'Content-Type: multipart/mixed; boundary="demo"',
      '',
      '--demo',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Plain body',
      '--demo',
      'Content-Type: text/html',
      'Content-Disposition: attachment; filename=unrelated.html',
      '',
      '<p>Attachment</p>',
      '--demo--',
      '',
    ]),
  )
  expect(message.messages[0].body.trim()).toBe('Plain body')
  expect(message.messages[0].html).toBeUndefined()
  expect(message.messages[0].inlineImages).toBeUndefined()
})
