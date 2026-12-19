import { openSidebar, openSources } from './choose'
import { expect, test, type Page } from '@playwright/test'

const meet = 'https://meet.google.com/abc-defg-hij'
const zoom = 'https://us02web.zoom.us/j/12345678901?pwd=example%2Babc&omn=11111111111'
const teams = 'https://teams.microsoft.com/meet/1234567890123?p=fakeCode'
const demo = 'https://meet.google.com/aaa-aaaa-aaa'

// Stub handoff before the app starts. Even a regression in the opener must
// never contact an actual meeting from a browser test.
test.beforeEach(async ({ page, context }) => {
  await context.route('https://**', (route) => route.abort())
  await page.addInitScript(() => {
    window.open = (url, target, features) => {
      document.body.dataset.handoff = JSON.stringify([url, target, features])
      return null
    }
  })
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})

async function draft(page: Page, title: string, end = '11:00') {
  await page.keyboard.press('n')
  const editor = page.getByRole('dialog').last()
  await editor.getByLabel('Title', { exact: true }).fill(title)
  await editor.getByRole('button', { name: 'Set time', exact: true }).click()
  await editor.getByLabel('Start', { exact: true }).fill('10:00')
  await editor.getByLabel('End', { exact: true }).fill(end)
  return editor
}

test('pasting into a task enables a deliberate handoff without saving, opening or completing it', async ({
  page,
}) => {
  const editor = await draft(page, 'Studio')
  const notes = editor.getByLabel('Notes', { exact: true })
  const original = 'Discuss both covers\n' + zoom
  await notes.focus()
  await page.keyboard.insertText(original)
  const join = editor.getByRole('button', { name: 'Join · Zoom' })
  await expect(join).toBeVisible()
  await expect(page.locator('body')).not.toHaveAttribute('data-handoff')
  await join.press('Enter')
  await expect(page.locator('body')).toHaveAttribute(
    'data-handoff',
    JSON.stringify([zoom, '_blank', 'noopener,noreferrer']),
  )
  await expect(notes).toHaveValue(original)
  await editor.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(editor).toHaveCount(0)
  await page.reload()
  const card = page.locator('.event[data-meeting="Zoom"]')
  await expect(card).toHaveCount(1)
  await expect(card.locator('.event-body')).toHaveAccessibleName('Studio · 10:00–11:00')
  await expect(card.locator('.meeting-icon')).toBeVisible()
  await expect(page.locator('body')).not.toHaveAttribute('data-handoff')
  const joinOnGrid = card.getByRole('button', { name: 'Join · Zoom' })
  await joinOnGrid.click()
  await expect(page.locator('body')).toHaveAttribute(
    'data-handoff',
    JSON.stringify([zoom, '_blank', 'noopener,noreferrer']),
  )
  await expect(editor).toHaveCount(0)
  await expect(card.locator('.tick')).toHaveAttribute('aria-pressed', 'false')
  await card.locator('.event-body').click()
  await expect(notes).toHaveValue(original)
  await notes.fill('No meeting now')
  await expect(join).toHaveCount(0)
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(card).toHaveCount(0)
  await expect(page.locator('.event-title').filter({ hasText: 'Studio' })).toBeVisible()
})

test('short events keep an icon on the grid, a private title and the join action in a narrow editor', async ({
  page,
}) => {
  const editor = await draft(page, 'Standup ' + teams, '10:15')
  await editor.getByRole('button', { name: 'Event', exact: true }).click()
  await editor.getByRole('button', { name: 'Create', exact: true }).click()
  const card = page.locator('.event[data-meeting="Microsoft Teams"]')
  await expect(card.locator('.meeting-icon')).toBeVisible()
  await expect(card.locator('.event-title')).toHaveText('Standup')
  await expect(card.locator('.meeting-join')).toHaveCount(0)
  await expect(card.locator('.tick')).toHaveCount(0)
  await page.setViewportSize({ width: 380, height: 730 })
  await card.locator('.event-body').press('Enter')
  await expect(editor.getByLabel('Title', { exact: true })).toHaveValue('Standup ' + teams)
  const entry = editor.locator('.meeting-entry')
  await expect(entry.getByRole('button', { name: 'Join · Microsoft Teams' })).toBeVisible()
  expect(await entry.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await expect(page.locator('body')).not.toHaveAttribute('data-handoff')
})

test('untrusted sites and notes have no controls, different rooms require an explicit choice', async ({
  page,
}) => {
  const editor = await draft(page, 'Options')
  const notes = editor.locator('.editor-description')
  await notes.fill('https://meet.google.com.example.org/abc-defg-hij')
  await expect(editor.locator('.meeting-entry')).toHaveCount(0)
  await notes.fill([meet, teams, meet].join('\n'))
  await expect(editor.locator('.meeting-option')).toHaveCount(2)
  await editor.getByRole('button', { name: 'Note', exact: true }).click()
  await expect(editor.locator('.meeting-entry')).toHaveCount(0)
  await editor.getByRole('button', { name: 'Task', exact: true }).click()
  await editor.getByRole('button', { name: 'Create', exact: true }).click()
  const card = page.locator('.event[data-meeting]')
  await expect(card.locator('.meeting-icon')).toBeVisible()
  await expect(card.locator('.meeting-join')).toHaveCount(0)
  await card.locator('.event-body').click()
  await expect(editor.getByText('Choose a meeting link')).toBeVisible()
  await editor.getByRole('button', { name: 'Join · Microsoft Teams' }).click()
  await expect(page.locator('body')).toHaveAttribute(
    'data-handoff',
    JSON.stringify([teams, '_blank', 'noopener,noreferrer']),
  )
})

for (const [end, lines] of [
  ['11:00', 1],
  ['11:30', 2],
] as const) {
  test(`meeting until ${end} fits ${lines} title row(s) above the time and Join`, async ({ page }) => {
    const editor = await draft(page, 'Weekly design review with the whole team', end)
    await editor.getByLabel('Notes', { exact: true }).fill(zoom)
    await editor.getByRole('button', { name: 'Create', exact: true }).click()
    const card = page.locator('.event[data-meeting="Zoom"]')
    await expect(card.locator('.meeting-join')).toBeVisible()
    const title = card.locator('.event-title')
    expect(
      await title.evaluate((el) =>
        Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)),
      ),
    ).toBe(lines)
    const time = await card.locator('.event-time').boundingBox()
    const join = await card.locator('.meeting-join').boundingBox()
    expect(time!.y + time!.height).toBeLessThanOrEqual(join!.y)
  })
}

test('the example Meet remains strictly local, both in the editor and on the grid', async ({ page }) => {
  const editor = await draft(page, demo, '11:30')
  const message = 'Example meeting. Joining is disabled.'
  await editor.getByRole('button', { name: 'Join · Google Meet' }).click()
  await expect(editor.getByText(message)).toBeVisible()
  await editor.getByRole('button', { name: 'Create', exact: true }).click()
  const card = page.locator('.event[data-meeting="Google Meet"]')
  await expect(card.locator('.event-title')).toHaveText('Google Meet')
  await card.getByRole('button', { name: 'Join · Google Meet' }).click()
  await expect(page.getByText(message)).toBeVisible()
  await expect(page.locator('body')).not.toHaveAttribute('data-handoff')
})

test('imported Zoom with its own colour adapts from a narrow week to a wide day', async ({ page }) => {
  const raw = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:example',
    'DTSTART:20300415T100000',
    'DTEND:20300415T103000',
    'SUMMARY:Workshop',
    'DESCRIPTION:Agenda',
    'X-MELLORIN-COLOR:#A37BC9',
    'CONFERENCE;FEATURE=VIDEO:' + zoom,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
  await openSources(page)
  const dialog = page.getByRole('dialog').last()
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'synthetic.ics',
    mimeType: 'text/calendar',
    buffer: Buffer.from(raw),
  })
  await dialog.getByRole('button', { name: 'Import 1', exact: true }).click()
  const card = page.locator('.event[data-meeting="Zoom"]')
  await expect(card).toBeVisible()
  expect(await card.evaluate((el) => el.style.getPropertyValue('--tone'))).toBe('#A37BC9')
  await expect(card.locator('.meeting-join')).not.toBeVisible()
  await page.keyboard.press('1')
  await expect(card.locator('.meeting-join')).toBeVisible()
  await card.locator('.event-body').click()
  await expect(dialog.locator('.editor-description')).toHaveValue('Agenda\n' + zoom)
  await expect(page.locator('body')).not.toHaveAttribute('data-handoff')
})

test('list and board distinguish calls without showing room tokens or changing search and edit', async ({
  page,
}) => {
  await openSidebar(page)
  await page.locator('.sidebar').getByRole('button', { name: 'Work', exact: true }).click()
  const panel = page.locator('.list-workspace')
  await expect(panel.locator('h1')).toHaveText('Work')
  const editor = await draft(page, 'Covers')
  const original = 'Discuss both designs\n' + zoom
  await editor.getByLabel('Notes', { exact: true }).fill(original)
  await editor.getByRole('button', { name: 'Create', exact: true }).click()
  const row = panel.locator('.list-card[data-meeting="Zoom"]')
  const title = row.locator('.card-title')
  const icon = row.locator('.card-line .meeting-icon')
  await expect(icon).toBeVisible()
  const caption = row.locator('.card-line')
  const singleLine = () =>
    caption.evaluate(
      (el) =>
        el.getBoundingClientRect().height <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight)) + 1,
    )
  expect(await singleLine()).toBe(true)
  await expect(title).toHaveAccessibleName('Covers')
  await expect(title).toHaveAttribute('aria-description', 'Zoom')
  await expect(row.locator('.card-notes')).toHaveText('Discuss both designs')
  await expect(row.locator('.card-meta')).toContainText('10:00')
  await expect(panel.locator('.list-card .meeting-join')).toHaveCount(0)
  await expect(panel.locator('#list-day .meeting-join')).toHaveCount(1)
  await expect(panel.locator('#list-day')).not.toContainText('zoom.us')
  const filter = panel.getByLabel('Filter tasks', { exact: true })
  await filter.fill('example%2Babc')
  await expect(icon).toBeVisible()
  await panel.getByRole('button', { name: 'Clear filter' }).click()
  await row.getByRole('button', { name: 'Complete Covers' }).click()
  await expect(row).toHaveClass(/finished/)
  await expect(icon).toBeVisible()
  await row.getByRole('button', { name: 'Reopen Covers' }).click()
  await panel.getByRole('button', { name: 'Board', exact: true }).click()
  await expect(panel.locator('.board .meeting-icon')).toBeVisible()
  expect(await singleLine()).toBe(true)
  await expect(row).not.toContainText('zoom.us')
  await expect(row.locator('.meeting-join')).toHaveCount(0)
  await title.focus()
  await expect(row.locator('.card-more')).toHaveCSS('opacity', '1')
  await title.press('Enter')
  await expect(editor.getByLabel('Notes', { exact: true })).toHaveValue(original)
  await expect(editor.getByRole('button', { name: 'Join · Zoom' })).toBeVisible()
  await expect(page.locator('body')).not.toHaveAttribute('data-handoff')
})

test('timeline captions keep the list dot, time, and provider on scheduled and undated tasks', async ({
  page,
}) => {
  await openSidebar(page)
  await page.locator('.sidebar').getByRole('button', { name: 'Work', exact: true }).click()
  const panel = page.locator('.list-workspace')
  await expect(panel.locator('h1')).toHaveText('Work')
  const original = 'Design review ' + teams
  const editor = await draft(page, original)
  await editor.getByRole('button', { name: 'Create', exact: true }).click()
  const input = panel.getByLabel('Quick add', { exact: true })
  await input.fill(meet)
  await input.press('Enter')
  await expect(panel.locator('[data-meeting="Google Meet"] .card-line')).toHaveText('Google Meet')
  await expect(panel.locator('[data-meeting="Microsoft Teams"] .card-line')).toHaveText('Design review')
  await panel.getByRole('button', { name: 'Timeline', exact: true }).click()
  const dated = panel.locator('.time-row[data-meeting="Microsoft Teams"]')
  const undated = panel.locator('.time-unscheduled [data-meeting="Google Meet"]')
  await expect(dated.locator('.time-name .list-dot')).toBeVisible()
  await expect(dated.locator('.time-name .meeting-icon')).toBeVisible()
  await expect(dated.locator('.time-name')).toHaveAccessibleName('Design review')
  await expect(dated.locator('.time-bar')).toHaveText('10:00')
  await expect(dated.locator('.time-bar')).toHaveAccessibleName('Design review')
  await expect(undated.locator('.list-dot')).toBeVisible()
  await expect(undated.locator('.meeting-icon')).toBeVisible()
  await expect(undated).toHaveAccessibleName('Google Meet')
  await expect(panel.locator('.meeting-join')).toHaveCount(0)
  await page.setViewportSize({ width: 360, height: 640 })
  await expect(dated.locator('.meeting-icon')).toBeInViewport()
  await dated.locator('.time-name').press('Enter')
  await expect(editor.getByLabel('Title', { exact: true })).toHaveValue(original)
  await expect(page.locator('body')).not.toHaveAttribute('data-handoff')
})
