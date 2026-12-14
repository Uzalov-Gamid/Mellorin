import { expect, test, type Page, type Locator } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { Snapshot } from '../src/model'

const btn = (s: Page | Locator, name: string) => s.getByRole('button', { name, exact: true })
const field = (s: Page | Locator, name: string) => s.getByLabel(name, { exact: true })
const dialog = (p: Page) => p.getByRole('dialog').last()
const side = (p: Page) => p.locator('.sidebar')
const toggle = (d: Locator, name: string) => d.getByRole('switch', { name, exact: true })

async function open(p: Page) {
  if (!(await side(p).isVisible())) await btn(p, 'Toggle sidebar').click()
  await btn(side(p), 'Settings').click()
  const d = dialog(p)
  await expect(field(d, 'Language')).toBeVisible()
  return d
}
async function ready(p: Page) {
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await expect(p.getByRole('alert')).toHaveCount(0)
}
async function backup(p: Page, d: Locator) {
  await btn(d, 'Data').click()
  await btn(d, 'Import, export and backups').click()
  const file = p.waitForEvent('download')
  await btn(dialog(p), 'Full backup (.json)').click()
  return JSON.parse(await readFile(await (await file).path(), 'utf8')) as {
    version: number
    data: Snapshot
  }
}

test.beforeEach(async ({ page: p }) => {
  await p.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await p.goto('/')
  await expect(p.locator('.sidebar')).toBeVisible()
})

test('bilingual search finds controls, clears with Escape and keeps keyboard focus in settings', async ({
  page: p,
}) => {
  const d = await open(p)
  const search = field(d, 'Search settings')
  await expect(search).toBeFocused()
  await search.fill('длительность')
  await search.press('Enter')
  const duration = field(d, 'Default task duration')
  await expect(duration).toBeFocused()
  await duration.fill('75')
  await p.keyboard.press('Escape')
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await search.fill('nothing-should-match')
  await expect(d.getByText('No matching settings')).toBeVisible()
  await btn(d, 'Show all settings').click()
  await field(d, 'Language').selectOption('ru')
  const find = field(d, 'Поиск настроек')
  await p.keyboard.press('Control+f')
  await expect(find).toBeFocused()
  await find.fill('task duration')
  await expect(field(d, 'Длительность новой задачи')).toHaveValue('75')
  await find.press('Escape')
  await expect(find).toHaveValue('')
  await find.press('Escape')
  await ready(p)
  await p.reload()
  await expect(btn(side(p), 'Настройки')).toBeVisible()
})

test('desktop section navigation and shortcuts are reachable with arrow keys', async ({ page: p }) => {
  const launch = btn(side(p), 'Settings')
  await launch.press('Enter')
  const d = dialog(p)
  await expect(field(d, 'Search settings')).toBeFocused()
  await field(d, 'Search settings').press('Tab')
  await expect(btn(d, 'General')).toBeFocused()
  await p.keyboard.press('ArrowDown')
  await expect(btn(d, 'Calendar')).toHaveAttribute('aria-current', 'page')
  await expect(field(d, 'Calendar view')).toBeVisible()
  await p.keyboard.press('End')
  await expect(btn(d, 'Keyboard shortcuts')).toBeFocused()
  await expect(d.getByText('Go to date', { exact: true })).toBeVisible()
  await expect(d.locator('kbd').filter({ hasText: /^G$/ })).toHaveCount(1)
  await expect(d.locator('kbd').filter({ hasText: /^,$/ })).toHaveCount(1)
  await p.keyboard.press('Home')
  await expect(btn(d, 'General')).toHaveAttribute('aria-current', 'page')
  await p.keyboard.press('Escape')
  await ready(p)
  await expect(launch).toBeFocused()
})

test('calendar, task, planning and reminder options survive export, restore and restart', async ({
  page: p,
}) => {
  const d = await open(p)
  await field(d, 'Time format').selectOption('12')
  await field(d, 'Start week on').selectOption('0')
  await field(d, 'Sidebar width').selectOption('288')
  await toggle(d, 'Show hints on an empty calendar').uncheck()
  await btn(d, 'Calendar').click()
  await field(d, 'Calendar view').selectOption('multi')
  await field(d, 'Days in multi-day view').selectOption('5')
  await field(d, 'Time scale').selectOption('84')
  await toggle(d, 'Show weekends').uncheck()
  await field(d, 'All-day row height').selectOption('72')
  await toggle(d, 'Collapse the all-day row').check()
  await expect(field(d, 'All-day row height')).toBeDisabled()
  await toggle(d, 'Show completed tasks').uncheck()
  await toggle(d, 'Show countdowns').check()
  await toggle(d, 'Show time markers').uncheck()
  await btn(d, 'Tasks').click()
  await field(d, 'Default list').selectOption('work')
  await field(d, 'Default task duration').fill('135')
  await field(d, 'Repeat from').selectOption('completion')
  await btn(d, 'Planning').click()
  await field(d, 'Start of workday').fill('07:05')
  await field(d, 'End of workday').fill('16:40')
  await field(d, 'Minimum free time').selectOption('45')
  await field(d, 'Group tasks by').selectOption('priority')
  await toggle(d, 'Include overdue tasks').check()
  await toggle(d, 'Hide notes').check()
  await toggle(d, 'Hide hierarchy').check()
  await btn(d, 'Reminders').click()
  await toggle(d, 'Enable reminders').uncheck()
  await field(d, 'Default reminder').selectOption('0')
  await btn(d, 'Lists & layers').click()
  await field(d, 'Active layer').selectOption('2')
  await field(d, 'Layer 2').fill('Study projects')
  await btn(d, 'Apply names').click()
  const file = await backup(p, d)
  const prefs = file.data.settings[0]
  expect(prefs).toMatchObject({
    hourFormat: '12',
    weekStartsOn: 0,
    sidebarWidth: 288,
    onscreen: false,
    mode: 'multi',
    count: 5,
    zoom: 84,
    showWeekends: false,
    allDayHeight: 72,
    compactAllDay: true,
    showDone: false,
    showCountdowns: true,
    showMarkers: false,
    defaultListId: 'work',
    defaultDuration: 135,
    recurrence: 'completion',
    minGap: 45,
    workStart: 425,
    workEnd: 1000,
    arrange: { by: 'priority', overdue: true, hideNotes: true, flat: true },
    remindersEnabled: false,
    defaultReminder: 0,
    layer: 2,
  })
  expect(prefs.names[1]).toBe('Study projects')
  await dialog(p)
    .locator('input[type=file]')
    .setInputFiles({
      name: 'Settings.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(file)),
    })
  await btn(dialog(p), 'Replace and restore').click()
  await ready(p)
  await p.reload()
  await expect(p.locator('.day-cell')).toHaveCount(5)
  await expect(side(p)).toHaveCSS('width', '288px')
  await open(p)
  await expect(field(d, 'Time format')).toHaveValue('12')
  await expect(field(d, 'Start week on')).toHaveValue('0')
  await btn(d, 'Reminders').click()
  await expect(field(d, 'Default reminder')).toHaveValue('0')
  await expect(toggle(d, 'Enable reminders')).not.toBeChecked()
  await btn(d, 'Planning').click()
  await expect(field(d, 'Start of workday')).toHaveValue('7:05 AM')
  await expect(field(d, 'End of workday')).toHaveValue('4:40 PM')
  await btn(d, 'Lists & layers').click()
  await expect(field(d, 'Layer 2')).toHaveValue('Study projects')
})

test('defaults, invalid edits and reminder offset zero remain distinct', async ({ page: p }) => {
  const d = await open(p)
  await expect(field(d, 'Time format')).toHaveValue('24')
  await expect(field(d, 'Start week on')).toHaveValue('1')
  await btn(d, 'Tasks').click()
  await expect(field(d, 'Default list')).toHaveValue('')
  const duration = field(d, 'Default task duration')
  await expect(duration).toHaveValue('60')
  await duration.fill('241')
  await btn(d, 'Done').click()
  await expect(duration).toBeFocused()
  await expect(d.getByRole('alert')).toContainText('5 to 240')
  await duration.press('Escape')
  await expect(duration).toHaveValue('60')
  await duration.fill('4')
  await btn(d, 'Revert').click()
  await expect(duration).toHaveValue('60')
  await duration.fill('5')
  await btn(d, 'Planning').click()
  const start = field(d, 'Start of workday'),
    end = field(d, 'End of workday')
  await expect(start).toHaveValue('09:00')
  await expect(end).toHaveValue('18:00')
  await start.fill('18:00')
  await expect(d.getByRole('alert')).toContainText('same day')
  await btn(d, 'Done').click()
  await expect(end).toBeFocused()
  await end.fill('23:59')
  await expect(d.getByRole('alert')).toHaveCount(0)
  await btn(d, 'Reminders').click()
  await expect(toggle(d, 'Enable reminders')).toBeChecked()
  await expect(field(d, 'Default reminder')).toHaveValue('')
  await field(d, 'Default reminder').selectOption('1440')
  await field(d, 'Default reminder').selectOption('')
  await btn(d, 'Lists & layers').click()
  await field(d, 'Layer 1').fill('  ')
  await btn(d, 'Done').click()
  await expect(d.getByRole('alert')).toContainText('name')
  await field(d, 'Layer 1').fill('  Exercise  ')
  await btn(d, 'Done').click()
  await ready(p)
  await p.reload()
  await open(p)
  const prefs = (await backup(p, d)).data.settings[0]
  expect(prefs).toMatchObject({ defaultDuration: 5, workStart: 1080, workEnd: 1439 })
  expect(prefs.defaultReminder).toBeUndefined()
  expect(prefs.names[0]).toBe('Exercise')
})

test('lists remain editable from the archive and the example stays separate', async ({ page: p }) => {
  const d = await open(p)
  await btn(d, 'Lists & layers').click()
  await btn(d, 'Edit list Study').click()
  await field(d, 'Archive this list').check()
  await btn(d, 'Save').click()
  await ready(p)
  await open(p)
  await btn(d, 'Tasks').click()
  await expect(field(d, 'Default list').locator('option[value=study]')).toHaveCount(0)
  await btn(d, 'Lists & layers').click()
  await expect(d.getByText('Archived lists', { exact: true })).toBeVisible()
  await btn(d, 'Edit list Study').click()
  await field(d, 'Archive this list').uncheck()
  await btn(d, 'Save').click()
  await ready(p)
  await expect(btn(side(p), 'Study')).toBeVisible()
  await open(p)
  await btn(d, 'Data').click()
  await btn(d, 'Explore an example week').click()
  await expect(btn(p, 'Exit example')).toBeVisible()
  await btn(p, 'Exit example').click()
  await expect(btn(side(p), 'Study')).toBeVisible()
})

test('compact Russian settings fit without horizontal scrolling and preserve valid times', async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 360, height: 580 })
  await expect(side(p)).toBeHidden()
  const d = await open(p)
  await field(d, 'Language').selectOption('ru')
  const jump = field(d, 'Раздел настроек')
  for (const id of [
    'general',
    'calendar',
    'tasks',
    'planning',
    'reminders',
    'lists',
    'data',
    'shortcuts',
  ]) {
    await jump.selectOption(id)
    await expect(btn(d, 'Готово')).toBeInViewport()
    expect(
      await d.evaluate((el) =>
        [
          el,
          ...el.querySelectorAll(
            '.pref-rail,.pref-body,.pref-scroll,.pref-group,.pref-row,.pref-footer',
          ),
        ].every((v) => v.scrollWidth <= v.clientWidth + 1),
      ),
    ).toBe(true)
  }
  await jump.selectOption('planning')
  await field(d, 'Начало рабочего дня').fill('00:00')
  await field(d, 'Конец рабочего дня').fill('00:01')
  await jump.selectOption('reminders')
  await expect(field(d, 'Напоминание по умолчанию')).toHaveValue('')
  await field(d, 'Напоминание по умолчанию').selectOption('1440')
  await btn(d, 'Готово').click()
  await ready(p)
  await p.reload()
  await btn(p, 'Боковая панель').click()
  await btn(side(p), 'Настройки').click()
  await jump.selectOption('planning')
  await expect(field(d, 'Начало рабочего дня')).toHaveValue('00:00')
  await expect(field(d, 'Конец рабочего дня')).toHaveValue('00:01')
  await jump.selectOption('reminders')
  await expect(field(d, 'Напоминание по умолчанию')).toHaveValue('1440')
})
