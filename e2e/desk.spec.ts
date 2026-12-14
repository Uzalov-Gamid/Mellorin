import { test, expect, type Locator, type Page } from '@playwright/test'
import { choose } from './choose'

const day = '2030-04-15'
const start = new Date(day + 'T10:27:00+03:00')
const button = (p: Page | Locator, name: string) => p.getByRole('button', { name, exact: true })
const field = (p: Page | Locator, name: string) => p.getByLabel(name, { exact: true })
const sheet = (p: Page) => p.getByRole('dialog')
const json = (name: string, content: unknown) => ({
  name: name + '.json',
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(content)),
})

async function load(p: Page) {
  await p.clock.setFixedTime(start)
  await p.goto('/')
  await expect(p.locator('.welcome')).toBeVisible()
}
async function saved(p: Page) {
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await expect(p.getByRole('alert')).toHaveCount(0)
}
async function capture(p: Page, title: string) {
  await button(p, 'Create').click()
  const d = sheet(p)
  await field(d, 'Title').fill(title)
  await button(d, 'Create').click()
  await expect(sheet(p)).toHaveCount(0)
  await saved(p)
}
async function visit(p: Page, name: string) {
  if (!(await p.locator('.sidebar').isVisible())) await button(p, 'Toggle sidebar').click()
  const tools = button(p.locator('.sidebar'), 'Tools')
  if ((await tools.getAttribute('aria-expanded')) === 'false') await tools.click()
  await button(p.locator('.sidebar'), name).click()
  await expect(p.locator('.desk-bar h1')).toHaveText(name)
}

test('countdowns and annual birthdays are isolated, pinned, editable from all-day, and reopen', async ({
  page: p,
}) => {
  await load(p)
  await visit(p, 'Countdown')
  await button(p, 'Add countdown or birthday').click()
  const d = sheet(p)
  await field(d, 'Title').fill('Opening night')
  await button(d, 'Create').click()
  await p.getByRole('tab', { name: 'Countdowns' }).press('ArrowRight')
  await expect(p.getByRole('tab', { name: 'Birthdays' })).toHaveAttribute('aria-selected', 'true')
  await button(p, 'Add countdown or birthday').click()
  await expect(field(d, 'Year (optional)')).toHaveValue('')
  await field(d, 'Title').fill('Morgan')
  await field(d, 'Day').fill('31')
  await field(d, 'Month').fill('4')
  await button(d, 'Create').click()
  await expect(d.getByRole('alert')).toBeVisible()
  await field(d, 'Day').fill('15')
  await button(d, 'Create').click()
  await button(p, 'Pin · Morgan').click()
  await p.getByRole('tab', { name: 'All', exact: true }).click()
  await expect(p.locator('.desk-date').first()).toContainText('Morgan')
  await field(p, 'Show in the all-day row').check()
  await button(p, 'Back to calendar').click()
  await saved(p)
  const cell = p.locator('.all-cell[data-day="' + day + '"]')
  await expect(cell.locator('.desk-all-event')).toHaveCount(2)
  await button(cell, 'Countdown · Opening night').click()
  await field(d, 'Title').fill('New schedule')
  await button(d, 'Save').click()
  await saved(p)
  await p.reload()
  await expect(button(p, 'Countdown · New schedule')).toBeVisible()
  await visit(p, 'Countdown')
  await expect(button(p, 'Unpin · Morgan')).toBeVisible()
  await button(p, 'Import dates').click()
  await field(d, 'JSON file').setInputFiles(
    json('cards', { local: [{ id: 'one', kind: 'birthday', date: '02-29', title: 'Leap Day' }] }),
  )
  await button(d, 'Import').click()
  await expect(p.locator('.desk-date')).toHaveCount(3)
  await expect(p.locator('.desk-date').filter({ hasText: 'Leap Day' })).toContainText('28 February 2031')
  await button(p, 'Import dates').click()
  await field(d, 'JSON file').setInputFiles(
    json('cards', { local: [{ id: 'one', kind: 'birthday', date: '02-29', title: 'Leap Day' }] }),
  )
  await expect(d).toContainText('Nothing new to add')
  await p.keyboard.press('Escape')
  await expect(d).toHaveCount(0)
  await expect(p.locator('.desk-bar h1')).toHaveText('Countdown')
})

test('a yearless leap-day birthday shows the next valid date in Russian', async ({ page }) => {
  await load(page)
  await page.evaluate(async (storage) => {
    const { load, save, native } = await import(storage)
    if (native) throw new Error('Browser fixtures only')
    const store = await load(false)
    await save(store, {
      ...store.data,
      settings: [{ ...store.data.settings[0], language: 'ru', area: 'countdowns' }],
      countdowns: [{ id: 'one', kind: 'birthday', date: '02-29', title: 'День рождения' }],
    })
  }, '/src/storage.ts')
  await page.reload()
  await expect(page.locator('.desk-date')).toContainText('28 февраля 2031')
})

test('timer persists paused work, settles a deadline off-screen and logs a second stopwatch session', async ({
  page: p,
}) => {
  await p.clock.install({ time: start })
  await p.goto('/')
  await capture(p, 'Sketch a tree')
  await visit(p, 'Focus')
  const d = sheet(p)
  await button(p, 'Pomodoro duration').click()
  await field(d, 'Duration in minutes').fill('2')
  await button(d, 'Save').click()
  await button(p, 'Choose a task').click()
  await field(d, 'Find a task').fill('Sketch')
  await d.locator('.desk-task-options button').filter({ hasText: 'Sketch a tree' }).click()
  await button(p, 'Start').click()
  await p.clock.fastForward(30_000)
  await button(p, 'Pause').click()
  await saved(p)
  await p.reload()
  await expect(button(p, 'Resume')).toBeVisible()
  const frozen = await p.getByRole('timer').innerText()
  await p.clock.fastForward(180_000)
  await expect(p.getByRole('timer')).toHaveText(frozen)
  await button(p, 'Resume').click()
  await button(p, 'Back to calendar').click()
  await p.clock.fastForward(180_000)
  await saved(p)
  await visit(p, 'Focus')
  await expect(p.locator('.desk-session')).toHaveCount(1)
  await expect(p.locator('.desk-session')).toContainText('Sketch a tree')
  await expect(p.locator('.desk-session')).toContainText('2 min')
  await button(p, 'Stopwatch').click()
  await button(p, 'Start').click()
  await p.clock.fastForward(65_000)
  await button(p, 'Finish').click()
  await expect(p.locator('.desk-session')).toHaveCount(2)
  await saved(p)
  await p.reload()
  await expect(p.locator('.desk-session')).toHaveCount(2)
  await expect(p.locator('.desk-stats dd').first()).toHaveText('3 min')
})

test('planner schedules a single existing task and markers reflect occupied time', async ({
  page: p,
}) => {
  await load(p)
  await capture(p, 'Plan an outing')
  await visit(p, 'Day planner')
  await p.locator('.desk-candidates button').filter({ hasText: 'Plan an outing' }).click()
  await button(p, 'Duration').click()
  const d = sheet(p)
  await field(d, 'Duration in minutes').fill('45')
  await button(d, 'Save').click()
  await expect(p.locator('.desk-booking')).toContainText('10:28–11:13')
  await button(p, 'Schedule here').click()
  await expect(p.locator('.desk-candidates button')).toHaveCount(0)
  await button(p, 'Add time marker').click()
  await field(d, 'Title').fill('Preparation')
  await field(d, 'Time').fill('10:30')
  await expect(d).toContainText('11:13–24:00')
  await button(d, 'Save').click()
  await button(p, 'Import times').click()
  await field(d, 'JSON file').setInputFiles(json('partial', { date: day, times: { Fajr: '05:15' } }))
  await expect(d.getByRole('alert')).toBeVisible()
  await field(d, 'JSON file').setInputFiles(
    json('all', {
      date: day,
      times: { Фаджр: '05:15', Зухр: '12:00', Аср: '15:45', Магриб: '18:30', Иша: '20:00' },
    }),
  )
  await expect(d.locator('.desk-import-row')).toHaveCount(5)
  await button(d, 'Import').click()
  await button(p, 'Back to calendar').click()
  await saved(p)
  await p.reload()
  await expect(p.locator('.event-body').filter({ hasText: 'Plan an outing' })).toHaveCount(1)
  await button(p, 'Preparation 10:30').click()
  await expect(d).toContainText('11:13–24:00')
  await p.keyboard.press('Escape')
  await expect(d).toHaveCount(0)
  await expect(p.locator('.desk-marker-dot')).toHaveCount(6)
  await button(p, 'Dhuhr 12:00').click()
  await expect(d).toContainText('12:00–24:00')
  await p.keyboard.press('Escape')
  await expect(p.locator('.desk-marker-dot')).toHaveCount(6)
})

test('sleep and nutrition stay on the selected day and remain usable in a small Russian window', async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 360, height: 640 })
  await load(p)
  await button(p, 'Toggle sidebar').click()
  await button(p, 'Settings').click()
  const d = sheet(p)
  await choose(field(d, 'Language'), 'ru')
  await button(d, 'Готово').click()
  await button(p, 'Боковая панель').click()
  await button(p, 'План дня').click()
  await button(p, 'Записать сон').click()
  await field(d, 'Отбой').fill('23:30')
  await field(d, 'Подъём').fill('07:15')
  await button(d, 'Сохранить').click()
  await expect(p.locator('.desk-day')).toContainText('7 ч 45 мин')
  await button(p, 'Завтрак').click()
  await field(d, 'Калории').fill('320')
  await button(d, 'Сохранить').click()
  await button(p, 'Ужин').click()
  await button(d, 'Сохранить').click()
  await button(p, 'Цель на день').click()
  await field(d, 'Цель на день, ккал').fill('2000')
  await button(d, 'Сохранить').click()
  await expect(p.locator('.desk-day')).toContainText('320 ккал / 2000 ккал')
  await expect(p.locator('.desk-day')).toContainText('Без подсчёта калорий · 1')
  await saved(p)
  await p.reload()
  await expect(p.locator('.desk-day')).toContainText('7 ч 45 мин')
  await expect(p.locator('.desk-day')).toContainText('320 ккал / 2000 ккал')
  await button(p, 'Следующий день').click()
  await expect(button(p, 'Завтрак')).toBeDisabled()
  await expect(p.locator('.desk-scroll')).not.toContainText('320 ккал')
  expect(await p.locator('.desk-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(
    3,
  )
})

test('legacy dates, history and meals are previewed locally, merged once and remain after restart', async ({
  page: p,
}) => {
  await load(p)
  await visit(p, 'Countdown')
  const d = sheet(p)
  const file = field(d, 'JSON file')
  const snapshot = json('snapshot', {
    countdown: [{ id: 'one', kind: 'countdown', title: 'Before', date: day }],
    focusHistory: [
      {
        id: 'timed',
        mode: 'stopwatch',
        startedAt: start.getTime() - 60000,
        endedAt: start.getTime(),
        durationMs: 60000,
        task: { id: null, title: 'Drawing' },
      },
    ],
    activity: { rows: { History: [{ date: day, title: 'One work session' }] } },
    sleepWeek: {
      days: [
        { date: day, done: { spans: [['2030-04-14T22:15:00+03:00', '2030-04-15T07:00:00+03:00']] } },
      ],
    },
  })
  const changes = json('countdown-local', {
    version: 1,
    local: [],
    overrides: [{ id: 'one', pinned: true, title: 'Edited' }],
  })
  await button(p, 'Import dates').click()
  await file.setInputFiles([changes, snapshot])
  await expect(d.locator('.desk-import-row')).toContainText('Edited')
  await button(d, 'Import').click()
  await expect(button(p, 'Unpin · Edited')).toBeVisible()
  await visit(p, 'Focus')
  await button(p, 'Import focus history').click()
  await file.setInputFiles(snapshot)
  await expect(d.locator('.desk-import-row')).toContainText('Drawing')
  await button(d, 'Import').click()
  await expect(p.locator('.desk-session')).toHaveCount(1)
  await button(p, 'Import focus history').click()
  await file.setInputFiles(snapshot)
  await expect(d).toContainText('Nothing new to add')
  await p.keyboard.press('Escape')
  await visit(p, 'Day planner')
  await button(p, 'Import day history').click()
  await file.setInputFiles(snapshot)
  await button(d, 'Import').click()
  await expect(p.locator('.desk-day')).toContainText('8 h 45 min')
  await p.locator('button.desk-map-cell').first().click()
  await expect(p.locator('.desk-activity')).toContainText('One work session')
  await button(p, 'Import day history').click()
  await file.setInputFiles(json('journal', { days: { [day]: { meals: { Обед: 472, Ужин: null } } } }))
  await button(d, 'Import').click()
  await expect(button(p, 'Lunch')).toContainText('472 kcal')
  await saved(p)
  await p.reload()
  await expect(button(p, 'Lunch')).toContainText('472 kcal')
  await expect(p.locator('.desk-day')).toContainText('8 h 45 min')
  await expect(button(p, 'Dinner')).toContainText('Recorded')
  await button(p, 'Next day').click()
  await expect(field(p, 'Free time')).toHaveAttribute('value', '0')
  await expect(field(p, 'Free time')).toContainText('08:00–24:00')
  await field(p, 'Look for time from').fill('06:20')
  await expect(field(p, 'Free time')).toContainText('06:20–24:00')
})

async function secondDesk(p: Page, name: string) {
  await button(p, 'More options').click()
  const ready = p.waitForEvent('popup')
  await button(p, 'Open calendar in new window').click()
  const q = await ready
  await expect(q.locator('.grid-wrap')).toBeVisible()
  await visit(p, name)
  await saved(p)
  await visit(q, name)
  await saved(q)
  return q
}
async function conflict(q: Page, save = 'Save') {
  const d = sheet(q)
  await expect(d.getByRole('alert')).toContainText('changed in another window')
  await expect(button(d, save)).toBeDisabled()
  await d.locator('form').evaluate((form) => (form as HTMLFormElement).requestSubmit())
  await expect(d).toBeVisible()
}
test('a stale countdown cannot replace or remove a newer edit in another window', async ({
  page: p,
}) => {
  await load(p)
  await visit(p, 'Countdown')
  await button(p, 'Add countdown or birthday').click()
  await field(sheet(p), 'Title').fill('Opening')
  await button(sheet(p), 'Create').click()
  await button(p, 'Back to calendar').click()
  await saved(p)
  const q = await secondDesk(p, 'Countdown')
  await q.locator('.desk-date-main').click()
  await field(sheet(q), 'Title').fill('Draft')
  await button(sheet(q), 'Remove event').click()
  await p.locator('.desk-date-main').click()
  await field(sheet(p), 'Title').fill('First saved')
  await button(sheet(p), 'Save').click()
  await saved(p)
  await conflict(q)
  await expect(button(sheet(q), 'Remove')).toBeDisabled()
  await expect(field(sheet(q), 'Title')).toHaveValue('Draft')
  await button(sheet(q), 'Cancel').click()
  await expect(q.locator('.desk-date-main')).toContainText('First saved')
  await q.locator('.desk-date-main').click()
  await p.locator('.desk-date-main').click()
  await button(sheet(p), 'Remove event').click()
  await button(sheet(p), 'Remove').click()
  await saved(p)
  await conflict(q)
  await button(sheet(q), 'Cancel').click()
  await q.reload()
  await visit(q, 'Countdown')
  await expect(q.locator('.desk-date-main')).toHaveCount(0)
})

test('meal and sleep drafts reject only concurrent updates to the same entry', async ({ page: p }) => {
  await load(p)
  const q = await secondDesk(p, 'Day planner')
  await button(q, 'Breakfast').click()
  await field(sheet(q), 'Calories').fill('300')
  await button(p, 'Lunch').click()
  await field(sheet(p), 'Calories').fill('580')
  await button(sheet(p), 'Save').click()
  await expect(q.locator('.desk-day')).toContainText('580 kcal')
  await expect(button(sheet(q), 'Save')).toBeEnabled()
  await button(sheet(q), 'Save').click()
  await expect(p.locator('.desk-day')).toContainText('880 kcal')
  await button(q, 'Breakfast').click()
  await field(sheet(q), 'Calories').fill('250')
  await button(p, 'Breakfast').click()
  await field(sheet(p), 'Calories').fill('450')
  await button(sheet(p), 'Save').click()
  await conflict(q)
  await expect(button(sheet(q), 'Uncheck')).toBeDisabled()
  await button(sheet(q), 'Cancel').click()
  await expect(q.locator('.desk-day')).toContainText('1030 kcal')
  for (const a of [q, p]) {
    await button(a, 'Record sleep').click()
    await field(sheet(a), 'Bedtime').fill('23:30')
    await field(sheet(a), 'Wake-up time').fill(a === p ? '07:00' : '08:10')
  }
  await button(sheet(p), 'Save').click()
  await conflict(q)
  await button(sheet(q), 'Cancel').click()
  await q.reload()
  await visit(q, 'Day planner')
  await expect(q.locator('.desk-day')).toContainText('7 h 30 min')
  await expect(q.locator('.desk-day')).toContainText('1030 kcal')
})

test('a changed marker cannot be overwritten by a stale sheet or a pending times import', async ({
  page: p,
}) => {
  await load(p)
  const q = await secondDesk(p, 'Day planner')
  const times = { Fajr: '05:15', Dhuhr: '12:00', Asr: '15:45', Maghrib: '18:30', Isha: '20:00' }
  for (const a of [q, p]) {
    await button(a, 'Import times').click()
    await field(sheet(a), 'JSON file').setInputFiles(json('times', { date: day, times }))
    await expect(sheet(a).locator('.desk-import-row')).toHaveCount(5)
  }
  await button(sheet(p), 'Import').click()
  await conflict(q, 'Import')
  await button(sheet(q), 'Cancel').click()
  for (const a of [q, p]) {
    await a.locator('.desk-mark-list button').filter({ hasText: 'Fajr' }).click()
    await field(sheet(a), 'Time').fill(a === p ? '05:20' : '05:30')
  }
  await button(sheet(p), 'Save').click()
  await conflict(q)
  await expect(button(sheet(q), 'Remove marker')).toBeDisabled()
  await button(sheet(q), 'Cancel').click()
  await expect(q.locator('.desk-mark-list')).toContainText('05:20')
})

test('timer duration is protected while the focus editor is open in another window', async ({
  page: p,
}) => {
  await load(p)
  const q = await secondDesk(p, 'Focus')
  for (const a of [q, p]) {
    await button(a, 'Pomodoro duration').click()
    await field(sheet(a), 'Duration in minutes').fill(a === p ? '20' : '15')
  }
  await button(sheet(p), 'Save').click()
  await conflict(q)
  await button(sheet(q), 'Cancel').click()
  await button(q, 'Pomodoro duration').click()
  await expect(field(sheet(q), 'Duration in minutes')).toHaveValue('20')
})

test('two focus windows settle one timer exactly once and keep accepting changes', async ({
  page: p,
}) => {
  await p.clock.install({ time: start })
  await p.goto('/')
  const q = await secondDesk(p, 'Focus')
  await button(p, 'Pomodoro duration').click()
  await field(sheet(p), 'Duration in minutes').fill('1')
  await button(sheet(p), 'Save').click()
  await saved(p)
  await button(p, 'Start').click()
  await saved(p)
  await expect(button(q, 'Pause')).toBeVisible()
  await p.clock.fastForward(62100)
  for (const a of [p, q]) {
    await expect(a.locator('.desk-session')).toHaveCount(1)
    await saved(a)
  }
  await button(q, 'Stopwatch').click()
  await saved(q)
  await expect(button(p, 'Stopwatch')).toHaveAttribute('aria-pressed', 'true')
  await button(p, 'Pomodoro').click()
  await saved(p)
  await expect(button(q, 'Pomodoro')).toHaveAttribute('aria-pressed', 'true')
  await p.reload()
  await expect(p.locator('.desk-session')).toHaveCount(1)
})

for (const redo of [false, true])
  test(
    (redo ? 'redo' : 'undo') + ' after matching Countdown navigation keeps another tab’s work',
    async ({ page: p, context }) => {
      await load(p)
      await capture(p, 'Local entry')
      if (redo) {
        await button(p.locator('.toolbar'), 'Undo').click()
        await saved(p)
      }
      // An independent tab receives no popout revision messages. Both tabs then
      // request the same change to the workspace from different base revisions.
      const other = await context.newPage()
      await other.goto('/')
      await capture(other, 'Second window entry')
      await visit(other, 'Countdown')
      await saved(other)
      await visit(p, 'Countdown')
      await saved(p)
      await button(p, 'Back to calendar').click()
      await saved(p)
      await p.keyboard.press(redo ? 'Control+Shift+z' : 'Control+z')
      await saved(p)
      await p.reload()
      await button(p, 'Search').click()
      await field(sheet(p), 'Search tasks').fill('Second window entry')
      await expect(sheet(p).locator('.row-body')).toContainText('Second window entry')
    },
  )
