import { expect, test, type Locator, type Page } from '@playwright/test'
import { choose, openSidebar } from './choose'

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const field = (root: Locator, name: string) => root.getByLabel(name, { exact: true })
const popup = (p: Page) => p.getByRole('dialog').last()
const sidebar = (p: Page) => p.locator('.sidebar')
const card = (p: Page, title: string) => p.locator('.event-body').filter({ hasText: title })
const toggle = (d: Locator, name: string) => d.getByRole('switch', { name, exact: true })

async function preferences(page: Page) {
  await button(page, 'Application preferences').click()
  const d = popup(page)
  await expect(field(d, 'Language')).toBeVisible()
  return d
}
async function closed(page: Page) {
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await expect(page.getByRole('alert')).toHaveCount(0)
}
async function done(page: Page) {
  await button(popup(page), 'Done').click()
  await closed(page)
}
async function defaults(page: Page, minutes: number, reminder: number) {
  const d = await preferences(page)
  await button(d, 'Tasks').click()
  await choose(field(d, 'Default list'), 'work')
  await field(d, 'Default task duration').fill(String(minutes))
  await button(d, 'Reminders').click()
  await choose(field(d, 'Default reminder'), String(reminder))
  await done(page)
}
async function week(page: Page, numbers: number[]) {
  const expected = numbers.map((day) => '2030-04-' + day)
  await expect
    .poll(() =>
      page.locator('.day-cell').evaluateAll((cells) => cells.map((c) => c.getAttribute('data-day'))),
    )
    .toEqual(expected)
}
async function selectSlot(page: Page, day: number, minutes?: number) {
  const lane = page.locator('.day-cell[data-day="2030-04-' + day + '"]')
  await expect(lane).toBeVisible()
  const box = (await lane.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + (box.height * 11.25) / 24
  if (minutes) {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y + (box.height * minutes) / 1440, { steps: 8 })
    await page.mouse.up()
  } else await page.mouse.click(x, y)
  const d = popup(page)
  await expect(field(d, 'Title')).toBeFocused()
  return d
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await button(page, 'Hide hint').click()
})

test('the first weekday is shared by the week, mini calendar, month and task date picker', async ({
  page,
}) => {
  const d = await preferences(page)
  await choose(field(d, 'Start week on'), '6')
  await done(page)
  await week(page, [13, 14, 15, 16, 17, 18, 19])
  await openSidebar(page)
  await button(sidebar(page), 'Expand mini calendar').click()
  const mini = sidebar(page).locator('.mini-days > span')
  await expect(mini).toHaveText(['Sa', 'Su', 'Mo', 'Tu', 'We', 'Th', 'Fr'])
  await button(page, 'Open calendar workspace').click()
  await page.keyboard.press('n')
  await button(d, 'Pick date').click()
  await expect(d.locator('.editor-days > span')).toHaveText(['Sa', 'Su', 'Mo', 'Tu', 'We', 'Th', 'Fr'])
  await expect(d.locator('.editor-days button').first()).toHaveAttribute('aria-label', '2030-03-30')
  await page.keyboard.press('Escape')
  await button(d, 'Cancel').click()
  await page.keyboard.press('4')
  await expect(page.locator('.month-cell').first()).toHaveAttribute('data-day', '2030-03-30')
  await preferences(page)
  await choose(field(d, 'Start week on'), '0')
  await done(page)
  await expect(page.locator('.month-cell').first()).toHaveAttribute('data-day', '2030-03-31')
  await openSidebar(page)
  await expect(mini.first()).toHaveText('Su')
  await button(page, 'Open calendar workspace').click()
  await page.keyboard.press('2')
  await week(page, [14, 15, 16, 17, 18, 19, 20])
  await page.locator('.grid-wrap').hover()
  await page.mouse.wheel(90, 0)
  await week(page, [15, 16, 17, 18, 19, 20, 21])
  await button(page, 'Today').click()
  await week(page, [14, 15, 16, 17, 18, 19, 20])
})

test('hiding weekends affects only the week and preserves Saturday entries across navigation', async ({
  page,
}) => {
  const d = await selectSlot(page, 20)
  await field(d, 'Title').fill('Saturday practice')
  await button(d, 'Create').click()
  await closed(page)
  const item = card(page, 'Saturday practice')
  await expect(item).toHaveCount(1)
  await preferences(page)
  await button(d, 'Calendar').click()
  await toggle(d, 'Show weekends').uncheck()
  await done(page)
  await week(page, [15, 16, 17, 18, 19])
  await expect(item).toHaveCount(0)
  await page.locator('.grid-wrap').hover()
  await page.mouse.wheel(-90, 0)
  await week(page, [12, 15, 16, 17, 18])
  await page.mouse.wheel(90, 0)
  await week(page, [15, 16, 17, 18, 19])
  await button(page, 'Next period').click()
  await week(page, [22, 23, 24, 25, 26])
  await button(page, 'Previous period').click()
  await week(page, [15, 16, 17, 18, 19])
  await page.keyboard.press('4')
  await expect(page.locator('.month-cell[data-day="2030-04-20"]')).toContainText('Saturday practice')
  await page.keyboard.press('2')
  await preferences(page)
  await button(d, 'Calendar').click()
  await toggle(d, 'Show weekends').check()
  await done(page)
  await week(page, [15, 16, 17, 18, 19, 20, 21])
  await expect(item).toHaveCount(1)
})

test('12 and 24 hour modes change the ruler, now marker, card and schedule caption without moving the task', async ({
  page,
}) => {
  const d = await preferences(page)
  await choose(field(d, 'Time format'), '12')
  await done(page)
  const tick = (minute: number) => page.locator('.hour-labels [data-minute="' + minute + '"]')
  await expect(tick(0)).toHaveText('12 AM')
  await expect(tick(720)).toHaveText('12 PM')
  await expect(tick(780)).toHaveText('1 PM')
  await expect(page.locator('.hour-labels b')).toHaveText('10:27 AM')
  await selectSlot(page, 16)
  await field(d, 'Title').fill('Lunch')
  await field(d, 'End').fill('13:30')
  await button(d, 'Schedule').click()
  await expect(button(d, 'Schedule')).toContainText('11:15 AM–1:30 PM')
  await button(d, 'Create').click()
  await closed(page)
  const item = card(page, 'Lunch')
  await expect(item).toHaveAccessibleName('Lunch · 11:15 AM–1:30 PM')
  await preferences(page)
  await choose(field(d, 'Time format'), '24')
  await done(page)
  await expect(tick(0)).toHaveText('00:00')
  await expect(tick(540)).toHaveText('09:00')
  await expect(tick(780)).toHaveText('13:00')
  await expect(page.locator('.hour-labels b')).toHaveText('10:27')
  await expect(item).toHaveAccessibleName('Lunch · 11:15–13:30')
  await item.click()
  await expect(field(d, 'Date')).toHaveValue('2030-04-16')
  await expect(field(d, 'Start')).toHaveValue('11:15')
  await expect(field(d, 'End')).toHaveValue('13:30')
})

test('one click schedules fifteen minutes by default, while dragging chooses the duration', async ({
  page,
}) => {
  const d = await selectSlot(page, 16)
  await expect(field(d, 'Start')).toHaveValue('11:15')
  await expect(field(d, 'End')).toHaveValue('11:30')
  await expect(page.locator('.day-cell [data-draft]')).toContainText('11:15 – 11:30')
  await field(d, 'Title').fill('Short review')
  await button(d, 'Create').click()
  await closed(page)
  await page.reload()
  await expect(card(page, 'Short review')).toHaveAccessibleName('Short review · 11:15–11:30')
  await selectSlot(page, 17, 45)
  await expect(field(d, 'Start')).toHaveValue('11:15')
  await expect(field(d, 'End')).toHaveValue('12:00')
  await button(d, 'Cancel').click()
  await defaults(page, 60, 15)
  await selectSlot(page, 18)
  await expect(field(d, 'End')).toHaveValue('12:15')
  await button(d, 'Cancel').click()
  await expect(card(page, 'Short review')).toHaveAccessibleName('Short review · 11:15–11:30')
})

test('grid clicks inherit task defaults and explicit list creation takes precedence over them', async ({
  page,
}) => {
  await defaults(page, 135, 15)
  await page.reload()
  const d = await selectSlot(page, 16)
  await expect(field(d, 'List')).toHaveAttribute('value', 'work')
  await expect(field(d, 'Start')).toHaveValue('11:15')
  await expect(field(d, 'End')).toHaveValue('13:30')
  await expect(field(d, 'Reminder')).toHaveAttribute('value', '15')
  await field(d, 'Title').fill('Draft')
  await button(d, 'Create').click()
  await closed(page)
  await expect(card(page, 'Draft')).toHaveAccessibleName('Draft · 11:15–13:30')
  await openSidebar(page)
  await button(sidebar(page), 'Study').click()
  await button(page, 'Add to selected day').click()
  await expect(field(d, 'List')).toHaveAttribute('value', 'study')
  await button(d, 'Set time').click()
  await expect(field(d, 'Start')).toHaveValue('10:30')
  await expect(field(d, 'End')).toHaveValue('12:45')
  await expect(field(d, 'Reminder')).toHaveAttribute('value', '15')
})

test('a dragged interval overrides the duration and falls back to Inbox after archiving the default list', async ({
  page,
}) => {
  await defaults(page, 105, 1440)
  const d = await preferences(page)
  await button(d, 'Lists & layers').click()
  await button(d, 'Edit list Work').click()
  await field(d, 'Archive this list').check()
  await button(d, 'Save').click()
  await closed(page)
  await selectSlot(page, 17, 45)
  await expect(field(d, 'List')).toHaveAttribute('value', 'inbox')
  await expect(field(d, 'Start')).toHaveValue('11:15')
  await expect(field(d, 'End')).toHaveValue('12:00')
  await expect(field(d, 'Reminder')).toHaveAttribute('value', '1440')
  await field(d, 'Title').fill('Review')
  await button(d, 'Create').click()
  await closed(page)
  await expect(card(page, 'Review')).toHaveAccessibleName('Review · 11:15–12:00')
})

test('the quick editor honors the configured duration and at-start reminder for an event', async ({
  page,
}) => {
  await defaults(page, 75, 0)
  await page.keyboard.press('n')
  const d = popup(page)
  await expect(field(d, 'List')).toHaveAttribute('value', 'work')
  await button(d, 'Event').click()
  await expect(field(d, 'Reminder')).toHaveAttribute('value', '0')
  await expect(field(d, 'Start')).toHaveValue('10:30')
  await expect(field(d, 'End')).toHaveValue('11:45')
})

test('turning off new reminders leaves previous choices intact and all-day tasks stay silent', async ({
  page,
}) => {
  await defaults(page, 75, 0)
  await page.keyboard.press('n')
  const d = popup(page)
  await field(d, 'Title').fill('Proofread')
  await button(d, 'All day').click()
  await expect(field(d, 'Reminder')).toHaveAttribute('value', 'none')
  await button(d, 'Set time').click()
  await expect(field(d, 'Reminder')).toHaveAttribute('value', '0')
  await button(d, 'Create').click()
  await closed(page)
  await preferences(page)
  await button(d, 'Reminders').click()
  await toggle(d, 'Enable reminders').uncheck()
  await done(page)
  await page.reload()
  await card(page, 'Proofread').click()
  await expect(field(d, 'Reminder')).toHaveAttribute('value', '0')
  await button(d, 'Cancel').click()
  await selectSlot(page, 16)
  await expect(field(d, 'Reminder')).toHaveAttribute('value', 'none')
})

test('converting a note to an event applies the timed defaults once and keeps manual overrides', async ({
  page,
}) => {
  await defaults(page, 90, 30)
  const d = popup(page)
  await page.keyboard.press('n')
  await button(d, 'Note').click()
  await field(d, 'Title').fill('Review notes')
  await button(d, 'Event').click()
  await expect(field(d, 'Reminder')).toHaveAttribute('value', '30')
  await expect(field(d, 'End')).toHaveValue('12:00')
  await choose(field(d, 'Reminder'), 'none')
  await field(d, 'End').fill('10:55')
  await button(d, 'Task').click()
  await button(d, 'Create').click()
  await closed(page)
  await card(page, 'Review notes').click()
  await expect(field(d, 'Reminder')).toHaveAttribute('value', 'none')
  await expect(field(d, 'End')).toHaveValue('10:55')
})

test('an event template opened in a fresh draft uses the current defaults instead of its original time', async ({
  page,
}) => {
  const d = popup(page)
  await page.keyboard.press('n')
  await button(d, 'Event').click()
  await field(d, 'Title').fill('Workshop')
  await field(d, 'Start').fill('08:00')
  await field(d, 'End').fill('08:30')
  await button(d, 'More actions').click()
  await d.getByRole('menuitem', { name: 'Templates', exact: true }).click()
  await button(d, 'Save as template').click()
  await field(d, 'Template name').fill('Workshop template')
  await button(d, 'Save template').click()
  await expect(d).toContainText('Template saved')
  await page.keyboard.press('Escape')
  await button(d, 'Cancel').click()
  await closed(page)
  await defaults(page, 90, 30)
  await page.keyboard.press('n')
  await button(d, 'More actions').click()
  await d.getByRole('menuitem', { name: 'Templates', exact: true }).click()
  await button(d, 'Workshop template').click()
  await button(d, 'Use template').click()
  await expect(field(d, 'Title')).toHaveValue('Workshop')
  await expect(field(d, 'List')).toHaveAttribute('value', 'work')
  await expect(field(d, 'Reminder')).toHaveAttribute('value', '30')
  await expect(field(d, 'Start')).toHaveValue('10:30')
  await expect(field(d, 'End')).toHaveValue('12:00')
})

test('swiping and reduced motion are independent calendar preferences and survive a restart', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const d = await preferences(page)
  const grid = page.locator('.grid-wrap')
  const swipe = (deltaX: number) =>
    grid.evaluate((el, x) => {
      const event = new WheelEvent('wheel', { deltaX: x, bubbles: true, cancelable: true })
      el.dispatchEvent(event)
      return {
        consumed: event.defaultPrevented,
        preview: el.querySelector<HTMLElement>('.timed-days .period-strip')!.style.translate,
      }
    }, deltaX)
  const dates = toggle(d, 'Swipe to change dates')
  const motion = toggle(d, 'Reduce motion')
  await button(d, 'Calendar').click()
  await expect(dates).toBeChecked()
  await expect(motion).not.toBeChecked()
  await dates.uncheck()
  await motion.check()
  await done(page)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', 'true')
  await expect(grid).toBeVisible()
  expect(await swipe(90)).toEqual({ consumed: false, preview: '' })
  await week(page, [15, 16, 17, 18, 19, 20, 21])
  await button(page, 'Next period').click()
  await week(page, [22, 23, 24, 25, 26, 27, 28])
  await preferences(page)
  await button(d, 'Calendar').click()
  await expect(dates).not.toBeChecked()
  await expect(motion).toBeChecked()
  await dates.check()
  await done(page)
  expect(await swipe(-23)).toEqual({ consumed: true, preview: '' })
  await swipe(-72)
  await week(page, [21, 22, 23, 24, 25, 26, 27])
  expect(
    await grid
      .locator('.day-cell')
      .first()
      .evaluate((el) => el.closest('.period-strip')!.getAnimations().length),
  ).toBe(0)
})
