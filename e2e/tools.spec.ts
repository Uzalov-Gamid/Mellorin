import { test, expect, type Page, type Locator } from '@playwright/test'
import { openSidebar, openSources, arrangeTasks, choose } from './choose'
import { TIME_BLOCKS_ENABLED } from '../src/features'
const button = (s: Page | Locator, name: string) => s.getByRole('button', { name, exact: true })
const field = (s: Page | Locator, name: string) => s.getByLabel(name, { exact: true })
const open = arrangeTasks
const panel = (p: Page) => p.locator('.tools-arrange')
const dialog = (p: Page) => p.getByRole('dialog')
const menu = (p: Page, name: string) => p.getByRole('menuitem', { name, exact: true })
async function capture(p: Page, name: string) {
  const drawer = panel(p)
  await field(drawer, 'Quick add').fill(name)
  await button(drawer, 'Add task').click()
  await expect(drawer.locator('.row-body').filter({ hasText: name }).first()).toBeVisible()
}
async function save(p: Page) {
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await expect(p.getByRole('alert')).toHaveCount(0)
}
async function select(p: Page, ...names: string[]) {
  const drawer = panel(p)
  await button(drawer, 'Select').click()
  for (const name of names) await field(drawer, 'Select ' + name).check()
  await drawer.getByRole('button', { name: /Edit selected/ }).click()
}
async function apply(p: Page) {
  await button(dialog(p), 'Apply').click()
  await expect(dialog(p)).toHaveCount(0)
  await save(p)
}
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})

test('Arrange preserves independent choices even for an empty list and captures into the chosen list', async ({
  page: p,
}) => {
  const drawer = panel(p)
  await open(p)
  await choose(field(drawer, 'Choose list'), { label: 'Work' })
  await expect(drawer.locator('.empty-panel')).toBeVisible()
  await capture(p, 'Write summary')
  await expect(drawer.locator('.row-body')).toContainText('Work')
  await button(drawer, 'Priority').click()
  await choose(field(drawer, 'Choose priority'), { label: 'High' })
  await expect(drawer.locator('.row-body')).toHaveCount(0)
  await capture(p, 'Review plan')
  await button(drawer, 'Tag').click()
  await choose(field(drawer, 'Choose tag'), { label: 'No tag' })
  await button(drawer, 'List').click()
  await expect(field(drawer, 'Choose list')).toHaveAttribute('value', 'g:work')
  await button(drawer, 'Filter tasks').click()
  await field(drawer, 'Search tasks').fill('Nothing')
  await expect(drawer.locator('.row-body')).toHaveCount(0)
  await save(p)
  await p.reload()
  await expect(drawer.locator('.row-body')).toHaveCount(1)
  await expect(field(drawer, 'Choose list')).toHaveAttribute('value', 'g:work')
  await button(drawer, 'Priority').click()
  await expect(field(drawer, 'Choose priority')).toHaveAttribute('value', 'g:3')
  await expect(drawer.locator('.row-body')).toContainText('Review plan')
  await button(drawer, 'Tag').click()
  await expect(field(drawer, 'Choose tag')).toHaveAttribute('value', 'g:')
  await expect(drawer.locator('.row-body')).toHaveCount(2)
})

test('Global search supports grouped results, keyboard selection, notes, tags and detail excerpts', async ({
  page: p,
}) => {
  const drawer = panel(p),
    d = dialog(p)
  await open(p)
  for (const title of ['A', 'B', 'C', 'D', 'E', 'F']) await capture(p, 'Sketch ' + title)
  await button(drawer, 'New note').click()
  await field(d, 'Title').fill('Sketch notes')
  await field(d, 'Note text').fill('Record the details of the map.')
  await button(d, 'Create').click()
  await button(drawer, 'Close tasks').click()
  const origin = button(p, 'Search everywhere')
  await origin.focus()
  await p.keyboard.press('Control+f')
  const q = field(d, 'Search tasks')
  await expect(q).toBeFocused()
  await q.fill('Sketch')
  await expect(d.getByRole('group', { name: 'Tasks' }).getByRole('option')).toHaveCount(5)
  await expect(d.getByRole('group', { name: 'Notes' }).getByRole('option')).toHaveCount(1)
  await button(d, 'View more').click()
  await expect(d.getByRole('group', { name: 'Tasks' }).getByRole('option')).toHaveCount(6)
  await q.fill('DETAILS')
  await expect(d.locator('.row-body')).toContainText('Record the details')
  await q.fill('Sketch')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Enter')
  await expect(field(d, 'Title')).toHaveValue('Sketch B')
  await p.keyboard.press('Escape')
  await origin.focus()
  await p.keyboard.press('f')
  await q.fill('Work')
  await p.keyboard.press('Escape')
  await expect(origin).toBeFocused()
})

test('Context menu follows keyboard navigation, opens a subtask, moves only after selection and copies a stable link', async ({
  page: p,
}) => {
  const drawer = panel(p),
    d = dialog(p)
  await p.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value: string) => {
          document.body.dataset.copied = value
        },
      },
      configurable: true,
    })
  })
  await open(p)
  await capture(p, 'Parent')
  const row = drawer.locator('.row-body').filter({ hasText: 'Parent' })
  await row.focus()
  await p.keyboard.press('Shift+F10')
  await expect(menu(p, 'Open')).toBeFocused()
  await expect(p.locator('body')).not.toHaveAttribute('data-copied')
  await p.keyboard.press('ArrowUp')
  await expect(p.getByRole('menuitemradio', { name: 'No priority' })).toBeFocused()
  await p.keyboard.press('ArrowRight')
  await expect(p.getByRole('menuitemradio', { name: 'High' })).toBeFocused()
  await p.keyboard.press('ArrowLeft')
  await expect(p.getByRole('menuitemradio', { name: 'No priority' })).toBeFocused()
  await p.keyboard.press('ArrowDown')
  await expect(menu(p, 'Open')).toBeFocused()
  await p.keyboard.press('Escape')
  await expect(row).toBeFocused()
  await row.click({ button: 'right' })
  await menu(p, 'Copy link').click()
  await expect(p.locator('body')).toHaveAttribute('data-copied', /^mellorin:\/\/task\//)
  const copied = (await p.locator('body').getAttribute('data-copied'))!
  await row.click({ button: 'right' })
  await menu(p, 'Move to list').click()
  await menu(p, 'Work').click()
  await expect(row).toContainText('Work')
  await row.click({ button: 'right' })
  await menu(p, 'Add subtask').click()
  await field(d, 'Title').fill('Child')
  await button(d, 'Create').click()
  await expect(drawer.locator('.row-body')).toHaveCount(2)
  await button(drawer, 'Collapse Parent').click()
  await expect(drawer.locator('.row-body')).toHaveCount(1)
  await button(drawer, 'Expand Parent').click()
  await button(drawer, 'Close tasks').click()
  await button(p, 'Search everywhere').click()
  await field(d, 'Search tasks').fill(copied)
  await p.keyboard.press('Enter')
  await expect(field(d, 'Title')).toHaveValue('Parent')
})

test('Group tags, choose a date, undo both appointments and cancel deletion with Escape', async ({
  page: p,
}) => {
  const drawer = panel(p),
    d = dialog(p)
  await open(p)
  await capture(p, 'Sketch')
  await capture(p, 'Research')
  await select(p, 'Sketch', 'Research')
  await button(d, 'Tags').click()
  await field(d, 'Find or add a tag').fill('drawing')
  await p.keyboard.press('Enter')
  await apply(p)
  await button(drawer, 'Cancel').click()
  await button(drawer, 'Tag').click()
  await choose(field(drawer, 'Choose tag'), { label: '#drawing' })
  await expect(drawer.locator('.row-body')).toHaveCount(2)
  await select(p, 'Sketch', 'Research')
  await button(d, 'Change date').click()
  await button(d, 'Tomorrow').click()
  await apply(p)
  await expect(drawer.locator('.row-body')).toHaveCount(0)
  await expect(p.locator('.all-item')).toHaveCount(2)
  await button(p.locator('.toolbar'), 'Undo').click()
  await expect(drawer.locator('.row-body')).toHaveCount(2)
  await drawer.getByRole('button', { name: /Edit selected/ }).click()
  await button(d, 'Delete selected').click()
  await expect(button(d, 'Delete')).toBeEnabled()
  await expect(d.getByRole('checkbox')).toHaveCount(0)
  await p.keyboard.press('Escape')
  await expect(button(d, 'Delete selected')).toBeFocused()
  await button(d, 'Cancel').click()
  await expect(drawer.locator('.row-body')).toHaveCount(2)
  await button(drawer, 'Cancel').click()
  await button(drawer, 'Close tasks').click()
  await button(p, 'Search everywhere').click()
  await field(d, 'Search tasks').fill('#drawing')
  await d.getByRole('group', { name: 'Tags' }).getByRole('option').click()
  await expect(p.locator('.list-card')).toHaveCount(2)
})

test('Group duration and recurrence persist as one edit across a restart', async ({ page: p }) => {
  const drawer = panel(p),
    d = dialog(p)
  await open(p)
  await capture(p, 'Class A')
  await capture(p, 'Class B')
  await select(p, 'Class A', 'Class B')
  await button(d, 'Change date').click()
  await button(d, 'Duration').click()
  await field(d, 'Start date').fill('2030-04-16')
  await field(d, 'All day').uncheck()
  await field(d, 'Start time').fill('10:15')
  await field(d, 'End time').fill('11:00')
  await choose(d.getByLabel('Repeat', { exact: true }), { label: 'Daily' })
  await apply(p)
  await button(drawer, 'Close tasks').click()
  await save(p)
  await p.reload()
  await expect(p.locator('.event-body').filter({ hasText: 'Class A' })).toHaveCount(6)
  const firstB = p.locator('.event-body').filter({ hasText: 'Class B' }).first()
  await expect(firstB).toHaveAccessibleName('Class B · 10:15–11:00')
  await expect(firstB.locator('.event-time')).toHaveText('10:15 → 11:00')
})

test('Narrow Russian panel and context menu fit a compact screen', async ({ page: p }) => {
  await p.setViewportSize({ width: 360, height: 600 })
  await button(p, 'More options').click()
  await button(p, 'Settings').click()
  await choose(field(dialog(p), 'Language'), 'ru')
  await button(dialog(p), 'Готово').click()
  await button(p, 'Ещё').click()
  await button(p, 'Разобрать задачи').click()
  const drawer = panel(p)
  await field(drawer, 'Быстрая задача').fill(
    'Очень длинное название задачи для проверки узкого экрана '.repeat(5),
  )
  await button(drawer, 'Добавить задачу').click()
  await drawer.locator('.row-body').click({ button: 'right' })
  const menuBox = (await p.getByRole('menu').boundingBox())!
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(360)
  expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(600)
  await menu(p, 'Дата и время').click()
  await button(dialog(p), 'Длительность').click()
  expect(
    await dialog(p)
      .locator('.dialog-content')
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1)
  await p.keyboard.press('Escape')
  await expect(drawer).toBeVisible()
})
test('Import from Obsidian previews locally, cancels, adds once, undoes and redoes in one step and survives a restart', async ({
  page: p,
}) => {
  const d = dialog(p)
  const data = {
    calendarSchema: 1,
    week: { projects: { studio: 'Workshop' }, days: [] },
    tasks: {
      first: {
        pid: 'studio',
        title: 'Practice piano',
        start: '2030-04-15T07:00:00Z',
        end: '2030-04-15T07:45:00Z',
        status: 0,
      },
      second: {
        pid: 'studio',
        title: 'Piano notes',
        kind: 'NOTE',
        body: 'Read before playing',
        status: 0,
      },
      unsafe: { pid: 'studio', title: 'Pending task draft', localStatus: 'pending' },
    },
    blocks: [
      {
        id: 'one',
        pid: 'studio',
        label: 'Afternoon',
        date: '2030-04-15',
        start: 900,
        end: 960,
        listOnly: true,
      },
    ],
    countdown: [{ id: 'milestone', title: 'First concert', kind: 'countdown', date: '2030-04-27' }],
  }
  const load = async () => {
    await openSources(p)
    await d.locator('input[type=file]').setInputFiles({
      name: 'Desk.JSON',
      mimeType: 'application/json',
      buffer: Buffer.from('\ufeff' + JSON.stringify(data)),
    })
    await expect(d).toContainText('Import from Obsidian')
  }
  const row = p.locator('.event-body').filter({ hasText: 'Practice piano' })
  const savedTask = panel(p).locator('.row-body').filter({ hasText: 'Existing task' })
  await open(p)
  await capture(p, 'Existing task')
  await button(panel(p), 'Close tasks').click()
  await load()
  if (TIME_BLOCKS_ENABLED) await expect(d).toContainText('New entries 2 · Lists 1 · Blocks 1')
  else {
    await expect(d).toContainText('New entries 2 · Lists 1')
    await expect(d).not.toContainText('Blocks')
    await expect(d).not.toContainText('Afternoon')
  }
  await expect(d).toContainText('Countdowns 1')
  await expect(d).toContainText('Skipped 1')
  await expect(d).toContainText('Unconfirmed edits')
  await expect(d).not.toContainText('Pending task draft')
  await expect(d).toContainText('Practice piano')
  await expect(row).toHaveCount(0)
  await button(d, 'Back').click()
  await button(d.locator('footer'), 'Close').click()
  await save(p)
  await p.reload()
  await expect(row).toHaveCount(0)
  await load()
  await button(d, 'Import new records').click()
  await expect(row).toHaveCount(1)
  await expect(row).toHaveAccessibleName('Practice piano · 10:00–10:45')
  await expect(row.locator('.event-time')).toHaveText('10:00 → 10:45')
  await button(p.locator('.toolbar'), 'Undo').click()
  await expect(row).toHaveCount(0)
  await button(p.locator('.toolbar'), 'Redo').click()
  await expect(row).toHaveCount(1)
  await save(p)
  await p.reload()
  await expect(row).toHaveCount(1)
  await load()
  if (TIME_BLOCKS_ENABLED) await expect(d).toContainText('New entries 0 · Lists 0 · Blocks 0')
  else {
    await expect(d).toContainText('New entries 0 · Lists 0')
    await expect(d).not.toContainText('Blocks')
    const frames = await p.evaluate(async (storage) => {
      const { load, native } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      return (await load(false)).data.blocks
    }, '/src/storage.ts')
    expect(frames).toEqual([])
  }
  await expect(button(d, 'Import new records')).toBeDisabled()
  await p.keyboard.press('Escape')
  await open(p)
  await expect(savedTask).toHaveCount(1)
  await expect(panel(p).locator('.row-body').filter({ hasText: 'Piano notes' })).toHaveCount(1)
})

test('Drag Arrange tasks to a timed slot and the all-day row, clear a date and undo in one step', async ({
  page: p,
}) => {
  await open(p)
  await capture(p, 'Quartet rehearsal')
  await capture(p, 'Buy strings')
  const rows = panel(p).locator('.task-line')
  const first = rows.filter({ hasText: 'Quartet rehearsal' })
  const second = rows.filter({ hasText: 'Buy strings' })
  const lane = p.locator('.day-cell[data-day="2030-04-16"]')
  const top = p.locator('.all-cell[data-day="2030-04-17"]')
  const box = (await lane.boundingBox())!
  await first.dragTo(lane, { targetPosition: { x: box.width / 2, y: (box.height * 11) / 24 } })
  await expect(first).toHaveCount(0)
  const appointment = lane.locator('.event-body').filter({ hasText: 'Quartet rehearsal' })
  await expect(appointment).toHaveAccessibleName('Quartet rehearsal · 11:00–12:00')
  await expect(appointment.locator('.event-time')).toHaveText('11:00 → 12:00')
  await second.dragTo(top)
  await expect(top.locator('.all-item')).toHaveText('Buy strings')
  await expect(rows).toHaveCount(0)
  await appointment.click({ button: 'right' })
  await menu(p, 'Date and time').click()
  await button(dialog(p), 'Clear date').click()
  await apply(p)
  await expect(first).toHaveCount(1)
  await expect(appointment).toHaveCount(0)
  await button(p.locator('.toolbar'), 'Undo').click()
  await expect(appointment).toHaveAccessibleName('Quartet rehearsal · 11:00–12:00')
  await expect(appointment.locator('.event-time')).toHaveText('11:00 → 12:00')
  await expect(rows).toHaveCount(0)
  await expect(top.locator('.all-item')).toHaveText('Buy strings')
})

if (!TIME_BLOCKS_ENABLED) {
  test('a legacy frame alone cannot add an empty list or an invisible record', async ({ page: p }) => {
    const d = dialog(p)
    await openSources(p)
    await d.locator('input[type=file]').setInputFiles({
      name: 'frames.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify([
          {
            id: 'memory',
            label: 'Old meeting room',
            pid: 'unknown-workspace',
            date: '2030-04-15',
            start: 570,
            end: 650,
          },
        ]),
      ),
    })
    await expect(d).toContainText('New entries 0 · Lists 0')
    await expect(d).not.toContainText('Blocks')
    await expect(d).not.toContainText('Old meeting room')
    await expect(button(d, 'Import new records')).toBeDisabled()
    await button(d, 'Back').click()
    await button(d.locator('footer'), 'Close').click()
    await p.reload()
    await expect(p.locator('.welcome')).toBeVisible()
    await openSidebar(p)
    await expect(p.locator('.sidebar')).not.toContainText('Imported list')
  })
}
