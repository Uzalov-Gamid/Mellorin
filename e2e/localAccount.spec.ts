import { expect, test, type Page } from '@playwright/test'
import type { Snapshot } from '../src/model'

const email = 'reader@example.org'
const password = 'local-fixture-only'
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const field = (p: Page, name: string) => p.getByLabel(name, { exact: true })
const calendar = (p: Page) => p.locator('.calendar-main')

// Model the native process outside the webview so its state survives a real
// reload. The IPC fixture receives only command names and a match flag.
async function desktop(page: Page, initial: 'signup' | 'legacy') {
  const calls: string[] = []
  let phase: 'signup' | 'legacy' | 'login' | 'active' = initial
  await page.exposeFunction('accountFixture', (command: string, match: boolean) => {
    calls.push(command)
    if (command === 'account_register' || command === 'account_login') {
      const expected = phase === 'login' ? 'account_login' : 'account_register'
      if (!match || phase === 'active' || command !== expected) throw Error('account-invalid')
      phase = 'active'
    }
    if (command === 'account_logout') phase = 'login'
    if (command.startsWith('account_')) return { phase, email: phase === 'active' ? email : undefined }
    if (phase !== 'active' && phase !== 'legacy') throw Error('account-locked')
    if (command === 'agents_status' || command === 'take_task_links') return []
    if (command === 'mail_status') return { supported: true, accounts: [] }
  })
  await page.addInitScript(
    ({ email, password, initial, model }) => {
      let revision = 0
      Object.assign(window, {
        isTauri: true,
        __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => undefined },
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: 'main' } },
          transformCallback: () => 1,
          async invoke(
            command: string,
            args: { email?: string; password?: string; handler?: number } = {},
          ) {
            if (command === 'plugin:event|listen') return args.handler
            const match = args.email === email && args.password === password
            const result = await Reflect.get(window, 'accountFixture')(command, match)
            if (command === 'commit_calendar') return ++revision
            if (command !== 'read_calendar') return result
            if (initial !== 'legacy') return { revision: 0, rows: [] }
            const { empty, newTask } = await import(new URL(model, window.location.href).href)
            const fixture: Snapshot = empty(false)
            fixture.tasks.push({
              ...newTask('work', '2030-04-17', 600, 'Saved appointment'),
              id: 'original',
            })
            const rows = (['lists', 'settings', 'tasks'] as const).flatMap((bucket) =>
              fixture[bucket].map((data) => ({ bucket, id: data.id, data })),
            )
            return { revision: 1, rows }
          },
        },
      })
    },
    { email, password, initial, model: '/src/model.ts' },
  )
  await page.clock.setFixedTime(new Date('2030-04-17T10:27:00+03:00'))
  await page.goto('/')
  return calls
}

async function profile(p: Page) {
  await button(p, 'Application preferences').click()
  await button(p, 'Profile').click()
  return p.locator('.local-access')
}

async function signup(p: Page) {
  await field(p, 'Email').fill(email)
  await field(p, 'Password').fill(password)
  await field(p, 'Confirm password').fill(password)
  await button(p, 'Create account').click()
  await expect(calendar(p)).toBeVisible()
}

test('signup and remembered login gate the calendar until credentials are accepted', async ({
  page,
}) => {
  const calls = await desktop(page, 'signup')
  await expect(page.getByRole('heading', { name: 'Welcome to Mellorin' })).toBeVisible()
  await expect(calendar(page)).toHaveCount(0)
  await expect(field(page, 'Email')).toHaveCount(0)
  await button(page, 'Sign in').click()
  await expect(page.getByRole('heading', { name: 'No local account yet' })).toBeVisible()
  await button(page, 'Back').click()
  await button(page, 'Create account').click()
  await button(page, 'Cancel').click()
  await button(page, 'Create account').click()
  await expect(field(page, 'Email')).toBeFocused()
  await field(page, 'Email').fill(email)
  await field(page, 'Password').fill(password)
  await field(page, 'Confirm password').fill('mismatched value')
  await button(page, 'Create account').click()
  await expect(page.getByRole('alert')).toHaveText('Passwords do not match.')
  await expect(field(page, 'Confirm password')).toBeFocused()
  expect(calls).toEqual(['account_status'])
  await signup(page)
  expect(calls.slice(0, 4)).toEqual([
    'account_status',
    'account_register',
    'account_status',
    'read_calendar',
  ])
  await page.reload()
  await expect(calendar(page)).toBeVisible()
  await expect(await profile(page)).toContainText(email)
  await button(page, 'Sign out').click()
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  await expect(calendar(page)).toHaveCount(0)
  await expect(field(page, 'Confirm password')).toHaveCount(0)
  await field(page, 'Email').fill(email)
  await field(page, 'Password').fill('incorrect value')
  await button(page, 'Sign in').click()
  await expect(page.getByRole('alert')).toHaveText('Email or password is incorrect.')
  await expect(field(page, 'Password')).toHaveValue('')
  await expect(field(page, 'Password')).toBeFocused()
  await expect(calendar(page)).toHaveCount(0)
  expect(calls.slice(calls.lastIndexOf('account_logout'))).toEqual([
    'account_logout',
    'account_status',
    'account_login',
  ])
  await field(page, 'Password').fill(password)
  await field(page, 'Password').press('Enter')
  await expect(calendar(page)).toBeVisible()
  await expect(await profile(page)).toContainText(email)
  expect(
    await page.evaluate(
      (secret) =>
        [localStorage, sessionStorage].some((storage) => JSON.stringify(storage).includes(secret)),
      password,
    ),
  ).toBe(false)
})

test('an existing calendar can register its local owner from Profile without replacing saved tasks', async ({
  page,
}) => {
  const calls = await desktop(page, 'legacy')
  const item = page.locator('.event-body').filter({ hasText: 'Saved appointment' })
  await expect(item).toBeVisible()
  await profile(page)
  await button(page, 'Create account').click()
  await button(page, 'Cancel').click()
  expect(calls).not.toContain('account_register')
  await button(page, 'Create account').click()
  await signup(page)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(item).toBeVisible()
  expect(calls.filter((command) => command === 'account_register')).toHaveLength(1)
  expect(calls).not.toContain('commit_calendar')
  await expect(await profile(page)).toContainText(email)
  await expect(button(page, 'Create account')).toHaveCount(0)
  await expect(button(page, 'Sign out')).toBeEnabled()
})

test('first launch fits narrow windows and honours reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 340, height: 520 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await desktop(page, 'signup')
  const root = page.locator('.account-start')
  await expect(root).toBeVisible()
  expect(await root.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(await root.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0)
  await button(page, 'Create account').click()
  expect(await root.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await signup(page)
})

test('inaccessible profile can retry without opening a blank calendar', async ({ page }) => {
  await page.addInitScript(() => {
    let attempt = 0
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' } },
        async invoke(command: string) {
          if (command !== 'account_status') throw Error('locked')
          if (attempt++ === 0) throw 'account-busy'
          if (attempt === 2) throw 'account-storage'
          return { phase: 'login' }
        },
      },
    })
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Couldn’t open your profile' })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('This profile is in use.')
  await expect(calendar(page)).toHaveCount(0)
  await button(page, 'Try again').click()
  await expect(page.getByRole('alert')).toContainText('Your calendar is unchanged.')
  await button(page, 'Try again').click()
  await expect(field(page, 'Email')).toBeVisible()
  await expect(button(page, 'Create account')).toHaveCount(0)
})

test('welcome ribbons move independently of the form and react to system motion settings', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await desktop(page, 'signup')
  const art = page.locator('.welcome-art')
  await expect(art).toBeVisible()
  const curves = () =>
    art
      .locator('svg')
      .evaluateAll((svgs) => svgs.map((svg) => svg.querySelector('path')!.getPointAtLength(240).y))
  const initial = await curves()
  const action = button(page, 'Create account')
  const position = await action.boundingBox()
  await expect
    .poll(async () => (await curves()).every((y, index) => Math.abs(y - initial[index]) > 1))
    .toBe(true)
  expect(await action.boundingBox()).toEqual(position)
  await action.click()
  await field(page, 'Email').fill(email)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const nextFrames = () =>
    page.evaluate(
      () =>
        new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
    )
  await nextFrames()
  const paused = await curves()
  await nextFrames()
  expect(await curves()).toEqual(paused)
  await expect(field(page, 'Email')).toHaveValue(email)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect.poll(curves).not.toEqual(paused)
  await expect(field(page, 'Email')).toBeFocused()
})

test('registration validates locally, focuses the field and respects keyboard order', async ({
  page,
}) => {
  const calls = await desktop(page, 'signup')
  const create = button(page, 'Create account')
  await create.click()
  const address = field(page, 'Email')
  const secret = field(page, 'Password')
  const confirmation = field(page, 'Confirm password')
  await address.fill('reader@localhost')
  await secret.fill(password)
  await confirmation.fill(password)
  await create.click()
  await expect(address).toBeFocused()
  await expect(address).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByRole('alert')).toHaveText('Enter a valid email address.')
  await expect(secret).toHaveValue(password)
  await address.fill(email)
  await expect(page.getByRole('alert')).toHaveCount(0)
  for (const invalid of ['short', '        ', '𐐀𐐀𐐀𐐀']) {
    await secret.fill(invalid)
    await confirmation.fill(invalid)
    await create.click()
    await expect(secret).toBeFocused()
    await expect(secret).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByRole('alert')).toContainText('8–1024')
  }
  expect(calls).toEqual(['account_status'])
  await secret.fill(password)
  await secret.press('Tab')
  await expect(confirmation).toBeFocused()
  await confirmation.fill(password)
  // macOS may skip buttons during Tab navigation. Enter on the last
  // field must submit, whichever keyboard setting the user selected.
  await confirmation.press('Enter')
  await expect(calendar(page)).toBeVisible()
  expect(calls.filter((command) => command === 'account_register')).toHaveLength(1)
})
