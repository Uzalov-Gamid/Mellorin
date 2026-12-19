import { openSidebar, openLists } from './choose'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { TIME_BLOCKS_ENABLED } from '../src/features'

const button = (p: Page | Locator, name: string) => p.getByRole('button', { name, exact: true })
const field = (p: Page | Locator, name: string) => p.getByLabel(name, { exact: true })
const sidebar = (p: Page) => p.locator('.sidebar')
const dialog = (p: Page) => p.getByRole('dialog')

test.beforeEach(async ({ page: p }) => {
  await p.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await p.goto('/')
  await expect(p.locator('.welcome')).toBeVisible()
})

test('the first task starts without a date and stays reachable by keyboard in Arrange', async ({
  page: p,
}) => {
  await p.getByRole('separator', { name: 'All-day row height' }).focus()
  await p.keyboard.press('Tab')
  await expect(button(p, 'Create task')).toBeFocused()
  await p.keyboard.press('Enter')
  const d = dialog(p)
  await expect(button(d, 'No date')).toHaveAttribute('aria-pressed', 'true')
  await expect(field(d, 'Title')).toBeFocused()
  await p.keyboard.insertText('First draft')
  await p.keyboard.press('Control+Enter')
  await expect(d).toHaveCount(0)
  await expect(p.locator('.welcome')).toHaveCount(0)
  await expect(p.locator('.event-body, .all-item')).toHaveCount(0)
  const task = p.locator('.drawer .row-body').filter({ hasText: 'First draft' })
  await expect(task).toBeInViewport()
  await expect(task).toBeFocused()
  await p.keyboard.press('Enter')
  await expect(field(d, 'Title')).toHaveValue('First draft')
  await expect(button(d, 'No date')).toHaveAttribute('aria-pressed', 'true')
  await p.keyboard.press('Escape')
  await expect(task).toBeFocused()
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await p.reload()
  await expect(task).toBeVisible()
})

test('Escape exits the current drawer field without discarding a quick-add draft', async ({
  page: p,
}) => {
  await button(p, 'More options').press('Enter')
  await button(p.locator('.pop.options'), 'Arrange tasks').press('Enter')
  const drawer = p.locator('.drawer')
  const quick = field(drawer, 'Quick add')
  await quick.fill('A new task')
  await quick.press('Escape')
  await expect(quick).toHaveValue('A new task')
  await expect(quick).not.toBeFocused()
  await button(drawer, 'Filter tasks').press('Enter')
  const search = field(drawer, 'Search tasks')
  await search.fill('filter')
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(quick).toHaveValue('A new task')
  await quick.press('Enter')
  await expect(drawer.locator('.row-body')).toContainText('A new task')
  await quick.press('Escape')
  await expect(drawer).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
})

test('planner Escape leaves the time field first and the workspace second', async ({ page: p }) => {
  await button(p, 'Open day planner').press('Enter')
  const from = field(p, 'Look for time from')
  const bar = p.locator('.desk-bar')
  await expect(button(bar, 'Undo')).toBeDisabled()
  await expect(button(bar, 'Redo')).toBeDisabled()
  await from.fill('12:15')
  await from.press('Escape')
  await expect(from).toHaveValue('12:15')
  await expect(from).not.toBeFocused()
  await p.keyboard.press('Escape')
  await expect(bar).toHaveCount(0)
  await expect(p.locator('.welcome')).toBeVisible()
})

test('countdown Undo and Redo follow available history', async ({ page: p }) => {
  await button(p, 'Open countdowns').press('Enter')
  const bar = p.locator('.desk-bar')
  const undo = button(bar, 'Undo'),
    redo = button(bar, 'Redo')
  await expect(undo).toBeDisabled()
  await expect(redo).toBeDisabled()
  await button(p, 'Add countdown or birthday').press('Enter')
  await field(dialog(p), 'Title').fill('Opening')
  await button(dialog(p), 'Create').press('Enter')
  await expect(undo).toBeEnabled()
  await expect(redo).toBeDisabled()
  await button(p, 'Application preferences').focus()
  await p.keyboard.press('Tab')
  await expect(undo).toBeFocused()
  await p.keyboard.press('Enter')
  await expect(p.locator('.desk-date')).toHaveCount(0)
  await expect(undo).toBeDisabled()
  await expect(redo).toBeEnabled()
  await redo.press('Enter')
  await expect(p.locator('.desk-date')).toContainText('Opening')
  await expect(undo).toBeEnabled()
  await expect(redo).toBeDisabled()
})

test('dialogs opened from More return keyboard focus to the menu button', async ({ page: p }) => {
  const more = button(p, 'More options')
  await p.setViewportSize({ width: 410, height: 760 })
  const actions = ['Settings', 'Sources and backups']
  if (TIME_BLOCKS_ENABLED) actions.push('New time block')
  for (const action of actions) {
    await more.press('Enter')
    await button(p.locator('.pop.options'), action).press('Enter')
    await expect(dialog(p)).toBeVisible()
    await p.keyboard.press('Escape')
    await expect(dialog(p)).toHaveCount(0)
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    await expect(more).toBeFocused()
  }
  await more.press('Enter')
  if (!TIME_BLOCKS_ENABLED)
    await expect(button(p.locator('.pop.options'), 'New time block')).toHaveCount(0)
  await p.keyboard.press('Tab')
  await expect(button(p.locator('.pop.options'), 'Open all tasks')).toBeFocused()
  await p.keyboard.press('Escape')
  await expect(more).toBeFocused()
})

test('return from a dialog opened in the narrow sidebar to its visible toggle', async ({ page: p }) => {
  await p.setViewportSize({ width: 410, height: 760 })
  const toggle = button(p, 'Toggle sidebar')
  await expect(sidebar(p)).toHaveCount(0)
  await openLists(p)
  for (const action of ['Settings', 'Connect a source', 'Trash']) {
    await toggle.press('Enter')
    await expect(button(sidebar(p), 'Hide sidebar')).toBeFocused()
    await button(sidebar(p), action).press('Enter')
    await expect(dialog(p)).toBeVisible()
    await expect(sidebar(p)).toHaveCount(0)
    await p.keyboard.press('Escape')
    await expect(toggle).toBeFocused()
  }
})

test('Tab reaches the sidebar actions and leaves the overlay at both edges', async ({ page: p }) => {
  await p.setViewportSize({ width: 410, height: 760 })
  await openLists(p)
  const side = sidebar(p)
  const toggle = button(p, 'Toggle sidebar')
  await expect(side).toHaveCount(0)
  async function show() {
    await toggle.press('Enter')
    await expect(button(side, 'Hide sidebar')).toBeFocused()
  }
  async function returned() {
    await expect(side).toHaveCount(0)
    await expect(toggle).toBeFocused()
  }
  async function tabTo(name: string) {
    await p.keyboard.press('Tab')
    await expect(button(side, name)).toBeFocused()
  }
  await show()
  for (const name of [
    'Calendar',
    'Mail',
    'Daily brief',
    'All tasks',
    'Today',
    'Tomorrow',
    'Next 7 days',
    'Unscheduled',
    'Overdue',
    'Completed',
    'Won’t do',
    'Add list',
  ])
    await tabTo(name)
  await p.keyboard.press('Enter')
  await expect(dialog(p)).toBeVisible()
  await p.keyboard.press('Escape')
  await returned()

  await show()
  await p.keyboard.press('Shift+Tab')
  await returned()
  await show()
  await button(side, 'Expand mini calendar').press('Enter')
  await tabTo('Previous month')
  await tabTo('Next month')
  await p.keyboard.press('Tab')
  await expect(side.locator('.mini-days button[aria-pressed=true]')).toBeFocused()
  await tabTo('Filter sidebar tasks')
  await tabTo('Create task from sidebar')
  await tabTo('Connect a source')
  await tabTo('Settings')
  await p.keyboard.press('Tab')
  await returned()

  await show()
  await button(side, 'Add list').focus()
  await tabTo('Inbox')
  await p.keyboard.press('Escape')
  await returned()
})

test('the expanded sidebar and desktop menu each expose only their own actions', async ({ page }) => {
  await openSidebar(page)
  const side = sidebar(page)
  await expect(button(side, 'Settings')).toBeVisible()
  await expect(button(side, 'Arrange tasks')).toHaveCount(0)
  await expect(button(side, 'Create task from sidebar')).toHaveCount(0)
  await expect(button(page, 'Application preferences')).toHaveCount(0)
  await button(side, 'Calendar').click()
  await expect(button(page, 'Application preferences')).toBeVisible()
  await button(page, 'More options').click()
  const menu = page.locator('.pop.options')
  for (const name of ['Task without a date', 'Task lists', 'Settings'])
    await expect(button(menu, name)).toHaveCount(0)
  await expect(button(menu, 'Search')).toBeVisible()
  await expect(button(menu, 'Sources and backups')).toBeVisible()
  await expect(button(menu, 'Arrange tasks')).toBeVisible()
  await button(menu, 'Arrange tasks').click()
  await expect(page.locator('.tools-arrange')).toBeVisible()
  await button(page, 'Close tasks').click()
  await expect(page.locator('.tools-arrange')).toHaveCount(0)
})
