import { test, expect, type Page, type Locator } from '@playwright/test'
import { openSources, arrangeTasks, choose } from './choose'
import { TIME_BLOCKS_ENABLED } from '../src/features'
import { readFile } from 'node:fs/promises'

const button = (p: Page | Locator, name: string) => p.getByRole('button', { name, exact: true })
const field = (p: Page | Locator, label: string) => p.getByLabel(label, { exact: true })
const dialog = (p: Page) => p.getByRole('dialog')
const lane = (p: Page, day = 15) => p.locator('.day-cell[data-day="2030-04-' + day + '"]')
const cards = (p: Page, name: string) => p.locator('.event-body').filter({ hasText: name })
const example = async (p: Page) => button(p, 'Try an example week').click()
async function saved(p: Page) {
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await expect(p.getByRole('alert')).toHaveCount(0)
}
async function draft(p: Page, title: string, start = '10:00', end = '10:30') {
  await p.keyboard.press('n')
  const d = dialog(p)
  await expect(field(d, 'Title')).toBeFocused()
  await field(d, 'Title').fill(title)
  await button(d, 'Set time').click()
  await field(d, 'Start').fill(start)
  await field(d, 'End').fill(end)
  return d
}
async function create(p: Page, title: string) {
  const d = await draft(p, title)
  await button(d, 'Create').click()
  await expect(d).toHaveCount(0)
  await saved(p)
}
async function point(p: Page, day: number, hour: number) {
  const rect = (await lane(p, day).boundingBox())!
  return { x: rect.x + rect.width / 2, y: rect.y + (rect.height * hour) / 24 }
}
async function drag(p: Page, el: Locator, dx: number, dy: number, cancel = false) {
  const r = (await el.boundingBox())!
  const x = r.x + r.width / 2,
    y = r.y + r.height / 2
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x + dx, y + dy, { steps: 10 })
  await expect(p.locator('.ghost')).toHaveCount(1)
  if (cancel) await p.keyboard.press('Escape')
  await p.mouse.up()
  await expect(p.locator('.ghost')).toHaveCount(0)
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})

test('plan tomorrow, drag, undo, redo and reopen with one stable entry', async ({ page: p }) => {
  const d = await draft(p, 'Draw a map')
  await button(d, 'Tomorrow').click()
  await button(d, 'Create').click()
  const card = cards(p, 'Draw a map')
  await expect(lane(p, 16).locator('.event-body')).toHaveCount(1)
  const before = await card.locator('..').getAttribute('data-key')
  const width = (await lane(p).boundingBox())!.width
  await drag(p, card, width, 64)
  await expect(lane(p, 17).locator('.event-body')).toHaveAccessibleName('Draw a map · 11:00–11:30')
  await button(p.locator('.toolbar'), 'Undo').click()
  await expect(lane(p, 16).locator('.event-body')).toHaveAccessibleName('Draw a map · 10:00–10:30')
  await button(p, 'Redo').click()
  await saved(p)
  await p.reload()
  await expect(card).toHaveCount(1)
  await expect(lane(p, 17).locator('.event-body')).toHaveAccessibleName('Draw a map · 11:00–11:30')
  await expect(card.locator('..')).toHaveAttribute('data-key', before!)
})
test('clicking the grid opens the editor with the right time and escape cancels a drag', async ({
  page: p,
}) => {
  await button(p, 'Hide hint').click()
  const a = await point(p, 16, 11.25)
  await p.mouse.click(a.x, a.y)
  const d = dialog(p)
  await expect(field(d, 'Date')).toHaveValue('2030-04-16')
  await expect(field(d, 'Start')).toHaveValue('11:15')
  await field(d, 'Title').fill('Rehearse')
  await p.keyboard.press('Enter')
  const card = cards(p, 'Rehearse')
  await expect(card).not.toHaveAttribute('title')
  await expect(card.locator('..')).toHaveAttribute('data-preview', 'Rehearse · 11:15–11:30')
  await drag(p, card, 0, 65, true)
  await expect(card).toHaveAccessibleName('Rehearse · 11:15–11:30')
  await expect(card.locator('.event-time')).toHaveCount(0)
  await drag(p, card.locator('..').locator('.lower'), 0, 48)
  await expect(card).toHaveAccessibleName('Rehearse · 11:15–12:15')
  await expect(card.locator('.event-time')).toHaveText('11:15 → 12:15')
  await drag(p, card.locator('..').locator('.upper'), 0, -16)
  await expect(card).toHaveAccessibleName('Rehearse · 11:00–12:15')
  await expect(card.locator('.event-time')).toHaveText('11:00 → 12:15')
})
test('the example is editable, layered and isolated from real data', async ({ page: p }) => {
  await example(p)
  if (TIME_BLOCKS_ENABLED) await expect(p.locator('.block-name')).toContainText('Gym')
  else {
    await expect(cards(p, 'Gym')).toHaveAccessibleName('Gym · 15:00–16:30')
    await expect(p.locator('.block, .band')).toHaveCount(0)
  }
  await button(p, 'Calendar layers').click()
  await button(p, 'Layer 2').click()
  await expect(p.locator('.event.faded').first()).toHaveCSS('pointer-events', 'none')
  await expect(cards(p, 'Online workshop')).toHaveCount(1)
  await create(p, 'Temporary')
  await button(p, 'Exit example').click()
  await expect(p.locator('.welcome')).toBeVisible()
  await p.reload()
  await expect(p.locator('.welcome')).toBeVisible()
  await expect(p.locator('.event')).toHaveCount(0)
})
test('a task without a date can be scheduled, completed and found again', async ({ page: p }) => {
  await arrangeTasks(p)
  await field(p, 'Quick add').fill('Catch the train')
  await p.keyboard.press('Enter')
  await p.locator('.row-body').click()
  const d = dialog(p)
  await button(d, 'Set time').click()
  await field(d, 'Start').fill('09:30')
  await button(d, 'Save').click()
  await expect(p.locator('.row-body')).toHaveCount(0)
  await button(p, 'Close tasks').click()
  await button(p, 'Complete Catch the train').click()
  await expect(cards(p, 'Catch the train').locator('..')).toHaveClass(/completed/)
  await p.keyboard.press('f')
  await field(d, 'Search tasks').fill('train')
  await expect(d.locator('.row-body')).toHaveCount(1)
  await p.keyboard.press('Escape')
  await expect(d).toHaveCount(0)
})
test('edit one repeat and duplicate an occurrence as a fresh entry', async ({ page: p }) => {
  const d = await draft(p, 'Lesson')
  await choose(field(d, 'Repeat'), { label: 'Daily' })
  await field(d, 'Repeat until').fill('2030-04-18')
  await button(d, 'Create').click()
  await expect(cards(p, 'Lesson')).toHaveCount(4)
  await cards(p, 'Lesson').nth(1).click()
  await field(d, 'Title').fill('Coaching')
  await button(d, 'Save').click()
  await button(d, 'Only this occurrence').click()
  await expect(cards(p, 'Coaching')).toHaveCount(1)
  await expect(cards(p, 'Lesson')).toHaveCount(3)
  await cards(p, 'Coaching').click()
  await button(d, 'More actions').click()
  await d.getByRole('menuitem', { name: 'Duplicate', exact: true }).click()
  await expect(field(d, 'Repeat')).toHaveAttribute('value', '')
  await field(d, 'Title').fill('Extra')
  await button(d, 'Create').click()
  await expect(cards(p, 'Extra')).toHaveCount(1)
  await expect(cards(p, 'Coaching')).toHaveCount(1)
})
test('calendar view switching and language survive a reload', async ({ page: p }) => {
  await p.keyboard.press('4')
  await expect(p.locator('.month-cell')).toHaveCount(42)
  await p.keyboard.press('3')
  await expect(p.locator('.day-cell')).toHaveCount(3)
  await button(p, 'Multi-day').click()
  await button(p, 'More days').click()
  await p.keyboard.press('Escape')
  await expect(p.locator('.day-cell')).toHaveCount(4)
  await button(p, 'Application preferences').click()
  await choose(field(dialog(p), 'Language'), 'ru')
  await button(dialog(p), 'Готово').click()
  await saved(p)
  await p.reload()
  await expect(button(p, 'Сегодня')).toBeVisible()
  await expect(p.locator('.day-cell')).toHaveCount(4)
})
test('preview, import, repeat, export and restore a backup', async ({ page: p }) => {
  const d = dialog(p)
  const load = () =>
    d.locator('input[type=file]').setInputFiles({
      name: 'Example.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('- [ ] First steps @due(2030-04-15)\n- [x] Second'),
    })
  await openSources(p)
  await load()
  await expect(d).toContainText('To add 2')
  await button(d, 'Import 2').click()
  await expect(p.locator('.all-item')).toHaveText('First steps')
  await openSources(p)
  await load()
  await expect(d).toContainText('Already imported 2')
  await expect(button(d, 'Import 0')).toBeDisabled()
  await button(d, 'Back').click()
  const saving = p.waitForEvent('download')
  await button(d, 'Full backup (.json)').click()
  const bytes = await readFile(await (await saving).path())
  expect(JSON.parse(bytes.toString()).data.tasks).toHaveLength(2)
  await p.keyboard.press('Escape')
  await expect(d).toHaveCount(0)
  await create(p, 'Local only')
  await openSources(p)
  await d
    .locator('input[type=file]')
    .setInputFiles({ name: 'Mellorin.json', mimeType: 'application/json', buffer: bytes })
  await expect(d).toContainText('Entries 2')
  await button(d, 'Replace and restore').click()
  await saved(p)
  await p.reload()
  await expect(p.locator('.all-item')).toHaveText('First steps')
  await expect(cards(p, 'Local only')).toHaveCount(0)
})

test.describe('narrow window', () => {
  test.use({ locale: 'ru-RU', viewport: { width: 390, height: 760 }, hasTouch: true })
  test('a Russian first launch opens a single day and fits the editor', async ({ page: p }) => {
    await expect(p.locator('.day-cell')).toHaveCount(1)
    await button(p, 'Создать задачу').tap()
    const d = dialog(p)
    await expect(button(d, 'Без даты')).toHaveAttribute('aria-pressed', 'true')
    await field(d, 'Название').fill('Первое дело')
    await button(d, 'Ко времени').tap()
    await field(d, 'Начало').fill('10:00')
    await expect(d).toBeInViewport({ ratio: 0.98 })
    expect(await d.evaluate((x) => x.scrollWidth - x.clientWidth)).toBeLessThanOrEqual(1)
    await button(d, 'Создать').tap()
    await expect(cards(p, 'Первое дело')).toHaveCount(1)
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  })
})

if (TIME_BLOCKS_ENABLED) {
  test('block header stays selectable beside an overlapping lecture and moves only its members', async ({
    page: p,
  }) => {
    await example(p)
    const gym = p.locator('.block-name').first(),
      lecture = cards(p, 'Online workshop')
    const a = (await gym.boundingBox())!,
      b = (await lecture.boundingBox())!
    expect(a.x + a.width).toBeLessThanOrEqual(b.x)
    await gym.click()
    const d = dialog(p)
    await field(d, 'Block start').fill('15:00')
    await field(d, 'Block end').fill('17:30')
    await expect(d).toContainText('Outside these hours')
    await d.getByText('Block marker', { exact: true }).click()
    await button(d, 'Double').click()
    await d.getByRole('checkbox', { name: 'Move the included entries with the block' }).check()
    await expect(d).not.toContainText('Outside these hours')
    await button(d, 'Save block').click()
    await expect(cards(p, 'Gym')).toHaveAccessibleName('Gym · 15:30–17:00')
    await expect(lecture).toHaveAccessibleName('Online workshop · 14:30–16:00')
    await expect(gym.locator('..')).toHaveAttribute('data-mark', 'double')
    await button(p.locator('.toolbar'), 'Undo').click()
    await expect(cards(p, 'Gym')).toHaveAccessibleName('Gym · 15:00–16:30')
  })
} else {
  test('moving an example workout leaves both commutes and the other layer in place', async ({
    page: p,
  }) => {
    await example(p)
    const gym = cards(p, 'Gym')
    const commute = cards(p, 'Commute')
    const lecture = cards(p, 'Online workshop')
    await expect(commute).toHaveCount(2)
    await expect(p.locator('.block, .band')).toHaveCount(0)
    await gym.scrollIntoViewIfNeeded()
    const day = (await lane(p, 17).boundingBox())!
    await drag(p, gym, 0, day.height / 48)
    await expect(gym).toHaveAccessibleName('Gym · 15:30–17:00')
    await expect(lecture).toHaveAccessibleName('Online workshop · 14:30–16:00')
    await expect(commute.first()).toHaveAccessibleName('Commute · 14:30–15:00')
    await expect(commute.last()).toHaveAccessibleName('Commute · 16:30–17:00')
    await button(p.locator('.toolbar'), 'Undo').click()
    await expect(gym).toHaveAccessibleName('Gym · 15:00–16:30')
    await expect(p.locator('.block, .band')).toHaveCount(0)
  })
}

test('a short task keeps its irregular duration and precise end after a move', async ({ page: p }) => {
  const d = await draft(p, 'Short', '10:10', '10:30')
  await button(d, 'Create').click()
  const card = cards(p, 'Short')
  await drag(p, card, 0, 65)
  await expect(card).toHaveAccessibleName('Short · 11:10–11:30')
  await saved(p)
  await p.reload()
  await expect(card).toHaveAccessibleName('Short · 11:10–11:30')
  await card.click()
  await expect(field(d, 'End')).toHaveValue('11:30')
})

test('saving an evening task brings it into view without an extra search', async ({ page: p }) => {
  const d = await draft(p, 'Evening', '22:45', '23:00')
  await button(d, 'Create').click()
  await expect(cards(p, 'Evening')).toBeInViewport({ ratio: 0.99 })
  await cards(p, 'Evening').click()
  await expect(field(d, 'End')).toHaveValue('23:00')
})

test('checklist and tags are searchable and persist across restart', async ({ page: p }) => {
  const d = await draft(p, 'Study')
  await button(d, 'Details').click()
  await d.getByPlaceholder('Add a checklist item').fill('Read a chapter')
  await p.keyboard.press('Enter')
  await d.getByRole('checkbox', { name: 'Read a chapter' }).check()
  await d.getByPlaceholder('Use commas').fill('books, experiments')
  await button(d, 'Create').click()
  await saved(p)
  await p.reload()
  await button(p, 'Search everywhere').click()
  await field(d, 'Search tasks').fill('experiments')
  await d.locator('.row-body').click()
  await expect(d.getByRole('checkbox', { name: 'Read a chapter' })).toBeChecked()
})

test('stale tab cannot overwrite another window, even while offline', async ({ page: p, context }) => {
  const other = await context.newPage()
  await other.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await other.goto('/')
  await expect(other.locator('.welcome')).toBeVisible()
  await context.setOffline(true)
  await create(p, 'Original')
  const d = await draft(other, 'Second')
  await button(d, 'Create').click()
  await expect(other.getByRole('alert')).toContainText('A newer copy')
  await expect(other.locator('.workspace')).toHaveAttribute('inert', '')
  await other.keyboard.press('n')
  await expect(dialog(other)).toHaveCount(0)
  const recovering = other.waitForEvent('download')
  await button(other, 'Export').click()
  const recovered = JSON.parse((await readFile(await (await recovering).path())).toString())
  expect(recovered.data.tasks.map((t: { title: string }) => t.title)).toEqual(['Second'])
  await other.close({ runBeforeUnload: false })
  await context.setOffline(false)
  await p.reload()
  await expect(cards(p, 'Original')).toHaveCount(1)
  await expect(cards(p, 'Second')).toHaveCount(0)
})
test('dragging a twenty-minute task snaps its end to the half hour without rounding its start', async ({
  page: p,
}) => {
  const d = await draft(p, 'Measure water', '10:10', '10:30')
  await button(d, 'Create').click()
  await saved(p)
  const task = cards(p, 'Measure water')
  const hour = (await lane(p).boundingBox())!.height / 24
  await drag(p, task, 0, hour + 1)
  await expect(task).toHaveAccessibleName('Measure water · 11:10–11:30')
  await saved(p)
  await p.keyboard.press('Control+z')
  await expect(task).toHaveAccessibleName('Measure water · 10:10–10:30')
  await p.keyboard.press('Control+Shift+z')
  await saved(p)
  await p.reload()
  await expect(task).toHaveAccessibleName('Measure water · 11:10–11:30')
})
