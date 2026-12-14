import { expect, test, type Locator } from '@playwright/test'

const button = (parent: Locator, name: string) => parent.getByRole('button', { name, exact: true })

test('calendar toolbar keeps Today and creation reachable at desktop and compact widths', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await page.getByRole('button', { name: 'Try an example week' }).click()
  const bar = page.locator('.calendar-main > .toolbar')
  const today = button(bar, 'Today')
  await expect(today.locator('span')).toBeVisible()
  await expect(button(bar, 'Create').locator('span')).toBeVisible()
  await expect(button(bar, 'Undo')).toHaveCount(0)
  await expect(button(bar, 'Redo')).toHaveCount(0)
  await button(bar, 'Next period').click()
  await expect(page.locator('.day-cell[data-day="2030-04-22"]')).toBeInViewport()
  await today.click()
  await expect(page.locator('.day-cell[data-day="2030-04-15"]')).toBeInViewport()
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await expect(today.locator('svg')).toBeVisible()
    await expect(today.locator('span')).toBeHidden()
    for (const name of ['Planner', 'Create', 'Today', 'More options'])
      await expect(button(bar, name)).toBeInViewport({ ratio: 1 })
    expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
})

test('calendar toolbar opens the right settings sections from More and restores focus', async ({
  page,
}) => {
  await page.goto('/')
  const bar = page.locator('.calendar-main > .toolbar')
  const more = button(bar, 'More options')
  for (const width of [1380, 320]) {
    await page.setViewportSize({ width, height: 620 })
    await more.press('Enter')
    const zone = bar.getByRole('button', { name: /^Time zone/ })
    await expect(zone).toHaveAttribute('title', 'Europe/Moscow')
    await zone.click()
    await expect(page.getByRole('dialog')).toContainText('Time zone')
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
    await more.press('Enter')
    await button(bar, 'Reminder settings').click()
    await expect(page.getByRole('dialog')).toContainText('Enable reminders')
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
  }
})
