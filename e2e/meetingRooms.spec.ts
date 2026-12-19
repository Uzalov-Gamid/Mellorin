import { expect, test, type Page, type Locator } from '@playwright/test'
import type { Task } from '../src/model'

const mts = 'https://my.mts-link.ru/j/123456789/12345678901'
const jazz = 'https://salutejazz.ru/calls/r0om42?psw=FakeExample'
const personal = 'https://calls.example.org/room/design?key=ExampleOnly#team'
const button = (parent: Page | Locator, name: string) =>
  parent.getByRole('button', { name, exact: true })
const dialog = (page: Page) => page.locator('dialog[data-editor-position][open]')

test.beforeEach(async ({ page, context }) => {
  await context.route('https://**', (route) => route.abort())
  await page.addInitScript(() => {
    // Don't open a real room or write to the system clipboard.
    window.open = (url, target, features) => {
      document.body.dataset.handoff = JSON.stringify([url, target, features])
      return null
    }
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value: string) => {
          document.body.dataset.copied = value
        },
      },
    })
  })
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})

// Model a calendar written before meetingUrl existed. Detection must work
// on read, without migrating the task, creating duplicates or editing notes.
async function previousTask(page: Page, notes: string, ru = false, zoom = 144) {
  await page.evaluate(
    async ({ dir, notes, ru, zoom }) => {
      const { load, save, native } = await import(dir + 'storage.ts')
      if (native) throw new Error('Browser fixtures only')
      const { empty, newTask } = await import(dir + 'model.ts')
      const data = empty(ru)
      const item = newTask('work', '2030-04-15', 630, ru ? 'Обсуждение проекта' : 'Project review')
      data.tasks.push({ ...item, notes, duration: 30 })
      Object.assign(data.settings[0], {
        language: ru ? 'ru' : 'en',
        mode: zoom === 64 ? 'week' : 'multi',
        count: 5,
        zoom,
        sidebar: false,
        onscreen: false,
        softCards: false,
        theme: 'dark',
      })
      await save(await load(ru), data)
    },
    { dir: '/src/', notes, ru, zoom },
  )
  await page.reload()
  const card = page.locator('.event:not(.faded)')
  await expect(card).toHaveCount(1)
  await expect(card).toBeVisible()
  return card
}

async function saved(page: Page): Promise<Task[]> {
  return page.evaluate(async (file) => {
    const { native, load } = await import(file)
    if (native) throw new Error('Browser fixtures only')
    return (await load(false)).data.tasks
  }, '/src/storage.ts')
}

test('existing MTS Link tasks render on read, open in both editors and keep their original address', async ({
  page,
}) => {
  const notes = 'Prepare the release\n' + mts
  const card = await previousTask(page, notes)
  const before = await saved(page)
  expect(before).toHaveLength(1)
  expect(before[0].meetingUrl).toBeUndefined()
  await expect(card).toHaveAttribute('data-meeting', 'МТС Линк')
  await expect(card.locator('.meeting-icon')).toBeVisible()
  await expect(card.locator('.event-time')).toContainText('10:30')
  await expect(card.locator('.meeting-service')).toHaveText('MTS Link')
  await expect(button(card, 'Join · MTS Link')).toBeVisible()
  await card.locator('.event-body').click()
  const d = dialog(page)
  await expect(d.locator('.meeting-provider small')).toHaveText('my.mts-link.ru')
  await expect(d.locator('.meeting-preview')).toHaveText('Prepare the release')
  await expect(d.locator('.editor-description')).toHaveValue(notes)
  await button(d, 'Copy meeting link · MTS Link').click()
  await expect(page.locator('body')).toHaveAttribute('data-copied', mts)
  await button(d, 'Open in panel').click()
  await expect(button(d, 'Join · MTS Link')).toBeVisible()
  await button(d, 'Edit meeting link · MTS Link').click()
  const source = d.locator('.editor-description')
  await expect(source).toBeFocused()
  expect(
    await source.evaluate((field: HTMLTextAreaElement) =>
      field.value.slice(field.selectionStart, field.selectionEnd),
    ),
  ).toBe(mts)
  await button(d, 'Cancel').click()
  await expect(d).toHaveCount(0)
  expect(await saved(page)).toEqual(before)
  await expect(page.locator('body')).not.toHaveAttribute('data-handoff')
})

test('pasting invitations switches local icons and never offers a site home page as a meeting', async ({
  page,
}) => {
  await page.locator('.all-cell[data-day="2030-04-15"]').click()
  const d = dialog(page)
  const title = d.locator('.title-input')
  const notes = d.locator('.editor-description')
  await title.fill('Demo')
  const icons = new Set<string>()
  for (const [url, provider] of [
    [mts, 'MTS Link'],
    ['https://telemost.yandex.ru/j/12345678901234', 'Yandex Telemost'],
    [jazz, 'SaluteJazz'],
    ['https://team.webex.com/meet/demo.room', 'Webex'],
    ['https://meet.jit.si/ExampleRoom42', 'Jitsi Meet'],
  ]) {
    await notes.fill('Ссылка:' + url)
    await expect(button(d, 'Join · ' + provider)).toBeVisible()
    await expect(d.locator('.meeting-provider small')).toHaveText(new URL(url).hostname)
    icons.add(await d.locator('.meeting-provider .meeting-icon').innerHTML())
    await expect(d.locator('.meeting-entry')).not.toContainText(new URL(url).pathname)
  }
  expect(icons.size).toBe(5)
  await notes.fill('https://mts-link.ru/')
  await expect(d.locator('.meeting-entry')).toHaveCount(0)
  await title.fill(mts)
  await button(d, 'Create').click()
  await expect(page.locator('.all-item[data-meeting]')).toHaveText('MTS Link')
  await expect(page.locator('body')).not.toHaveAttribute('data-handoff')
})

test('manual rooms are opt-in, survive a restart and confirm only the domain before handoff', async ({
  page,
}) => {
  const card = await previousTask(page, personal)
  await expect(card).not.toHaveAttribute('data-meeting')
  await card.locator('.event-body').click()
  const d = dialog(page)
  await expect(d.locator('.meeting-entry')).toHaveCount(0)
  await button(d, 'Add meeting').click()
  await expect(d.getByLabel('Meeting link', { exact: true })).toBeFocused()
  await button(d, 'Use link from text · calls.example.org').click()
  await expect(d.locator('.meeting-provider small')).toHaveText('calls.example.org')
  await button(d, 'Save').click()
  await expect(d).toHaveCount(0)
  await expect.poll(async () => (await saved(page))[0].meetingUrl).toBe(personal)
  await page.reload()
  await expect(card).toHaveAttribute('data-meeting', 'Custom')
  await expect(card.locator('.meeting-icon')).toBeVisible()
  await expect(card).not.toContainText('ExampleOnly')
  const join = button(card, 'Join · calls.example.org')
  const body = page.locator('body')
  await expect(body).not.toHaveAttribute('data-handoff')
  for (const accept of [false, true]) {
    const response = page.waitForEvent('dialog').then(async (prompt) => {
      const message = prompt.message()
      if (accept) await prompt.accept()
      else await prompt.dismiss()
      return message
    })
    await join.click()
    const message = await response
    expect(message).toContain('calls.example.org')
    expect(message).not.toContain('ExampleOnly')
    expect(message).not.toContain('/room/design')
    if (!accept) await expect(body).not.toHaveAttribute('data-handoff')
  }
  await expect(body).toHaveAttribute(
    'data-handoff',
    JSON.stringify([personal, '_blank', 'noopener,noreferrer']),
  )
  await expect(card.locator('.tick')).toHaveAttribute('aria-pressed', 'false')
  await card.locator('.event-body').click()
  await button(d, 'Edit meeting link · calls.example.org').click()
  await button(d, 'Remove meeting link').click()
  await button(d, 'Save').click()
  await expect.poll(async () => (await saved(page))[0].meetingUrl).toBeUndefined()
  await page.reload()
  await expect(card).not.toHaveAttribute('data-meeting')
  expect(await saved(page)).toMatchObject([{ title: 'Project review', notes: personal, done: false }])
})

test('invalid manual address cannot save, Escape restores the prior room and changing type keeps the draft', async ({
  page,
}) => {
  await page.keyboard.press('n')
  const d = dialog(page)
  await d.locator('.title-input').fill('Review')
  await d.locator('.editor-description').fill('Notes stay here')
  await button(d, 'Add meeting').click()
  const input = d.getByLabel('Meeting link', { exact: true })
  await input.fill('http://calls.example.org/room/design')
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await expect(button(d, 'Create')).toBeDisabled()
  await expect(button(d, 'Apply meeting link')).toBeDisabled()
  await input.press('Enter')
  await expect(input).toBeVisible()
  await input.fill(personal)
  await input.press('Enter')
  await button(d, 'Edit meeting link · calls.example.org').click()
  await input.fill('')
  await input.press('Enter')
  await expect(input).toBeVisible()
  await expect(button(d, 'Create')).toBeDisabled()
  await input.press('Escape')
  await expect(d.locator('.meeting-provider small')).toHaveText('calls.example.org')
  await button(d, 'Edit meeting link · calls.example.org').click()
  await input.fill(mts)
  await button(d, 'Apply meeting link').click()
  await expect(button(d, 'Join · MTS Link')).toBeVisible()
  await button(d, 'Note').click()
  await expect(d.locator('.meeting-entry, .editor-add-meeting')).toHaveCount(0)
  await button(d, 'Task').click()
  await expect(button(d, 'Join · MTS Link')).toBeVisible()
  await button(d, 'Create').click()
  await expect.poll(async () => (await saved(page))[0]?.meetingUrl).toBe(mts)
  expect((await saved(page))[0].notes).toBe('Notes stay here')
  await expect(page.locator('body')).not.toHaveAttribute('data-handoff')
})

test('the room action follows Layer, returns to its trigger, and stays reachable on the keyboard', async ({
  page,
}) => {
  await page.keyboard.press('n')
  const d = dialog(page)
  await d.locator('.title-input').fill('Review')
  await d.getByLabel('Priority', { exact: true }).press('Tab')
  await expect(d.getByRole('radio', { name: 'Layer 1' })).toBeFocused()
  await page.keyboard.press('Tab')
  const add = button(d, 'Add meeting')
  await expect(add).toBeFocused()
  await add.press('Enter')
  const field = d.getByLabel('Meeting link', { exact: true })
  await expect(field).toBeFocused()
  await field.press('Escape')
  await expect(add).toBeFocused()
  await add.press('Enter')
  await field.fill(mts)
  await field.press('Enter')
  await expect(button(d, 'Edit meeting link · MTS Link')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(button(d, 'Copy meeting link · MTS Link')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(button(d, 'Join · MTS Link')).toBeFocused()
  await expect(page.locator('body')).not.toHaveAttribute('data-handoff')
})

for (const zoom of [64, 96, 144]) {
  test(
    'Russian half-hour meeting has independent text, Join, completion and resize targets at ' + zoom,
    async ({ page }) => {
      await page.setViewportSize({ width: zoom === 64 ? 1440 : 1400, height: 870 })
      const card = await previousTask(page, 'Ссылка на встречу\n' + mts, true, zoom)
      const join = button(card, 'Подключиться · МТС Линк')
      await expect(join).toBeVisible()
      await expect(card.locator('.tick')).toBeVisible()
      const overlaps = await card.evaluate((element) => {
        const action = element.querySelector('.meeting-join')!.getBoundingClientRect()
        return Array.from(
          element.querySelectorAll(
            '.event-title,.event-time,.meeting-service,.tick,.handle,.meeting-icon',
          ),
        )
          .filter((node) => {
            const box = node.getBoundingClientRect()
            return (
              box.height > 0 &&
              box.width > 0 &&
              box.right > action.left + 0.1 &&
              box.left < action.right - 0.1 &&
              box.bottom > action.top + 0.1 &&
              box.top < action.bottom - 0.1
            )
          })
          .map((node) => node.className)
      })
      expect(overlaps).toEqual([])
      await join.click()
      await expect(page.locator('body')).toHaveAttribute(
        'data-handoff',
        JSON.stringify([mts, '_blank', 'noopener,noreferrer']),
      )
      await expect(dialog(page)).toHaveCount(0)
      await expect(card.locator('.tick')).toHaveAttribute('aria-pressed', 'false')
    },
  )
}
