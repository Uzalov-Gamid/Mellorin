import { expect, test, type Page, type Locator } from '@playwright/test'
import type { Task } from '../src/model'
import { choose, linkedCalendar } from './choose'

const button = (parent: Page | Locator, name: string) =>
  parent.getByRole('button', { name, exact: true })
const field = (parent: Page | Locator, name: string) => parent.getByLabel(name, { exact: true })
const dialog = (page: Page) => page.getByRole('dialog').last()
const card = (page: Page, title = 'Presentation') =>
  page.locator('.event-body').filter({ hasText: title })
const today = '2030-04-15'

async function tasks(page: Page): Promise<Task[]> {
  return page.evaluate(async (file) => {
    const { load, native } = await import(file)
    if (native) throw new Error('Browser fixtures only')
    return (await load(false)).data.tasks
  }, '/src/storage.ts')
}

async function draft(page: Page) {
  await page.keyboard.press('n')
  const d = dialog(page)
  await field(d, 'Title').fill('Presentation')
  await button(d, 'Set time').click()
  await button(d, 'Schedule').click()
  return d
}

async function quick(d: Locator, text: string) {
  const input = field(d, 'Subtask title')
  if (!(await input.count())) await button(d, 'Add subtask').click()
  await input.fill(text)
  await input.press('Enter')
  await expect(input).toHaveValue('')
  await expect(input).toBeFocused()
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(today + 'T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})

test('one inline entry for new and existing tasks, empty rows and sibling completion', async ({
  page,
}) => {
  const d = await draft(page)
  await expect(button(d, 'Details')).toHaveAttribute('aria-expanded', 'false')
  await d.getByRole('radio', { name: 'Layer 2' }).click()
  await quick(d, '  Collect material  ')
  await quick(d, 'Choose cover')
  const input = field(d, 'Subtask title')
  await input.press('Enter')
  await expect(input).toHaveCount(0)
  await expect(button(d, 'Add subtask')).toBeFocused()
  await expect(button(d, 'Collect material')).toHaveCount(1)
  await field(d, 'Complete Collect material').check()
  await expect(field(d, 'Reopen Collect material')).toBeChecked()
  await choose(field(d, 'List'), 'work')
  expect(await tasks(page)).toHaveLength(0)
  await button(d, 'Create').click()
  await expect(card(page)).toBeVisible()
  await expect.poll(async () => (await tasks(page)).length).toBe(3)
  const before = await tasks(page)
  const main = before.find((t) => t.title === 'Presentation')!
  expect(main).toMatchObject({ list: 'work', done: false, layer: 2 })
  const rows = before.filter((t) => t.parent === main.id)
  expect(rows).toHaveLength(2)
  expect(rows.every((t) => t.list === 'work' && t.layer === 2)).toBe(true)
  expect(rows.find((t) => t.title === 'Collect material')).toMatchObject({
    done: true,
    completedUndated: true,
  })
  expect(rows.find((t) => t.title === 'Choose cover')).toMatchObject({
    date: null,
    start: null,
    done: false,
  })
  await page.reload()
  await card(page).click()
  await expect(button(d, 'Details')).toHaveAttribute('aria-expanded', 'false')
  await field(d, 'Reopen Collect material').uncheck()
  await quick(d, 'Check slides')
  await input.fill('Send PDF')
  await button(d, 'Save').click()
  await expect.poll(async () => (await tasks(page)).length).toBe(5)
  const after = await tasks(page)
  expect(after.find((t) => t.title === 'Collect material')).toMatchObject({ done: false, date: null })
  expect(after.filter((t) => t.parent === main.id)).toHaveLength(4)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => (await tasks(page)).length).toBe(3)
  expect((await tasks(page)).find((t) => t.title === 'Collect material')?.done).toBe(true)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect.poll(async () => (await tasks(page)).length).toBe(5)
})

test('blank lines, Escape and discard cannot create orphan records or duplicate a draft', async ({
  page,
}) => {
  const d = await draft(page)
  await button(d, 'Add subtask').click()
  const input = field(d, 'Subtask title')
  await input.fill('Cancelled line')
  await input.press('Escape')
  await expect(input).toHaveCount(0)
  await expect(field(d, 'Title')).toHaveValue('Presentation')
  await quick(d, 'Title only')
  await button(d, 'Cancel').click()
  await button(d, 'Keep editing').click()
  await expect(button(d, 'Title only')).toBeVisible()
  await button(d, 'Cancel').click()
  await button(d, 'Discard').click()
  await expect(d).toHaveCount(0)
  expect(await tasks(page)).toHaveLength(0)
  await draft(page)
  await quick(d, 'First step')
  await button(d, 'Create').click()
  await expect.poll(async () => (await tasks(page)).length).toBe(2)
  await card(page).click()
  await quick(d, 'Second step')
  await field(d, 'Subtask title').fill('Third step')
  await page.mouse.click(4, 4)
  await expect(d).toHaveCount(0)
  expect(await tasks(page)).toHaveLength(2)
  await card(page).click()
  await expect(button(d, 'Second step')).toBeVisible()
  await expect(field(d, 'Subtask title')).toHaveValue('Third step')
  await button(d, 'Save').click()
  await expect.poll(async () => (await tasks(page)).length).toBe(4)
  expect((await tasks(page)).filter((t) => t.title === 'Third step')).toHaveLength(1)
})

test('subtask input respects IME and normal form submission, checklists remain distinct', async ({
  page,
}) => {
  const d = await draft(page)
  await button(d, 'Add subtask').click()
  const input = field(d, 'Subtask title')
  await input.fill('Cover')
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await expect(button(d, 'Cover')).toHaveCount(0)
  await expect(button(d, 'Note')).toBeDisabled()
  await expect(button(d, 'Event')).toBeDisabled()
  await button(d, 'Details').click()
  await field(d, 'Add a checklist item').fill('Final check')
  await input.press('ControlOrMeta+Enter')
  await expect.poll(async () => (await tasks(page)).length).toBe(2)
  const records = await tasks(page)
  const parent = records.find((t) => t.title === 'Presentation')!
  expect(parent.checks.map((v) => v.title)).toEqual(['Final check'])
  expect(records.find((t) => t.title === 'Cover')?.parent).toBe(parent.id)
})

test('one live dialog keeps the unsaved parent, full child properties and a third level until Create', async ({
  page,
}) => {
  const d = await draft(page)
  await choose(field(d, 'List'), 'work')
  await field(d, 'Notes').fill('Prepare both versions')
  await quick(d, 'Choose cover')
  const original = await d.elementHandle()
  await button(d, 'Choose cover').click()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  expect(await original!.evaluate((el) => el.isConnected && el.hasAttribute('open'))).toBe(true)
  await expect(field(d, 'Title')).toHaveValue('Choose cover')
  await expect(d.locator('.dialog-content')).toBeFocused()
  for (const key of ['x', 'Backspace', 'Delete']) await page.keyboard.press(key)
  await expect(field(d, 'Title')).toHaveValue('Choose cover')
  await expect(button(d, 'Open parent task')).toHaveText('Presentation')
  await field(d, 'Notes').fill('Compare designs')
  await button(d, 'Set time').click()
  await field(d, 'Start').fill('14:20')
  await choose(field(d, 'Priority'), '3')
  await d.getByRole('radio', { name: 'Layer 2' }).click()
  await choose(field(d, 'Reminder'), '60')
  await button(d, 'Details').click()
  await field(d, 'Tags').fill('design, print')
  await field(d, 'Add a checklist item').fill('Review size')
  await quick(d, 'Check contrast')
  await button(d, 'Check contrast').click()
  await expect(button(d, 'Open parent task')).toHaveText('Choose cover')
  await field(d, 'Title').fill('Check contrast again')
  await button(d, 'Open parent task').click()
  await expect(field(d, 'Title')).toHaveValue('Choose cover')
  await expect(field(d, 'Notes')).toHaveValue('Compare designs')
  await expect(field(d, 'Tags')).toHaveValue('design, print')
  await expect(field(d, 'Add a checklist item')).toHaveValue('Review size')
  await expect(button(d, 'Check contrast again')).toBeFocused()
  await button(d, 'Done').click()
  await expect(button(d, 'Choose cover')).toBeFocused()
  await expect(field(d, 'Notes')).toHaveValue('Prepare both versions')
  expect(await original!.evaluate((el) => el.isConnected && el.hasAttribute('open'))).toBe(true)
  expect(await tasks(page)).toHaveLength(0)
  await button(d, 'Create').click()
  await expect.poll(async () => (await tasks(page)).length).toBe(3)
  const records = await tasks(page)
  const cover = records.find((t) => t.title === 'Choose cover')!
  expect(cover).toMatchObject({
    parent: records.find((t) => t.title === 'Presentation')!.id,
    notes: 'Compare designs',
    list: 'work',
    start: 860,
    priority: 3,
    layer: 2,
    reminder: true,
    remindBefore: 60,
    tags: ['design', 'print'],
  })
  expect(cover.checks[0].title).toBe('Review size')
  expect(records.find((t) => t.title === 'Check contrast again')).toMatchObject({
    parent: cover.id,
    layer: 2,
    list: 'work',
  })
  await page.reload()
  await card(page).click()
  await button(d, 'Choose cover').click()
  await expect(field(d, 'Start')).toHaveValue('14:20')
  await expect(field(d, 'Notes')).toHaveValue('Compare designs')
  await expect(button(d, 'Check contrast again')).toBeVisible()
})

test('returning from a child restores the same scroll, schedule and unfinished input after Cancel or Done', async ({
  page,
}) => {
  await page.setViewportSize({ width: 379, height: 540 })
  const d = await draft(page)
  for (let i = 1; i <= 12; i++) await quick(d, 'Step ' + i)
  await button(d, 'Create').click()
  await card(page).click()
  await field(d, 'Title').fill('Presentation edited')
  await field(d, 'Notes').fill('long notes '.repeat(130))
  await button(d, 'Schedule').click()
  await expect(button(d, 'Schedule')).toHaveAttribute('aria-expanded', 'true')
  await button(d, 'Add subtask').click()
  await field(d, 'Subtask title').fill('Continue here')
  const target = button(d, 'Step 10')
  await target.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const offset = () => d.locator('.dialog-content').evaluate((el) => el.scrollTop)
  const previous = await offset()
  expect(previous).toBeGreaterThan(50)
  await target.click()
  await field(d, 'Notes').fill('Unsaved version')
  await button(d, 'Cancel').click()
  await button(d, 'Discard').click()
  await expect(target).toBeFocused()
  await expect(button(d, 'Schedule')).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(async () => Math.abs((await offset()) - previous)).toBeLessThan(3)
  await expect(field(d, 'Subtask title')).toHaveValue('Continue here')
  await expect(field(d, 'Title')).toHaveValue('Presentation edited')
  await target.press('Enter')
  await expect(field(d, 'Notes')).toHaveValue('')
  await field(d, 'Notes').fill('Saved with parent')
  await field(d, 'Notes').press('ControlOrMeta+Enter')
  await expect(target).toBeFocused()
  await expect.poll(async () => Math.abs((await offset()) - previous)).toBeLessThan(3)
  await expect(field(d, 'Notes')).toHaveValue('long notes '.repeat(130))
  await button(d, 'Save').click()
  await expect.poll(async () => (await tasks(page)).length).toBe(14)
  const rows = await tasks(page)
  expect(rows.find((t) => t.title === 'Step 10')!.notes).toEqual('Saved with parent')
  expect(rows.some((t) => t.title === 'Presentation edited')).toBe(true)
})

test('recurring child asks for scope in place, cancelling the choice keeps both drafts', async ({
  page,
}) => {
  const d = await draft(page)
  await quick(d, 'Daily review')
  await button(d, 'Daily review').click()
  await button(d, 'Set time').click()
  await field(d, 'Start').fill('16:00')
  await choose(field(d, 'Repeat'), { label: 'Daily' })
  await button(d, 'Done').click()
  await button(d, 'Create').click()
  await expect.poll(async () => (await tasks(page)).length).toBe(2)
  await card(page).click()
  await field(d, 'Notes').fill('Independent parent draft')
  await button(d, 'Daily review').click()
  await field(d, 'Title').fill('Review today')
  await button(d, 'Done').click()
  await button(d, 'Cancel').click()
  await expect(field(d, 'Title')).toHaveValue('Review today')
  await button(d, 'Done').click()
  await button(d, 'Only this occurrence').click()
  await expect(field(d, 'Notes')).toHaveValue('Independent parent draft')
  await expect(button(d, 'Review today')).toBeVisible()
  expect((await tasks(page)).find((t) => t.rule)?.skip).toEqual({})
  await button(d, 'Save').click()
  await expect
    .poll(async () => (await tasks(page)).find((t) => t.rule)?.skip[today]?.title)
    .toEqual('Review today')
  await page.reload()
  await card(page).click()
  await button(d, 'Review today').click()
  await field(d, 'Notes').fill('Second change')
  await button(d, 'Done').click()
  await expect(button(d, 'Only this occurrence')).toHaveCount(0)
  await button(d, 'Save').click()
  await expect
    .poll(async () => (await tasks(page)).find((t) => t.rule)?.skip[today]?.notes)
    .toEqual('Second change')
})

test('a concurrent child edit cannot be overwritten by navigation or saving a parent draft', async ({
  page,
}) => {
  const d = await draft(page)
  await quick(d, 'Choose cover')
  await quick(d, 'Send')
  await button(d, 'Create').click()
  await expect.poll(async () => (await tasks(page)).length).toBe(3)
  const records = await tasks(page)
  const original = records.find((t) => t.title === 'Choose cover')!
  const other = await linkedCalendar(page)
  await card(page).click()
  await field(d, 'Title').fill('My presentation')
  await button(d, 'Choose cover').click()
  await field(d, 'Notes').fill('Local notes')
  await button(d, 'Done').click()
  await button(d, 'Send').click()
  await field(d, 'Title').fill('Share slides')
  await card(other).click()
  const remote = dialog(other)
  await button(remote, 'Choose cover').click()
  await field(remote, 'Notes').fill('Notes from another window')
  await button(remote, 'Done').click()
  await button(remote, 'Save').click()
  await expect
    .poll(async () => (await tasks(page)).find((t) => t.id === original.id)?.notes)
    .toBe('Notes from another window')
  await button(d, 'Done').click()
  await expect(d.getByRole('alert')).toContainText('subtask changed in another window')
  await expect(button(d, 'Save')).toBeDisabled()
  await expect(button(d, 'Delete')).toBeDisabled()
  await button(d, 'Save as copy').click()
  await expect(field(d, 'Title')).toHaveValue('My presentation')
  await expect(button(d, 'Share slides')).toBeVisible()
  await button(d, 'Choose cover').click()
  await expect(field(d, 'Notes')).toHaveValue('Local notes')
  await button(d, 'Done').click()
  await button(d, 'Create').click()
  await expect.poll(async () => (await tasks(page)).length).toBe(6)
  await other.close()
  await page.reload()
  const stored = await tasks(page)
  const copy = stored.find((t) => t.title === 'My presentation')!
  expect(stored.find((t) => t.id === original.id)).toMatchObject({
    parent: original.parent,
    notes: 'Notes from another window',
  })
  expect(stored.find((t) => t.notes === 'Local notes')).toMatchObject({
    parent: copy.id,
    title: 'Choose cover',
  })
  expect(stored.find((t) => t.title === 'Share slides')?.parent).toBe(copy.id)
  expect(stored.find((t) => t.title === 'Send')?.parent).toBe(original.parent)
})
