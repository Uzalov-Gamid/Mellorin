import { test, expect, type Locator, type Page } from '@playwright/test'
import { choose } from './choose'
import type { Task } from '../src/model'

const day = '2030-04-15'
const tomorrow = '2030-04-16'
const button = (p: Page | Locator, name: string) => p.getByRole('button', { name, exact: true })
const panel = (p: Page) => p.getByRole('complementary', { name: 'Planner', exact: true })
const open = (p: Page) => button(p, 'Planner')
const dialog = (p: Page) => p.getByRole('dialog')

async function start(p: Page) {
  await p.clock.setFixedTime(new Date(day + 'T10:27:00+03:00'))
  await p.goto('/')
  await expect(open(p)).toBeVisible()
}

// Only use the isolated browser test store. These fixtures never reach the native app.
async function seed(p: Page) {
  await start(p)
  await p.evaluate(
    async ({ model, storage, day }) => {
      const { load, save, native } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      const { newTask } = await import(model)
      const s = await load(false)
      const tasks = [
        { ...newTask('work', day, null, 'Write'), duration: 30 },
        { ...newTask('study', null, null, 'Research'), priority: 2 },
        newTask('work', null, null, 'Invoices'),
        newTask('work', day, 675, 'Interview', 2, 'event'),
      ]
      await save(s, { ...s.data, tasks })
    },
    { model: '/src/model.ts', storage: '/src/storage.ts', day },
  )
  await p.reload()
  await open(p).click()
  await expect(panel(p)).toBeVisible()
}

async function savedTasks(p: Page) {
  return p.evaluate(async (storage) => {
    const { load, native } = await import(storage)
    if (native) throw new Error('Browser fixtures only')
    const { data } = await load(false)
    return (data.tasks as Task[]).map(({ title, date, start, duration }) => ({
      title,
      date,
      start,
      duration,
    }))
  }, '/src/storage.ts')
}

test('planning, skipping and adjusting times remain a preview until one undoable save', async ({
  page: p,
}) => {
  await seed(p)
  const pane = panel(p)
  const before = await savedTasks(p)
  expect(before.filter((v) => v.start !== null).map((v) => v.title)).toEqual(['Interview'])
  await expect(button(pane, 'Open task Write')).toContainText('10:30–11:00')
  await button(pane, 'Skip Invoices').click()
  await expect(button(pane, 'Restore Invoices')).toBeVisible()
  await button(pane, 'Restore Invoices').click()
  await button(pane, 'Skip Invoices').click()
  await button(pane, 'Adjust time Write').click()
  const modal = dialog(p)
  await expect(modal.getByRole('combobox')).toBeDisabled()
  await modal.getByLabel('Start time').fill('11:00')
  await expect(modal.getByRole('alert')).toBeVisible()
  await expect(button(modal, 'Apply to preview')).toBeDisabled()
  await modal.getByLabel('Start time').fill('12:45')
  await button(modal, 'Apply to preview').click()
  await expect(button(pane, 'Open task Write')).toContainText('12:45–13:15')
  await button(pane, 'Adjust time Research').click()
  await choose(modal.getByRole('combobox'), tomorrow)
  await modal.getByLabel('Start time').fill('09:15')
  await button(modal, 'Apply to preview').click()
  expect(await savedTasks(p)).toEqual(before)
  await button(pane, 'Schedule all').click()
  await expect(pane).toHaveCount(0)
  const planned = [
    { title: 'Write', date: day, start: 765, duration: 30 },
    { title: 'Research', date: tomorrow, start: 555, duration: 60 },
    { title: 'Invoices', date: null, start: null, duration: 60 },
    { title: 'Interview', date: day, start: 675, duration: 60 },
  ]
  await expect.poll(() => savedTasks(p)).toEqual(planned)
  await p.keyboard.press('Control+z')
  await expect.poll(() => savedTasks(p)).toEqual(before)
  await p.keyboard.press('Control+Shift+z')
  await expect.poll(() => savedTasks(p)).toEqual(planned)
  await p.reload()
  await open(p).click()
  await expect(panel(p).getByRole('listitem')).toHaveCount(1)
  await expect(button(panel(p), 'Skip Invoices')).toBeVisible()
})

test('short proposals and booked tasks share space at minimum zoom', async ({ page: p }) => {
  await start(p)
  await p.evaluate(async (date) => {
    const dir = '/src/'
    const { load, save, native } = await import(dir + 'storage.ts')
    if (native) throw new Error('Browser fixtures only')
    const { newTask } = await import(dir + 'model.ts')
    const s = await load(false)
    const tasks = [
      { ...newTask('work', date, 615, 'Before'), duration: 15 },
      { ...newTask('work', date, 720, 'After'), duration: 30 },
      ...[5, 10, 15, 30].map((duration, i) => ({
        ...newTask('work', null, null, 'Draft ' + i),
        duration,
      })),
    ]
    await save(s, { ...s.data, tasks, settings: [{ ...s.data.settings[0], zoom: 36 }] })
  }, day)
  await p.reload()
  await open(p).click()
  const column = p.locator('.day-cell[data-day="' + day + '"]')
  const proposals = column.locator('.proposal')
  await expect(proposals).toHaveCount(4)
  await expect(button(column, 'Proposed time · Draft 0 · 10:35–10:40')).toBeVisible()
  async function checkRows() {
    const rows = await column.locator('.event').evaluateAll((cards) =>
      cards
        .map((card) => {
          const { top, bottom } = card.getBoundingClientRect()
          const skip = card.querySelector('.proposal-skip')?.getBoundingClientRect()
          return { top, bottom, skip: skip?.bottom }
        })
        .sort((a, b) => a.top - b.top),
    )
    for (const [i, row] of rows.entries()) {
      expect(row.bottom).toBeGreaterThan(row.top)
      if (row.skip) expect(row.skip).toBeLessThanOrEqual(row.bottom + 0.1)
      if (i) expect(rows[i - 1].bottom).toBeLessThanOrEqual(row.top + 0.1)
    }
  }
  await checkRows()
  await button(column, 'Remove proposal · Draft 0').click()
  await expect(proposals).toHaveCount(3)
  await expect(button(column, 'Proposed time · Draft 1 · 10:35–10:45')).toBeVisible()
  await checkRows()
})

test('filters and pauses reflow proposals, conflicts block saving, Escape discards the plan', async ({
  page: p,
}) => {
  await seed(p)
  const pane = panel(p)
  const before = await savedTasks(p)
  await choose(pane.getByLabel('Task list', { exact: true }), 'work')
  await expect(button(pane, 'Skip Research')).toHaveCount(0)
  await choose(pane.getByLabel('Default duration', { exact: true }), '30')
  await expect(button(pane, 'Open task Invoices')).toContainText('12:20–12:50')
  await button(pane, 'Adjust time Invoices').click()
  await dialog(p).getByLabel('Start time').fill('12:20')
  await button(dialog(p), 'Apply to preview').click()
  await pane.getByRole('slider', { name: 'Breaks' }).press('End')
  await expect(pane.getByRole('alert')).toContainText('Invoices')
  await expect(button(pane, 'Schedule all')).toBeDisabled()
  await button(pane, 'Adjust time Invoices').click()
  await button(dialog(p), 'Choose time automatically').click()
  await expect(pane.getByRole('alert')).toHaveCount(0)
  await expect(button(pane, 'Schedule all')).toBeEnabled()
  await pane.getByRole('slider', { name: 'Plan ahead' }).press('Home')
  await expect(pane.getByRole('slider', { name: 'Plan ahead' })).toHaveValue('1')
  await pane.getByRole('switch').uncheck()
  await expect(pane.getByRole('switch')).not.toBeChecked()
  await p.keyboard.press('Escape')
  await expect(pane).toHaveCount(0)
  expect(await savedTasks(p)).toEqual(before)
})

test('empty planner, narrow keyboard navigation, settings and the full day planner remain available', async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 375, height: 590 })
  await start(p)
  const pane = panel(p)
  await open(p).press('Enter')
  await expect(pane).toBeFocused()
  await expect(button(pane, 'Schedule all')).toBeDisabled()
  await p.keyboard.press('Tab')
  await expect(button(pane, 'Day planner')).toBeFocused()
  await p.keyboard.press('Shift+Tab')
  await expect(pane.getByLabel('Task list', { exact: true })).toBeFocused()
  await p.keyboard.press('Escape')
  await expect(open(p)).toBeFocused()
  await open(p).click()
  await button(pane, 'Open settings…').click()
  await expect(dialog(p)).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(dialog(p)).toHaveCount(0)
  await expect(pane).toBeVisible()
  await button(pane, 'Day planner').click()
  await expect(pane).toHaveCount(0)
  await expect(p.getByRole('heading', { name: 'Day planner', exact: true })).toBeVisible()
})

test.describe('Russian UI', () => {
  test.use({ locale: 'ru-RU' })
  test('planner controls fit a short narrow window and respond to keyboard input', async ({
    page: p,
  }) => {
    await p.setViewportSize({ width: 360, height: 500 })
    await p.goto('/')
    await button(p, 'Планировщик').click()
    const pane = p.getByRole('complementary', { name: 'Планировщик' })
    await expect(button(pane, 'Запланировать всё')).toBeDisabled()
    await pane.getByRole('slider', { name: 'Паузы' }).press('ArrowRight')
    await expect(pane.getByRole('slider', { name: 'Паузы' })).toHaveAttribute('aria-valuetext', '10 мин')
    await button(pane, 'О длительности').click()
    await expect(pane).toContainText('Даты сохраняются')
    expect(
      await pane.evaluate((node) =>
        [node, ...node.querySelectorAll('.planner-scroll,.planner-card,.planner-setting')].every(
          (e) => e.scrollWidth <= e.clientWidth + 1,
        ),
      ),
    ).toBe(true)
    await button(pane, 'Закрыть планировщик').click()
    await expect(pane).toHaveCount(0)
  })
})
