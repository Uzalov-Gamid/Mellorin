import { expect, test, type Page, type Locator } from '@playwright/test'
import { openChoices } from './choose'

const button = (p: Page | Locator, name: string) => p.getByRole('button', { name, exact: true })
const active = (p: Page) => p.locator('.layer-picker > button small')
const layers = (p: Page) => button(p, 'Calendar layers')

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})

test('Shift and a number choose the same active layer as the menu and keep the calendar view', async ({
  page,
}) => {
  const mode = page.locator('.view-button')
  await layers(page).click()
  const menu = page.locator('.layer-picker .pop')
  for (const [i, label] of ['All layers', 'Layer 1', 'Layer 2', 'Layer 3'].entries()) {
    const row = button(menu, label)
    await expect(row).toHaveAttribute('aria-keyshortcuts', 'Shift+' + i)
    await expect(row.locator('kbd')).toHaveText('Shift+' + i)
  }
  await page.setViewportSize({ width: 360, height: 610 })
  await expect(menu.getByText('Layer 3', { exact: true })).toBeVisible()
  await expect(button(menu, 'Layer 3').locator('kbd')).toBeInViewport()
  await page.setViewportSize({ width: 1380, height: 860 })
  await page.keyboard.press('Shift+Digit1')
  await expect(menu).toBeHidden()
  await expect(active(page)).toHaveText('1')
  await page.keyboard.press('Shift+Digit2')
  await expect(active(page)).toHaveText('2')
  // Shift+3 on a Russian layout produces №.
  await page.locator('body').dispatchEvent('keydown', { key: '№', code: 'Digit3', shiftKey: true })
  await expect(active(page)).toHaveText('3')
  await expect(mode).toHaveText('Week')
  await layers(page).click()
  await expect(button(menu, 'Layer 3')).toHaveAttribute('aria-pressed', 'true')
  await button(menu, 'Layer 2').click()
  await expect(active(page)).toHaveText('2')
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await page.reload()
  await expect(active(page)).toHaveText('2')
  await page.keyboard.press('Shift+Digit0')
  await expect(active(page)).toHaveCount(0)
  for (const [i, name] of ['Day', 'Week', 'Multi-day', 'Month'].entries()) {
    await page.keyboard.press('Digit' + (i + 1))
    await expect(mode).toHaveText(name)
    await expect(active(page)).toHaveCount(0)
  }
})

test('layer shortcuts ignore text, dialogs, open choices and other modifiers and follow custom layer names', async ({
  page,
}) => {
  await page.keyboard.press('Shift+Digit2')
  await expect(active(page)).toHaveText('2')
  const event = { key: '!', code: 'Digit1', shiftKey: true }
  for (const mod of ['altKey', 'ctrlKey', 'metaKey', 'isComposing']) {
    await page.locator('body').dispatchEvent('keydown', { ...event, [mod]: true })
    await expect(active(page)).toHaveText('2')
  }
  await button(page, 'Task panel').click()
  const filter = page.getByLabel('Quick add', { exact: true })
  await filter.press('Shift+Digit1')
  await expect(filter).toHaveValue('!')
  await expect(active(page)).toHaveText('2')
  await filter.press('Escape')
  await button(page, 'Close tasks').click()
  await button(page, 'More options').click()
  const free = page.getByRole('combobox', { name: 'Show free time' })
  await openChoices(free)
  await free.press('Shift+Digit1')
  await expect(active(page)).toHaveText('2')
  await free.press('Escape')
  await button(page.locator('.workspace-rail'), 'Application preferences').click()
  const d = page.getByRole('dialog')
  await button(d, 'Lists & layers').click()
  await d.getByLabel('Layer 2', { exact: true }).fill('Practice')
  await button(d, 'Keyboard shortcuts').click()
  const current = d.locator('.pref-row').filter({ hasText: 'Practice' })
  await expect(current.locator('kbd')).toHaveText(['Shift', '2'])
  await button(d, 'Keyboard shortcuts').press('Shift+Digit1')
  await expect(active(page)).toHaveText('2')
  await button(d, 'Done').click()
  await layers(page).click()
  await expect(button(page.locator('.layer-picker .pop'), 'Practice')).toHaveAttribute(
    'aria-pressed',
    'true',
  )
})
