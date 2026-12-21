import { test, expect, type Locator, type Page } from '@playwright/test'
import { choose } from './choose'

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true })
const workspace = (page: Page) => page.locator('.mail-workspace')
const slides = (page: Page) => page.locator('.mail-item').filter({ hasText: 'Slides for Friday' })
const threads = (page: Page) => page.locator('.mail-item')
const subject = 'Slides for Friday’s demo'
const account = 'jamie@example.org'
const second = 'home@example.net'
const reply = 'Please reserve fifteen minutes on Thursday.'
const paths: string[] = []

test.beforeEach(async ({ page, baseURL }) => {
  const appOrigin = new URL(baseURL!).origin
  paths.length = 0
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === appOrigin) return route.continue()
    paths.push(url.protocol)
    return route.abort()
  })
  await page.clock.setFixedTime(new Date('2030-04-17T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})
test.afterEach(() => expect(paths).toEqual([]))

async function open(page: Page, demo = true) {
  if (demo) {
    await button(page, 'Try an example week').click()
    await expect(button(page, 'Exit example')).toBeVisible()
  }
  await button(page, 'Open mail').click()
  if (demo) await expect(slides(page)).toBeVisible()
  else await expect(button(page, 'Connect account')).toBeVisible()
}
async function read(page: Page) {
  await slides(page).click()
  await expect(page.getByRole('article', { name: subject })).toBeVisible()
}
async function action(page: Page, name: string) {
  await button(page, 'Message actions').click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}
async function fit(page: Page) {
  expect(
    await workspace(page).evaluate((root) =>
      [
        root,
        ...root.querySelectorAll(
          '.mail-layout,.mail-head,.mail-dialog,.mail-list,.mail-setup,.mail-scroll,.mail-accounts,.mail-reader,.mail-composer,.mail-fields,.mail-server,.mail-pref,.mail-review-body',
        ),
      ]
        .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.className),
    ),
  ).toEqual([])
}

test('setup shows the three providers, browser limits, Mail.ru server defaults and keyboard return', async ({
  page,
}) => {
  await open(page, false)
  await button(page, 'Connect account').click()
  const providers = page.locator('.mail-provider')
  await expect(providers).toHaveCount(3)
  for (const name of ['Google', 'Microsoft']) {
    await providers.filter({ hasText: name }).click()
    await expect(button(page, 'Continue with ' + name)).toBeDisabled()
    await expect(page.locator('.mail-notice')).toContainText('desktop app')
    await page.keyboard.press('Escape')
    await expect(providers).toHaveCount(3)
  }
  await providers.filter({ hasText: 'IMAP' }).click()
  await expect(field(page, 'App password')).toBeDisabled()
  await field(page, 'Email address').fill('reader@mail.ru')
  await expect(field(page, 'Incoming mail · IMAP')).toHaveValue('imap.mail.ru')
  await expect(field(page, 'Outgoing mail · SMTP')).toHaveValue('smtp.mail.ru')
  await expect(field(page, 'SMTP port')).toHaveAttribute('value', '465')
  await choose(field(page, 'SMTP port'), '587')
  await expect(page.locator('.mail-servers')).toContainText('STARTTLS')
  await field(page, 'Email address').fill('person@example.org')
  await expect(field(page, 'Incoming mail · IMAP')).toHaveValue('')
  await expect(button(page, 'Connect account')).toBeDisabled()
  await page.setViewportSize({ width: 320, height: 590 })
  await fit(page)
  await button(page, 'Back').click()
  await button(page, 'Cancel').click()
  await expect(button(page, 'Import .eml files')).toBeVisible()
})

test('inbox filters, search, conversation history and local actions preserve the source', async ({
  page,
}) => {
  await open(page)
  await page.locator('.mail-filter').filter({ hasText: second }).click()
  await expect(slides(page)).toHaveCount(0)
  await expect(threads(page).first()).toContainText('City Library')
  await page.locator('.mail-clear-filter').click()
  await page.getByRole('searchbox', { name: 'Search mail' }).fill('FRIDAY morgan')
  await expect(threads(page)).toHaveCount(1)
  await page.getByRole('searchbox', { name: 'Search mail' }).press('Escape')
  await read(page)
  await expect(slides(page)).not.toHaveClass(/mail-unread/)
  const previous = page.locator('.mail-history').first()
  await previous.click()
  await expect(page.locator('.mail-body').first()).toContainText('Could we show')
  await button(page, 'Star message').click()
  await action(page, 'Mark as unread')
  await expect(slides(page)).toHaveClass(/mail-unread/)
  await button(page, 'Starred').click()
  await read(page)
  await action(page, 'Archive')
  await button(page, 'Archive').click()
  await read(page)
  await action(page, 'Move to trash')
  await button(workspace(page), 'Trash').click()
  await read(page)
  await action(page, 'Move to inbox')
  await button(workspace(page), 'Inbox').click()
  await expect(slides(page)).toBeVisible()
})

test('draft remembers sender and body, review can be cancelled and demonstration delivery stays local', async ({
  page,
}) => {
  await open(page)
  await read(page)
  await button(page, 'Reply').click()
  await expect(field(page, 'Send from')).toContainText(account)
  await choose(field(page, 'Send from'), { label: second })
  await field(page, 'Reply text').fill(reply)
  await button(page, 'Save draft').click()
  await button(page, 'Drafts').click()
  await read(page)
  await expect(field(page, 'Reply text')).toHaveValue(reply)
  await expect(field(page, 'Send from')).toContainText(second)
  await field(page, 'Reply text').fill('Cancel this edit')
  await button(workspace(page), 'Cancel').click()
  await button(page, 'Edit draft').click()
  await expect(field(page, 'Reply text')).toHaveValue(reply)
  await button(page, 'Send reply').click()
  const review = page.getByRole('dialog', { name: 'Review reply' })
  await expect(review).toContainText(second)
  await expect(review).toContainText('alex@example.com')
  await expect(review).toContainText(reply)
  await expect(review).toContainText('No email is sent')
  await button(review, 'Back to draft').click()
  await expect(field(page, 'Reply text')).toHaveValue(reply)
  await button(page, 'Send reply').click()
  await button(review, 'Send in example').click()
  await expect(review).toBeHidden()
  await button(page, 'Sent').click()
  await read(page)
  await expect(page.locator('.mail-body').last()).toContainText(reply)
  await expect(page.locator('.mail-author').last()).toContainText(second)
  await button(page, 'Drafts').click()
  await expect(threads(page)).toHaveCount(0)
  await button(page, 'Exit example').click()
  await open(page, false)
})

test('linked task opens in the editor beside the letter and reopens without duplicating', async ({
  page,
}) => {
  await open(page)
  await read(page)
  await button(page, 'Create task').click()
  const editor = page.getByRole('dialog').last()
  await expect(editor.getByLabel('Title', { exact: true })).toHaveValue(subject)
  await expect(page.locator('.mail-reader')).toBeVisible()
  await expect(page.locator('.mail-list')).toBeHidden()
  await editor.getByLabel('Title', { exact: true }).fill('Prepare demo notes')
  await button(editor, 'Create').click()
  await button(workspace(page), 'Open task').click()
  await expect(editor.getByLabel('Title', { exact: true })).toHaveValue('Prepare demo notes')
  await button(editor, 'Cancel').click()
  await expect(page.locator('.mail-reader')).toBeVisible()
})

test('mail-only preferences, access refusal and disconnect confirmation', async ({ page }) => {
  await open(page)
  await button(page, 'Manage accounts').click()
  await choose(field(page, 'Default address'), { label: second })
  await choose(field(page, 'Include mail in Daily brief'), { label: 'None' })
  await field(page, 'Use selected messages in chat').uncheck()
  await button(page, 'Back to Mail').click()
  await read(page)
  await button(page, 'Reply').click()
  await expect(field(page, 'Send from')).toContainText(account)
  await field(page, 'Reply text').fill(reply)
  await button(page, 'Ask agent').click()
  await expect(page.getByRole('dialog')).toContainText('Access to selected messages is off')
  await button(page.getByRole('dialog'), 'Mail accounts').click()
  await expect(field(page, 'Include mail in Daily brief')).toContainText('None')
  await expect(field(page, 'Default address')).toContainText(second)
  await field(page, 'Use selected messages in chat').check()
  await button(page, 'Back to Mail').click()
  await button(page, 'Edit draft').click()
  await expect(field(page, 'Reply text')).toHaveValue(reply)
  await button(workspace(page), 'Cancel').click()
  await button(page, 'Manage accounts').click()
  const options = button(page, 'Account options · ' + second)
  await options.click()
  await page.getByRole('menuitem', { name: 'Disconnect…' }).click()
  await expect(page.getByRole('dialog')).toContainText('Messages on the server')
  await button(page.getByRole('dialog'), 'Cancel').click()
  await options.click()
  await page.getByRole('menuitem', { name: 'Disconnect…' }).click()
  await button(page.getByRole('dialog'), 'Disconnect').click()
  await expect(options).toHaveCount(0)
  await expect(button(page, 'Account options · ' + account)).toBeVisible()
})

test('imports .eml in isolation, keeps a local draft through restart and never sends from a file', async ({
  page,
}) => {
  await open(page, false)
  const input = workspace(page).locator('input[type=file]')
  const file = {
    name: 'Message.eml',
    mimeType: 'message/rfc822',
    buffer: Buffer.from(
      [
        'From: Sample Sender <sender@example.org>',
        'To: Inbox <contact@example.org>',
        'Reply-To: Request <request@example.org>',
        'Date: Tue, 16 Apr 2030 16:40:00 +0300',
        'Subject: Article for review',
        'Content-Type: text/html; charset=utf-8',
        '',
        '<p>Review my summary</p><img src="https://example.invalid/inert.png"><script>document.body.innerText="Changed"</script>',
      ].join('\r\n'),
    ),
  }
  await input.setInputFiles([{ ...file, name: 'Invalid.txt' }])
  await expect(workspace(page).getByRole('alert')).toContainText('valid .eml')
  await input.setInputFiles([file, file])
  await expect(threads(page)).toHaveCount(1)
  await threads(page).first().click()
  const reader = page.frameLocator('.mail-frame iframe')
  await expect(reader.locator('body')).toContainText('Review my summary')
  await expect(reader.locator('script, [src], [onload], a[href], iframe')).toHaveCount(0)
  await expect(workspace(page).locator('.mail-content iframe')).toHaveAttribute(
    'sandbox',
    'allow-same-origin',
  )
  await button(page, 'Plain text').click()
  await expect(page.locator('.mail-body')).toContainText('Review my summary')
  await expect(page.locator('.mail-body')).not.toContainText('document.body')
  await button(page, 'Original layout').click()
  await button(page, 'Reply').click()
  await expect(page.locator('.mail-composer')).toContainText('request@example.org')
  await field(page, 'Reply text').fill(reply)
  await expect(button(page, 'Send reply')).toBeDisabled()
  await field(page, 'Reply text').press('Escape')
  await expect(button(page, 'Edit draft')).toBeVisible()
  await page.reload()
  await button(page, 'Open mail').click()
  await button(page, 'Drafts').click()
  await threads(page).first().click()
  await expect(field(page, 'Reply text')).toHaveValue(reply)
  await button(workspace(page), 'Cancel').click()
  await button(workspace(page), 'Discard draft').click()
  await button(page.getByRole('dialog'), 'Discard draft').click()
  await expect(threads(page)).toHaveCount(0)
})

test('narrow light mailbox keeps folders, reply review and keyboard access within the viewport', async ({
  page,
}) => {
  await page.keyboard.press('Control+Comma')
  await choose(field(page, 'Theme'), 'light')
  await button(page, 'Done').click()
  await open(page)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.setViewportSize({ width: 360, height: 580 })
  await fit(page)
  await button(page, 'Show folders').click()
  await button(page, 'Manage accounts').click()
  await fit(page)
  await button(page, 'Back to Mail').click()
  await read(page)
  await fit(page)
  await button(page, 'Reply').click()
  await field(page, 'Reply text').fill(reply)
  await fit(page)
  await button(page, 'Send reply').click()
  await fit(page)
  await page.keyboard.press('Escape')
  await expect(field(page, 'Reply text')).toHaveValue(reply)
  await field(page, 'Reply text').press('Escape')
  await expect(button(page, 'Edit draft')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(slides(page)).toBeVisible()
})

test.describe('Russian mail', () => {
  test.use({ locale: 'ru-RU' })
  test('setup, IMAP and account examples fit at mobile width in both modes', async ({ page }) => {
    await button(page, 'Открыть почту').click()
    await button(page, 'Подключить ящик').click()
    await page.setViewportSize({ width: 320, height: 590 })
    await fit(page)
    await page.locator('.mail-provider').last().click()
    await expect(field(page, 'Пароль приложения')).toBeDisabled()
    await fit(page)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 1350, height: 800 })
    await button(page, 'Пример недели').click()
    await button(page, 'Открыть почту').click()
    await expect(slides(page)).toBeVisible()
    await page.setViewportSize({ width: 320, height: 590 })
    await fit(page)
    await button(page, 'Показать папки').click()
    await button(page, 'Управление ящиками').click()
    await fit(page)
    await button(page, 'К почте').click()
    await slides(page).click()
    await button(page, 'Ответить').click()
    await fit(page)
    await expect(button(page, 'Сохранить черновик')).toBeDisabled()
  })
})

test('asking about a thread preserves a pending reply and never auto-sends it', async ({ page }) => {
  await open(page)
  await read(page)
  await button(page, 'Reply').click()
  await field(page, 'Reply text').fill(reply)
  await button(workspace(page), 'Ask agent').click()
  const chat = page.locator('.chat-pane')
  await expect(chat).toBeVisible()
  await expect(page.locator('.mail-reader .mail-body')).toContainText('send me the slides')
  await expect(page.locator('.mail-list')).toBeHidden()
  await button(chat, 'Open draft').click()
  await expect(field(page, 'Reply text')).toHaveValue(reply)
  await expect(chat).toBeHidden()
  await field(page, 'Reply text').press('Escape')
  await page.keyboard.press('Escape')
  await expect(slides(page)).toBeFocused()
  await button(page, 'Sent').click()
  await expect(threads(page).filter({ hasText: reply })).toHaveCount(0)
})

test('desktop reconnect keeps the original account ID and clears the password on failed sign-in', async ({
  page,
}) => {
  // A completely local IPC fixture. No authorization window or server is opened.
  // Never send form inputs to the test process or claim a successful connection.
  await page.addInitScript(() => {
    let revision = 0
    const calls: string[] = []
    Object.assign(window, {
      isTauri: true,
      attempts: calls,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' } },
        transformCallback: () => 1,
        async invoke(command: string, args: { accountId?: string; handler?: number } = {}) {
          if (command === 'read_calendar') return { revision: 0, rows: [] }
          if (command === 'commit_calendar') return ++revision
          if (command === 'take_task_links') return []
          if (command === 'account_status') return { phase: 'legacy' }
          if (command === 'plugin:event|listen') return args.handler
          if (command === 'mail_status')
            return {
              supported: true,
              google: false,
              microsoft: true,
              accounts: [
                { id: 'work-test', email: 'work@example.org', provider: 'google' },
                { id: 'home-test', email: 'home@example.net', provider: 'imap' },
              ],
            }
          if (command.startsWith('mail_')) {
            calls.push(command + '/' + args.accountId)
            throw 'mail-auth'
          }
        },
      },
    })
  })
  await page.reload()
  await button(page, 'Open mail').click()
  await button(page, 'Manage accounts').click()
  const reconnect = async (address: string) => {
    await button(page, 'Account options · ' + address).click()
    await page.getByRole('menuitem', { name: 'Reconnect' }).click()
  }
  await reconnect('work@example.org')
  await expect(button(page, 'Continue with Google')).toBeEnabled()
  await page.locator('.mail-help summary').click()
  await field(page, 'Client ID').fill('qa.apps.googleusercontent.com')
  await button(page, 'Continue with Google').click()
  await expect(workspace(page).getByRole('alert')).toContainText('Sign-in failed')
  await button(workspace(page), 'Dismiss').click()
  await button(workspace(page), 'Back').click()
  await reconnect('home@example.net')
  await expect(field(page, 'Email address')).toHaveValue('home@example.net')
  await expect(field(page, 'Email address')).toHaveJSProperty('readOnly', true)
  await field(page, 'Incoming mail · IMAP').fill('imap.example.net')
  await field(page, 'Outgoing mail · SMTP').fill('smtp.example.net')
  await field(page, 'App password').fill('synthetic-failure')
  await button(page, 'Connect account').click()
  await expect(workspace(page).getByRole('alert')).toContainText('Sign-in failed')
  await expect(field(page, 'App password')).toHaveValue('')
  expect(await page.evaluate(() => Reflect.get(window, 'attempts'))).toEqual([
    'mail_connect_oauth/work-test',
    'mail_connect_imap/home-test',
  ])
})
