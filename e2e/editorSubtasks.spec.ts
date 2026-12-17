import { expect, test, type Page, type Locator } from '@playwright/test'
import type { Task } from '../src/model'
import { choose } from './choose'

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
