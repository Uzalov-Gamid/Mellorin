import { test, expect, type Page } from '@playwright/test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const calls = (page: Page) => page.evaluate(() => Reflect.get(window, 'gmailCalls'))
const address = 'reader@example.org'
const outbound: string[] = []

test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin
  outbound.length = 0
  await page.context().route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin) return route.continue()
    outbound.push(url.protocol)
    return route.abort()
  })
  // All native operations are simulated. Keep input values and client data out of the call log.
  await page.addInitScript((email) => {
    let revision = 0
    let imports = 0
    let attempts = 0
    const calls: string[] = []
    type Args = {
      handler?: number
      provider?: string
      target?: string
      clientId?: string
      accountId?: string
      config?: Record<string, unknown>
    }
    Object.assign(window, {
      isTauri: true,
      gmailCalls: calls,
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
            return { supported: true, google: false, microsoft: false, accounts: [] }
          if (!command.startsWith('mail_')) return
          if (command === 'mail_open_google_setup') {
            calls.push('help/' + args.target)
            return
          }
          calls.push(command)
          if (command === 'mail_import_google_client') {
            imports++
            if (imports === 1) return false
            if (imports === 2) throw 'mail-google-file'
            return true
          }
          if (
            command === 'mail_connect_oauth' &&
            imports === 3 &&
            args.provider === 'google' &&
            !args.clientId &&
            !args.accountId
          )
            return { id: 'test-google', email, provider: 'google' }
          if (command === 'mail_inbox' && ['test-google', 'test-imap'].includes(args.accountId ?? ''))
            return []
          if (command === 'mail_connect_imap') {
            const c = args.config
            if (
              c?.email === email &&
              c.password === 'abcdefghijklmnop' &&
              c.imapHost === 'imap.gmail.com' &&
              c.imapPort === 993 &&
              c.smtpHost === 'smtp.gmail.com' &&
              c.smtpPort === 465
            ) {
              if (++attempts === 1) throw 'mail-auth'
              return { id: 'test-imap', email, provider: 'imap' }
            }
          }
          throw 'mail-unavailable'
        },
      },
    })
  }, address)
  await page.goto('/')
  await button(page, 'Open mail').click()
  await button(page, 'Connect account').click()
  await page.locator('.mail-provider').filter({ hasText: 'Google' }).click()
  await expect(button(page, 'Choose file…')).toBeVisible()
})
test.afterEach(() => expect(outbound).toEqual([]))

test('Gmail desktop client handles cancellation and invalid JSON before explicit browser sign-in', async ({
  page,
}) => {
  const pick = button(page, 'Choose file…')
  const signIn = button(page, 'Continue with Google')
  await expect(signIn).toBeDisabled()
  await button(page, 'Gmail API').click()
  await button(page, 'Google Cloud · OAuth').click()
  await pick.click()
  await expect(signIn).toBeDisabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await pick.click()
  await expect(page.getByRole('alert')).toContainText('Google OAuth JSON file for a Desktop app')
  await expect(signIn).toBeDisabled()
  await pick.click()
  await expect(page.getByText('Desktop client saved in Keychain')).toBeVisible()
  await expect(button(page, 'Replace file…')).toBeVisible()
  await expect(signIn).toBeEnabled()
  const setup = ['help/api', 'help/oauth', ...Array(3).fill('mail_import_google_client')]
  expect(await calls(page)).toEqual(setup)
  await signIn.click()
  await expect(page.locator('.mail-filter')).toContainText(address)
  expect(await calls(page)).toEqual([...setup, 'mail_connect_oauth', 'mail_inbox'])
})

test('Gmail app password validates locally, uses fixed mail servers and clears the password on failure', async ({
  page,
}) => {
  await button(page, 'Use an app password instead').click()
  await button(page, 'Open Google app passwords').click()
  const email = page.getByLabel('Email address', { exact: true })
  const password = page.getByLabel('App password', { exact: true })
  const submit = button(page, 'Connect Gmail')
  await email.fill(address)
  await password.fill('short')
  await submit.click()
  await expect(page.getByRole('alert')).toContainText('16-character app password')
  await expect(password).toHaveValue('')
  await expect(password).toBeFocused()
  expect(await calls(page)).toEqual(['help/appPassword'])
  await password.fill('abcd efgh ijkl mnop')
  await submit.click()
  await expect(page.getByRole('alert')).toContainText('Sign-in failed')
  await expect(password).toHaveValue('')
  expect(await calls(page)).toEqual(['help/appPassword', 'mail_connect_imap'])
  await button(page, 'Back').click()
  await expect(button(page, 'Choose file…')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await button(page, 'Use an app password instead').click()
  await expect(password).toHaveValue('')
  await email.fill(address)
  await password.fill('abcdefghijklmnop')
  await submit.click()
  await expect(page.locator('.mail-filter')).toContainText(address)
  expect(await calls(page)).toEqual([
    'help/appPassword',
    'mail_connect_imap',
    'mail_connect_imap',
    'mail_inbox',
  ])
})
