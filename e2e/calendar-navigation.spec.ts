import { expect, test, type Page } from '@playwright/test'
import { openLists } from './choose'

const toggle = (page: Page) => page.getByRole('button', { name: 'Toggle sidebar', exact: true })
async function calendarOnly(page: Page) {
  await expect(page.locator('.calendar-main')).toBeVisible()
  await expect(
    page.locator('.task-sidebar,.sidebar-grip,.mini-calendar,.connect-link,.search-top'),
  ).toHaveCount(0)
  await expect(toggle(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Manage data sources', exact: true })).toHaveCount(0)
}

test('the calendar has no list pane even when Lists is expanded and both planners have been used', async ({
  page,
}) => {
  await page.goto('/')
  await calendarOnly(page)
  await openLists(page)
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true')
  await page.getByRole('button', { name: 'Open calendar workspace' }).click()
  await page.keyboard.press('Meta+b')
  await calendarOnly(page)
  const manual = page.locator('.arrange-trigger')
  await expect(manual.locator('[data-icon="arrange-tasks"]')).toBeVisible()
  await manual.click()
  await expect(page.locator('.drawer')).toBeVisible()
  await calendarOnly(page)
  await page.locator('.planner-trigger').click()
  await expect(page.locator('.planner-panel')).toBeVisible()
  await calendarOnly(page)
  await manual.click()
  await manual.click()
  await expect(page.locator('.drawer')).toBeHidden()
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await page.reload()
  await calendarOnly(page)
  await openLists(page)
  await expect(page.locator('.task-sidebar')).toBeVisible()
})

for (const width of [360, 980, 1512]) {
  test('Lists toggles by key and button, without losing edits at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 })
    await page.goto('/')
    await calendarOnly(page)
    await openLists(page)
    const button = toggle(page)
    const side = page.locator('.task-sidebar')
    await expect(button).toHaveAttribute('aria-keyshortcuts', 'Meta+B Control+B')
    if (width >= 980) await button.click()
    await expect(side).toHaveCount(0)
    await page.keyboard.press('Meta+b')
    await expect(side).toBeVisible()
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Control+b')
    await expect(side).toHaveCount(0)
    await button.click()
    await side.getByRole('button', { name: 'Filter sidebar tasks' }).click()
    const field = side.getByLabel('Find in sidebar')
    await field.fill('Training')
    await field.press('Meta+b')
    await expect(field).toHaveValue('Training')
    await field.press('Escape')
    await page.keyboard.press('Meta+b')
    await expect(side).toHaveCount(0)
    await expect(button).toBeFocused()
    await page.keyboard.press('Escape')
    await calendarOnly(page)
  })
}

test('no search button on the calendar edge, search remains available from More and keyboard', async ({
  page,
}) => {
  await page.goto('/')
  const bar = page.locator('.calendar-main .toolbar')
  await calendarOnly(page)
  await expect(bar.getByRole('button', { name: 'Search', exact: true })).toHaveCount(0)
  await bar.getByRole('button', { name: 'More options' }).click()
  await bar.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('Meta+f')
  await expect(page.getByRole('dialog')).toBeVisible()
})
