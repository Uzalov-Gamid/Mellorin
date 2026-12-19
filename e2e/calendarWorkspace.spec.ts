import { expect, test, type Page, type Locator } from '@playwright/test'

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const panel = (page: Page) => button(page.locator('.calendar-main > .toolbar'), 'Task panel')
const daysOf = (page: Page) =>
  page.locator('.grid-wrap .day-cell').evaluateAll((ds) => ds.map((el) => el.getAttribute('data-day')))

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.app-shell')).toBeVisible()
})

test('manual scheduling keeps the week, draft and original pane layout across Planner', async ({
  page,
}) => {
  await button(page, 'Try an example week').click()
  await button(page, 'Next period').click()
  const days = await daysOf(page)
  expect(days).toHaveLength(7)
  const side = page.locator('.task-sidebar')
  const drawer = page.locator('.drawer')
  const trigger = panel(page)
  await expect(side).toHaveCount(0)
  await trigger.press('Enter')
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect(side).toBeHidden()
  await expect(drawer).toBeVisible()
  await expect(button(drawer, 'Close tasks')).toBeFocused()
  expect(await daysOf(page)).toEqual(days)
  const draft = drawer.getByLabel('Quick add', { exact: true })
  await draft.fill('Remember the brief')
  await button(page, 'Planner').click()
  await expect(page.locator('.planner-panel')).toBeVisible()
  await expect(drawer).toBeHidden()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  expect(await daysOf(page)).toHaveLength(4)
  await trigger.click()
  await expect(page.locator('.planner-panel')).toBeHidden()
  await expect(draft).toHaveValue('Remember the brief')
  expect(await daysOf(page)).toEqual(days)
  await button(drawer, 'Close tasks').press('Enter')
  await expect(trigger).toBeFocused()
  await expect(side).toHaveCount(0)
  await expect(drawer).toBeHidden()
})

test('manual scheduling keeps the navigation rail and never adds a second pane on resize', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1680, height: 900 })
  const trigger = panel(page)
  const sidebar = page.locator('.task-sidebar')
  const rail = page.locator('.workspace-rail')
  await trigger.click()
  for (const width of [1680, 1320, 980, 1680]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(page.locator('.drawer')).toBeVisible()
    await expect(rail).toBeVisible()
    await expect(sidebar).toHaveCount(0)
    await expect(button(rail, 'Toggle sidebar')).toHaveCount(0)
  }
  await page.keyboard.press('Escape')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(sidebar).toBeHidden()
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await page.reload()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(sidebar).toBeHidden()
})

test('subtle colors persist, leave the list tone intact and stay isolated in the example', async ({
  page,
}) => {
  const shell = page.locator('.app-shell')
  const before = await shell.getAttribute('data-soft-cards')
  expect(before).toBe('true')
  const after = String(before !== 'true')
  const toggle = async (value: string) => {
    await button(page, 'More options').click()
    await button(page.locator('.pop.options'), 'Subtle card colors').click()
    await expect(shell).toHaveAttribute('data-soft-cards', value)
    await page.keyboard.press('Escape')
  }
  await toggle(after)
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await page.reload()
  await expect(shell).toHaveAttribute('data-soft-cards', after)
  await button(page, 'Try an example week').click()
  await expect(shell).toHaveAttribute('data-soft-cards', after)
  const event = page.locator('.event').filter({ hasText: 'Write project brief' }).first()
  const colors = () =>
    event.evaluate((el) => {
      const s = getComputedStyle(el)
      return [s.getPropertyValue('--tone'), s.backgroundColor]
    })
  const [tone, fill] = await colors()
  expect(tone.trim()).not.toBe('')
  await toggle(before!)
  const [otherTone, otherFill] = await colors()
  expect(otherTone).toEqual(tone)
  expect(otherFill).not.toEqual(fill)
  await button(page, 'Exit example').click()
  await expect(shell).toHaveAttribute('data-soft-cards', after)
})

test('compact width keeps the manual drawer reachable in More and gives focus back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 710 })
  await expect(panel(page)).toBeHidden()
  const more = button(page, 'More options')
  await more.press('Enter')
  await button(page.locator('.pop.options'), 'Arrange tasks').press('Enter')
  const drawer = page.locator('.drawer')
  const close = button(drawer, 'Close tasks')
  await expect(close).toBeFocused()
  await button(drawer, 'New note').press('Shift+Tab')
  await expect(drawer.locator(':focus')).toHaveCount(1)
  await page.keyboard.press('Tab')
  await expect(button(drawer, 'New note')).toBeFocused()
  await close.press('Enter')
  await expect(more).toBeFocused()
})

test('saving an undated entry leaves Lists and tools reachable without a second pane', async ({
  page,
}) => {
  await page.keyboard.press('n')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Title', { exact: true }).fill('Unscheduled task')
  await button(dialog, 'Create').click()
  await expect(page.locator('.drawer .row-body')).toContainText('Unscheduled task')
  await expect(page.locator('.sidebar')).toHaveCount(0)
  const rail = page.locator('.workspace-rail')
  await expect(button(rail, 'Open all tasks')).toBeVisible()
  await expect(button(rail, 'Open day planner')).toBeVisible()
})
