import { test, expect, type Locator, type Page } from '@playwright/test'
import { choose } from './choose'

const button = (s: Locator | Page, name: string) => s.getByRole('button', { name, exact: true })
const field = (s: Locator, name: string) => s.getByLabel(name, { exact: true })

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await button(page, 'Hide hint').click()
})

test('jump validates typed dates and submits a canonical date on Enter', async ({ page }) => {
  await page.keyboard.press('g')
  const d = page.getByRole('dialog'),
    day = field(d, 'Date')
  await expect(day).toBeFocused()
  await expect(day).toHaveAttribute('type', 'text')
  for (const value of ['', '31.02.2032', '1899-12-31', '2201-01-01']) {
    await day.fill(value)
    await day.press('Enter')
    await expect(day).toBeFocused()
    expect(await day.evaluate((el: HTMLInputElement) => el.validity.valid)).toBe(false)
  }
  await day.fill('2032-01-31')
  await day.press('Alt+ArrowDown')
  const popup = page.locator('.date-popup')
  await expect(button(popup, '2032-01-31')).toBeFocused()
  await page.keyboard.press('PageDown')
  await expect(button(popup, '2032-02-29')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(popup).toHaveCount(0)
  await expect(day).toBeFocused()
  await expect(day).toHaveValue('2032-02-29')
  await day.fill('26.03.2032')
  await day.press('Enter')
  await expect(d).toHaveCount(0)
  await expect(page.locator('.day-cell[data-day="2032-03-26"]')).toHaveCount(1)
})

test('the editor reuses its inline month and opens one separate repeat limit on a short screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 550 })
  await button(page, 'Create').click()
  const d = page.getByRole('dialog'),
    popup = page.locator('.date-popup')
  await field(d, 'Title').fill('Trip')
  await button(d, 'Set time').click()
  await field(d, 'Date').press('Alt+ArrowDown')
  await expect(d.locator('.editor-days')).toHaveCount(1)
  await expect(popup).toHaveCount(0)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(field(d, 'Date')).toHaveValue('2030-04-16')
  await choose(field(d, 'Repeat'), { label: 'Daily' })
  const opener = button(d, 'Choose date · Repeat until')
  await opener.click()
  await expect(button(popup, '2030-04-15')).toBeFocused()
  await expect(popup).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(popup).toHaveCount(0)
  await expect(opener).toBeFocused()
  await expect(button(d, 'Schedule')).toHaveAttribute('aria-expanded', 'true')
  await opener.click()
  await button(popup, '2030-04-19').click()
  const until = field(d, 'Repeat until')
  await expect(until).toHaveValue('2030-04-19')
  await until.fill('')
  await expect(until).toHaveValue('')
  await until.fill('18.04.2030')
  await button(d, 'Create').click()
  await expect(page.locator('.event-body').filter({ hasText: 'Trip' })).toHaveCount(3)
})
