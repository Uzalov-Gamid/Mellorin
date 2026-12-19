import { openSidebar } from './choose'
import { expect, test, type Locator, type Page } from '@playwright/test'
import type { Task } from '../src/model'

const button = (parent: Page | Locator, name: string) =>
  parent.getByRole('button', { name, exact: true })
const field = (parent: Page | Locator, name: string) => parent.getByLabel(name, { exact: true })
const editor = (page: Page) => page.locator('dialog[data-editor-position][open]')
const desktop = { width: 1320, height: 785 }

async function tasks(page: Page): Promise<Task[]> {
  return page.evaluate(async (file) => {
    const { load, native } = await import(file)
    if (native) throw new Error('Browser fixtures only')
    return (await load(false)).data.tasks
  }, '/src/storage.ts')
}

async function checkDock(page: Page) {
  const d = editor(page)
  await expect(d).toHaveAttribute('data-editor-position', 'panel')
  await expect
    .poll(() =>
      page.evaluate(() => {
        const { top, left, bottom, right } = document
          .querySelector('dialog[data-editor-position]')!
          .getBoundingClientRect()
        const area = document.querySelector('.workspace')!.getBoundingClientRect()
        return Math.max(
          Math.abs(top - area.top),
          Math.abs(left - area.right),
          Math.abs(bottom - area.bottom),
          Math.abs(right - innerWidth),
        )
      }),
    )
    .toBeLessThan(1)
  await expect(d.locator('footer')).toBeInViewport({ ratio: 0.99 })
  expect(
    await d.locator('.dialog-content').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1)
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(desktop)
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})

test('calendar keeps the day and restores Arrange and the source anchor after docking', async ({
  page,
}) => {
  await button(page, 'Try an example week').click()
  await button(page.locator('.calendar-main .toolbar'), 'More options').click()
  await button(page, 'Arrange tasks').click()
  const drawer = page.locator('.drawer')
  await expect(drawer).toBeVisible()
  const task = page.locator('.event-body').filter({ hasText: 'Write project brief' }).first()
  await task.click()
  const d = editor(page)
  await expect(d).toHaveAttribute('data-editor-position', 'popover')
  await expect(d).toHaveAttribute('data-from', /left|right|below/)
  // The entry animation translates the visual box for a few frames.
  const left = () => d.evaluate((el: HTMLElement) => el.offsetLeft)
  const anchor = await left()
  await field(d, 'Title').fill('Review the brief')
  await button(d, 'Open in panel').click()
  await checkDock(page)
  await expect(drawer).toBeHidden()
  await expect(field(d, 'Title')).toBeFocused()
  await expect(field(d, 'Title')).toHaveValue('Review the brief')
  await button(d, 'Open in popover').press('Enter')
  await expect(button(d, 'Open in panel')).toBeFocused()
  await expect(d).toHaveAttribute('data-editor-position', 'popover')
  await expect(drawer).toBeVisible()
  await expect.poll(left).toBe(anchor)
  await button(d, 'Open in panel').press('Space')
  await checkDock(page)
  await button(d, 'Cancel').click()
  await expect(d).toHaveCount(0)
  await expect(drawer).toBeVisible()
  await expect(task).toBeVisible()
})

test('list starts docked, screen width and Escape preserve a draft and keep the original unchanged', async ({
  page,
}) => {
  await openSidebar(page)
  await button(page.locator('.sidebar'), 'Work').click()
  const quick = field(page, 'Quick add')
  await quick.fill('Proofread')
  await quick.press('Enter')
  const row = button(page, 'Proofread')
  await row.click()
  const d = editor(page)
  await checkDock(page)
  await expect(d.locator('.dialog-content')).toBeFocused()
  await field(d, 'Title').fill('Proofread chapters')
  await page.setViewportSize({ width: 320, height: 480 })
  await expect(d).toHaveAttribute('data-editor-position', 'popover')
  await expect(d.locator('.editor-position')).toHaveCount(0)
  await expect(button(d, 'Save')).toBeInViewport({ ratio: 1 })
  await page.setViewportSize(desktop)
  await checkDock(page)
  await expect(field(d, 'Title')).toHaveValue('Proofread chapters')
  await page.keyboard.press('Escape')
  await expect(d).toHaveCount(0)
  await expect(row).toBeVisible()
  expect((await tasks(page)).map((t) => t.title)).toEqual(['Proofread'])
  await row.click()
  await checkDock(page)
  await expect(field(d, 'Title')).toHaveValue('Proofread chapters')
  await field(d, 'Title').press('ControlOrMeta+Enter')
  await expect(d).toHaveCount(0)
  await expect(button(page, 'Proofread chapters')).toBeVisible()
})

test('one live dialog holds pending lines, nested edits, notes and scroll across both positions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 980, height: 550 })
  await page.keyboard.press('n')
  const d = editor(page)
  const original = await d.elementHandle()
  await expect(field(d, 'Title')).toBeFocused()
  await field(d, 'Title').fill('Draft')
  await field(d, 'Notes').fill('First version. '.repeat(100))
  await button(d, 'Add subtask').click()
  const input = field(d, 'Subtask title')
  for (let i = 1; i <= 9; i++) {
    await input.fill('Step ' + i)
    await input.press('Enter')
  }
  await input.fill('Check staging')
  const scroll = () => d.locator('.dialog-content').evaluate((el) => el.scrollTop)
  await expect.poll(scroll).toBeGreaterThan(0)
  await button(d, 'Open in panel').click()
  await checkDock(page)
  await expect(input).toHaveValue('Check staging')
  await expect(input).toBeFocused()
  await expect.poll(scroll).toBeGreaterThan(0)
  await button(d, 'Step 8').click()
  await field(d, 'Notes').fill('Sample only')
  await button(d, 'Open in popover').click()
  await expect(field(d, 'Title')).toHaveValue('Step 8')
  await expect(field(d, 'Notes')).toHaveValue('Sample only')
  await button(d, 'Done').click()
  await expect(button(d, 'Step 8')).toBeFocused()
  await expect(input).toHaveValue('Check staging')
  await button(d, 'Open in panel').click()
  await expect(field(d, 'Notes')).toHaveValue('First version. '.repeat(100))
  expect(await original!.evaluate((el) => el.isConnected && el.hasAttribute('open'))).toBe(true)
  expect(await tasks(page)).toHaveLength(0)
  await button(d, 'Create').click()
  await expect.poll(async () => (await tasks(page)).length).toBe(11)
  const stored = await tasks(page)
  const parent = stored.find((t) => t.title === 'Draft')!
  expect(stored.find((t) => t.title === 'Step 8')).toMatchObject({
    parent: parent.id,
    notes: 'Sample only',
  })
  expect(stored.find((t) => t.title === 'Check staging')?.parent).toBe(parent.id)
})

test.describe('Russian editor in a tiled window', () => {
  test.use({ locale: 'ru-RU' })
  test('keeps the active form and all actions across the compact boundary', async ({ page }) => {
    await button(page, 'Пример недели').click()
    await page.setViewportSize({ width: 840, height: 720 })
    await page.keyboard.press('1')
    const event = page.locator('.event[data-meeting] .event-body').first()
    await event.click()
    const d = editor(page)
    await expect(d).toHaveAttribute('data-editor-position', 'popover')
    const input = d.locator('.title-input')
    await input.fill('Сверить решение')
    await button(d, 'Открыть в панели').click()
    for (const width of [840, 820, 979, 980]) {
      await page.setViewportSize({ width, height: 720 })
      await checkDock(page)
      await expect(input).toHaveValue('Сверить решение')
      await expect(button(d, 'Подключиться · Google Meet')).toBeInViewport()
      await expect(button(d, 'Сохранить')).toBeInViewport({ ratio: 0.99 })
      expect(
        await d.locator('.editor-kind').evaluate((el) => {
          const boxes = Array.from(el.querySelectorAll('button'), (btn) =>
            btn.getBoundingClientRect(),
          ).filter((b) => b.width)
          return (
            Math.max(...boxes.map((b) => b.top + b.height / 2)) -
            Math.min(...boxes.map((b) => b.top + b.height / 2))
          )
        }),
      ).toBeLessThan(3)
    }
    await page.setViewportSize({ width: 819, height: 720 })
    await expect(d).toHaveAttribute('data-editor-position', 'popover')
    await expect(d.locator('.editor-position')).toHaveCount(0)
    await page.setViewportSize({ width: 840, height: 720 })
    await checkDock(page)
    await expect(input).toHaveValue('Сверить решение')
    await button(d, 'Сохранить').click()
    await expect(event).toContainText('Сверить решение')
  })
})
