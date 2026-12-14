import { test, expect, type Locator, type Page } from '@playwright/test'
import { choose } from './choose'

const button = (within: Page | Locator, name: string) =>
  within.getByRole('button', { name, exact: true })
const field = (within: Page | Locator, name: string) => within.getByLabel(name, { exact: true })
const popup = (p: Page) => p.getByRole('dialog').last()
const card = (p: Page, title: string) => p.locator('.event-body').filter({ hasText: title })

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})

test('a calendar click opens the short form, Tab goes straight to the description, and priority persists', async ({
  page,
}) => {
  const d = popup(page)
  const cell = page.locator('.day-cell[data-day="2030-04-16"]')
  await button(page, 'Hide hint').click()
  const rect = (await cell.boundingBox())!
  await page.mouse.click(rect.x + rect.width / 2, rect.y + (rect.height * 11.25) / 24)
  const title = field(d, 'Title')
  await expect(title).toBeFocused()
  await expect(button(d, 'Schedule')).toHaveAttribute('aria-expanded', 'false')
  await expect(field(d, 'Date')).toHaveValue('2030-04-16')
  expect(await d.evaluate((el) => el.clientHeight)).toBeLessThan(325)
  const position = await d.evaluate((el) => {
    const top = (name: string) => el.querySelector(name)!.getBoundingClientRect().top
    return [
      top('.editor-task-head'),
      top('.title-input'),
      top('.editor-description'),
      top('.editor-list-choice'),
    ]
  })
  expect(position).toEqual([...position].sort((a, b) => a - b))
  await title.fill('Gallery project')
  await page.keyboard.press('Tab')
  await expect(field(d, 'Notes')).toBeFocused()
  await page.keyboard.insertText('First impressions\nFinal checklist')
  await d.getByRole('radio', { name: 'High', exact: true }).click()
  await choose(field(d, 'List'), { label: 'Work' })
  await field(d, 'Notes').press('Control+Enter')
  await expect(d).toHaveCount(0)
  await expect(card(page, 'Gallery project')).toHaveCount(1)
  await page.reload()
  await card(page, 'Gallery project').click()
  await expect(field(d, 'Notes')).toHaveValue('First impressions\nFinal checklist')
  await expect(field(d, 'List')).toHaveAttribute('value', 'work')
  await expect(d.getByRole('radio', { name: 'High', exact: true })).toBeChecked()
  await expect(button(d, 'Complete')).toBeVisible()
  await title.fill('Gallery')
  await title.press('Enter')
  await expect(d).toHaveCount(0)
  await expect(card(page, 'Gallery')).toHaveCount(1)
})

test('the schedule opens on demand, returns focus and edits times in place', async ({ page }) => {
  const d = popup(page)
  await button(page, 'Create').click()
  await field(d, 'Title').fill('Essay')
  await button(d, 'Set time').press('Enter')
  await expect(field(d, 'Start')).toBeFocused()
  await field(d, 'Start').fill('10:15')
  await field(d, 'End').fill('11:30')
  await field(d, 'End').press('Escape')
  const toggle = button(d, 'Schedule')
  await expect(toggle).toBeFocused()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(field(d, 'Start')).toHaveValue('10:15')
  await field(d, 'End').fill('11:15')
  await toggle.press('Enter')
  await expect(field(d, 'Date')).toBeFocused()
  await expect(field(d, 'End')).toHaveValue('11:15')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await choose(field(d, 'Reminder'), '15')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await button(d, 'Create').click()
  await expect(d).toHaveCount(0)
  await card(page, 'Essay').click()
  await expect(field(d, 'Reminder')).toHaveAttribute('value', '15')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await choose(field(d, 'Repeat'), { label: 'Weekly' })
  await expect(button(d, 'Mo')).toBeVisible()
  await toggle.click()
  await expect(button(d, 'Mo')).toBeVisible()
  await button(d, 'Tu').click()
  await expect(button(d, 'Tu')).toHaveAttribute('aria-pressed', 'true')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
})

test.describe('native time formats', () => {
  test.use({ locale: 'en-US' })
  test('the short form reserves the full width of a time with an AM/PM control', async ({ page }) => {
    const d = popup(page)
    await button(page, 'Create').click()
    await field(d, 'Title').fill('Review')
    await button(d, 'Set time').click()
    await field(d, 'Start').fill('15:35')
    await field(d, 'End').fill('17:50')
    for (const expanded of [true, false]) {
      await expect(button(d, 'Schedule')).toHaveAttribute('aria-expanded', String(expanded))
      for (const name of ['Start', 'End']) {
        // The native clock reflects the webview locale. Compare with the same control at intrinsic width.
        const clipped = await field(d, name).evaluate((input) => {
          const before = input.getBoundingClientRect().width
          const width = input.style.width
          input.style.width = 'auto'
          const natural = input.getBoundingClientRect().width
          input.style.width = width
          return natural - before
        })
        expect(clipped).toBeLessThanOrEqual(1)
      }
      if (expanded) await button(d, 'Schedule').click()
    }
    await button(d, 'Create').click()
    await expect(card(page, 'Review')).toHaveAccessibleName('Review · 15:35–17:50')
  })
})
