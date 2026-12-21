import { test, expect, type Page, type Locator } from '@playwright/test'
import type { Occurrence } from '../src/model'
import { openSidebar, openSources, arrangeTasks, choose, linkedCalendar } from './choose'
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
  await p.keyboard.press('n')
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
  await openSources(p)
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

async function occurrences(p: Page): Promise<Occurrence[]> {
  await saved(p)
  return p.evaluate(
    async ([storage, model]) => {
      const { native, load } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      const { expand } = await import(model)
      return expand((await load(false)).data.tasks, '2030-04-15', '2030-04-30')
    },
    ['/src/storage.ts', '/src/model.ts'],
  )
}

test('Wednesday priority uses one scope choice, with cancel, undo and redo for a daily series', async ({
  page: p,
}) => {
  await series(p)
  const d = dialog(p)
  const priorities = async () => (await occurrences(p)).map((o) => o.priority)
  const open = async () => {
    await cards(p).nth(2).click({ button: 'right' })
    await p.getByRole('menuitemradio', { name: 'High', exact: true }).click()
    await expect(d).toHaveAccessibleName('Priority · High')
    await expect(d).toContainText('17 Apr 2030')
    await expect(button(d, 'Only this occurrence')).toBeFocused()
    await expect(d.getByRole('combobox')).toHaveCount(0)
    await expect(apply(p)).toHaveCount(0)
  }
  await open()
  await button(d, 'Cancel').click()
  expect(await priorities()).toEqual([0, 0, 0, 0])
  // Cancel must not consume an entry in the history.
  await button(toolbar(p), 'Undo').click()
  expect(await priorities()).toEqual([])
  await button(toolbar(p), 'Redo').click()
  for (const [label, expected] of [
    ['Only this occurrence', [0, 0, 3, 0]],
    ['This and following', [0, 0, 3, 3]],
    ['Entire series', [3, 3, 3, 3]],
  ] as const) {
    await open()
    await button(d, label).press('Enter')
    expect(await priorities()).toEqual(expected)
    await button(toolbar(p), 'Undo').click()
    expect(await priorities()).toEqual([0, 0, 0, 0])
  }
  await button(toolbar(p), 'Redo').click()
  await saved(p)
  await p.reload()
  await expect(cards(p)).toHaveCount(4)
  expect(await priorities()).toEqual([3, 3, 3, 3])
})

test('the first open occurrence shows its actual date and keeps completed history', async ({
  page: p,
}) => {
  await series(p)
  await p.locator('.event .tick').first().click()
  await expect(p.locator('.event.completed')).toHaveCount(1)
  const tuesday = cards(p).nth(1)
  const d = dialog(p)
  const open = async () => {
    await tuesday.focus()
    await tuesday.dispatchEvent('contextmenu', { clientX: 440, clientY: 240 })
    await p.getByRole('menuitemradio', { name: 'Medium', exact: true }).press('Enter')
    await expect(d).toContainText('16 Apr 2030')
    await expect(button(d, 'This and following')).toHaveCount(0)
  }
  await open()
  await p.keyboard.press('Escape')
  await expect(tuesday).toBeFocused()
  await open()
  await button(d, 'Entire series').click()
  const rows = await occurrences(p)
  expect(rows.map((o) => o.priority)).toEqual([0, 2, 2, 2])
  expect(rows.map((o) => o.done)).toEqual([true, false, false, false])
})

test('quick list, tag and date changes keep the chosen action when selecting a scope', async ({
  page: p,
}) => {
  await series(p)
  const d = dialog(p)
  const wednesday = () => cards(p).nth(2).click({ button: 'right' })
  await wednesday()
  await menu(p, 'Move to list').click()
  await menu(p, 'Work').click()
  await expect(d).toContainText('Work')
  await button(d, 'This and following').click()
  expect((await occurrences(p)).map((o) => o.list)).toEqual(['inbox', 'inbox', 'work', 'work'])
  await button(toolbar(p), 'Undo').click()
  await wednesday()
  await menu(p, 'Tags').click()
  const tag = field(p, 'Find or add a tag')
  await tag.fill('practice')
  await tag.press('Enter')
  await menu(p, 'Apply tags').click()
  await expect(d).toContainText('#practice')
  await button(d, 'Entire series').click()
  expect((await occurrences(p)).map((o) => o.tags)).toEqual(Array(4).fill(['practice']))
  await wednesday()
  await menu(p, 'In 7 days').click()
  await expect(d).toContainText('17 Apr 2030')
  await button(d, 'Only this occurrence').click()
  expect((await occurrences(p)).map((o) => o.date)).toEqual([
    '2030-04-15',
    '2030-04-16',
    '2030-04-18',
    '2030-04-22',
  ])
  await button(toolbar(p), 'Undo').click()
  expect((await occurrences(p)).map((o) => o.date)).toEqual([
    '2030-04-15',
    '2030-04-16',
    '2030-04-17',
    '2030-04-18',
  ])
})

test('a pending quick move cannot use a list removed in another window', async ({ page: p }) => {
  await series(p)
  const other = await linkedCalendar(p)
  const d = dialog(p)
  await cards(p).nth(2).click({ button: 'right' })
  await menu(p, 'Move to list').click()
  await menu(p, 'Work').click()
  await expect(button(d, 'Entire series')).toBeEnabled()
  await openSidebar(other)
  await button(other.locator('.task-sidebar'), 'Work').click({ button: 'right' })
  const remove = button(dialog(other), 'Delete list')
  await remove.click()
  await remove.click()
  await expect(d.getByRole('alert')).toContainText('unavailable')
  await expect(button(d, 'Entire series')).toHaveCount(0)
  await button(d, 'Cancel').click()
  expect((await occurrences(p)).map((o) => o.list)).toEqual(Array(4).fill('inbox'))
})

test('chooses a single duplicate from the context menu and a whole series once from two dates', async ({
  page: p,
}) => {
  await series(p)
  await cards(p).nth(1).click({ button: 'right' })
  await menu(p, 'Duplicate').click()
  await expect(button(dialog(p), 'This and following')).toHaveCount(0)
  await expect(button(dialog(p), 'Entire series')).toBeVisible()
  await button(dialog(p), 'Only this occurrence').click()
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
  await button(p, 'Search everywhere').click()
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
  await p.keyboard.press('n')
  await choose(field(d, 'List'), 'study')
  await button(d, 'More actions').click()
  await d.getByRole('menuitem', { name: 'Templates', exact: true }).click()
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
  await button(p, 'Search everywhere').click()
  await field(d, 'Search tasks').fill('Empty studio')
  await expect(d.getByRole('group', { name: 'Lists' }).getByRole('option')).toContainText('Empty studio')
  await field(d, 'Search tasks').fill('unused')
  await expect(d.getByRole('group', { name: 'Tags' }).getByRole('option')).toContainText('#unused')
  await p.keyboard.press('Escape')
  await arrangeTasks(p)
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
  await expect(p.locator('.task-sidebar')).toHaveCount(0)
  await preview(p, file)
  await expect(button(d, 'Import new records')).toBeDisabled()
})

test('postponing two series uses independent scopes and one undo for the entire change', async ({
  page: p,
}) => {
  await p.evaluate(async (dir) => {
    const { native, load, save } = await import(dir + 'storage.ts')
    if (native) throw new Error('Browser fixtures only')
    const { newTask } = await import(dir + 'model.ts')
    const store = await load(false)
    const tasks = ['Rehearsal', 'Review'].map((name, i) => ({
      ...newTask('work', '2030-04-15', 600 + i * 120, name),
      rule: 'FREQ=DAILY;COUNT=5',
    }))
    await save(store, { ...store.data, tasks })
  }, '/src/')
  await p.reload()
  const card = (day: number, name: string) =>
    p.locator(`.day-cell[data-day="2030-04-${day}"] .event-body`).filter({ hasText: name })
  for (const name of ['Rehearsal', 'Review']) await card(17, name).click({ modifiers: ['Meta'] })
  await button(p, 'Edit selected').click()
  const d = dialog(p)
  await button(d, 'Postpone').click()
  await button(d, 'Entire series').click()
  await button(d, 'Selected only').click()
  await button(d, 'Review individual series').click()
  await choose(field(d, 'Scope for Rehearsal'), { label: 'Selected only' })
  await choose(field(d, 'Scope for Review'), { label: 'This and following' })
  await expect(field(d, 'Scope for Rehearsal')).toHaveAttribute('value', 'one')
  await expect(field(d, 'Scope for Review')).toHaveAttribute('value', 'following')
  await apply(p).click()
  async function check(changed: boolean) {
    await expect(p.locator('.event-body')).toHaveCount(10)
    const rows = await occurrences(p)
    expect(rows).toHaveLength(10)
    for (const name of ['Rehearsal', 'Review']) {
      const group = rows.filter((o) => o.title === name)
      const single = name === 'Rehearsal'
      expect(group.map((o) => [o.date, o.start, o.showRepeatIcon])).toEqual(
        [15, 16, 17, 18, 19].map((day) => [
          '2030-04-' + day,
          (single ? 600 : 720) + (changed && (single ? day === 17 : day >= 17) ? 15 : 0),
          !(changed && single && day === 17),
        ]),
      )
      for (const day of [17, 18]) {
        const icon = card(day, name).locator('.lucide-repeat-2')
        await expect(icon).toHaveCount(changed && single && day === 17 ? 0 : 1)
      }
    }
  }
  await check(true)
  await button(toolbar(p), 'Undo').click()
  await check(false)
  await button(toolbar(p), 'Redo').click()
  await check(true)
  await p.reload()
  await check(true)
})

async function bulkSeries(p: Page, count = 2) {
  await p.evaluate(
    async ({ dir, count }) => {
      const { native, load, save } = await import(dir + 'storage.ts')
      if (native) throw new Error('Browser fixtures only')
      const { newTask } = await import(dir + 'model.ts')
      const store = await load(false)
      const tasks = Array.from({ length: count }, (_, i) => ({
        ...newTask('work', '2030-04-15', 480 + i * 45, i < 2 ? 'Driveway' : 'Review ' + i),
        duration: 30,
        rule: 'FREQ=DAILY;COUNT=9',
      }))
      tasks.push(newTask('work', '2030-04-15', 1280, 'One time'))
      await save(store, { ...store.data, tasks })
    },
    { dir: '/src/', count },
  )
  await p.reload()
  const day = (date: number) => p.locator('.day-cell[data-day="2030-04-' + date + '"] .event-body')
  await expect(day(15)).toHaveCount(count + 1)
  return async (date: number, index: number) =>
    day(date)
      .nth(index)
      .click({ modifiers: ['Meta'] })
}

test('deselecting the final series returns to direct deletion without deleting the remaining task', async ({
  page: p,
}) => {
  const select = await bulkSeries(p, 1)
  await select(15, 0)
  await select(15, 1)
  await button(p, 'Edit selected').click()
  const d = dialog(p)
  await button(d, 'Delete selected').click()
  await d.getByRole('button', { name: /Deselect · Driveway/ }).click()
  await expect(button(d, 'Delete selected')).toBeVisible()
  await expect(p.locator('.event-body').filter({ hasText: 'One time' })).toHaveCount(1)
  await button(d, 'Delete selected').click()
  await expect(d).toHaveCount(0)
  expect((await occurrences(p)).map((o) => o.title)).toEqual(Array(9).fill('Driveway'))
})

test('delete 16 whole series in one choice, including offscreen dates, then undo and redo', async ({
  page: p,
}, info) => {
  const select = await bulkSeries(p, 16)
  for (let i = 0; i < 16; i++) await select(15, i)
  await button(p, 'Edit selected').click()
  const d = dialog(p)
  await button(d, 'Delete selected').click()
  await expect(button(d, 'Selected only')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(d, 'This and following')).toHaveCount(0)
  await expect(d.locator('.tools-series label')).toHaveCount(0)
  await button(d, 'Entire series').click()
  await expect(d.locator('.series-impact')).toContainText('Entire series · 16')
  await expect(d.locator('.series-impact')).toContainText('outside this view')
  await expect(button(d, 'Delete')).toBeEnabled()
  await d.screenshot({ path: info.outputPath('all-series.png') })
  await button(d, 'Review individual series').click()
  await expect(d.locator('.tools-series label')).toHaveCount(4)
  await d.getByRole('button', { name: /Show more/ }).click()
  await expect(d.locator('.tools-series label')).toHaveCount(16)
  await button(d, 'Delete').click()
  const rows = await occurrences(p)
  expect(rows.map((o) => o.title)).toEqual(['One time'])
  await button(toolbar(p), 'Undo').click()
  expect(await occurrences(p)).toHaveLength(16 * 9 + 1)
  await button(toolbar(p), 'Redo').click()
  await saved(p)
  await p.reload()
  expect((await occurrences(p)).map((o) => o.title)).toEqual(['One time'])
})

test('individual exceptions keep same-title series distinct, ordinary tasks independent, and scope resets on back', async ({
  page: p,
}, info) => {
  const select = await bulkSeries(p)
  await select(15, 0)
  await select(15, 1)
  await select(15, 2)
  await select(16, 0)
  await button(p, 'Edit selected').click()
  const d = dialog(p)
  await button(d, 'Delete selected').click()
  await button(d, 'Entire series').click()
  await button(d, 'Back').click()
  await button(d, 'Delete selected').click()
  await expect(button(d, 'Selected only')).toHaveAttribute('aria-pressed', 'true')
  await button(d, 'Entire series').click()
  await button(d, 'Review individual series').click()
  await expect(d.locator('.tools-series label')).toHaveCount(2)
  await expect(d.locator('.tools-series label').first()).toContainText('08:00')
  await expect(d.locator('.tools-series label').last()).toContainText('08:45')
  await choose(d.getByRole('combobox', { name: /Scope for Driveway · Today · 08:00/ }), 'one')
  await expect(d.locator('.tools-series h4')).toContainText('Mixed')
  await expect(d.locator('.series-impact')).toContainText('Selected occurrences · 2')
  await d.screenshot({ path: info.outputPath('mixed-series.png') })
  await button(d, 'Delete').click()
  const left = await occurrences(p)
  expect(left.map((o) => o.start)).toEqual(Array(7).fill(480))
  expect(left.map((o) => o.date)).not.toContain('2030-04-16')
  await button(toolbar(p), 'Undo').click()
  expect(await occurrences(p)).toHaveLength(19)
})

test('shared scope respects the intersection of choices and cancelling never changes tasks', async ({
  page: p,
}) => {
  const select = await bulkSeries(p)
  await select(15, 0)
  await select(16, 1)
  await button(p, 'Edit selected').click()
  const d = dialog(p)
  await button(d, 'Postpone').click()
  await expect(button(d, 'This and following')).toHaveCount(0)
  await button(d, 'Entire series').click()
  await button(d, 'Review individual series').click()
  await choose(d.getByRole('combobox', { name: /Scope for Driveway · Tomorrow · 08:45/ }), 'following')
  await expect(d.locator('.tools-series h4')).toContainText('Mixed')
  await button(d, 'Cancel').click()
  const rows = await occurrences(p)
  expect(rows).toHaveLength(19)
  expect(rows.every((o) => [480, 525, 1280].includes(o.start!))).toBe(true)
})

test('shared editing changes every selected series and resets after changing the selection', async ({
  page: p,
}) => {
  const select = await bulkSeries(p)
  await select(16, 0)
  await select(16, 1)
  await select(15, 2)
  await button(p, 'Edit selected').click()
  const d = dialog(p)
  await button(d, 'Change layer').click()
  await choose(field(d, 'Layer'), '2')
  await button(d, 'Entire series').click()
  await d.getByRole('button', { name: /Deselect · One time/ }).click()
  await expect(button(d, 'Selected only')).toHaveAttribute('aria-pressed', 'true')
  await button(d, 'This and following').click()
  await apply(p).click()
  const rows = await occurrences(p)
  expect(rows).toHaveLength(19)
  expect(rows.filter((o) => o.layer === 2)).toHaveLength(16)
  expect(rows.filter((o) => o.layer === 1).every((o) => o.date === '2030-04-15')).toBe(true)
  await button(toolbar(p), 'Undo').click()
  expect((await occurrences(p)).every((o) => o.layer === 1)).toBe(true)
})
