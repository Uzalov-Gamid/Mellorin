import { test, expect, type Page, type Locator } from '@playwright/test'
import { openSidebar, openChoices } from './choose'

const combo = (host: Page | Locator, name: string) => host.getByRole('combobox', { name, exact: true })
const button = (host: Page | Locator, name: string) => host.getByRole('button', { name, exact: true })

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await page.locator('.welcome').waitFor()
})

async function task(p: Page) {
  await p.keyboard.press('n')
  const d = p.getByRole('dialog')
  await d.getByLabel('Title', { exact: true }).fill('Lunch')
  await expect(d.locator('select,datalist')).toHaveCount(0)
  return combo(d, 'List')
}

test('list menu separates the selected item from keyboard focus and Escape leaves the draft intact', async ({
  page,
}) => {
  const field = await task(page)
  const menu = await openChoices(field)
  const selected = menu.getByRole('option', { selected: true })
  await expect(selected).toHaveText('Inbox')
  await expect(selected.locator('svg')).toHaveCount(1)
  await expect(menu.locator('.choice-dot')).toHaveCount(3)
  await field.press('End')
  await expect(menu.locator('[data-current=true]')).toHaveText('Study')
  await expect(selected).toHaveText('Inbox')
  await field.press('Escape')
  await expect(menu).toBeHidden()
  await expect(field).toBeFocused()
  await expect(field).toHaveText('Inbox')
  await field.press('Space')
  await expect(field).toHaveAttribute('aria-expanded', 'true')
  await field.press('ArrowDown')
  await field.press('Enter')
  await expect(field).toHaveText('Work')
  await expect(field).toBeFocused()
  const d = page.getByRole('dialog')
  await expect(d.getByLabel('Title', { exact: true })).toHaveValue('Lunch')
  await field.press('Enter')
  await field.press('Tab')
  await expect(field).toHaveAttribute('aria-expanded', 'false')
  await expect(button(d, 'More actions')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(button(d, 'Cancel')).toBeFocused()
  await openChoices(field)
  await d.getByLabel('Title', { exact: true }).click()
  await expect(field).toHaveAttribute('aria-expanded', 'false')
  await expect(field).toHaveText('Work')
})

test('long menus stay reachable inside a small editor and typeahead skips emoji prefixes', async ({
  page,
}) => {
  await page.evaluate(async (path) => {
    const { load, save, native } = await import(path)
    if (native) throw Error('Use an isolated browser profile')
    const current = await load(false)
    const extra = Array.from({ length: 35 }, (_, i) => ({
      id: 'group' + i,
      title: i === 34 ? '📘 Чтение' : 'Workshop ' + i + ' ' + 'extra '.repeat(11),
      mark: 'solid',
      role: 'regular',
    }))
    await save(current, { ...current.data, lists: [...current.data.lists, ...extra] })
  }, '/src/storage.ts')
  await page.setViewportSize({ width: 360, height: 520 })
  await page.reload()
  await expect(page.locator('.toolbar')).toBeVisible()
  const field = await task(page)
  const menu = await openChoices(field)
  await expect(menu.getByRole('option')).toHaveCount(38)
  const rect = (await menu.boundingBox())!
  expect(rect.x).toBeGreaterThanOrEqual(4)
  expect(rect.x + rect.width).toBeLessThanOrEqual(356)
  expect(rect.y + rect.height).toBeLessThanOrEqual(516)
  await field.dispatchEvent('keydown', { key: 'Ч', bubbles: true, cancelable: true })
  const last = menu.getByRole('option', { name: '📘 Чтение' })
  await expect(last).toBeInViewport()
  await expect(last).toHaveAttribute('data-current', 'true')
  await page.keyboard.press('Enter')
  await expect(field).toHaveText('📘 Чтение')
  await openChoices(field)
  await expect(last).toBeInViewport()
  await field.press('Home')
  await expect(menu.getByRole('option').first()).toBeInViewport()
  await field.press('Escape')
  await expect(field).toHaveText('📘 Чтение')
})

test('folder suggestions filter, allow free text and close independently of the editor', async ({
  page,
}) => {
  await openSidebar(page)
  await button(page, 'Add list').click()
  const d = page.getByRole('dialog')
  await d.getByLabel('Name', { exact: true }).fill('Design')
  await combo(d, 'Folder').fill('Studio')
  await button(d, 'Save').click()
  await expect(d).toBeHidden()
  await button(page, 'Add list').click()
  const folders = combo(d, 'Folder')
  await folders.fill('Stu')
  const menu = page.locator('.choice-popup')
  await expect(menu.getByRole('option')).toHaveText('Studio')
  await folders.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(folders).toHaveValue('Stu')
  await folders.press('ArrowDown')
  await folders.press('Enter')
  await expect(folders).toHaveValue('Studio')
  await folders.fill('Other folder')
  await expect(menu).toHaveCount(0)
  await expect(folders).toHaveValue('Other folder')
  await folders.click()
  await menu.getByRole('option', { name: 'Studio' }).click()
  await expect(folders).toHaveValue('Studio')
  await expect(menu).toHaveCount(0)
})

test('keyboard scrolling retains the chosen minute under a stationary pointer', async ({ page }) => {
  await page.setViewportSize({ width: 490, height: 480 })
  await task(page)
  const d = page.getByRole('dialog')
  await button(d, 'Set time').click()
  await button(d, 'Choose end time').click()
  const minutes = combo(d, 'Minutes')
  const menu = await openChoices(minutes)
  const last = menu.getByRole('option', { name: '59', exact: true })
  await menu.hover({ position: { x: 50, y: 99 } })
  await minutes.press('End')
  await expect(last).toBeInViewport()
  // Changing the height scrolls the active row again and can cause a pointer move in WebKit.
  await page.setViewportSize({ width: 490, height: 444 })
  await expect(last).toHaveAttribute('data-current', 'true')
  await expect(last).toBeInViewport()
  await minutes.press('Enter')
  await expect(minutes).toHaveText('59')
})
