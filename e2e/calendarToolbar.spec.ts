import { choose } from './choose'
import { expect, test, type Locator } from '@playwright/test'

const button = (parent: Locator, name: string) => parent.getByRole('button', { name, exact: true })

test('calendar keeps Today by the arrows and supports creation on N', async ({ page }, info) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await page.getByRole('button', { name: 'Try an example week' }).click()
  const bar = page.locator('.calendar-main > .toolbar')
  const today = button(bar, 'Today')
  await expect(today.locator('i[aria-hidden]')).toHaveCount(1)
  await expect(today).toHaveText('Today')
  await expect(today).toHaveAttribute('aria-keyshortcuts', 'T')
  await expect(button(bar, 'Undo')).toHaveCount(0)
  await expect(button(bar, 'Redo')).toHaveCount(0)
  await button(bar, 'Next period').click()
  await expect(page.locator('.day-cell[data-day="2030-04-22"]')).toBeInViewport()
  await today.click()
  await expect(page.locator('.day-cell[data-day="2030-04-15"]')).toBeInViewport()
  for (const width of [1380, 1024, 850, 610, 551, 540, 390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await expect(button(bar, 'Create')).toHaveCount(0)
    for (const name of ['Planner', 'Previous period', 'Next period', 'Today', 'More options'])
      await expect(button(bar, name)).toBeInViewport({ ratio: 1 })
    expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    const nav = await bar.locator('.date-nav').boundingBox()
    const frame = await bar.boundingBox()
    const next = await button(bar, 'Next period').boundingBox()
    expect((await today.boundingBox())!.x).toBeGreaterThan(next!.x)
    expect(nav!.x + nav!.width).toBeLessThanOrEqual(frame!.x + frame!.width)
    if ([1380, 320].includes(width))
      await bar.screenshot({ path: info.outputPath('bar-' + width + '.png') })
  }
  await page.keyboard.press('n')
  await expect(page.getByRole('dialog').getByLabel('Title', { exact: true })).toBeFocused()
})

test('search stays reachable once across compact and full toolbar widths', async ({ page }) => {
  await page.goto('/')
  const bar = page.locator('.calendar-main > .toolbar')
  const trigger = button(bar, 'Search')
  const more = button(bar, 'More options')
  const compact = bar.locator('.compact-search')
  for (const width of [390, 550, 551, 680, 740, 741, 1024]) {
    await page.setViewportSize({ width, height: 760 })
    await more.click()
    if (width <= 550) {
      await expect(trigger).toBeHidden()
      await compact.click()
    } else {
      await expect(compact).toBeHidden()
      await page.keyboard.press('Escape')
      await trigger.click()
    }
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByLabel('Search tasks', { exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
})

test('More has no duplicated settings or legacy window commands, settings stay reachable', async ({
  page,
}, info) => {
  await page.goto('/')
  const bar = page.locator('.calendar-main > .toolbar')
  const more = button(bar, 'More options')
  for (const width of [1380, 320]) {
    await page.setViewportSize({ width, height: 620 })
    await more.press('Enter')
    const options = bar.locator('.pop.options')
    await expect(options).toBeInViewport({ ratio: 1 })
    await expect(button(options, 'Arrange tasks')).toBeVisible()
    await expect(
      options.getByRole('button', {
        name: /Reminder settings|Time zone|Fill window|Exit full screen|Open calendar in new window/,
      }),
    ).toHaveCount(0)
    await expect(options.locator('[title="Europe/Moscow"]')).toHaveCount(0)
    await options.screenshot({ path: info.outputPath('options-' + width + '.png') })
    if (width === 320) await button(options, 'Settings').click()
    else {
      await page.keyboard.press('Escape')
      await expect(more).toBeFocused()
      await button(page.locator('.sidebar'), 'Settings').click()
    }
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Time zone')
    await expect(dialog).toContainText('Europe/Moscow')
    if (width === 320) await choose(dialog.getByLabel('Settings section', { exact: true }), 'reminders')
    else await button(dialog, 'Reminders').click()
    await expect(dialog).toContainText('Enable reminders')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
})
