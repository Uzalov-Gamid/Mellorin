import { expect, test, type Locator, type Page } from '@playwright/test'
import { choose, linkedCalendar, openSidebar } from './choose'

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const side = (page: Page) => page.locator('.sidebar')
const rail = (page: Page) => page.locator('.workspace-rail')
const dialog = (page: Page) => page.getByRole('dialog')
const toggle = (page: Page, name: string) => dialog(page).getByRole('switch', { name, exact: true })

async function settings(page: Page) {
  await button(side(page), 'Settings').click()
  await button(dialog(page), 'Sidebar').click()
}
async function done(page: Page) {
  await button(dialog(page), 'Done').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await expect(page.getByRole('alert')).toHaveCount(0)
}
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.workspace-rail')).toBeVisible()
})

test('sidebar choices hide shortcuts without changing calendar visibility or task ownership', async ({
  page,
}) => {
  const d = dialog(page)
  const pane = side(page)
  await page.keyboard.press('n')
  await d.getByLabel('Title', { exact: true }).fill('Morning review')
  await choose(d.getByLabel('List', { exact: true }), 'work')
  await button(d, 'Set time').click()
  await button(d, 'Create').click()
  const card = page.locator('.event-body').filter({ hasText: 'Morning review' })
  await expect(card).toBeVisible()
  await openSidebar(page)
  await button(pane, 'Hide from calendar · Study').click()
  await settings(page)
  const query = d.getByRole('searchbox')
  await query.fill('скрыть все задачи')
  await toggle(page, 'All tasks').uncheck()
  await query.press('Escape')
  await toggle(page, 'Show list · Work').uncheck()
  await toggle(page, 'Task counts').uncheck()
  await toggle(page, 'Mini calendar').uncheck()
  await toggle(page, 'Completed').uncheck()
  await done(page)
  await button(rail(page), 'Open calendar workspace').click()
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await page.reload()
  await expect(card).toBeVisible()
  await card.click()
  await expect(d.getByLabel('List', { exact: true })).toHaveAttribute('value', 'work')
  await button(d, 'Cancel').click()
  await button(rail(page), 'Open lists').click()
  await expect(pane).toBeVisible()
  await expect(button(pane, 'Work')).toHaveCount(0)
  await expect(button(pane, 'All tasks')).toHaveCount(0)
  await expect(button(rail(page), 'Open all tasks')).toHaveCount(0)
  await expect(pane.locator('.mini-calendar,.list-count')).toHaveCount(0)
  await expect(button(pane, 'Show in calendar · Study')).toBeAttached()
  await button(pane, 'Inbox').click()
  await expect(button(pane, 'Today')).toBeVisible()
  await expect(button(pane, 'Completed')).toHaveCount(0)
  await settings(page)
  await expect(toggle(page, 'Show list · Work')).not.toBeChecked()
  await button(d, 'Show all').click()
  await done(page)
  await expect(button(pane, 'All tasks')).toBeVisible()
  await expect(button(pane, 'Completed')).toBeVisible()
  await expect(button(rail(page), 'Open all tasks')).toBeVisible()
  await expect(button(pane, 'Hide from calendar · Work')).toBeAttached()
  await expect(button(pane, 'Show in calendar · Study')).toBeAttached()
})

test('linked windows share hidden shortcuts while the current workspace stays open', async ({
  page,
}) => {
  const second = await linkedCalendar(page)
  await openSidebar(page)
  const tools = button(side(page), 'Tools')
  await expect(tools).toHaveAttribute('aria-expanded', 'false')
  await tools.press('Enter')
  await expect(button(side(page), 'Day planner')).toBeVisible()
  await button(side(page), 'Work').click()
  await expect(page.locator('.list-workspace h1')).toHaveText('Work')
  await openSidebar(second)
  await settings(second)
  for (const name of [
    'Day planner',
    'Countdown',
    'Focus',
    'Connect a source',
    'Search everywhere',
    'Show list · Work',
  ]) {
    await toggle(second, name).uncheck()
  }
  await done(second)
  await expect(button(side(page), 'Work')).toHaveCount(0)
  await expect(page.locator('.list-workspace h1')).toHaveText('Work')
  await expect(tools).toHaveCount(0)
  await expect(button(side(page), 'Connect a source')).toHaveCount(0)
  await expect(button(rail(page), 'Open day planner')).toHaveCount(0)
  await expect(button(rail(page), 'Search everywhere')).toHaveCount(0)
  await expect(button(side(page), 'Settings')).toBeVisible()
  await button(page, 'Toggle sidebar').click()
  await expect(side(page)).toHaveCount(0)
  await expect(button(rail(page), 'Manage data sources')).toHaveCount(0)
  await button(rail(page), 'Application preferences').press('Enter')
  await button(dialog(page), 'Sidebar').click()
  await button(dialog(page), 'Show all').click()
  await done(page)
  await expect(button(rail(second), 'Open day planner')).toBeVisible()
  await second.close()
})

test('sidebar menu works on the divider and in Russian settings without pixel presets', async ({
  page,
}) => {
  await openSidebar(page)
  const grip = page.getByRole('separator', { name: 'Sidebar width' })
  await grip.press('Home')
  await grip.press('Shift+F10')
  const menu = page.getByRole('menu', { name: 'Sidebar' })
  await expect(menu.getByRole('menuitem', { name: 'Narrower' })).toBeDisabled()
  await expect(menu.getByRole('menuitem', { name: 'Wider' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(grip).toHaveAttribute('aria-valuenow', '186')
  await grip.click({ button: 'right' })
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(grip).toBeFocused()
  await button(side(page), 'Settings').click()
  const d = dialog(page)
  await choose(d.getByLabel('Language', { exact: true }), 'ru')
  const resize = button(d, 'Ширина боковой панели')
  await expect(resize).toHaveAttribute('aria-description', 'Вручную')
  await resize.press('Enter')
  await expect(d.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(resize).toBeFocused()
  await resize.click()
  await expect(d.getByRole('menu')).not.toContainText('пикс')
  await d.getByRole('menuitem', { name: 'Сбросить размер' }).click()
  await expect(resize).toBeFocused()
  await expect(resize).toHaveAttribute('aria-description', 'Автоматически')
  await button(d, 'Готово').click()
  await expect(page.getByRole('separator', { name: 'Ширина боковой панели' })).toHaveAttribute(
    'aria-valuenow',
    '216',
  )
})
