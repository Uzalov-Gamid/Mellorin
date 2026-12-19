import { test, expect, type Locator, type Page } from '@playwright/test'
import { openLists, openSidebar } from './choose'
const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const field = (root: Page | Locator, name: string) => root.getByLabel(name, { exact: true })
const sidebar = (p: Page) => p.locator('.sidebar')
const rail = (p: Page) => p.locator('.workspace-rail')
const title = (p: Page) => field(sidebar(p), 'Task title in Work')
const preview = (p: Page, name: string) => button(sidebar(p), 'Open task · ' + name)
async function add(p: Page, name: string) {
  if (!(await title(p).isVisible())) await button(sidebar(p), 'Add task to Work').click()
  await title(p).fill(name)
  await title(p).press('Enter')
  await expect(preview(p, name)).toBeVisible()
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
}
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.calendar-main')).toBeVisible()
})
test('desktop rail stays available while the task pane is hidden', async ({ page: p }) => {
  await openSidebar(p)
  const bar = rail(p)
  const toggle = button(p, 'Toggle sidebar')
  await expect(bar).toHaveCSS('width', '64px')
  await expect(sidebar(p)).toHaveCSS('width', '216px')
  await expect(sidebar(p).locator('.brand')).toHaveCSS('height', '50px')
  const groups = (await sidebar(p).locator('.sidebar-lists').boundingBox())!
  const mini = (await sidebar(p).locator('.mini-calendar').boundingBox())!
  expect(groups.y).toBeLessThan(mini.y)
  const first = button(bar, 'Open calendar workspace')
  const box = (await first.boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(50)
  await toggle.press('Enter')
  await expect(sidebar(p)).toHaveCount(0)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await button(bar, 'Open all tasks').press('Enter')
  await expect(p.locator('.list-workspace h1')).toHaveText('All tasks')
  await button(bar, 'Open calendar workspace').press('Enter')
  await expect(p.locator('.calendar-main')).toBeVisible()
  await expect(toggle).toHaveCount(0)
  await openLists(p)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.press('Enter')
  await expect(sidebar(p)).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
})

test('list disclosure leaves the selected list in place and preserves open tasks and drafts', async ({
  page: p,
}) => {
  await openSidebar(p)
  const side = sidebar(p)
  await add(p, 'First draft')
  await title(p).fill('Unfinished')
  await button(side, 'Collapse tasks in Work').click()
  await expect(preview(p, 'First draft')).toHaveCount(0)
  await button(side, 'Expand tasks in Work').click()
  await expect(title(p)).toHaveValue('Unfinished')
  await title(p).press('Escape')
  await expect(title(p)).toHaveCount(0)
  await expect(p.locator('.list-workspace')).toBeVisible()
  await preview(p, 'First draft').press('Enter')
  const dialog = p.getByRole('dialog').last()
  await expect(field(dialog, 'List')).toHaveAttribute('value', 'work')
  await expect(field(dialog, 'Title')).toHaveValue('First draft')
  await button(dialog, 'Cancel').click()
  await button(side, 'Complete in sidebar · First draft').press('Enter')
  await expect(button(side, 'Collapse tasks in Work')).toBeFocused()
  await expect(preview(p, 'First draft')).toHaveCount(0)
  await expect(button(side, 'Work').locator('.list-count')).toHaveText('0')
  await button(side, 'Work').click()
  await expect(p.locator('.list-workspace h1')).toHaveText('Work')
})

test('Lists retains pending sidebar titles across calendar visits without displaying the tree there', async ({
  page,
}) => {
  await openSidebar(page)
  const side = sidebar(page)
  await add(page, 'Plan a rehearsal')
  await title(page).fill('Ask for the room')
  await button(side, 'Work').click()
  await expect(page.locator('.list-workspace h1')).toHaveText('Work')
  await expect(page.locator('.list-workspace .card-line')).toContainText('Plan a rehearsal')
  await button(side, 'Collapse tasks in Work').click()
  await expect(preview(page, 'Plan a rehearsal')).toHaveCount(0)
  await button(side, 'Expand tasks in Work').click()
  await expect(title(page)).toHaveValue('Ask for the room')
  await button(rail(page), 'Open calendar workspace').click()
  await expect(side).toHaveCount(0)
  await openSidebar(page)
  await expect(preview(page, 'Plan a rehearsal')).toBeVisible()
  await expect(title(page)).toHaveValue('Ask for the room')
})

test('preview drag updates a single task and sidebar filters use all open lists', async ({
  page: p,
}) => {
  await openSidebar(p)
  await add(p, 'Morning appointment')
  await add(p, 'Read a report')
  await title(p).press('Escape')
  const side = sidebar(p)
  const source = (await preview(p, 'Morning appointment').boundingBox())!
  const calendar = (await button(rail(p), 'Open calendar workspace').boundingBox())!
  await p.mouse.move(source.x + 12, source.y + 8)
  await p.mouse.down()
  await p.mouse.move(calendar.x + 12, calendar.y + 12, { steps: 10 })
  await expect(p.locator('.calendar-main')).toBeVisible()
  const lane = p.locator('.day-cell[data-day="2030-04-16"]')
  const box = (await lane.boundingBox())!
  await p.mouse.move(box.x + box.width / 2, box.y + (box.height * 11) / 24, { steps: 5 })
  await p.mouse.up()
  await expect(lane.locator('.event-body').filter({ hasText: 'Morning appointment' })).toHaveCount(1)
  await openSidebar(p)
  await expect(preview(p, 'Morning appointment')).toContainText('11:00')
  await button(side, 'Collapse tasks in Work').click()
  const trigger = button(side, 'Filter sidebar tasks')
  await trigger.click()
  const filter = field(side, 'Find in sidebar')
  await expect(filter).toBeFocused()
  await filter.fill('appointment')
  await expect(preview(p, 'Morning appointment')).toBeVisible()
  await expect(preview(p, 'Read a report')).toHaveCount(0)
  await field(side, 'Only unscheduled').check()
  await expect(side.getByRole('status')).toHaveText('No matching lists or tasks')
  await filter.fill('')
  await expect(preview(p, 'Read a report')).toBeVisible()
  await expect(preview(p, 'Morning appointment')).toHaveCount(0)
  await filter.press('Escape')
  await expect(trigger).toBeFocused()
  await expect(preview(p, 'Read a report')).toHaveCount(0)
})

test('the mobile overlay keeps navigation reachable without the desktop rail', async ({ page: p }) => {
  await p.setViewportSize({ width: 320, height: 590 })
  await expect(sidebar(p)).toHaveCount(0)
  await openLists(p)
  const toggle = button(p, 'Toggle sidebar')
  await toggle.press('Enter')
  await expect(rail(p)).toBeHidden()
  const side = sidebar(p)
  await expect(button(side, 'Hide sidebar')).toBeFocused()
  await expect(button(side, 'Create task from sidebar')).toBeInViewport()
  await expect(button(side, 'Filter sidebar tasks')).toBeInViewport()
  expect(
    await side.locator('.side-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1)
  await button(side, 'Hide sidebar').press('Enter')
  await expect(toggle).toBeFocused()
})
test('filter searches past the preview limit and keeps keyboard focus and the pending title', async ({
  page: p,
}) => {
  await openSidebar(p)
  const side = sidebar(p)
  await button(side, 'Add task to Work').click()
  for (let i = 1; i <= 16; i++) {
    await title(p).fill('Chapter ' + i)
    await title(p).press('Enter')
    await expect(title(p)).toHaveValue('')
  }
  await expect(side.locator('.sidebar-task')).toHaveCount(15)
  await expect(button(side, 'Work').locator('.list-count')).toHaveText('16')
  await title(p).fill('Unfinished chapter')
  await button(side, 'Filter sidebar tasks').click()
  const filter = field(side, 'Find in sidebar')
  await filter.fill('Chapter 16')
  await expect(preview(p, 'Chapter 16')).toBeVisible()
  await expect(filter).toBeFocused()
  await filter.press('Escape')
  await expect(title(p)).toHaveValue('Unfinished chapter')
  await button(side, 'Show more · 1').click()
  await expect(side.locator('.sidebar-task')).toHaveCount(16)
})

test.describe('Russian window controls', () => {
  test.use({ locale: 'ru-RU' })
  test('the narrow macOS title reserves room for native controls', async ({ page: p }) => {
    await p.addInitScript(() => {
      window.__MELLORIN_MACOS__ = true
    })
    for (const viewport of [
      { width: 320, height: 590 },
      { width: 360, height: 500 },
    ]) {
      await p.setViewportSize(viewport)
      await p.reload()
      await openSidebar(p)
      const side = sidebar(p)
      await expect(button(side, 'Скрыть панель')).toBeFocused()
      const cap = p.locator('.mac-drag-cap')
      await expect(cap).toHaveAttribute('data-tauri-drag-region', 'deep')
      const top = (await cap.boundingBox())!
      expect(top).toEqual({ x: 0, y: 0, width: viewport.width, height: 50 })
      expect((await side.boundingBox())!.y).toBeGreaterThanOrEqual(top.y + top.height)
      await cap.click({ trial: true, position: { x: 82, y: 25 } })

      const heading = side.locator('.brand .ellipsis')
      await expect(heading).toHaveText('Списки')
      const bounds = (await heading.boundingBox())!
      const first = (await button(side, 'Фильтр задач на панели').boundingBox())!
      expect(bounds.y).toBeGreaterThanOrEqual(top.y + top.height)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(first.x)

      const footer = side.locator('.side-footer')
      await expect(footer).toBeInViewport({ ratio: 1 })
      for (const name of ['Подключить источник', 'Настройки']) {
        const action = button(footer, name)
        await expect(action).toBeInViewport({ ratio: 1 })
        await action.click({ trial: true })
      }
      await button(side, 'Календарь').click()
      await expect(p.locator('.calendar-main')).toBeVisible()
      await expect(p.locator('.sr[aria-live]')).toBeEmpty()
    }
  })
})
