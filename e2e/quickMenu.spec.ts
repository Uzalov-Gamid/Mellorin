import { test, expect, type Page } from '@playwright/test'
import { arrangeTasks } from './choose'

const command = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true })
const card = (page: Page) => page.locator('.event-body').filter({ hasText: 'Write project brief' })
const tag = (page: Page, name: string) => page.getByRole('menuitemcheckbox', { name, exact: true })

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})

test('quick dates keep the visible hour and duration, and clearing requires confirmation', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Try an example week' }).click()
  const day = (date: string) =>
    page
      .locator('.day-cell[data-day="' + date + '"]')
      .locator('.event-body')
      .filter({ hasText: 'Write project brief' })
  await card(page).click({ button: 'right' })
  await command(page, 'Open').press('Home')
  await expect(command(page, 'Today')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(day('2030-04-15')).toHaveAccessibleName('Write project brief · 10:15–11:45')
  await card(page).click({ button: 'right' })
  await command(page, 'Today').press('ArrowRight')
  await expect(command(page, 'Tomorrow')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(day('2030-04-16')).toHaveAccessibleName('Write project brief · 10:15–11:45')
  await card(page).click({ button: 'right' })
  await command(page, 'Clear date').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(day('2030-04-16')).toBeVisible()
  await page.locator('.toolbar').getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(day('2030-04-15')).toHaveAccessibleName('Write project brief · 10:15–11:45')
})

test('undated task supports tag staging, cancellation, reload and independent removal', async ({
  page,
}, info) => {
  await arrangeTasks(page)
  const drawer = page.locator('.tools-arrange')
  await drawer.getByLabel('Quick add', { exact: true }).fill('Rehearsal')
  await drawer.getByRole('button', { name: 'Add task', exact: true }).click()
  const row = drawer.locator('.row-body').filter({ hasText: 'Rehearsal' })
  const input = page.getByLabel('Find or add a tag', { exact: true })
  const open = async () => {
    await row.click({ button: 'right' })
    await expect(command(page, 'Clear date')).toBeDisabled()
    await command(page, 'Tags').press('ArrowRight')
    await expect(input).toBeFocused()
  }
  await open()
  await input.fill('draft')
  await input.press('Enter')
  await expect(tag(page, 'draft')).toBeChecked()
  await input.press('Escape')
  await expect(command(page, 'Tags')).toBeFocused()
  await command(page, 'Tags').click()
  await expect(tag(page, 'draft')).toHaveCount(0)
  await expect(command(page, 'Apply tags')).toBeDisabled()
  await input.fill('#music')
  await input.press('Enter')
  await input.fill('study')
  await input.press('ArrowDown')
  await expect(tag(page, 'study')).toBeFocused()
  await page.keyboard.press('Space')
  await expect(tag(page, 'study')).toBeChecked()
  await expect(tag(page, 'music')).toBeChecked()
  await page.getByRole('menu', { name: 'Tags' }).screenshot({ path: info.outputPath('tags.png') })
  await command(page, 'Apply tags').click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await page.reload()
  await expect(row).toBeVisible()
  await open()
  await expect(tag(page, 'music')).toBeChecked()
  await expect(tag(page, 'study')).toBeChecked()
  await tag(page, 'study').click()
  await command(page, 'Apply tags').click()
  await open()
  await expect(tag(page, 'study')).toHaveCount(0)
  await expect(tag(page, 'music')).toBeChecked()
  await input.press('Escape')
  await page.keyboard.press('Escape')
  await row.click({ button: 'right' })
  await command(page, 'Today').click()
  await expect(
    page.locator('.all-cell[data-day="2030-04-15"] .all-item').filter({ hasText: 'Rehearsal' }),
  ).toHaveCount(1)
})
