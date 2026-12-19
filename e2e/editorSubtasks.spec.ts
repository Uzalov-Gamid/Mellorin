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
  await quick(d, 'Temporary')
  await button(d, 'Temporary').click()
  await button(d, 'More actions').click()
  await d.getByRole('menuitem', { name: 'Move to Trash', exact: true }).click()
  await expect(d).toContainText('has not been saved')
  await button(d, 'Delete entry').click()
  await expect(button(d, 'Temporary')).toHaveCount(0)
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

test('Tab reaches the check, child, return link and reversible detach in visual order', async ({
  page,
}) => {
  const d = await draft(page)
  await quick(d, 'Review')
  await field(d, 'Subtask title').press('Enter')
  const key = (k: string) => page.keyboard.press(k)
  await field(d, 'Notes').press('Tab')
  await expect(field(d, 'Complete Review')).toBeFocused()
  await key('Space')
  await expect(field(d, 'Reopen Review')).toBeChecked()
  await key('Space')
  await key('Tab')
  await expect(button(d, 'Review')).toBeFocused()
  await key('Enter')
  await expect(d.locator('.dialog-content')).toBeFocused()
  await key('Tab')
  await expect(button(d, 'Open parent task')).toBeFocused()
  await key('Tab')
  await expect(button(d, 'Detach')).toBeFocused()
  await key('Enter')
  await expect(button(d, 'Restore link')).toBeFocused()
  await key('Enter')
  await expect(button(d, 'Detach')).toBeFocused()
  await key('Tab')
  await expect(field(d, 'Title')).toBeFocused()
  await key('Shift+Tab')
  await key('Shift+Tab')
  await key('Enter')
  await expect(button(d, 'Review')).toBeFocused()
  await key('Tab')
  await expect(button(d, 'Add subtask')).toBeFocused()
  await key('Tab')
  await expect(button(d, 'Link existing task')).toBeFocused()
  await key('Enter')
  await expect(field(d, 'Find a task in this list')).toBeFocused()
  await key('Escape')
  await expect(button(d, 'Link existing task')).toBeFocused()
  await key('Tab')
  await expect(field(d, 'Priority')).toBeFocused()
  expect(await tasks(page)).toHaveLength(0)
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
  await expect(field(d, 'Subtask title')).toBeInViewport({ ratio: 0.95 })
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
  await card(page).click()
  await button(d, 'Review today').click()
  await button(d, 'Detach').click()
  await button(d, 'Done').click()
  await expect(button(d, 'Review today')).toHaveCount(0)
  await expect(button(d, 'Note')).toBeDisabled()
  await expect(button(d, 'Event')).toBeDisabled()
  await button(d, 'Save').click()
  await expect.poll(async () => (await tasks(page)).find((t) => t.rule)?.skip[today]?.parent).toBe('')
  const rows = await tasks(page)
  expect(rows.find((t) => t.rule)?.parent).toBe(rows.find((t) => t.title === 'Presentation')?.id)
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
  await button(d, 'More actions').click()
  const trash = d.getByRole('menuitem', { name: 'Move to Trash' })
  await expect(trash).toBeDisabled()
  await d.getByRole('menuitem', { name: 'Templates' }).press('Escape')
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

async function seed(page: Page, ru = false) {
  await page.evaluate(
    async ({ storage, model, ru, today }) => {
      const { load, save, native } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      const { newTask } = await import(model)
      const store = await load(ru)
      const parent = {
        ...newTask('work', today, 690, ru ? 'Подготовить презентацию' : 'Presentation', 2),
        notes: ru ? 'Собрать финальную версию к встрече.' : 'Prepare the final version.',
        priority: 3,
      }
      const cover = {
        ...newTask('work', today, 705, ru ? 'Выбрать обложку' : 'Choose cover', 3),
        duration: 15,
        priority: 2,
        notes: ru ? 'Сравнить светлый и тёмный варианты.' : 'Compare both designs.',
        tags: ['design'],
        checks: [{ id: 'review', title: ru ? 'Проверить поля' : 'Check margins', done: false }],
        reminder: true,
        remindBefore: 10,
        parent: ru ? parent.id : undefined,
      }
      const contrast = {
        ...newTask('work', null, null, ru ? 'Проверить контраст' : 'Contrast'),
        parent: cover.id,
      }
      const tasks = [
        parent,
        {
          ...newTask('work', null, null, ru ? 'Собрать материалы' : 'Materials'),
          parent: parent.id,
          done: true,
        },
        cover,
        contrast,
        {
          ...newTask('work', today, 730, ru ? 'Проверить слайды' : 'Slides'),
          parent: parent.id,
          duration: 15,
        },
        newTask('work', today, 750, ru ? 'Отправить макет' : 'Share copy', 2),
        newTask('work', null, null, ru ? 'Продумать выступление' : 'Rehearse'),
        newTask('study', null, null, 'Other list'),
        newTask('work', null, null, 'A note', 1, 'note'),
        newTask('work', today, 965, 'An event', 1, 'event'),
      ]
      await save(store, { ...store.data, tasks })
    },
    { storage: '/src/storage.ts', model: '/src/model.ts', ru, today },
  )
  await page.reload()
  await expect(card(page, ru ? 'Подготовить презентацию' : 'Presentation')).toBeVisible()
}

test('both relation pickers keep large lists small and find tasks outside the initial choices', async ({
  page,
}) => {
  await seed(page)
  await page.evaluate(
    async ({ storage, model }) => {
      const { load, save, native } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      const { newTask } = await import(model)
      const store = await load(false)
      const extra = Array.from({ length: 1200 }, (_, i) => newTask('work', null, null, 'Work item ' + i))
      await save(store, { ...store.data, tasks: [...store.data.tasks, ...extra] })
    },
    { storage: '/src/storage.ts', model: '/src/model.ts' },
  )
  await page.reload()
  await card(page).click()
  const d = dialog(page)
  await button(d, 'Details').click()
  const parent = d.getByRole('combobox', { name: 'Parent task', exact: true })
  await parent.click()
  const results = page.getByRole('option')
  await expect(results).toHaveCount(40)
  await parent.fill('WORK item 1199')
  await expect(results).toHaveCount(1)
  await parent.press('Escape')
  await expect(parent).toBeFocused()
  await expect(parent).toHaveText('None')
  await parent.press('ArrowDown')
  await parent.fill('item 1199')
  await results.first().click()
  await expect(parent).toHaveText('Work item 1199')
  await button(d, 'Link existing task').click()
  const input = d.getByRole('combobox', { name: 'Find a task in this list' })
  await expect(results).toHaveCount(40)
  await input.fill('item 1199')
  await expect(results).toHaveCount(0)
  await input.fill('item 1198')
  await input.press('ControlOrMeta+Enter')
  await expect(button(d, 'Work item 1198')).toHaveCount(0)
  await input.press('Enter')
  await expect(button(d, 'Work item 1198')).toBeFocused()
  await button(d, 'Save').click()
  await expect(d).toHaveCount(0)
  const records = await tasks(page)
  const main = records.find((row) => row.title === 'Presentation')!
  expect(main.parent).toBe(records.find((row) => row.title === 'Work item 1199')!.id)
  expect(records.find((row) => row.title === 'Work item 1198')?.parent).toBe(main.id)
})

test('a calendar child draft follows the parent link, survives cancelling the parent and is consumed only on Save', async ({
  page,
}) => {
  await seed(page)
  const d = dialog(page)
  await card(page, 'Slides').click()
  await field(d, 'Notes').fill('Review from the calendar')
  await button(d, 'Open parent task').click()
  await expect(field(d, 'Title')).toHaveValue('Presentation')
  await button(d, 'Slides').click()
  await expect(field(d, 'Notes')).toHaveValue('Review from the calendar')
  await button(d, 'Done').click()
  await button(d, 'Cancel').click()
  await button(d, 'Discard').click()
  expect((await tasks(page)).find((v) => v.title === 'Slides')!.notes).toEqual('')
  await card(page).click()
  await button(d, 'Slides').click()
  await expect(field(d, 'Notes')).toHaveValue('Review from the calendar')
  await field(d, 'Notes').fill('Final copy')
  await button(d, 'Done').click()
  await quick(d, 'Send slides')
  await button(d, 'Save').click()
  await expect
    .poll(async () => (await tasks(page)).find((v) => v.title === 'Slides')?.notes)
    .toBe('Final copy')
  await card(page, 'Slides').click()
  await expect(field(d, 'Notes')).toHaveValue('Final copy')
  await expect(d.getByRole('alert')).toHaveCount(0)
  await expect(d.getByText('Unsaved draft restored.', { exact: false })).toHaveCount(0)
})

test('a pending deletion is reversible, and deleting the parent cannot swallow edits made inside it', async ({
  page,
}) => {
  await seed(page)
  const d = dialog(page)
  const find = async () => (await tasks(page)).find((v) => v.title === 'Slides')
  const before = await find()
  for (const action of ['Cancel', 'Save']) {
    await card(page).click()
    await button(d, 'Slides').click()
    await button(d, 'More actions').click()
    await d.getByRole('menuitem', { name: 'Move to Trash', exact: true }).click()
    await button(d, 'Delete entry').click()
    await expect(button(d, 'Slides')).toHaveCount(0)
    expect(await find()).toEqual(before)
    await button(d, 'More actions').click()
    await d.getByRole('menuitem', { name: 'Move to Trash', exact: true }).click()
    await expect(button(d, 'Delete entry')).toBeDisabled()
    await expect(d).toContainText('Save or discard the subtask changes')
    await button(d, 'Keep').click()
    await button(d, action).click()
    if (action === 'Cancel') {
      await button(d, 'Discard').click()
      expect(await find()).toEqual(before)
    }
  }
  await expect.poll(find).toBeUndefined()
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(find).toEqual(before)
  await page.reload()
  await card(page).click()
  await expect(button(d, 'Slides')).toBeVisible()
})

test('attach from the same list, reverse the pending detach and preserve a complete branch across reload and undo', async ({
  page,
}) => {
  await seed(page)
  const rows = await tasks(page)
  const main = rows.find((t) => t.title === 'Presentation')!
  const child = rows.find((t) => t.title === 'Choose cover')!
  const nested = rows.find((t) => t.title === 'Contrast')!
  const d = dialog(page)
  await card(page).click()
  await button(d, 'Link existing task').click()
  const search = field(d, 'Find a task in this list').and(d.getByRole('combobox'))
  await expect(search).toBeFocused()
  const menu = page.getByRole('listbox')
  await expect(menu).toBeVisible()
  await expect(menu).not.toContainText(/Presentation|Materials|Slides|Other list|A note|An event/)
  await search.fill('absent')
  await expect(d.getByRole('status')).toContainText('No matching tasks')
  await search.press('Enter')
  await expect(field(d, 'Title')).toHaveValue('Presentation')
  await search.fill('CoVer')
  await search.press('ArrowDown')
  await search.press('Enter')
  await expect(button(d, 'Choose cover')).toBeFocused()
  expect((await tasks(page)).find((t) => t.id === child.id)?.parent).toBeUndefined()
  await button(d, 'Save').click()
  await expect.poll(async () => (await tasks(page)).find((t) => t.id === child.id)?.parent).toBe(main.id)
  await page.reload()
  await card(page).click()
  await button(d, 'Choose cover').click()
  await expect(button(d, 'Contrast')).toBeVisible()
  await button(d, 'Link existing task').click()
  await expect(menu).toBeVisible()
  for (const id of [child.id, main.id, nested.id])
    await expect(menu.locator('[data-value="' + id + '"]')).toHaveCount(0)
  await search.press('Escape')
  await expect(button(d, 'Link existing task')).toBeFocused()
  await button(d, 'Detach').click()
  await button(d, 'Restore link').click()
  await button(d, 'Detach').click()
  await button(d, 'Done').click()
  await expect(button(d, 'Choose cover')).toHaveCount(0)
  await button(d, 'Restore link').click()
  await button(d, 'Choose cover').click()
  await button(d, 'Detach').click()
  await button(d, 'Done').click()
  await button(d, 'Cancel').click()
  await button(d, 'Discard').click()
  expect((await tasks(page)).find((t) => t.id === child.id)?.parent).toBe(main.id)
  await card(page, 'Choose cover').click()
  await expect(button(d, 'Open parent task')).toHaveText('Presentation')
  await button(d, 'Detach').click()
  await button(d, 'Save').click()
  await expect
    .poll(async () => (await tasks(page)).find((t) => t.id === child.id)?.parent)
    .toBeUndefined()
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => (await tasks(page)).find((t) => t.id === child.id)?.parent).toBe(main.id)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect
    .poll(async () => (await tasks(page)).find((t) => t.id === child.id)?.parent)
    .toBeUndefined()
  await page.reload()
  const after = await tasks(page)
  expect(after.length).toBe(rows.length)
  const { modified, ...rest } = child
  expect(after.find((t) => t.id === child.id)).toMatchObject(rest)
  expect(after.find((t) => t.id === nested.id)).toEqual(nested)
  await card(page, 'Choose cover').click()
  await expect(button(d, 'Open parent task')).toHaveCount(0)
  await expect(button(d, 'Contrast')).toBeVisible()
})

test('linking and detaching also works before the parent first exists', async ({ page }) => {
  await seed(page)
  const d = await draft(page)
  await field(d, 'Title').fill('Review')
  await choose(field(d, 'List'), 'work')
  await button(d, 'Link existing task').click()
  await page.getByRole('option', { name: /^Choose cover ·/ }).click()
  await button(d, 'Choose cover').click()
  await expect(button(d, 'Open parent task')).toHaveText('Review')
  await button(d, 'Done').click()
  await quick(d, 'New independent task')
  await button(d, 'New independent task').click()
  await field(d, 'Notes').fill('Keep me')
  await button(d, 'Detach').click()
  await button(d, 'Done').click()
  await button(d, 'Create').click()
  await expect.poll(async () => (await tasks(page)).length).toBe(12)
  const rows = await tasks(page)
  expect(rows.find((t) => t.title === 'Choose cover')?.parent).toBe(
    rows.find((t) => t.title === 'Review')!.id,
  )
  expect(rows.find((t) => t.title === 'New independent task')?.parent).toBeUndefined()
  expect(rows.find((t) => t.title === 'New independent task')?.notes).toBe('Keep me')
})

test.describe('Russian task family', () => {
  test.use({ locale: 'ru-RU', deviceScaleFactor: 2 })
  test('the parent, one child, search and narrow layout share one calendar anchor', async ({
    page,
  }, info) => {
    await seed(page, true)
    const d = dialog(page)
    await card(page, 'Подготовить презентацию').click()
    await expect(button(d, 'Выбрать обложку')).toBeVisible()
    await d.screenshot({ path: info.outputPath('editor-parent-ru.png'), animations: 'disabled' })
    const left = (await d.boundingBox())!.x
    await button(d, 'Вложить существующую задачу').click()
    const menu = page.getByRole('listbox')
    await expect(menu).toBeVisible()
    const box = (await d.boundingBox())!,
      list = (await menu.boundingBox())!
    const x = Math.min(box.x, list.x) - 8,
      y = Math.min(box.y, list.y) - 8
    await page.screenshot({
      path: info.outputPath('editor-link-ru.png'),
      animations: 'disabled',
      clip: {
        x,
        y,
        width: Math.max(box.x + box.width, list.x + list.width) - x + 8,
        height: Math.max(box.y + box.height, list.y + list.height) - y + 8,
      },
    })
    await page.keyboard.press('Escape')
    await button(d, 'Выбрать обложку').click()
    await expect(button(d, 'Отделить')).toBeVisible()
    await expect(button(d, 'Открыть родительскую задачу')).toHaveText('Подготовить презентацию')
    await expect(field(d, 'Название')).not.toBeFocused()
    expect(Math.abs((await d.boundingBox())!.x - left)).toBeLessThan(2)
    await d.screenshot({ path: info.outputPath('editor-child-details-ru.png'), animations: 'disabled' })
    await button(d, 'Детали').click()
    await expect(button(d, 'Детали')).toHaveAttribute('aria-expanded', 'false')
    await d.screenshot({ path: info.outputPath('editor-child-ru.png'), animations: 'disabled' })
    await button(d, 'Детали').click()
    await page.setViewportSize({ width: 320, height: 534 })
    for (const label of ['Отделить', 'Готово', 'Отмена']) await expect(button(d, label)).toBeVisible()
    await expect.poll(() => d.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
    await d.screenshot({ path: info.outputPath('editor-child-narrow.png'), animations: 'disabled' })
    await button(d, 'Отделить').click()
    await button(d, 'Готово').click()
    await expect(button(d, 'Выбрать обложку')).toHaveCount(0)
    await expect(button(d, 'Вернуть связь')).toBeVisible()
    await page.setViewportSize({ width: 1380, height: 860 })
    await d.screenshot({ path: info.outputPath('editor-detach-ru.png'), animations: 'disabled' })
    await button(d, 'Сохранить').click()
    await expect
      .poll(async () => (await tasks(page)).find((t) => t.title === 'Выбрать обложку')?.parent)
      .toBeUndefined()
  })
})
