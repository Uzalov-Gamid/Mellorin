import { openSidebar } from './choose'
import { expect, test, type Locator, type Page } from '@playwright/test'
import type { Task } from '../src/model'

const btn = (root: Locator | Page, name: string) => root.getByRole('button', { name, exact: true })
const field = (root: Locator, name: string) => root.getByLabel(name, { exact: true })
const dialog = (page: Page) => page.getByRole('dialog').last()

async function loadWork(page: Page, width = 1440) {
  await page.setViewportSize({ width, height: 900 })
  await page.clock.setFixedTime(new Date('2030-04-17T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
  await page.evaluate(async (dir) => {
    const { native, load, save } = await import(dir + 'storage.ts')
    if (native) throw new Error('Browser fixtures only')
    const { empty, newTask } = await import(dir + 'model.ts')
    const data = empty(false)
    data.lists.find((l: { id: string }) => l.id === 'work').sections = [
      { id: 'prep', title: 'Preparation' },
      { id: 'draft', title: 'Design' },
      { id: 'review', title: 'Review' },
    ]
    const day = '2030-04-17'
    data.tasks.push(
      {
        ...newTask('work', day, 540, 'Prepare slides'),
        section: 'prep',
        duration: 105,
        notes: 'Lead with the new weekly view.',
        tags: ['draft', 'slides'],
        checks: [
          { id: 'one', title: 'Chart', done: true },
          { id: 'two', title: 'Figures', done: false },
        ],
      },
      {
        ...newTask('work', null, null, 'Brainstorm'),
        section: 'prep',
        duration: 45,
        notes: 'Bring one concrete example.',
      },
      {
        ...newTask('work', day, 675, 'Standup https://meet.google.com/abc-defg-hij?token=sample'),
        section: 'draft',
        duration: 30,
      },
      {
        ...newTask('work', day, 750, 'Sketches'),
        section: 'draft',
        duration: 90,
        rule: 'FREQ=DAILY;COUNT=4',
      },
      {
        ...newTask(
          'work',
          day,
          930,
          'Check the handover and confirm the revised launch sequence with everyone on the team',
        ),
        section: 'review',
        priority: 3,
        duration: 30,
        tags: ['launch'],
      },
      { ...newTask('work', day, 1080, 'Milestone'), section: 'review', duration: 0 },
    )
    Object.assign(data.settings[0], { theme: 'dark', language: 'en' })
    await save(await load(false), data)
  }, '/src/')
  await page.reload()
  await openSidebar(page)
  await btn(page.locator('.sidebar'), 'Work').click()
  const main = page.locator('.list-workspace')
  await expect(main.locator('.list-card')).toHaveCount(6)
  return main
}
async function saved(page: Page, title: string): Promise<Task> {
  return page.evaluate(
    async ({ title, dir }) => {
      const { native, load } = await import(dir + 'storage.ts')
      if (native) throw new Error('Browser fixtures only')
      return (await load(false)).data.tasks.find((t: Task) => t.title === title)
    },
    { title, dir: '/src/' },
  )
}
test('schedule from a list follows the day preview, keeps duration, and can be undone', async ({
  page,
}, info) => {
  const main = await loadWork(page)
  const day = page.locator('#list-day')
  await btn(day, 'Next day').click()
  await page.screenshot({ animations: 'disabled', path: info.outputPath('list.png') })
  await btn(main, 'Schedule · Brainstorm').click()
  const d = dialog(page)
  await expect(field(d, 'Date')).toHaveValue('2030-04-18')
  await expect(field(d, 'Duration in minutes')).toHaveValue('45')
  await field(d, 'Duration in minutes').fill('999999999999999')
  await expect(btn(d, 'Apply')).toBeDisabled()
  await field(d, 'Duration in minutes').fill('45')
  await field(d, 'Start').fill('23:45')
  await expect(d.getByRole('status')).toContainText('00:30')
  await page.screenshot({ animations: 'disabled', path: info.outputPath('schedule.png') })
  await btn(d, 'Apply').click()
  await expect
    .poll(() => saved(page, 'Brainstorm'))
    .toMatchObject({ date: '2030-04-18', start: 1425, duration: 45 })
  await page.keyboard.press('Meta+z')
  await expect
    .poll(() => saved(page, 'Brainstorm'))
    .toMatchObject({ date: null, start: null, duration: 45 })
})

test('three sections fit the default board, quick scheduling respects a point and a single recurring day', async ({
  page,
}, info) => {
  const main = await loadWork(page)
  await btn(main, 'Board').click()
  await expect(page.locator('#list-day')).toBeVisible()
  const board = main.locator('.list-scroll')
  const groups = board.locator('.list-group')
  await expect(groups).toHaveCount(3)
  await page.screenshot({ animations: 'disabled', path: info.outputPath('board.png') })
  const third = (await groups.nth(2).boundingBox())!
  const viewport = (await board.boundingBox())!
  expect(third.x + third.width).toBeLessThanOrEqual(viewport.x + viewport.width + 1)
  await btn(board, 'Schedule · Milestone').click()
  const d = dialog(page)
  await expect(field(d, 'Duration in minutes')).toHaveValue('0')
  await field(d, 'Start').fill('18:15')
  await btn(d, 'Apply').click()
  await expect.poll(() => saved(page, 'Milestone')).toMatchObject({ start: 1095, duration: 0 })
  await btn(board, 'Schedule · Sketches').click()
  await field(d, 'Start').fill('13:30')
  await btn(d, 'Apply').click()
  await btn(d, 'Only this occurrence').click()
  await expect
    .poll(() => saved(page, 'Sketches'))
    .toMatchObject({
      start: 750,
      duration: 90,
      rule: 'FREQ=DAILY;COUNT=4',
      skip: { '2030-04-17': { start: 810 } },
    })
  await page.reload()
  await expect(page.locator('.list-card').filter({ hasText: 'Sketches' })).toContainText('13:30')
})

test('timeline keeps a per-list range and date, folds sections and schedules an undated item', async ({
  page,
}, info) => {
  const main = await loadWork(page)
  await btn(main, 'Timeline').click()
  await expect(page.locator('#list-day')).toBeVisible()
  await btn(main, '7 days').click()
  const days = main.locator('.time-axis button')
  await expect(days).toHaveCount(7)
  const first = await days.first().getAttribute('title')
  await page.screenshot({ animations: 'disabled', path: info.outputPath('timeline.png') })
  const rows = main.locator('.time-row')
  await expect(rows).toHaveCount(5)
  await btn(main, 'Collapse or expand Preparation · Scheduled').click()
  await expect(rows).toHaveCount(4)
  await btn(main, 'Collapse or expand Preparation · Scheduled').click()
  await btn(main, '14 days').click()
  await expect(days).toHaveCount(14)
  await expect(days.first()).toHaveAttribute('title', first!)
  await page.reload()
  await expect(days).toHaveCount(14)
  await btn(main, '7 days').click()
  await expect(days).toHaveCount(7)
  await btn(main, 'Schedule · Brainstorm').click()
  const d = dialog(page)
  await field(d, 'Start').fill('15:00')
  await field(d, 'Duration in minutes').fill('75')
  await btn(d, 'Apply').click()
  await expect(rows).toHaveCount(6)
  await expect
    .poll(() => saved(page, 'Brainstorm'))
    .toMatchObject({ date: '2030-04-17', start: 900, duration: 75 })
  await page.reload()
  await expect(days).toHaveCount(7)
})

test('a pinned agenda stays alongside the task editor at 1600 and 1728 pixels', async ({
  page,
}, info) => {
  const main = await loadWork(page, 1600)
  const day = page.locator('#list-day')
  await btn(day, 'Keep day visible').click()
  for (const width of [1600, 1728]) {
    await page.setViewportSize({ width, height: 900 })
    await main.locator('.card-title').filter({ hasText: 'Prepare slides' }).click()
    const editor = page.locator('dialog[data-editor-position="panel"][open]')
    await expect(editor).toBeVisible()
    await expect(day).toBeVisible()
    await page.screenshot({ animations: 'disabled', path: info.outputPath('pinned-' + width + '.png') })
    const list = (await main.locator('.list-scroll').boundingBox())!
    const agenda = (await day.boundingBox())!
    expect(list.x + list.width).toBeLessThanOrEqual(agenda.x + 1)
    expect(agenda.x + agenda.width).toBeLessThanOrEqual((await editor.boundingBox())!.x)
    await btn(editor, 'Cancel').click()
    await expect(btn(day, 'Keep day visible')).toHaveAttribute('aria-pressed', 'true')
  }
})
