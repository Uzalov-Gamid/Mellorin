import { test, expect, type Locator, type Page } from '@playwright/test'
import { choose, inspectChoices } from './choose'

const button = (e: Page | Locator, name: string) => e.getByRole('button', { name, exact: true })
const field = (e: Page | Locator, name: string) => e.getByLabel(name, { exact: true })
const dialog = (p: Page) => p.getByRole('dialog')
const header = (p: Page) => p.locator('.desk-bar')
const date = '2030-04-15'
const title = 'Read the chapter'
const timed = (p: Page) => p.locator('.event-body').filter({ hasText: title })
const allDay = (p: Page) => p.locator('.all-item').filter({ hasText: title })

test.beforeEach(async ({ page: p }) => {
  await p.clock.setFixedTime(new Date(date + 'T10:27:00+03:00'))
  await p.goto('/')
  await expect(p.locator('.welcome')).toBeVisible()
})

async function saved(p: Page) {
  await expect(dialog(p)).toHaveCount(0)
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await expect(p.getByRole('alert')).toHaveCount(0)
}

async function task(p: Page, repeating = true) {
  await button(p, 'Create').click()
  const d = dialog(p)
  await field(d, 'Title').fill(title)
  if (repeating) {
    await button(d, 'All day').click()
    await choose(field(d, 'Repeat'), { label: 'Daily' })
    await field(d, 'Repeat until').fill('2030-04-18')
  }
  await button(d, 'Create').click()
  await saved(p)
}

async function visit(p: Page, area = 'Day planner') {
  const tools = button(p.locator('.sidebar'), 'Tools')
  if ((await tools.getAttribute('aria-expanded')) === 'false') await tools.click()
  await button(p.locator('.sidebar'), area).click()
  await expect(header(p).locator('h1')).toHaveText(area)
}

async function chooseTask(p: Page) {
  await p.locator('.desk-candidates button').filter({ hasText: title }).press('Enter')
}

test('planning a later all-day occurrence changes only the chosen tail and can be undone', async ({
  page: p,
}) => {
  await task(p)
  await visit(p)
  await button(p, 'Next day').click()
  await chooseTask(p)
  const schedule = button(p, 'Schedule here')
  await schedule.press('Enter')
  const d = dialog(p)
  await expect(d).toContainText('08:00–08:30')
  await expect(button(d, 'This and following')).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(schedule).toBeFocused()
  await expect(p.locator('.desk-booking')).toContainText(title)
  await schedule.press('Enter')
  await button(d, 'This and following').press('Enter')
  await saved(p)
  await expect(p.locator('.desk-candidates button')).toHaveCount(0)
  await button(header(p), 'Undo').click()
  await expect(p.locator('.desk-candidates button')).toContainText(title)
  await button(header(p), 'Redo').click()
  await expect(p.locator('.desk-candidates button')).toHaveCount(0)
  await button(p, 'Back to calendar').click()
  await saved(p)
  await p.reload()
  await expect(allDay(p)).toHaveCount(1)
  await expect(timed(p)).toHaveCount(3)
  await expect(timed(p).first()).toHaveAccessibleName(title + ' · 08:00–08:30')
})

test('the first open date has two scopes and an elapsed interval is never silently replaced', async ({
  page: p,
}) => {
  await task(p)
  await visit(p)
  await chooseTask(p)
  await button(p, 'Schedule here').click()
  const d = dialog(p)
  await expect(d).toContainText('10:28–10:58')
  await expect(button(d, 'This and following')).toHaveCount(0)
  await expect(button(d, 'Entire series')).toBeVisible()
  await p.clock.setFixedTime(new Date(date + 'T10:40:00+03:00'))
  await button(d, 'Only this occurrence').click()
  await expect(p.getByRole('alert')).toContainText('slot has changed')
  await chooseTask(p)
  await expect(p.locator('.desk-booking')).toContainText('10:41–11:11')
  await button(p, 'Schedule here').click()
  await button(d, 'Only this occurrence').click()
  await saved(p)
  await button(p, 'Back to calendar').click()
  await expect(allDay(p)).toHaveCount(3)
  await expect(timed(p)).toHaveCount(1)
})

test('a series edited in another window cannot be overwritten by a pending booking', async ({
  page: p,
}) => {
  await task(p)
  await button(p, 'More options').click()
  const ready = p.waitForEvent('popup')
  await button(p, 'Open calendar in new window').click()
  const other = await ready
  await expect(allDay(other)).toHaveCount(4)
  await visit(p)
  await chooseTask(p)
  await button(p, 'Schedule here').click()
  await expect(dialog(p)).toContainText('10:28–10:58')
  await allDay(other).first().click()
  await field(dialog(other), 'Title').fill('Revised title')
  await button(dialog(other), 'Save').click()
  await button(dialog(other), 'Entire series').click()
  await saved(other)
  await expect(p.locator('.desk-candidates')).toContainText('Revised title')
  await button(dialog(p), 'Entire series').click()
  await expect(p.getByRole('alert')).toContainText('task changed')
  await button(p, 'Back to calendar').click()
  await expect(p.locator('.all-item').filter({ hasText: 'Revised title' })).toHaveCount(4)
  await expect(p.locator('.event-body')).toHaveCount(0)
})

test('tasks with a start only leave a continuous gap and show a single time in the preview', async ({
  page: p,
}) => {
  const d = dialog(p)
  for (const [name, time] of [
    ['Bell', '10:40'],
    ['Alarm', '11:00'],
    [title, '11:30'],
  ]) {
    await button(p, 'Create').click()
    await field(d, 'Title').fill(name)
    await button(d, 'Set time').click()
    await field(d, 'Start').fill(time)
    await button(d, 'No end time').click()
    await expect(button(d, 'Add end time')).toBeVisible()
    if (name === title) await button(d, 'No date').click()
    await button(d, 'Create').click()
    await saved(p)
  }
  await visit(p)
  await inspectChoices(field(p, 'Free time'), async (popup) => {
    await expect(popup.getByRole('option')).toHaveText(['10:28–24:00'])
  })
  await chooseTask(p)
  const rows = p.getByRole('list', { name: 'Schedule preview' }).getByRole('listitem')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText('10:28–10:58')
  await expect(rows.nth(1)).toHaveText('10:40Bell')
  await expect(rows.nth(2)).toHaveText('11:00Alarm')
  await button(p, 'Schedule here').click()
  await saved(p)
  await p.reload()
  await inspectChoices(field(p, 'Free time'), async (popup) => {
    await expect(popup.getByRole('option')).toHaveText(['10:58–24:00'])
  })
  await button(p, 'Back to calendar').click()
  await expect(timed(p)).toHaveAccessibleName(title + ' · 10:28–10:58')
  await p.locator('.event-body').filter({ hasText: 'Bell' }).click()
  await expect(button(dialog(p), 'Add end time')).toBeVisible()
})

test('a current 15-minute gap opens its remaining minutes instead of a later window', async ({
  page: p,
}) => {
  await button(p, 'Create').click()
  const d = dialog(p)
  await field(d, 'Title').fill('Appointment')
  await button(d, 'Set time').click()
  await field(d, 'Start').fill('10:42')
  await field(d, 'End').fill('11:42')
  await button(d, 'Create').click()
  await saved(p)
  await button(p, 'More options').click()
  await choose(field(p, 'Show free time'), '15')
  await button(p, 'Free time 10:27–10:42').click()
  await expect(field(p, 'Free time')).toHaveText('10:28–10:42')
  await expect(p.locator('.desk-planning')).toContainText('14 min available')
})

test('a preview places the proposal between real adjacent bookings before committing', async ({
  page: p,
}) => {
  for (const [name, start, end] of [
    ['Long task', '09:00', '10:00'],
    ['Short task', '09:15', '09:45'],
    ['Later task', '12:00', '13:00'],
  ]) {
    await button(p, 'Create').click()
    const d = dialog(p)
    await field(d, 'Title').fill(name)
    await button(d, 'Set time').click()
    await field(d, 'Start').fill(start)
    await field(d, 'End').fill(end)
    await button(d, 'Create').click()
    await saved(p)
  }
  await task(p, false)
  await visit(p)
  await chooseTask(p)
  const rows = p.getByRole('list', { name: 'Schedule preview' }).getByRole('listitem')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText('Long task')
  await expect(rows.nth(1)).toContainText('10:28–10:58')
  await expect(rows.nth(2)).toContainText('Later task')
  await p.setViewportSize({ width: 360, height: 720 })
  expect(
    await p.locator('.desk-planning').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1)
  await button(p, 'Schedule here').click()
  await saved(p)
  await button(p, 'Back to calendar').click()
  await expect(p.locator('.drawer')).toHaveCount(0)
  await timed(p).click()
  await expect(field(dialog(p), 'Reminder')).toHaveAttribute('value', '0')
})

test('start reminders are visible and can be disabled before booking', async ({ page: p }) => {
  await task(p, false)
  await visit(p)
  await chooseTask(p)
  const remind = p.getByRole('checkbox', { name: 'Remind at the start while Mellorin is open' })
  await expect(remind).toBeChecked()
  await remind.uncheck()
  await button(p, 'Schedule here').click()
  await saved(p)
  await button(p, 'Back to calendar').click()
  await expect(p.locator('.drawer')).toBeVisible()
  await timed(p).click()
  await expect(field(dialog(p), 'Reminder')).toHaveAttribute('value', 'none')
})

test('the focus task picker reaches later results without changing the search', async ({ page: p }) => {
  const d = dialog(p)
  await button(p, 'Connect a source').click()
  await d.locator('input[type=file]').setInputFiles({
    name: 'Chapters.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(
      Array.from({ length: 205 }, (_, i) => '- [ ] Chapter ' + String(i + 1).padStart(3, '0')).join(
        '\n',
      ),
    ),
  })
  await button(d, 'Import 205').click()
  await saved(p)
  await visit(p, 'Focus')
  await button(p, 'Choose a task').click()
  const search = field(d, 'Find a task')
  await search.fill('Chapter')
  const last = d.getByRole('button', { name: /Chapter 205/ })
  await expect(last).toHaveCount(0)
  await d.getByRole('button', { name: /Show more tasks/ }).press('Enter')
  await p.keyboard.press('Tab')
  await expect(d.getByRole('button', { name: /Chapter 201/ })).toBeFocused()
  await expect(search).toHaveValue('Chapter')
  await last.click()
  await expect(button(p, 'Choose a task')).toContainText('Chapter 205')
  await saved(p)
  await p.reload()
  await expect(button(p, 'Choose a task')).toContainText('Chapter 205')
})

test('search and window controls stay accessible from each tool, including narrow windows', async ({
  page: p,
}) => {
  for (const area of ['Day planner', 'Focus', 'Countdown']) {
    await visit(p, area)
    const search = button(header(p), 'Search')
    await search.press('Enter')
    await expect(field(dialog(p), 'Search tasks')).toBeFocused()
    await p.keyboard.press('Escape')
    await expect(search).toBeFocused()
    await expect(button(header(p), 'Fill window')).toBeVisible()
  }
  if (await p.evaluate(() => document.fullscreenEnabled)) {
    await button(header(p), 'Fill window').click()
    await button(header(p), 'Exit full screen').click()
    await expect(button(header(p), 'Fill window')).toBeVisible()
  }
  await p.setViewportSize({ width: 350, height: 640 })
  await expect(button(header(p), 'Fill window')).toBeInViewport()
  await expect(button(header(p), 'Back to calendar')).toBeInViewport()
  expect(await header(p).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
})
