import { openSidebar } from './choose'
import { readFile } from 'node:fs/promises'
import { expect, test, type Page, type Locator } from '@playwright/test'
import { TIME_BLOCKS_ENABLED } from '../src/features'
const button = (area: Page | Locator, name: string) => area.getByRole('button', { name, exact: true })
const sidebar = (p: Page) => p.locator('.sidebar')
const dialog = (p: Page) => p.getByRole('dialog')
const changes = (p: Page) => dialog(p).getByRole('group', { name: 'List updates' })
const temporary = 'Imported list 1'
const full = {
  calendarSchema: 1,
  week: { projects: { studio: 'Workshop' }, days: [] },
  calendarPickers: { sections: { studio: { first: 'Practice', second: 'Performances' } } },
  tasks: {},
}
const history = {
  schema: 2,
  periods: {
    week: [
      {
        id: 'early',
        projectId: 'studio',
        title: 'Read the score',
        completedTime: '2030-04-15T07:00:00Z',
      },
    ],
  },
}
async function saved(p: Page) {
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await expect(p.getByRole('alert')).toHaveCount(0)
}
async function preview(p: Page, data: typeof history | typeof full | Buffer) {
  await button(p, 'Connect a source').click()
  await dialog(p)
    .locator('input[type=file]')
    .setInputFiles({
      name: 'synthetic.json',
      mimeType: 'application/json',
      buffer: Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data)),
    })
  await expect(dialog(p)).toContainText(
    Buffer.isBuffer(data) ? 'Restore backup' : 'Import from Obsidian',
  )
}
async function apply(p: Page, action = 'Import new records') {
  await button(dialog(p), action).click()
  await expect(dialog(p)).toHaveCount(0)
  await saved(p)
}
async function backup(p: Page) {
  await button(p, 'Connect a source').click()
  const download = p.waitForEvent('download')
  await button(dialog(p), 'Full backup (.json)').click()
  const bytes = await readFile(await (await download).path())
  await p.keyboard.press('Escape')
  return bytes
}
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await openSidebar(page)
})
test('previews a list-only update, allows cancellation, undo and restore, and stops after the first full import', async ({
  page: p,
}) => {
  const prior = button(sidebar(p), temporary)
  const updated = button(sidebar(p), 'Workshop')
  await preview(p, history)
  await apply(p)
  await expect(prior).toBeVisible()
  const before = await backup(p)
  expect(JSON.parse(before.toString()).data.lists.at(-1)).toMatchObject({
    title: temporary,
    provisionalTitle: temporary,
  })
  await preview(p, full)
  await expect(dialog(p)).toContainText(
    TIME_BLOCKS_ENABLED ? 'New entries 0 · Lists 0 · Blocks 0' : 'New entries 0 · Lists 0',
  )
  if (!TIME_BLOCKS_ENABLED) await expect(dialog(p)).not.toContainText('Blocks')
  await expect(dialog(p)).toContainText('Lists to update · 1')
  await expect(dialog(p)).toContainText('Your local edits')
  await expect(changes(p)).toContainText(temporary + ' → Workshop')
  await expect(changes(p)).toContainText('New sections (2) · Practice, Performances')
  await button(dialog(p), 'Back').click()
  await button(dialog(p).locator('footer'), 'Close').click()
  await expect(prior).toBeVisible()
  await expect(updated).toHaveCount(0)
  await preview(p, full)
  await apply(p, 'Apply import')
  await expect(updated).toBeVisible()
  await button(p.locator('.ws-toolbar'), 'Undo').click()
  await expect(prior).toBeVisible()
  await button(p.locator('.ws-toolbar'), 'Redo').click()
  await expect(updated).toBeVisible()
  await saved(p)
  await preview(p, before)
  await apply(p, 'Replace and restore')
  await expect(prior).toBeVisible()
  await preview(p, full)
  await apply(p, 'Apply import')
  await p.reload()
  await expect(updated).toBeVisible()
  await preview(p, full)
  await expect(changes(p)).toHaveCount(0)
  await expect(button(dialog(p), 'Import new records')).toBeDisabled()
  await p.keyboard.press('Escape')
  const after = JSON.parse((await backup(p)).toString()).data
  expect(after.tasks).toHaveLength(1)
  expect(after.lists.at(-1)).not.toHaveProperty('provisionalTitle')
  expect(after.lists.at(-1)).toMatchObject({
    title: 'Workshop',
    sections: [{ title: 'Practice' }, { title: 'Performances' }],
  })
})

test('keeps the name and section entered locally, adding only missing sections', async ({ page: p }) => {
  await preview(p, history)
  await apply(p)
  await button(sidebar(p), temporary).hover()
  await button(sidebar(p), 'Edit ' + temporary).click()
  await dialog(p).getByLabel('Name', { exact: true }).fill('My music')
  await button(dialog(p), 'Save').click()
  await button(sidebar(p), 'My music').click()
  await button(p, 'Board').click()
  await button(p, 'Add section').click()
  await dialog(p).getByLabel('Section name', { exact: true }).fill('Locally added')
  await button(dialog(p), 'Save').click()
  await saved(p)
  await preview(p, full)
  await expect(changes(p)).toContainText('My music')
  await expect(changes(p)).toContainText('Name kept')
  await expect(changes(p)).not.toContainText('Workshop')
  await expect(changes(p)).toContainText('Practice, Performances')
  await apply(p, 'Apply import')
  await p.reload()
  await expect(button(sidebar(p), 'My music')).toBeVisible()
  await expect(p.locator('.column-heading strong')).toHaveText([
    'Locally added',
    'Tasks',
    'Practice',
    'Performances',
  ])
})

test('loading a full snapshot before history never proposes a rename or duplicates the list', async ({
  page: p,
}) => {
  await preview(p, full)
  await apply(p)
  await preview(p, history)
  await expect(changes(p)).toHaveCount(0)
  await expect(dialog(p)).toContainText('New entries 1 · Lists 0')
  await apply(p)
  await p.reload()
  await expect(button(sidebar(p), 'Workshop')).toHaveCount(1)
  await expect(button(sidebar(p), temporary)).toHaveCount(0)
  await preview(p, history)
  await expect(dialog(p)).toContainText('Already imported 1')
  await expect(button(dialog(p), 'Import new records')).toBeDisabled()
})
