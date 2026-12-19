import { test, expect, type Locator, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { Snapshot, Task } from '../src/model'

const button = (where: Page | Locator, name: string) => where.getByRole('button', { name, exact: true })
const field = (where: Page | Locator, name: string) => where.getByLabel(name, { exact: true })
const sidebar = (p: Page) => p.locator('.sidebar')
const dialog = (p: Page) => p.getByRole('dialog').last()
const column = (p: Page, title: string) => p.getByRole('region', { name: title, exact: true })
const heading = (p: Page, title: string) => column(p, title).locator('.column-heading')
const card = (p: Page, id: string) => p.locator('.list-card[data-id="' + id + '"]')

async function ready(p: Page) {
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await expect(p.getByRole('alert')).toHaveCount(0)
}
async function snapshot(p: Page) {
  await button(sidebar(p), 'Connect a source').click()
  const file = p.waitForEvent('download')
  await button(dialog(p), 'Full backup (.json)').click()
  return JSON.parse(await readFile(await (await file).path(), 'utf8')) as {
    version: number
    data: Snapshot
  }
}

test.beforeEach(async ({ page: p }) => {
  await p.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await p.goto('/')
  const file = await snapshot(p)
  const { data } = file
  Object.assign(data.settings[0], {
    area: 'lists',
    selectedList: 'work',
    savedTags: ['Empty tag'],
    savedFolders: ['Empty folder'],
  })
  Object.assign(
    data.lists.find((l) => l.id === 'work')!,
    {
      folder: 'Workshop',
      sections: [
        { id: 'a', title: 'Draft' },
        { id: 'b', title: 'Review' },
      ],
      view: { mode: 'board' },
    },
  )
  function task(id: string, title: string, fields: Partial<Task> = {}) {
    data.tasks.push({
      id,
      title,
      list: 'work',
      notes: '',
      section: 'a',
      date: null,
      start: null,
      duration: 30,
      kind: 'task',
      layer: 1,
      done: false,
      priority: 0,
      tags: [],
      checks: [],
      reminder: false,
      rule: '',
      skip: {},
      created: 10000 + data.tasks.length,
      ...fields,
    })
  }
  task('root', 'Parent')
  task('child', 'Child', { parent: 'root', tags: ['Café'] })
  task('leaf', 'Leaf', { parent: 'child' })
  task('series', 'Practice', {
    date: '2030-04-15',
    start: 600,
    rule: 'FREQ=DAILY',
    skip: { '2030-04-16': null, '2030-04-17': { start: 750 } },
  })
  task('before', 'First', { section: 'b' })
  task('after', 'Second', { section: 'b' })
  await dialog(p)
    .locator('input[type=file]')
    .setInputFiles({
      name: 'Sample.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(file)),
    })
  await button(dialog(p), 'Replace and restore').click()
  await ready(p)
  await expect(column(p, 'Draft').locator('.card-line')).toHaveText([
    'Parent',
    'Child',
    'Leaf',
    'Practice',
  ])
})

test('card moves keep parent links, detached sections and nested drops after reload', async ({
  page: p,
}) => {
  await card(p, 'child').dragTo(heading(p, 'Review'))
  await ready(p)
  await expect(card(p, 'child')).toHaveAttribute('data-depth', '0')
  await expect(column(p, 'Review').locator('.card-line')).toHaveText([
    'First',
    'Second',
    'Child',
    'Leaf',
  ])
  await expect(card(p, 'leaf')).toHaveAttribute('data-depth', '1')
  await p.reload()
  await card(p, 'child').dragTo(heading(p, 'Draft'))
  await ready(p)
  await expect(card(p, 'child')).toHaveAttribute('data-depth', '1')
  await expect(card(p, 'leaf')).toHaveAttribute('data-depth', '2')
  await card(p, 'root').dragTo(heading(p, 'Review'))
  await expect(column(p, 'Review').locator('.card-line')).toHaveText([
    'First',
    'Second',
    'Parent',
    'Child',
    'Leaf',
  ])
  await button(p.locator('.ws-toolbar'), 'Undo').click()
  await expect(column(p, 'Draft').locator('.card-line')).toHaveText([
    'Parent',
    'Child',
    'Leaf',
    'Practice',
  ])
})

test('recurring moves ask once, allow cancel and undo, and never shift time', async ({ page: p }) => {
  const move = () => card(p, 'series').dragTo(card(p, 'after'), { targetPosition: { x: 52, y: 5 } })
  const confirm = () => button(dialog(p), 'Move entire series').click()
  await move()
  await expect(button(dialog(p), 'Cancel')).toBeFocused()
  await p.keyboard.press('Escape')
  await ready(p)
  await expect(column(p, 'Draft').locator('[data-id=series]')).toHaveCount(1)
  await move()
  await confirm()
  await ready(p)
  await expect(column(p, 'Review').locator('.card-line')).toHaveText(['First', 'Practice', 'Second'])
  await card(p, 'series').dragTo(card(p, 'before'), { targetPosition: { x: 52, y: 5 } })
  await confirm()
  await ready(p)
  await expect(column(p, 'Review').locator('.card-line')).toHaveText(['Practice', 'First', 'Second'])
  await button(p.locator('.ws-toolbar'), 'Undo').click()
  await expect(column(p, 'Review').locator('.card-line')).toHaveText(['First', 'Practice', 'Second'])
  await ready(p)
  await p.reload()
  await expect(column(p, 'Review').locator('.card-line')).toHaveText(['First', 'Practice', 'Second'])
  const backup = await snapshot(p)
  expect(backup.data.tasks.find((t) => t.id === 'series')).toMatchObject({
    section: 'b',
    date: '2030-04-15',
    start: 600,
    duration: 30,
    rule: 'FREQ=DAILY',
    skip: { '2030-04-16': null, '2030-04-17': { start: 750 } },
  })
})

test('a mixed selection moves ordinary and recurring cards in a single undo step', async ({
  page: p,
}) => {
  await button(p, 'Select').click()
  await field(p, 'Select Parent').check()
  await field(p, 'Select Practice').check()
  await card(p, 'root').dragTo(heading(p, 'Review'))
  await button(dialog(p), 'Move entire series').click()
  await ready(p)
  await expect(column(p, 'Review').locator('.card-line')).toHaveText([
    'First',
    'Second',
    'Parent',
    'Child',
    'Leaf',
    'Practice',
  ])
  await button(p.locator('.ws-toolbar'), 'Undo').click()
  await expect(column(p, 'Draft').locator('.card-line')).toHaveText([
    'Parent',
    'Child',
    'Leaf',
    'Practice',
  ])
})

test('a pending series move cannot overwrite changes from a second window', async ({ page: p }) => {
  const popup = p.waitForEvent('popup')
  await button(card(p, 'before'), 'First').dblclick()
  const other = await popup
  await field(dialog(other), 'Title').fill('Fresh record')
  await card(p, 'series').dragTo(heading(p, 'Review'))
  await expect(button(dialog(p), 'Move entire series')).toBeEnabled()
  await button(dialog(other), 'Save').click()
  await expect(button(dialog(p), 'Move entire series')).toBeDisabled()
  await expect(dialog(p).getByRole('alert')).toContainText('Tasks or lists have changed')
  await button(dialog(p), 'Cancel').click()
  await expect(column(p, 'Review').locator('.card-line')).toHaveText(['Fresh record', 'Second'])
  if (!other.isClosed()) await other.close()
})

test('empty tags and folders open by name from search and keep their destination', async ({
  page: p,
}) => {
  for (const [needle, heading] of [
    ['Empty folder', 'Empty folder'],
    ['#Empty tag', '#Empty tag'],
  ]) {
    await button(p, 'Search').click()
    await field(dialog(p), 'Search tasks').fill(needle)
    await dialog(p).getByRole('option').first().click()
    await expect(p.locator('.list-workspace h1')).toHaveText(heading)
    await expect(p.locator('.list-card')).toHaveCount(0)
  }
  await field(p, 'Quick add').fill('A new entry')
  await field(p, 'Quick add').press('Enter')
  await ready(p)
  await expect(p.locator('.card-line')).toHaveText(['A new entry'])
  await expect(button(sidebar(p), '#Empty tag').locator('.list-count')).toHaveText('1')
})

test('section context menu inserts on either side using pointer and keyboard', async ({ page: p }) => {
  async function insert(side: string, name: string) {
    await button(dialog(p), 'Add section to the ' + side).click()
    await expect(field(dialog(p), 'Section name')).toBeFocused()
    await field(dialog(p), 'Section name').fill(name)
    await button(dialog(p), 'Save').click()
    await ready(p)
  }
  await heading(p, 'Draft').click({ button: 'right' })
  await insert('left', 'Start')
  await button(p, 'Edit section Draft').press('Shift+F10')
  await insert('right', 'Verify')
  await expect(p.locator('.column-heading strong')).toHaveText(['Start', 'Draft', 'Verify', 'Review'])
})

test('smart, folder and tag views count all active entries and persist their own settings', async ({
  page: p,
}) => {
  const side = sidebar(p)
  for (const [name, n] of Object.entries({
    'All tasks': 6,
    Today: 1,
    Tomorrow: 0,
    'Next 7 days': 6,
    Unscheduled: 5,
    Workshop: 6,
    '#Café': 1,
    'Empty folder': 0,
    '#Empty tag': 0,
  })) {
    await expect(button(side, name).locator('.list-count')).toHaveText(String(n))
  }
  await button(side, '#Café').click()
  await expect(p.locator('.list-workspace h1')).toHaveText('#Café')
  await expect(p.locator('.card-line')).toHaveText(['Child'])
  await field(p, 'Quick add').fill('Tagged')
  await field(p, 'Quick add').press('Enter')
  await ready(p)
  await expect(button(side, '#Café').locator('.list-count')).toHaveText('2')
  await button(p, 'Board').click()
  await button(side, 'All tasks').click()
  await expect(button(p, 'List')).toHaveAttribute('aria-pressed', 'true')
  await field(p, 'Filter tasks').fill('#Cafe\u0301')
  await expect(p.locator('.list-card')).toHaveCount(2)
  await button(side, '#Café').click()
  await ready(p)
  await p.reload()
  await expect(button(p, 'Board')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(side, '#Café')).toHaveAttribute('aria-current', 'page')
  await expect(p.locator('.list-card')).toHaveCount(2)
  await button(side, 'Empty folder').click()
  await expect(p.locator('.list-workspace h1')).toHaveText('Empty folder')
  await expect(field(p, 'Quick add')).toHaveCount(0)
  await button(p, 'Create a list in this folder').click()
  await expect(field(dialog(p), 'Folder')).toHaveValue('Empty folder')
  await field(dialog(p), 'Name').fill('New project')
  await button(dialog(p), 'Save').click()
  await ready(p)
  await expect(p.locator('.list-workspace h1')).toHaveText('New project')
})

test('sidebar resizing clamps, cancels and persists with desktop keyboard or mouse', async ({
  page: p,
}) => {
  const side = sidebar(p)
  const grip = p.getByRole('separator', { name: 'Sidebar width' })
  await grip.press('Home')
  await expect(side).toHaveCSS('width', '176px')
  expect(
    await side.locator('.side-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1)
  await grip.press('End')
  await expect(grip).toHaveAttribute('aria-valuenow', '360')
  await grip.press('ArrowLeft')
  await expect(side).toHaveCSS('width', '350px')
  const box = (await grip.boundingBox())!
  const x = box.x + box.width / 2
  await p.mouse.move(x, 100)
  await p.mouse.down()
  await p.mouse.move(x - 100, 100, { steps: 5 })
  await expect(side).toHaveCSS('width', '250px')
  await p.keyboard.press('Escape')
  await p.mouse.up()
  await expect(side).toHaveCSS('width', '350px')
  await p.mouse.move(x, 100)
  await p.mouse.down()
  await p.mouse.move(x - 70, 100, { steps: 5 })
  await p.mouse.up()
  await ready(p)
  await expect(side).toHaveCSS('width', '280px')
  await p.reload()
  await expect(side).toHaveCSS('width', '280px')
  await grip.dblclick()
  // Automatic width leaves space for the schedule in Lists. The calendar
  // has its own wider default for the mini month and calendar projections.
  await expect(side).toHaveCSS('width', '216px')
  await expect(grip).toHaveAttribute('aria-valuenow', '216')
  await button(side, 'Calendar').click()
  await expect(side).toHaveCSS('width', '328px')
  await p.setViewportSize({ width: 830, height: 760 })
  await button(p, 'Toggle sidebar').click()
  await expect(side).toHaveCSS('width', '260px')
  await expect(grip).toBeHidden()
})
