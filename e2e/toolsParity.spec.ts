import { test, expect, type Page, type Locator } from '@playwright/test'
import { choose, inspectChoices } from './choose'
const button = (area: Page | Locator, name: string) => area.getByRole('button', { name, exact: true })
const field = (area: Page | Locator, name: string) => area.getByLabel(name, { exact: true })
const dialog = (p: Page) => p.getByRole('dialog').last()
const menu = (p: Page, name: string) => p.getByRole('menuitem', { name, exact: true })
const title = 'Morning rehearsal'
const cards = (p: Page) => p.locator('.event-body').filter({ hasText: title })
const toolbar = (p: Page) => p.locator('.toolbar')
const apply = (p: Page) => button(dialog(p), 'Apply')
const scope = (p: Page) => field(dialog(p), 'Scope for ' + title)
async function saved(p: Page) {
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await expect(p.getByRole('alert')).toHaveCount(0)
}
async function series(p: Page) {
  await button(p, 'Create').click()
  const d = dialog(p)
  await field(d, 'Title').fill(title)
  await button(d, 'Set time').click()
  await field(d, 'Start').fill('10:00')
  await field(d, 'End').fill('10:45')
  await choose(field(d, 'Repeat'), { label: 'Daily' })
  await field(d, 'Repeat until').fill('2030-04-18')
  await button(d, 'Create').click()
  await saved(p)
  await expect(cards(p)).toHaveCount(4)
}
const sample = {
  schema: 1,
  id: 'old-template',
  name: 'Set up studio',
  content: {
    kind: 'TASK',
    title: 'Tune strings',
    body: 'Tune each string. https://example.test/never-keep',
    priority: 5,
    tags: ['studio'],
    items: ['Check', 'Tune'],
    token: 'never-keep',
  },
}
const note = {
  ...sample,
  id: 'old-note',
  name: 'First notes',
  content: { ...sample.content, kind: 'NOTE', priority: 0, items: [] },
}
async function preview(p: Page, ...items: unknown[]) {
  await button(p, 'Connect a source').click()
  await dialog(p)
    .locator('input[type=file]')
    .setInputFiles(
      items.map((item, i) => ({
        name: 'synthetic-' + i + '.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(item)),
      })),
    )
}
async function importRecords(p: Page) {
  await button(dialog(p), 'Import new records').click()
  await saved(p)
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})

test('chooses a single duplicate from the context menu and a whole series once from two dates', async ({
  page: p,
}) => {
  await series(p)
  await cards(p).nth(1).click({ button: 'right' })
  await menu(p, 'Duplicate').click()
  await expect(scope(p)).toHaveAttribute('value', 'one')
  await inspectChoices(scope(p), async (popup) => {
    await expect(popup.getByRole('option')).toHaveCount(2)
    await expect(popup.getByRole('option', { selected: true })).toHaveAttribute('data-value', 'one')
  })
  await apply(p).click()
  await saved(p)
  await expect(cards(p)).toHaveCount(5)
  await button(toolbar(p), 'Undo').click()
  await expect(cards(p)).toHaveCount(4)
  await cards(p)
    .nth(1)
    .click({ modifiers: ['Meta'] })
  await cards(p)
    .nth(2)
    .click({ modifiers: ['Meta'] })
  await expect(p.locator('.event.picked')).toHaveCount(2)
  await button(p, 'Edit selected').click()
  await button(dialog(p), 'Duplicate').click()
  await choose(scope(p), { label: 'Entire series' })
  await apply(p).click()
  await saved(p)
  await expect(cards(p)).toHaveCount(8)
  await button(toolbar(p), 'Undo').click()
  await expect(cards(p)).toHaveCount(4)
  await button(toolbar(p), 'Redo').click()
  await saved(p)
  await p.reload()
  await expect(cards(p)).toHaveCount(8)
})

test('asks before stopping a whole series, allows cancellation and reopens it after restarting', async ({
  page: p,
}) => {
  await series(p)
  const stop = async () => {
    await cards(p).nth(1).click({ button: 'right' })
    await menu(p, 'More actions').click()
    await button(dialog(p), 'Won’t do').click()
    await choose(scope(p), 'all')
    await expect(apply(p)).toBeDisabled()
  }
  await stop()
  await button(dialog(p), 'Cancel').click()
  await expect(cards(p)).toHaveCount(4)
  await stop()
  await dialog(p)
    .getByRole('checkbox', { name: /Stop all future/ })
    .check()
  await apply(p).click()
  await saved(p)
  await p.reload()
  await expect(cards(p)).toHaveCount(0)
  await button(p, 'Search').click()
  await button(dialog(p), 'Won’t do').click()
  const stopped = button(p.locator('.list-scroll'), title)
  await expect(stopped).toHaveCount(1)
  await stopped.click({ button: 'right' })
  await menu(p, 'Reopen').click()
  await saved(p)
  await button(p.locator('.sidebar'), 'Calendar').click()
  await expect(cards(p)).toHaveCount(4)
})

test('previews sanitized individual and grouped templates, cancels cleanly, deduplicates and applies after restart', async ({
  page: p,
}) => {
  const d = dialog(p)
  await preview(p, sample)
  const entries = d.getByRole('group', { name: 'New templates' })
  await expect(entries).toContainText('Set up studio')
  await expect(entries).toContainText('Tune strings')
  await expect(entries).toContainText('High')
  await expect(entries).toContainText('Check')
  await expect(entries).toContainText('#studio')
  await expect(entries).not.toContainText('never-keep')
  await button(d, 'Back').click()
  await button(d.locator('footer'), 'Close').click()
  await preview(p, sample, note, sample)
  await expect(entries).toContainText('New templates · 2')
  await expect(d).toContainText('Already imported 1')
  await importRecords(p)
  await button(toolbar(p), 'Undo').click()
  await preview(p, sample)
  await expect(entries).toContainText('New templates · 1')
  await p.keyboard.press('Escape')
  await button(toolbar(p), 'Redo').click()
  await saved(p)
  await p.reload()
  await preview(p, note, sample)
  await expect(d).toContainText('Already imported 2')
  await expect(button(d, 'Import new records')).toBeDisabled()
  await p.keyboard.press('Escape')
  await button(p, 'Create').click()
  await choose(field(d, 'List'), 'study')
  await button(d, 'Templates').click()
  await button(d, 'Set up studio').click()
  await button(d, 'Use template').click()
  await expect(field(d, 'Title')).toHaveValue('Tune strings')
  await expect(field(d, 'List')).toHaveAttribute('value', 'study')
  await expect(field(d, 'Checklist item').first()).toHaveValue('Check')
  await expect(field(d, 'Tags')).toHaveValue('studio')
  await button(d, 'Cancel').click()
  await preview(p, note, { schema: 3 })
  await expect(d).toContainText('Choose only Obsidian template files')
  await expect(button(d, 'Import new records')).toHaveCount(0)
})

test('preserves legacy point times across a restart and toggles an explicit end in the bulk editor', async ({
  page: p,
}) => {
  const at = '2030-04-15T10:00:00+03:00'
  await preview(p, {
    calendarSchema: 1,
    week: { projects: { p: 'Practice' }, days: [] },
    tasks: {
      a: { pid: 'p', title: 'Tune strings', start: at, end: at },
      b: { pid: 'p', title: 'Tune violins', start: '2030-04-15T11:00:00+03:00' },
    },
  })
  await importRecords(p)
  const d = dialog(p)
  const events = p.locator('.event-body').filter({ hasText: 'Tune' })
  async function edit() {
    await expect(events).toHaveCount(2)
    await events.first().click({ modifiers: ['Meta'] })
    await events.last().click({ modifiers: ['Meta'] })
    await button(p, 'Edit selected').click()
    await button(d, 'Change date').click()
    await button(d, 'Duration').click()
  }
  await p.reload()
  await edit()
  await expect(field(d, 'End time')).toHaveCount(0)
  await button(d, 'Add end time').click()
  await field(d, 'End time').fill('11:30')
  await apply(p).click()
  await saved(p)
  await expect(events.first()).toHaveAccessibleName('Tune strings · 10:00–11:30')
  await expect(events.first().locator('.event-time')).toHaveText('10:00 → 11:30')
  await edit()
  await button(d, 'No end time').click()
  await apply(p).click()
  await saved(p)
  await p.reload()
  await edit()
  await expect(button(d, 'Add end time')).toBeVisible()
  await expect(field(d, 'End time')).toHaveCount(0)
})

test('imports empty directory names and makes an unused tag available in search, bulk edit and Arrange', async ({
  page: p,
}) => {
  const file = {
    calendarSchema: 1,
    week: { projects: {}, days: [] },
    tasks: {},
    calendarPickers: { tags: { unused: {} }, folders: { f: 'Empty studio' } },
  }
  await preview(p, file)
  const d = dialog(p)
  await expect(d).toContainText('Empty folders · 1')
  await expect(d).toContainText('Saved tags · 1')
  await importRecords(p)
  await p.reload()
  await button(p, 'Search').click()
  await field(d, 'Search tasks').fill('Empty studio')
  await expect(d.getByRole('group', { name: 'Lists' }).getByRole('option')).toContainText('Empty studio')
  await field(d, 'Search tasks').fill('unused')
  await expect(d.getByRole('group', { name: 'Tags' }).getByRole('option')).toContainText('#unused')
  await p.keyboard.press('Escape')
  await button(p, 'Toggle tasks').click()
  const drawer = p.locator('.tools-arrange')
  await field(drawer, 'Quick add').fill('Write notes')
  await button(drawer, 'Add task').click()
  await button(drawer, 'Tag').click()
  await choose(field(drawer, 'Choose tag'), { label: '#unused' })
  await expect(drawer.locator('.row-body')).toHaveCount(0)
  await choose(field(drawer, 'Choose tag'), { label: 'No tag' })
  await drawer.locator('.row-body').click({ button: 'right' })
  await menu(p, 'More actions').click()
  await button(d, 'Tags').click()
  await d.getByRole('button', { name: /unused/ }).click()
  await apply(p).click()
  await saved(p)
  await choose(field(drawer, 'Choose tag'), { label: '#unused' })
  await expect(drawer.locator('.row-body')).toContainText('Write notes')
  await preview(p, file)
  await expect(button(d, 'Import new records')).toBeDisabled()
})
