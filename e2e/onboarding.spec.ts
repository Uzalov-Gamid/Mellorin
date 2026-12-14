import { test, expect, type Page } from '@playwright/test'

const title =
  'Prepare an illustrated outline and questions for the first project planning meeting with the team'
const dialog = (p: Page) => p.getByRole('dialog')
const field = (p: Page, label: string) => dialog(p).getByLabel(label, { exact: true })
const action = (p: Page, name: string) => dialog(p).getByRole('button', { name, exact: true })
async function submit(p: Page) {
  await p.keyboard.press('Control+Enter')
  await expect(dialog(p)).toHaveCount(0)
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await expect(p.getByRole('alert')).toHaveCount(0)
}

for (const [width, height] of [
  [375, 720],
  [1120, 700],
  [1740, 1024],
]) {
  test('first task via the keyboard, reschedule and undo at ' + width + 'px', async ({ page: p }) => {
    await p.setViewportSize({ width, height })
    await p.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
    await p.goto('/')
    await expect(p.locator('.welcome')).toBeVisible()
    await p.keyboard.press('n')
    await expect(field(p, 'Title')).toBeFocused()
    await expect(action(p, 'No date')).toHaveAttribute('aria-pressed', 'true')
    await p.keyboard.insertText(title)
    await submit(p)
    await expect(p.locator('.event-body')).toHaveCount(0)
    await p.keyboard.press('f')
    await expect(field(p, 'Search tasks')).toBeFocused()
    await p.keyboard.insertText('illustrated outline')
    await expect(dialog(p).getByRole('option')).toHaveCount(1)
    await p.keyboard.press('Enter')
    await expect(field(p, 'Title')).toHaveValue(title)
    await action(p, 'Set time').press('Enter')
    await action(p, 'Tomorrow').press('Enter')
    await field(p, 'Start').fill('11:10')
    await field(p, 'End').fill('11:40')
    expect(await dialog(p).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await submit(p)
    const card = p.locator('.day-cell[data-day="2030-04-16"] .event-body')
    await expect(card).toHaveAccessibleName(title + ' · 11:10–11:40')
    await expect(card).toBeInViewport()
    await p.keyboard.press('Tab')
    await card.focus()
    await expect(card).toBeFocused()
    await expect(card).toHaveCSS('outline-style', 'solid')
    await p.keyboard.press('Enter')
    await field(p, 'Start').fill('14:20')
    await field(p, 'End').fill('14:50')
    await submit(p)
    await expect(card).toHaveAccessibleName(title + ' · 14:20–14:50')
    await p.keyboard.press('Control+z')
    await expect(card).toHaveAccessibleName(title + ' · 11:10–11:40')
    await expect(p.locator('.sr[aria-live]')).toBeEmpty()
    await p.reload()
    await expect(card).toHaveAccessibleName(title + ' · 11:10–11:40')
    await expect(p.locator('.event-body')).toHaveCount(1)
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })
}
