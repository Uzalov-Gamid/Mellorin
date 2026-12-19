import { expect, test, type Locator, type Page } from '@playwright/test'
import { choose } from './choose'

const button = (where: Page | Locator, name: string) => where.getByRole('button', { name, exact: true })
const field = (where: Locator, name: string) => where.getByLabel(name, { exact: true })
const popup = (page: Page) => page.getByRole('dialog').last()

test.use({ locale: 'en-US' })
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await button(page, 'Hide hint').click()
})

test('the 24-hour default ignores the system locale and incomplete times cannot be saved', async ({
  page,
}) => {
  const d = popup(page)
  await page.keyboard.press('n')
  await field(d, 'Title').fill('Evening')
  await button(d, 'Set time').click()
  const start = field(d, 'Start')
  await start.fill('1735')
  await start.press('Tab')
  await expect(start).toHaveValue('17:35')
  await expect(field(d, 'End')).toHaveValue('17:50')
  await start.press('Shift+ArrowUp')
  await expect(start).toHaveValue('17:50')
  await start.fill('25:11')
  await button(d, 'Create').click()
  await expect(start).toBeFocused()
  await expect(start).toHaveAttribute('aria-invalid', 'true')
  await start.fill('5:45 pm')
  await start.press('Tab')
  await expect(start).toHaveValue('17:45')
  await button(d, 'Create').click()
  await expect(page.locator('.event-body').filter({ hasText: 'Evening' })).toHaveAccessibleName(
    'Evening · 17:45–18:00',
  )
})

test('12-hour time is independent of language, fits the ruler and supports typing the period in a compact card', async ({
  page,
}) => {
  const d = popup(page)
  await button(page.locator('.workspace-rail'), 'Application preferences').click()
  await choose(field(d, 'Time format'), '12')
  await choose(field(d, 'Language'), 'ru')
  await expect(field(d, 'Формат времени')).toHaveAttribute('value', '12')
  await choose(field(d, 'Язык'), 'en')
  await button(d, 'Done').click()
  await expect(d).toHaveCount(0)
  for (const width of [1380, 360]) {
    await page.setViewportSize({ width, height: 730 })
    const now = page.locator('.hour-labels b')
    await expect(now).toHaveText('10:27 AM')
    await expect
      .poll(() =>
        page.locator('.hour-labels').evaluate((axis) => {
          const ruler = axis.getBoundingClientRect()
          return Array.from(axis.children).every((child) => {
            const box = child.getBoundingClientRect()
            return box.left >= ruler.left && box.right <= ruler.right && box.height < 24
          })
        }),
      )
      .toBe(true)
  }
  await page.keyboard.press('n')
  await field(d, 'Title').fill('Afternoon')
  await button(d, 'Set time').click()
  await button(d, 'Choose start time').click()
  await choose(field(d, 'Hours'), '5')
  await choose(field(d, 'Minutes'), '45')
  await choose(field(d, 'AM or PM'), { label: 'PM' })
  await button(d, 'Apply').click()
  await expect(field(d, 'Start')).toHaveValue('5:45 PM')
  await button(d, 'Schedule').click()
  const end = field(d, 'End')
  await end.focus()
  await end.pressSequentially('6:30 pm')
  await end.press('Tab')
  await expect(end).toHaveValue('6:30 PM')
  await expect(button(d, 'Schedule')).toHaveAttribute('aria-expanded', 'false')
  await button(d, 'Create').click()
  const item = page.locator('.event-body').filter({ hasText: 'Afternoon' })
  await expect(item).toHaveAccessibleName('Afternoon · 5:45 PM–6:30 PM')
  await page.keyboard.press('n')
  await field(d, 'Title').fill('Morning')
  await button(d, 'Set time').click()
  await field(d, 'Start').fill('07:05')
  await field(d, 'Start').press('Control+Enter')
  await expect(page.locator('.event-body').filter({ hasText: 'Morning' })).toHaveAccessibleName(
    'Morning · 7:05 AM–7:20 AM',
  )
})
