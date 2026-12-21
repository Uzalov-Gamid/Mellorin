import { test, expect, type Locator, type Page } from '@playwright/test'
import { openSidebar, choose } from './choose'
const button = (s: Page | Locator, name: string) => s.getByRole('button', { name, exact: true })
const field = (s: Page | Locator, name: string) => s.getByLabel(name, { exact: true })
const sidebar = (p: Page) => p.locator('.sidebar')
const dialog = (p: Page) => p.getByRole('dialog').last()
const group = (p: Page, name: string) => p.getByRole('region', { name, exact: true })
const card = (p: Page, name: string) => p.locator('.list-card').filter({ has: button(p, name) })

async function ready(p: Page) {
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await expect(p.getByRole('alert')).toHaveCount(0)
}
async function addSection(p: Page, name: string, action = 'Add section') {
  await button(p, action).click()
  await field(dialog(p), 'Section name').fill(name)
  await button(dialog(p), 'Save').click()
  await ready(p)
}
async function capture(p: Page, name: string, column?: string) {
  const input = field(p, column ? 'Add to ' + column : 'Quick add')
  await input.fill(name)
  await input.press('Enter')
  await ready(p)
}
async function sort(p: Page, label: string) {
  await button(p, 'Group and sort').click()
  await choose(field(dialog(p), 'Sort by'), { label })
  await button(dialog(p), 'Done').click()
  await ready(p)
}
async function createList(p: Page, name: string, folder: string) {
  await button(p, 'Add list').click()
  await field(dialog(p), 'Name').fill(name)
  await field(dialog(p), 'Folder').fill(folder)
  await button(dialog(p), 'Save').click()
  await expect(p.locator('h1:visible')).toHaveText(name)
  await ready(p)
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await openSidebar(page)
})

test('board adds sections from the toolbar without reserving a trailing column', async ({ page: p }) => {
  await button(sidebar(p), 'Work').click()
  await expect(button(p, 'Add section at end')).toBeVisible()
  await button(p, 'Board').click()
  const board = p.locator('.list-scroll.board')
  const columns = board.locator('.column-heading strong')
  const add = button(p, 'Add section')
  const d = dialog(p)
  await expect(button(p, 'Add section at end')).toHaveCount(0)
  await expect(add).toBeInViewport()
  await addSection(p, 'Review')
  await expect(columns).toHaveText(['Tasks', 'Review'])
  await add.click()
  await expect(field(d, 'Position')).toHaveText('At end')
  await field(d, 'Section name').fill('Active')
  await choose(field(d, 'Position'), { label: 'Before Review' })
  await button(d, 'Save').click()
  await ready(p)
  await expect(columns).toHaveText(['Tasks', 'Active', 'Review'])
  await expect(board.locator(':scope > :last-child')).toHaveAccessibleName('Review')
  await add.click()
  await choose(field(d, 'Position'), { label: 'At start' })
  await button(d, 'Cancel').click()
  await expect(columns).toHaveText(['Tasks', 'Active', 'Review'])
  await button(p, 'Insert before Review').click()
  await expect(field(d, 'Position')).toHaveCount(0)
  await button(d, 'Cancel').click()
  await button(p, 'Timeline').click()
  await expect(add).toHaveCount(0)
  await expect(button(p, 'Add section at end')).toHaveCount(0)
  await button(p, 'List').click()
  await expect(button(p, 'Add section at end')).toBeVisible()
  await add.click()
  await expect(field(d, 'Position')).toHaveCount(0)
  await button(d, 'Cancel').click()
})

test('board drafts preserve multiline descriptions across views and support cancel and keyboard submit', async ({
  page: p,
}) => {
  await button(sidebar(p), 'Work').click()
  await button(p, 'Board').click()
  await addSection(p, 'Active')
  await field(p, 'Add to Active').fill('Read a paper')
  await field(p, 'Description').fill('Look up the source\nCompare findings')
  await button(p, 'Timeline').click()
  await button(p, 'Board').click()
  await expect(field(p, 'Add to Active')).toHaveValue('Read a paper')
  await expect(field(p, 'Description')).toHaveValue('Look up the source\nCompare findings')
  await field(p, 'Description').press('Control+Enter')
  await ready(p)
  await expect(card(p, 'Read a paper')).toContainText('Compare findings')
  await field(p, 'Add to Active').fill('Discard')
  await field(p, 'Description').press('Escape')
  await expect(field(p, 'Add to Active')).toHaveValue('')
  await expect(field(p, 'Description')).toHaveCount(0)
  await p.reload()
  await button(group(p, 'Active'), 'Read a paper').click()
  await expect(field(dialog(p), 'Notes')).toHaveValue('Look up the source\nCompare findings')
  await expect(field(dialog(p), 'List')).toHaveAccessibleDescription('Work › Active')
})

test('manual drag accepts both edges, title sort blocks reordering and allows section changes', async ({
  page: p,
}) => {
  await button(sidebar(p), 'Work').click()
  await button(p, 'Board').click()
  await addSection(p, 'Active')
  await addSection(p, 'Review')
  for (const name of ['Zulu', 'Echo', 'Alpha']) await capture(p, name, 'Active')
  const titles = group(p, 'Active').locator('.card-line')
  await expect(titles).toHaveText(['Zulu', 'Echo', 'Alpha'])
  const middle = card(p, 'Echo')
  await card(p, 'Zulu').dragTo(middle, {
    targetPosition: { x: 60, y: (await middle.boundingBox())!.height - 4 },
  })
  await expect(titles).toHaveText(['Echo', 'Zulu', 'Alpha'])
  await card(p, 'Alpha').dragTo(middle, { targetPosition: { x: 60, y: 4 } })
  await expect(titles).toHaveText(['Alpha', 'Echo', 'Zulu'])
  await sort(p, 'Title')
  await card(p, 'Zulu').dragTo(card(p, 'Alpha'), { targetPosition: { x: 60, y: 4 } })
  await expect(titles).toHaveText(['Alpha', 'Echo', 'Zulu'])
  await card(p, 'Echo').dragTo(group(p, 'Review').locator('.column-heading'))
  await expect(group(p, 'Review').locator('.card-line')).toHaveText(['Echo'])
  await sort(p, 'Custom')
  await expect(titles).toHaveText(['Alpha', 'Zulu'])
  const review = group(p, 'Review').locator('.column-heading')
  const active = group(p, 'Active').locator('.column-heading')
  await active.dragTo(review, { targetPosition: { x: (await review.boundingBox())!.width - 16, y: 20 } })
  await expect(p.locator('.column-heading strong')).toHaveText(['Tasks', 'Review', 'Active'])
  await active.dragTo(review, { targetPosition: { x: 20, y: 20 } })
  await expect(p.locator('.column-heading strong')).toHaveText(['Tasks', 'Active', 'Review'])
  await ready(p)
  await p.reload()
  await expect(group(p, 'Review').locator('.card-line')).toHaveText(['Echo'])
  await expect(titles).toHaveText(['Alpha', 'Zulu'])
})

test('folder views keep sections, collapsible subtrees and preferences separate from smart lists', async ({
  page: p,
}) => {
  const side = sidebar(p)
  await button(side, 'Inbox').click()
  await capture(p, 'Private note')
  await createList(p, 'Studio', 'Clients')
  await addSection(p, 'Briefing', 'Add section at end')
  await button(p, 'Add to selected day').click()
  const d = dialog(p)
  await field(d, 'Title').fill('Survey')
  await choose(field(d, 'List'), { label: 'Briefing' })
  await button(d, 'Details').click()
  await button(d, 'Add subtask').click()
  await field(d, 'Subtask title').fill('Call')
  await button(d, 'Create').click()
  await ready(p)
  await createList(p, 'Design', 'Clients')
  await capture(p, 'Copy')
  await button(side, 'Clients').click()
  await expect(p.locator('h1:visible')).toHaveText('Clients')
  await expect(card(p, 'Private note')).toHaveCount(0)
  const studio = group(p, 'Studio · Briefing')
  await expect(studio.locator('.card-line')).toHaveText(['Survey', 'Call'])
  await button(studio, 'Collapse subtasks of Survey').click()
  await expect(card(p, 'Call')).toHaveCount(0)
  await button(p, 'Board').click()
  await capture(p, 'Plan', 'Studio · Briefing')
  await expect(studio.locator('.card-line')).toHaveText(['Survey', 'Plan'])
  await button(side, 'All tasks').click()
  await expect(button(p, 'List')).toHaveAttribute('aria-pressed', 'true')
  await expect(card(p, 'Private note')).toHaveCount(1)
  await button(side, 'Unscheduled').click()
  await button(p, 'Timeline').click()
  await button(side, 'All tasks').click()
  await expect(button(p, 'List')).toHaveAttribute('aria-pressed', 'true')
  await button(side, 'Clients').click()
  await ready(p)
  await p.reload()
  await expect(button(p, 'Board')).toHaveAttribute('aria-pressed', 'true')
  await expect(card(p, 'Call')).toHaveCount(0)
  await button(studio, 'Expand subtasks of Survey').click()
  await expect(studio.locator('.card-line')).toHaveText(['Survey', 'Call', 'Plan'])
  await button(side, 'Collapse folder Clients').click()
  await expect(button(side, 'Studio')).toHaveCount(0)
  await expect(p.locator('h1:visible')).toHaveText('Clients')
  await button(side, 'Expand folder Clients').click()
  await button(side, 'Studio').click()
  await expect(group(p, 'Briefing').locator('.card-line')).toHaveText(['Survey', 'Call', 'Plan'])
})

test('timeline opens near the first scheduled item and restores the 14-day window and horizontal offset', async ({
  page: p,
}) => {
  await button(sidebar(p), 'Study').click()
  await capture(p, 'Notes')
  await button(p, 'Add to selected day').click()
  const d = dialog(p)
  await field(d, 'Title').fill('Deadline')
  await button(d, 'Set time').click()
  await field(d, 'Date').fill('2030-07-14')
  await field(d, 'Start').fill('23:05')
  await field(d, 'End').fill('00:00')
  await button(d, 'Create').click()
  await ready(p)
  await p.setViewportSize({ width: 720, height: 700 })
  await button(p, 'Timeline').click()
  const bar = p.locator('.time-bar')
  await expect(bar).toHaveCount(1)
  await expect(bar).toHaveCSS('grid-column-start', '4')
  await expect(bar).toHaveCSS('grid-column-end', '5')
  await expect(p.locator('.time-unscheduled')).toContainText('Notes')
  await bar.click()
  await expect(field(d, 'Title')).toHaveValue('Deadline')
  await button(d, 'Cancel').click()
  await button(p, 'Next two weeks').click()
  const heading = p.locator('.timeline-controls b')
  await expect(heading).toContainText('26 Jul')
  await expect(bar).toHaveCount(0)
  const body = p.locator('.time-scroll')
  await body.evaluate((el) => (el.scrollLeft = 96))
  await button(p, 'List').click()
  await button(p, 'Timeline').click()
  await expect(heading).toContainText('26 Jul')
  await expect.poll(() => body.evaluate((el) => el.scrollLeft)).toBe(96)
  await ready(p)
  await p.reload()
  await expect(heading).toContainText('26 Jul')
  await expect.poll(() => body.evaluate((el) => el.scrollLeft)).toBe(96)
  await button(p, 'Previous two weeks').click()
  await p.locator('.time-name').click()
  await expect(field(d, 'Date')).toHaveValue('2030-07-14')
  await expect(field(d, 'Start')).toHaveValue('23:05')
})

test('board translates only shift and vertical wheel at movable positions', async ({ page: p }) => {
  await p.setViewportSize({ width: 1080, height: 720 })
  await button(sidebar(p), 'Study').click()
  await button(p, 'Board').click()
  for (let i = 1; i <= 5; i++) await addSection(p, 'Column ' + i)
  const board = p.locator('.list-scroll.board')
  const result = await board.evaluate((el) => {
    el.scrollLeft = 0
    function wheel(event: WheelEventInit = {}, input = false) {
      const target = input ? el.querySelector('input')! : el
      return !target.dispatchEvent(
        new WheelEvent('wheel', {
          shiftKey: true,
          deltaY: 30,
          bubbles: true,
          cancelable: true,
          ...event,
        }),
      )
    }
    const ignored = [
      wheel({ deltaY: -20 }),
      wheel({ shiftKey: false }),
      wheel({ ctrlKey: true }),
      wheel({ metaKey: true }),
      wheel({ altKey: true }),
      wheel({ deltaX: 3 }),
      wheel({}, true),
    ]
    const horizontal = wheel()
    const first = el.scrollLeft
    const lines = wheel({ deltaMode: 1, deltaY: 2 })
    const afterLines = el.scrollLeft
    const page = wheel({ deltaMode: 2, deltaY: 1 })
    const end = el.scrollLeft
    wheel({ deltaY: el.scrollWidth })
    const edge = wheel()
    const last = el.querySelector('.list-group:last-child')!
    const gap = el.getBoundingClientRect().right - last.getBoundingClientRect().right
    const trailingSpace = gap - parseFloat(getComputedStyle(el).paddingRight)
    const backward = wheel({ deltaY: -el.scrollWidth })
    const start = el.scrollLeft
    return {
      ignored,
      horizontal,
      first,
      lines,
      afterLines,
      page,
      end,
      edge,
      trailingSpace,
      backward,
      start,
    }
  })
  expect(result.ignored).toEqual(Array(7).fill(false))
  expect(result.horizontal).toBe(true)
  expect(result.first).toBe(30)
  expect(result.lines).toBe(true)
  expect(result.afterLines).toBeGreaterThan(result.first + 2)
  expect(result.page).toBe(true)
  expect(result.end).toBeGreaterThan(result.afterLines)
  expect(result.edge).toBe(false)
  expect(Math.abs(result.trailingSpace)).toBeLessThanOrEqual(1)
  expect(result.backward).toBe(true)
  expect(result.start).toBe(0)
})

test('completed rows remain reversible in their current scope without inflating the open count', async ({
  page: p,
}) => {
  const side = sidebar(p)
  await button(side, 'Work').click()
  await capture(p, 'Write')
  await capture(p, 'Check')
  await button(p, 'Board').click()
  const count = group(p, 'Tasks').locator('.column-heading small')
  await button(p, 'Complete Write').click()
  await ready(p)
  await expect(count).toHaveText('1')
  await expect(card(p, 'Write')).toHaveClass(/finished/)
  await expect(button(side, 'Work').locator('.list-count')).toHaveText('1')
  await button(p, 'Reopen Write').click()
  await ready(p)
  await expect(count).toHaveText('2')
  await button(side, 'Unscheduled').click()
  await button(p, 'Complete Write').click()
  await ready(p)
  await expect(button(p, 'Reopen Write')).toHaveCount(1)
  await button(side, 'Work').click()
  await expect(card(p, 'Write')).toHaveCount(0)
  await button(side, 'Completed').click()
  await expect(card(p, 'Write')).toHaveCount(1)
  await button(p, 'Reopen Write').click()
  await button(side, 'Unscheduled').click()
  await expect(card(p, 'Write')).toHaveCount(1)
})

test('board retains a column scroll position and section collapse independently of its list view', async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 1060, height: 550 })
  await button(sidebar(p), 'Work').click()
  await button(p, 'Board').click()
  await addSection(p, 'Active')
  await addSection(p, 'Later')
  for (let i = 1; i <= 9; i++) await capture(p, 'Task ' + i, 'Active')
  const stream = group(p, 'Active').locator('.card-stream')
  await stream.evaluate((el) => (el.scrollTop = 118))
  await expect.poll(() => stream.evaluate((el) => el.scrollTop)).toBe(118)
  await button(p, 'Collapse or expand Later').click()
  await button(p, 'List').click()
  await button(p, 'Board').click()
  await expect.poll(() => stream.evaluate((el) => el.scrollTop)).toBe(118)
  await expect(button(p, 'Collapse or expand Later')).toHaveAttribute('aria-expanded', 'false')
  await ready(p)
  await p.reload()
  await expect(button(p, 'Collapse or expand Later')).toHaveAttribute('aria-expanded', 'false')
  await button(p, 'New task in Later').click()
  await expect(field(p, 'Add to Later')).toBeFocused()
  await capture(p, 'New', 'Later')
  await expect(group(p, 'Later').locator('.card-line')).toHaveText(['New'])
})

test('narrow workspace keeps the toolbar on one line and supports a single ungrouped stream', async ({
  page: p,
}) => {
  await button(sidebar(p), 'Work').click()
  await addSection(p, 'Active', 'Add section at end')
  await button(p, 'Board').click()
  await capture(p, 'One', 'Active')
  await capture(p, 'Two', 'Tasks')
  await button(p, 'Group and sort').click()
  await choose(field(dialog(p), 'Group by'), 'none')
  await choose(field(dialog(p), 'Sort by'), 'modified')
  await button(dialog(p), 'Done').click()
  await ready(p)
  await expect(p.locator('.list-group')).toHaveCount(1)
  await expect(p.locator('.list-card')).toHaveCount(2)
  await p.setViewportSize({ width: 360, height: 580 })
  const toolbar = p.locator('.ws-toolbar')
  await expect(toolbar).toHaveCSS('display', 'flex')
  await expect(button(toolbar, 'Create')).toHaveCount(0)
  for (const name of ['Search', 'Toggle sidebar', 'Arrange this list']) {
    await expect(button(toolbar, name)).toBeInViewport()
  }
  await field(p, 'Add to Tasks').fill('Review')
  await field(p, 'Description').fill('Observations')
  await field(p, 'Description').press('Meta+Enter')
  await expect(card(p, 'Review')).toContainText('Observations')
  expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
})

test('cancel keeps a section in place and save commits the new name and position together', async ({
  page: p,
}) => {
  await button(sidebar(p), 'Study').click()
  await button(p, 'Board').click()
  await addSection(p, 'Review')
  await addSection(p, 'Active')
  const titles = p.locator('.column-heading strong')
  const d = dialog(p)
  await button(p, 'Edit section Active').click()
  await choose(field(d, 'Position'), '0')
  await button(d, 'Cancel').click()
  await expect(titles).toHaveText(['Tasks', 'Review', 'Active'])
  await button(p, 'Edit section Active').click()
  await choose(field(d, 'Position'), '0')
  await field(d, 'Section name').fill('Current')
  await button(d, 'Save').click()
  await ready(p)
  await expect(titles).toHaveText(['Current', 'Tasks', 'Review'])
  await button(p.locator('.ws-toolbar'), 'Undo').click()
  await expect(titles).toHaveText(['Tasks', 'Review', 'Active'])
})

test('first column owns existing tasks and can be renamed, moved and removed without losing them', async ({
  page: p,
}) => {
  await button(sidebar(p), 'Work').click()
  await capture(p, 'Existing')
  await button(p, 'Board').click()
  const titles = p.locator('.column-heading strong')
  await expect(titles).toHaveText(['Tasks'])
  await field(p, 'Add to Tasks').fill('Draft')
  await button(p, 'Edit section Tasks').click()
  await field(dialog(p), 'Section name').fill('Backlog')
  await button(dialog(p), 'Save').click()
  await ready(p)
  await expect(field(p, 'Add to Backlog')).toHaveValue('Draft')
  await field(p, 'Add to Backlog').press('Enter')
  await ready(p)
  await addSection(p, 'Active')
  const active = group(p, 'Active').locator('.column-heading')
  await group(p, 'Backlog')
    .locator('.column-heading')
    .dragTo(active, {
      targetPosition: { x: (await active.boundingBox())!.width - 16, y: 20 },
    })
  await ready(p)
  await expect(titles).toHaveText(['Active', 'Backlog'])
  await button(p, 'List').click()
  await expect(titles).toHaveText(['Active', 'Backlog'])
  await capture(p, 'New')
  await expect(group(p, 'Active').locator('.card-line')).toHaveText(['New'])
  await expect(group(p, 'Backlog').locator('.card-line')).toHaveText(['Existing', 'Draft'])
  await button(p, 'Edit section Backlog').click()
  await dialog(p).getByText('Remove section', { exact: true }).click()
  await expect(dialog(p)).toContainText('Tasks will move to “Active”.')
  await button(dialog(p), 'Remove and keep tasks').click()
  await ready(p)
  await button(p, 'Board').click()
  await ready(p)
  await p.reload()
  await expect(titles).toHaveText(['Active'])
  await expect(group(p, 'Active').locator('.card-line')).toHaveText(['Existing', 'Draft', 'New'])
})

test('board section names reject whitespace and return focus after Enter and Escape', async ({
  page: p,
}) => {
  await button(sidebar(p), 'Work').click()
  await button(p, 'Board').click()
  const columns = p.locator('.list-scroll.board .column-heading strong')
  const add = button(p, 'Add section')
  const d = dialog(p)
  const name = field(d, 'Section name')
  // An empty list starts with a virtual Tasks column.
  await expect(columns).toHaveText(['Tasks'])
  await expect(p.locator('.list-card')).toHaveCount(0)
  await expect(p.locator('.insert-section')).toHaveCount(0)
  await add.press('Enter')
  await expect(name).toBeFocused()
  await expect(name).toHaveAttribute('maxlength', '160')
  for (const blank of ['', '   ', '\t\u00a0\u2009\u202f\ufeff', ' \u200b\u2060 ']) {
    await name.fill(blank)
    await expect(button(d, 'Save')).toBeDisabled()
    await name.press('Enter')
    await expect(name).toBeFocused()
  }
  await name.fill('Discard')
  const position = field(d, 'Position')
  await position.press('Enter')
  await expect(p.getByRole('listbox')).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(d).toBeVisible()
  await expect(name).toHaveValue('Discard')
  await p.keyboard.press('Escape')
  await ready(p)
  await expect(add).toBeFocused()
  await expect(columns).toHaveText(['Tasks'])

  await button(p, 'Edit section Tasks').click()
  await name.fill('Backlog')
  await name.press('Enter')
  await ready(p)
  await expect(columns).toHaveText(['Backlog'])
  await expect(p.locator('.insert-section')).toHaveCount(0)
  await add.press('Enter')
  await name.fill('  Review  ')
  await name.press('Enter')
  await ready(p)
  await expect(add).toBeFocused()
  await expect(columns).toHaveText(['Backlog', 'Review'])
  await p.reload()
  await expect(columns).toHaveText(['Backlog', 'Review'])
})

test('board insert control works with mouse and keyboard and restores focus', async ({
  page: p,
  browserName,
}) => {
  await button(sidebar(p), 'Work').click()
  await button(p, 'Board').click()
  const add = button(p, 'Add section')
  const columns = p.locator('.list-scroll.board .column-heading strong')
  const d = dialog(p)
  await addSection(p, 'Review')
  await expect(add).toBeFocused()
  const insert = button(p, 'Insert before Review')
  await group(p, 'Review').hover()
  await expect(insert).toHaveCSS('opacity', '1')
  await insert.click()
  await expect(field(d, 'Section name')).toBeFocused()
  await expect(field(d, 'Position')).toHaveCount(0)
  await field(d, 'Section name').fill('Draft')
  await button(d, 'Save').click()
  await ready(p)
  await expect(insert).toBeFocused()
  await expect(columns).toHaveText(['Tasks', 'Draft', 'Review'])
  await p.mouse.move(0, 0)
  // macOS WebKit includes buttons in the focus chain with Option+Tab.
  await button(p, 'Collapse or expand Draft').press(
    browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab',
  )
  const before = button(p, 'Insert before Draft')
  await expect(before).toBeFocused()
  await expect(before).toHaveCSS('opacity', '1')
  await p.keyboard.press('Enter')
  await field(d, 'Section name').fill('Notes')
  await p.keyboard.press('Enter')
  await ready(p)
  await expect(before).toBeFocused()
  await expect(columns).toHaveText(['Tasks', 'Notes', 'Draft', 'Review'])
  await before.press('Enter')
  await field(d, 'Section name').fill('Discard')
  await p.keyboard.press('Escape')
  await ready(p)
  await expect(before).toBeFocused()
  await expect(columns).toHaveText(['Tasks', 'Notes', 'Draft', 'Review'])
})
