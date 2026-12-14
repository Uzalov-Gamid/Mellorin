import { expect, test, type Page } from '@playwright/test'

// Keep the full day visible while dragging the example week's Wednesday meeting.
test.use({ viewport: { width: 1380, height: 1800 } })
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await page.getByRole('button', { name: /Try an example week|Пример недели/ }).click()
})

async function moveMeeting(page: Page, day: number, hours: number) {
  const card = page.locator('.event-body').filter({ hasText: /Weekly check-in|Встреча команды/ })
  const lane = page.locator(`.day-cell[data-day="2030-04-${day}"]`)
  const box = (await card.boundingBox())!
  const target = (await lane.boundingBox())!
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(target.x + target.width / 2, y + (hours * target.height) / 24, { steps: 20 })
  await page.mouse.up()
  return page.getByRole('dialog', { name: /Change repeating entry|Изменение серии/ })
}

test('scope shows the current and proposed time before a same-day move is applied', async ({ page }) => {
  const dialog = await moveMeeting(page, 17, 1)
  await expect(dialog.locator('dt')).toHaveText(['Before', 'After'])
  await expect(dialog.locator('dd')).toHaveText(['17 Apr · 11:00–11:45', '17 Apr · 12:00–12:45'])
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('button', { name: 'Weekly check-in · 11:00–11:45' })).toBeVisible()
})

test.describe('Russian date labels', () => {
  test.use({ locale: 'ru-RU' })
  test('a move across days includes the overnight end date even at narrow widths', async ({ page }) => {
    const dialog = await moveMeeting(page, 18, 12.5)
    await expect(dialog).toBeVisible()
    await page.setViewportSize({ width: 320, height: 560 })
    await expect(dialog.locator('dt')).toHaveText(['Было', 'Стало'])
    await expect(dialog.locator('dd')).toHaveText([
      '17 апр. · 11:00–11:45',
      '18 апр. · 23:30 – 19 апр. · 00:15',
    ])
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await expect(dialog.getByRole('button', { name: 'Только этот повтор' })).toBeInViewport()
    await expect(dialog.getByRole('button', { name: 'Отмена' })).toBeInViewport()
  })
})
