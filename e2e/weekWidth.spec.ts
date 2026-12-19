import { expect, test, type Page } from '@playwright/test'
import { TIME_BLOCKS_ENABLED } from '../src/features'

const monday = '2030-04-15'

async function openCalendar(page: Page, days: number) {
  await page.clock.setFixedTime(new Date(monday + 'T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.workspace-rail')).toBeVisible()
  await expect(page.locator('.sidebar')).toHaveCount(0)
  const lastDay: string = await page.evaluate(
    async ({ model, storage, monday, days }) => {
      const { load, save, native } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      const { newTask, sumDays } = await import(model)
      const store = await load(false)
      const last = sumDays(monday, days - 1)
      const data = store.data
      await save(store, {
        ...data,
        settings: [
          { ...data.settings[0], mode: days === 7 ? 'week' : 'multi', count: days, sidebar: true },
        ],
        lists: [...data.lists, { id: 'courses', title: 'Classes', role: 'college', mark: 'solid' }],
        tasks: [
          newTask('courses', monday, 600, 'Lecture', 1, 'event'),
          newTask('courses', monday, 675, 'Seminar', 1, 'event'),
          newTask('work', monday, 615, 'Briefing', 1, 'event'),
          newTask('work', monday, 630, 'Review', 1, 'event'),
          newTask('study', sumDays(monday, 2), 630, 'Lab', 1, 'event'),
          newTask('work', sumDays(monday, 2), 645, 'Call', 1, 'event'),
          newTask('work', last, 690, 'Final meeting', 1, 'event'),
          newTask('work', last, null, 'Deadline'),
        ],
      })
      return last
    },
    { model: '/src/model.ts', storage: '/src/storage.ts', monday, days },
  )
  await page.reload()
  await expect(page.locator('.workspace-rail')).toBeVisible()
  await expect(page.locator('.sidebar')).toHaveCount(0)
  await expect(page.locator('.day-cell')).toHaveCount(days)
  if (TIME_BLOCKS_ENABLED)
    await expect(page.locator('.day-cell').first().locator('.block-name')).toContainText('College')
  else await expect(page.locator('.day-cell .block, .day-cell .band')).toHaveCount(0)
  await expect(page.locator('.day-cell').first().locator('.event-body')).toHaveCount(4)
  await expect(page.locator('.day-cell').nth(2).locator('.event-body')).toHaveCount(2)
  return lastDay
}

async function checkGrid(page: Page, days: number, lastDay: string) {
  const grid = page.locator('.grid-wrap')
  await expect
    .poll(() => grid.evaluate((el) => el.scrollWidth - el.clientWidth), {
      message: 'The calendar must fit without horizontal scrolling',
    })
    .toBeLessThanOrEqual(1)

  const result = await grid.evaluate((el) => {
    const row = (selector: string) =>
      Array.from(el.querySelectorAll(selector), (node) => {
        const { left, right } = node.getBoundingClientRect()
        return { left, right }
      })
    const root = document.documentElement
    const left = el.getBoundingClientRect().left
    return {
      overflow: root.scrollWidth - root.clientWidth,
      left,
      right: Math.min(root.clientWidth, left + el.clientWidth),
      headers: row('.date-head .day-label'),
      dates: row('.date-head .day-label b'),
      allDay: row('.all-head .all-cell'),
      columns: row('.timed-days .day-cell'),
      // Every fixture is in the visible morning hours. A squashed card can exist
      // in the DOM while a neighbouring column intercepts its entire hit area.
      obscured: Array.from(el.querySelectorAll('.event-body'))
        .filter((button) => {
          const { left, top, width, height } = button.getBoundingClientRect()
          return !button.contains(document.elementFromPoint(left + width / 2, top + height / 2))
        })
        .map((button) => button.getAttribute('aria-label')),
    }
  })
  expect(result.overflow, 'The window itself must not scroll horizontally').toBeLessThanOrEqual(1)
  expect(result.obscured, 'Each meeting has a reachable centre').toEqual([])
  expect(result.columns).toHaveLength(days)
  expect(result.headers).toHaveLength(days)
  expect(result.dates).toHaveLength(days)
  expect(result.allDay).toHaveLength(days)
  for (const [index, column] of result.columns.entries()) {
    const label = 'Day ' + (index + 1)
    expect(column.left, label).toBeGreaterThanOrEqual(result.left - 1)
    expect(column.right, label).toBeLessThanOrEqual(result.right + 1)
    const date = result.dates[index]
    expect(date.left, label + ' number').toBeGreaterThanOrEqual(column.left - 1)
    expect(date.right, label + ' number').toBeLessThanOrEqual(column.right + 1)
    for (const cell of [result.headers[index], result.allDay[index]]) {
      expect(Math.abs(cell.left - column.left), label + ' left boundary').toBeLessThanOrEqual(1)
      expect(Math.abs(cell.right - column.right), label + ' right boundary').toBeLessThanOrEqual(1)
    }
  }

  const last = grid.locator('.day-cell').last()
  await expect(last).toHaveAttribute('data-day', lastDay)
  await expect(grid.locator('.day-label').last()).toBeInViewport({ ratio: 0.98 })
  await expect(grid.locator('.all-cell').last().locator('.all-item')).toBeInViewport({ ratio: 0.98 })
  const meeting = last.locator('.event-body').filter({ hasText: 'Final meeting' })
  await expect(meeting).toBeInViewport({ ratio: 0.98 })
  // Locator.click() would scroll the last day into view and hide a clipped grid.
  const box = (await meeting.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  const editor = page.getByRole('dialog')
  await expect(editor.getByLabel('Title', { exact: true })).toHaveValue('Final meeting')
  await expect(editor.getByLabel('Date', { exact: true })).toHaveValue(lastDay)
}

for (const viewport of [
  { width: 1320, height: 864 },
  { width: 1100, height: 740 },
]) {
  for (const days of [7, 5, 14]) {
    const mode = days === 7 ? 'Week' : 'Multi-day ' + days
    test(
      mode + ' fits with only the navigation rail at ' + viewport.width + 'x' + viewport.height,
      async ({ page }) => {
        await page.setViewportSize(viewport)
        const lastDay = await openCalendar(page, days)
        await checkGrid(page, days, lastDay)
      },
    )
  }
}
