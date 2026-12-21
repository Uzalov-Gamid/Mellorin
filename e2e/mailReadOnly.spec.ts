import { test, expect, type Page } from '@playwright/test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const mode = (page: Page) => page.getByRole('switch', { name: 'Read only · IMAP' })
const calls = (page: Page) => page.evaluate(() => Reflect.get(window, 'mailCalls'))
const pass = (page: Page) => page.getByLabel('App password', { exact: true })
const retry = (page: Page) => button(page, 'Connect read-only')
const enable = (page: Page) => button(page, 'Enable sending')

// This synthetic desktop adapter only accepts the test address and password.
// The test never opens a real mailbox or sends a message.
test.beforeEach(async ({ page, baseURL }) => {
  const local = new URL(baseURL!).origin
  await page
    .context()
    .route('**/*', (route) =>
      new URL(route.request().url()).origin === local ? route.continue() : route.abort(),
    )
  await page.addInitScript(() => {
    let revision = 0
    const calls: string[] = []
    const id = 'reader'
    const account = () => ({ id, email: sessionStorage.getItem('reader')!, provider: 'imap' })
    type Args = {
      accountId?: string
      config?: Record<string, unknown>
      handler?: number
    }
    Object.assign(window, {
      isTauri: true,
      mailCalls: calls,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' } },
        transformCallback: () => 1,
        async invoke(command: string, args: Args = {}) {
          if (command === 'account_status') return { phase: 'legacy' }
          if (command === 'read_calendar') return { revision: 0, rows: [] }
          if (command === 'commit_calendar') return ++revision
          if (command === 'take_task_links') return []
          if (command === 'plugin:event|listen') return args.handler
          if (command === 'mail_status')
            return {
              supported: true,
              google: false,
              microsoft: false,
              accounts: sessionStorage.getItem('reader') ? [account()] : [],
            }
          if (!command.startsWith('mail_')) return
          if (command === 'mail_connect_imap') {
            const c = args.config
            const host = c?.email === 'reader@bk.ru' ? 'mail.ru' : 'gmail.com'
            if (
              !c ||
              (c.email !== 'reader@bk.ru' && c.email !== 'reader@example.org') ||
              c.password !== 'abcdefghijklmnop' ||
              c.imapHost !== 'imap.' + host ||
              c.imapPort !== 993
            )
              throw 'mail-auth'
            const reading = c.readOnly === true
            calls.push(reading ? 'verify-inbox' : 'verify-both')
            if (reading && ('smtpHost' in c || 'smtpPort' in c)) throw 'mail-invalid'
            if (!reading) {
              if (c.smtpHost !== 'smtp.' + host || c.smtpPort !== 465) throw 'mail-invalid'
              if (args.accountId !== id)
                throw sessionStorage.getItem('smtpFailure') || 'mail-smtp-unavailable'
            }
            sessionStorage.setItem('reader', c.email)
            sessionStorage.setItem('mode', String(reading))
            return account()
          }
          calls.push(command)
          if (command === 'mail_enable_sending') {
            if (
              args.accountId !== id ||
              Object.keys(args).length !== 1 ||
              account().email !== 'reader@bk.ru' ||
              sessionStorage.getItem('mode') !== 'true'
            )
              throw 'mail-invalid'
            const failure = sessionStorage.getItem('smtpFailure')
            if (failure) throw failure
            sessionStorage.setItem('mode', 'false')
            return account()
          }
          if (command === 'mail_inbox' && args.accountId === id) {
            if (sessionStorage.getItem('fail')) throw 'mail-network'
            return {
              readOnly: sessionStorage.getItem('mode') === 'true',
              messages: [
                {
                  id: 'm1',
                  accountId: id,
                  date: Date.now(),
                  subject: 'Layout review',
                  body: 'Please review the new layout.',
                  from: 'alex@example.org',
                  fromName: 'Alex Turner',
                  unread: true,
                },
              ],
            }
          }
          throw 'mail-unavailable'
        },
      },
    })
  })
})

async function login(page: Page, google: boolean) {
  await page.goto('/')
  await button(page, 'Open mail').click()
  await button(page, 'Connect account').click()
  await page
    .locator('.mail-provider')
    .filter({ hasText: google ? 'Google' : 'IMAP' })
    .click()
  if (google) await button(page, 'Use an app password instead').click()
  const email = google ? 'reader@example.org' : 'reader@bk.ru'
  await page.getByLabel('Email address', { exact: true }).fill(email)
  return { email, submit: button(page, google ? 'Connect Gmail' : 'Connect account') }
}

for (const google of [true, false]) {
  const provider = google ? 'Gmail' : 'Mail.ru'
  test(
    provider + ' only switches to read-only by explicit choice and reconnects with SMTP',
    async ({ page }) => {
      const { email, submit } = await login(page, google)
      await pass(page).fill('abcdefghijklmnop')
      await submit.click()
      await expect(page.getByRole('alert')).toContainText('SMTP is unavailable')
      await expect(mode(page)).not.toBeChecked()
      expect(await calls(page)).toEqual(['verify-both'])
      await retry(page).click()
      await expect(page.getByRole('alert')).toHaveCount(0)
      await expect(page.locator('.mail-filter')).toContainText(provider + ' · Read only')
      await page.locator('.mail-item').click()
      await button(page, 'Draft reply').click()
      await page.getByLabel('Reply text').fill('Review saved locally')
      await expect(button(page, 'Send reply')).toBeDisabled()
      await button(page, 'Save draft').click()
      await expect(button(page, 'Edit draft')).toBeVisible()
      expect(await calls(page)).toEqual(['verify-both', 'verify-inbox', 'mail_inbox'])
      await page.reload()
      await button(page, 'Open mail').click()
      await expect(page.locator('.mail-filter')).toContainText(provider + ' · Read only')
      await button(page, 'Refresh inbox').click()
      await button(page, 'Manage accounts').click()
      await expect(page.locator('.mail-account-name')).toContainText('Read only')
      await expect(enable(page)).toHaveCount(google ? 0 : 1)
      await expect(page.getByLabel('Default address')).toHaveCount(0)
      await button(page, 'Account options · ' + email).click()
      await page.getByRole('menuitem', { name: 'Reconnect' }).click()
      await expect(mode(page)).toBeChecked()
      await mode(page).click()
      await pass(page).fill('abcdefghijklmnop')
      await submit.click()
      await expect(page.locator('.mail-filter')).toHaveCount(1)
      await expect(page.locator('.mail-filter')).not.toContainText('Read only')
      await page.locator('.mail-item').click()
      await button(page, 'Edit draft').click()
      await expect(page.getByLabel('Reply text')).toHaveValue('Review saved locally')
      await expect(button(page, 'Send reply')).toBeEnabled()
      expect(await calls(page)).toEqual(['mail_inbox', 'verify-both', 'mail_inbox'])
    },
  )
}

test('Mail.ru upgrades the saved account explicitly, keeping read-only on failures and preserving drafts', async ({
  page,
}) => {
  const { submit } = await login(page, false)
  await mode(page).click()
  await expect(page.getByLabel('Outgoing mail · SMTP')).toHaveCount(0)
  await pass(page).fill('abcdefghijklmnop')
  await submit.click()
  await page.locator('.mail-item').click()
  await button(page, 'Draft reply').click()
  await page.getByLabel('Reply text').fill('Review saved locally')
  await button(page, 'Save draft').click()
  await button(page, 'Manage accounts').click()
  await expect(page.locator('.mail-account-name')).toContainText('smtp.mail.ru')
  await expect(enable(page)).toBeEnabled()
  expect(await calls(page)).toEqual(['verify-inbox', 'mail_inbox'])
  for (const [failure, message] of [
    ['mail-config-unrecognized', 'custom servers'],
    ['mail-smtp-unavailable', 'SMTP is unavailable'],
  ]) {
    await page.evaluate((code) => sessionStorage.setItem('smtpFailure', code), failure)
    await enable(page).click()
    await expect(page.getByRole('alert')).toContainText(message)
    await expect(page.locator('.mail-account-name')).toContainText('Read only')
    await expect(page.getByLabel('Default address')).toHaveCount(0)
  }
  await page.evaluate(() => sessionStorage.removeItem('smtpFailure'))
  await enable(page).click()
  await expect(page.getByLabel('Default address')).toBeVisible()
  await expect(enable(page)).toHaveCount(0)
  await expect(page.locator('.mail-account-name')).not.toContainText('Read only')
  expect(await calls(page)).toEqual([
    'verify-inbox',
    'mail_inbox',
    ...Array(3).fill('mail_enable_sending'),
  ])
  await page.reload()
  await button(page, 'Open mail').click()
  await expect(page.locator('.mail-filter')).not.toContainText('Read only')
  await page.locator('.mail-item').click()
  await button(page, 'Edit draft').click()
  await expect(page.getByLabel('Reply text')).toHaveValue('Review saved locally')
  await expect(button(page, 'Send reply')).toBeEnabled()
  expect(await calls(page)).toEqual([])
})

test('IMAP only offers a retry after SMTP errors and discards it on credentials changes or close', async ({
  page,
}) => {
  const { submit } = await login(page, false)
  await pass(page).fill('wrong-password')
  await submit.click()
  await expect(page.getByRole('alert')).toContainText('Sign-in failed')
  await expect(pass(page)).toHaveValue('')
  await expect(retry(page)).toHaveCount(0)
  for (const [code, field] of [
    ['mail-smtp-tls', 'Outgoing mail · SMTP'],
    ['mail-smtp-auth', 'Incoming mail · IMAP'],
  ]) {
    await page.evaluate((value) => sessionStorage.setItem('smtpFailure', value), code)
    await pass(page).fill('abcdefghijklmnop')
    await submit.click()
    await expect(retry(page)).toBeEnabled()
    await page.getByLabel(field).fill('')
    await expect(pass(page)).toHaveValue('')
    await expect(retry(page)).toHaveCount(0)
    await button(page, 'Restore Mail.ru servers').click()
    await expect(page.getByLabel(field)).toHaveValue(
      field.startsWith('Incoming') ? 'imap.mail.ru' : 'smtp.mail.ru',
    )
  }
  await pass(page).fill('abcdefghijklmnop')
  await submit.click()
  await expect(retry(page)).toBeEnabled()
  const input = await pass(page).elementHandle()
  await button(page, 'Back').click()
  await expect(page.locator('.mail-provider').first()).toBeVisible()
  expect(await input?.evaluate((el) => (el as HTMLInputElement).value.length)).toBe(0)
  expect(await calls(page)).toEqual(['verify-both', 'verify-both', 'verify-both'])
})

test('Mail.ru domains use the known servers and reset passwords on address edits', async ({ page }) => {
  await login(page, false)
  for (const domain of ['mail.ru', 'inbox.ru', 'list.ru', 'bk.ru', 'internet.ru']) {
    await pass(page).fill('abcdefghijklmnop')
    await page.getByLabel('Email address', { exact: true }).fill('reader@' + domain)
    await expect(pass(page)).toHaveValue('')
    await expect(page.getByText('Mail.ru server settings applied')).toBeVisible()
    await expect(page.getByLabel('Incoming mail · IMAP')).toHaveValue('imap.mail.ru')
    await expect(page.getByLabel('Outgoing mail · SMTP')).toHaveValue('smtp.mail.ru')
  }
  await page.getByLabel('Email address', { exact: true }).fill('reader@mail.ru.example.org')
  await expect(page.getByText('Mail.ru server settings applied')).toHaveCount(0)
  await expect(page.getByLabel('Incoming mail · IMAP')).toHaveValue('')
  expect(await calls(page)).toEqual([])
})

test('first sync error shows a retry, never an empty inbox success', async ({ page }) => {
  const { submit } = await login(page, false)
  await page.evaluate(() => sessionStorage.setItem('fail', 'yes'))
  await mode(page).click()
  await pass(page).fill('abcdefghijklmnop')
  await submit.click()
  await expect(page.getByRole('alert')).toContainText('Could not load messages')
  await expect(page.locator('.mail-none')).toContainText('Refresh the inbox')
  await page.evaluate(() => sessionStorage.removeItem('fail'))
  await button(page, 'Refresh inbox').click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.locator('.mail-item')).toContainText('Layout review')
  expect(await calls(page)).toEqual(['verify-inbox', 'mail_inbox', 'mail_inbox'])
})

test('discovering IMAP from Keychain attributes waits for refresh before enabling sending', async ({
  page,
}) => {
  await page.addInitScript(() => {
    sessionStorage.setItem('reader', 'reader@bk.ru')
    sessionStorage.setItem('mode', 'true')
  })
  await page.goto('/')
  await button(page, 'Open mail').click()
  await button(page, 'Manage accounts').click()
  await expect(page.locator('.mail-health')).toContainText('Refresh to check access')
  await expect(enable(page)).toHaveCount(0)
  await expect(page.getByLabel('Default address')).toHaveCount(0)
  await button(page, 'Back to Mail').click()
  await button(page, 'Refresh inbox').click()
  await expect(page.locator('.mail-filter')).toContainText('Mail.ru · Read only')
  expect(await calls(page)).toEqual(['mail_inbox'])
})

test.describe('Russian mail access', () => {
  test.use({ locale: 'ru-RU' })
  test('reading mode and the SMTP warning fit in a narrow window', async ({ page }) => {
    await page.goto('/')
    await button(page, 'Открыть почту').click()
    await button(page, 'Подключить ящик').click()
    await page.setViewportSize({ width: 340, height: 640 })
    await page.locator('.mail-provider').filter({ hasText: 'IMAP' }).click()
    await page.getByLabel('Адрес почты').fill('reader@bk.ru')
    await page.getByLabel('Пароль приложения', { exact: true }).fill('abcdefghijklmnop')
    await button(page, 'Подключить ящик').click()
    await expect(page.getByRole('alert')).toContainText('SMTP недоступен')
    await expect(button(page, 'Подключить только чтение')).toBeVisible()
    expect(
      await page.locator('.mail-setup').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    await page.getByRole('switch', { name: 'Только чтение · IMAP' }).click()
    await expect(page.locator('.mail-hint')).toContainText('Отправка отключена')
    expect(
      await page.locator('.mail-setup').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
  })
})
