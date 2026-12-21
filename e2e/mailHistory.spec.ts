import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page, baseURL }) => {
  const local = new URL(baseURL!).origin
  await page
    .context()
    .route('**/*', (route) =>
      new URL(route.request().url()).origin === local ? route.continue() : route.abort(),
    )
  // Two synthetic providers deliberately reuse IDs. Only two messages in the
  // same Google thread should collapse, never messages from different accounts.
  await page.addInitScript(() => {
    const accounts = [
      { id: 'g', email: 'google@example.org', provider: 'google' },
      { id: 'i', email: 'reader@example.org', provider: 'imap' },
    ]
    const calls: string[] = []
    const now = Date.now()
    const sources = accounts.map(({ id: accountId, email, provider }) => {
      const google = provider === 'google'
      const inbox = Array.from({ length: google ? 482 : 23 }, (_, i) => {
        const n = i + 1
        const part = google && n <= 2
        return {
          accountId,
          id: 'in-' + n,
          threadId: 'thread-' + (part ? 1 : n),
          folder: 'inbox',
          from: 'sender@example.org',
          fromName: 'Sender',
          to: email,
          date: now - (n * 60000 + (google ? 0 : 1000)),
          subject: part ? 'Two messages in one conversation' : provider + ' letter ' + n,
          unread: part || (!google && n === 1),
          starred: false,
          previewOnly: true,
          body: 'Excerpt ' + n,
        }
      })
      const sent = [
        {
          ...inbox[2],
          id: 'out-1',
          folder: 'sent',
          from: email,
          fromName: 'Me',
          to: provider + '-recipient@example.org',
          date: now,
          subject: inbox[2].subject,
          body: provider + ' sent reply',
          unread: false,
        },
      ]
      return { accountId, inbox, sent, size: google ? 50 : 7 }
    })
    type Args = {
      accountId?: string
      id?: string
      folder?: string
      handler?: number
      cursor?: string | null
    }
    let revision = 0
    Object.assign(window, {
      isTauri: true,
      mailHistoryCalls: calls,
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => undefined },
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' } },
        transformCallback: () => 1,
        async invoke(name: string, args: Args = {}) {
          if (name === 'account_status') return { phase: 'legacy' }
          if (name === 'read_calendar') return { revision: 0, rows: [] }
          if (name === 'commit_calendar') return ++revision
          if (name === 'take_task_links') return []
          if (name === 'plugin:event|listen') return args.handler
          if (name === 'mail_status')
            return { supported: true, history: true, google: true, microsoft: false, accounts }
          if (!name.startsWith('mail_')) return
          const { accountId, folder, id, cursor } = args
          const source = sources.find((s) => s.accountId === accountId)
          if (source && (folder === 'inbox' || folder === 'sent')) {
            const rows = source[folder]
            if (name === 'mail_page') {
              calls.push(`page:${accountId}:${folder}:${cursor ?? 'first'}`)
              if (cursor && folder === 'inbox' && cursor === sessionStorage.getItem('failCursor'))
                throw 'mail-network'
              const start = cursor === null ? 0 : Number(cursor?.split(':')[1])
              if (cursor !== null && cursor !== `${accountId}:${start}`) throw 'mail-invalid'
              const end = start + source.size
              return {
                items: rows.slice(start, end),
                next: end < rows.length ? `${accountId}:${end}` : null,
                total: rows.length,
                readOnly: accountId === 'i',
              }
            }
            if (name === 'mail_detail') {
              calls.push(`detail:${accountId}:${folder}:${id}`)
              const row = rows.find((m) => m.id === id)
              if (!row) throw 'mail-missing'
              return { ...row, previewOnly: false, body: `Full body of ${accountId} ${id}` }
            }
          }
          calls.push('unexpected:' + name)
          throw 'mail-unavailable'
        },
      },
    })
  })
})

test('both inboxes load their full history automatically and fetch bodies only when opened', async ({
  page,
}) => {
  const calls = (): Promise<string[]> => page.evaluate(() => Reflect.get(window, 'mailHistoryCalls'))
  const details = async () => (await calls()).filter((s) => s.startsWith('detail:'))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const counts = page.locator('.mail-counts')
  const rows = page.locator('.mail-item')
  const account = (email: string) => page.locator('.mail-filter').filter({ hasText: email })
  const search = page.getByRole('searchbox', { name: 'Search mail' })
  const list = page.locator('.mail-list .mail-scroll')
  const oldest = rows.filter({ hasText: 'google letter 482' })
  await page.goto('/')
  await button('Open mail').click()
  await expect(counts).toContainText('All inboxes · 505 messages · 504 threads · 3 unread')
  await expect.poll(async () => (await calls()).filter((s) => s.includes(':sent:'))).toHaveLength(2)
  expect((await calls()).filter((s) => s.startsWith('page:g:inbox:'))).toHaveLength(10)
  expect((await calls()).filter((s) => s.startsWith('page:i:inbox:'))).toHaveLength(4)
  expect(await details()).toEqual([])

  // Search must cover older pages, even before scrolling has rendered them.
  await expect(oldest).toHaveCount(0)
  await search.fill('letter 482')
  await expect(rows).toHaveCount(1)
  await expect(oldest).toBeVisible()
  await search.press('Escape')
  await expect(counts).toContainText('505 messages · 504 threads')
  await account('google@example.org').click()
  await expect(counts).toContainText('482 messages · 481 threads · 2 unread')
  await account('reader@example.org').click()
  await expect(counts).toContainText('23 messages · 1 unread')
  await expect(rows).toHaveCount(23)
  await expect(rows.filter({ hasText: 'google letter' })).toHaveCount(0)
  await button('All accounts').click()
  await expect(counts).toContainText('All inboxes · 505 messages · 504 threads')
  // Only scroll the list, never click Refresh or Show older messages.
  for (let n = 0; n < 8 && !(await oldest.count()); n++) {
    const before = await rows.count()
    await list.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await expect.poll(() => rows.count()).toBeGreaterThan(before)
  }
  await expect(oldest).toHaveCount(1)
  await oldest.click()
  await expect(page.locator('.mail-reader .mail-body')).toHaveText('Full body of g in-482')
  expect(await details()).toEqual(['detail:g:inbox:in-482'])
  await button('Back to message list').click()

  // Replies also belong to a received thread. Sent must show the recipient
  // and a folder-specific snippet instead of overwriting the inbox row.
  await button('Sent').click()
  await expect(counts).toContainText('2 messages')
  await expect(rows).toHaveCount(2)
  const sent = rows.filter({ hasText: 'To imap-recipient@example.org' })
  await expect(sent).toContainText('imap sent reply')
  await sent.click()
  await expect(page.locator('.mail-reader .mail-body')).toHaveText('Full body of i out-1')
  await button('Back to message list').click()
  await button('Inbox').click()
  await expect(counts).toContainText('All inboxes · 505 messages · 504 threads')
  await expect(rows.filter({ hasText: 'imap letter 3' }).first()).toContainText('Excerpt 3')
  await rows.filter({ hasText: 'Two messages in one conversation' }).click()
  await expect(page.locator('.mail-reader .mail-body')).toHaveText('Full body of g in-1')
  await page.locator('.mail-history').click()
  await expect(page.locator('.mail-reader .mail-body')).toHaveText([
    'Full body of g in-2',
    'Full body of g in-1',
  ])
  expect(await details()).toEqual([
    'detail:g:inbox:in-482',
    'detail:i:sent:out-1',
    'detail:g:inbox:in-1',
    'detail:g:inbox:in-2',
  ])
  expect((await calls()).filter((s) => s.startsWith('unexpected:'))).toEqual([])
})

test('a failed second page resumes after reload without blocking the other inbox or duplicating mail', async ({
  page,
}) => {
  const open = page.getByRole('button', { name: 'Open mail', exact: true })
  const counts = page.locator('.mail-counts')
  const error = page.locator('.mail-folder-error')
  await page.goto('/')
  await page.evaluate(() => sessionStorage.setItem('failCursor', 'g:50'))
  await open.click()
  await expect(error).toContainText('google@example.org')
  await expect(counts).toContainText('73 messages · 72 threads')
  await page.locator('.mail-item').filter({ hasText: 'imap letter 23' }).click()
  await expect(page.locator('.mail-reader .mail-body')).toHaveText('Full body of i in-23')

  await page.evaluate(() => sessionStorage.removeItem('failCursor'))
  await page.reload()
  await open.click()
  await expect(counts).toContainText('505 messages · 504 threads')
  await expect(error).toHaveCount(0)
  const calls: string[] = await page.evaluate(() => Reflect.get(window, 'mailHistoryCalls'))
  expect(calls.filter((s) => s.includes(':inbox:'))).toEqual(
    Array.from({ length: 9 }, (_, i) => `page:g:inbox:g:${(i + 1) * 50}`),
  )
  await expect(page.locator('.mail-item').getByText('google letter 50', { exact: true })).toHaveCount(1)
  await expect(page.locator('.mail-item').getByText('google letter 51', { exact: true })).toHaveCount(1)
})
