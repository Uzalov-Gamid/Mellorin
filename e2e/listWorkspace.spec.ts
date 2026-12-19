import { expect, test, type Locator, type Page } from '@playwright/test'
import { openSidebar, choose } from './choose'

const button = (where: Page | Locator, name: string) => where.getByRole('button', { name, exact: true })
const field = (where: Page | Locator, name: string) => where.getByLabel(name, { exact: true })

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await openSidebar(page)
  await button(page.locator('.sidebar'), 'Work').click()
  await expect(page.locator('.list-workspace h1')).toHaveText('Work')
  await field(page, 'Quick add').fill('Read the draft')
  await field(page, 'Quick add').press('Enter')
  await expect(button(page, 'Read the draft')).toBeVisible()
})

test('row controls stay accessible with a keyboard and the text filter can be cleared in place', async ({
  page,
  browserName,
}) => {
  const title = button(page, 'Read the draft')
  const actions = button(page, 'Actions for Read the draft')
  await page.mouse.move(0, 0)
  await title.focus()
  await expect(actions).toHaveCSS('opacity', '1')
  // On macOS WebKit, Option+Tab includes buttons in the keyboard focus chain.
  await title.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab')
  await expect(actions).toBeFocused()
  await actions.press('Enter')
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(actions).toBeFocused()
  await field(page, 'Filter tasks').fill('missing')
  await expect(title).toHaveCount(0)
  await button(page, 'Clear filter').click()
  await expect(field(page, 'Filter tasks')).toBeFocused()
  await expect(title).toBeVisible()
  await title.hover()
  await expect(actions).toHaveCSS('opacity', '1')
  const box = await button(page, 'Complete Read the draft').boundingBox()
  expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(24)
})

test('view options stay near their trigger, track resizing and restore focus on close', async ({
  page,
}) => {
  const mode = button(page, 'Board')
  await mode.press('Enter')
  await expect(mode).toHaveAttribute('aria-pressed', 'true')
  const view = button(page, 'Group and sort')
  await view.click()
  const dialog = page.getByRole('dialog', { name: 'View options' })
  await expect(field(dialog, 'Group by')).toBeFocused()
  await expect
    .poll(async () => {
      const trigger = (await view.boundingBox())!
      const sheet = (await dialog.boundingBox())!
      return Math.abs(sheet.x + sheet.width - trigger.x - trigger.width)
    })
    .toBeLessThan(2)
  await page.setViewportSize({ width: 360, height: 455 })
  await choose(field(dialog, 'Sort by'), 'priority')
  await expect(dialog.getByText('Descending')).toBeVisible()
  await expect(dialog).toBeInViewport({ ratio: 0.99 })
  await page.keyboard.press('Escape')
  await expect(view).toBeFocused()
  await expect(view).toHaveAttribute('aria-expanded', 'false')
  await view.press('Enter')
  await expect(field(dialog, 'Sort by')).toHaveAttribute('value', 'priority')
  await button(dialog, 'Done').click()
  await expect(view).toBeFocused()
})

test('compact views keep headings, filters and list controls in reach', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 580 })
  const panel = page.locator('.list-workspace')
  for (const mode of ['Board', 'Timeline', 'List']) {
    await button(panel, mode).click()
    await expect(button(panel, mode)).toHaveAttribute('aria-pressed', 'true')
    for (const name of ['Group and sort', 'Select', 'Board', 'Timeline', 'List']) {
      await expect(button(panel, name)).toBeInViewport({ ratio: 0.99 })
    }
    await expect(field(panel, 'Filter tasks')).toBeInViewport()
    await expect(panel.getByText('Read the draft', { exact: true })).toBeVisible()
    expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
  }
})
