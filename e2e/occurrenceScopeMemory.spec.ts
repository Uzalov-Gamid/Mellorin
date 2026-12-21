import { test, expect, type Page, type Locator } from '@playwright/test'
import type { Task, Occurrence } from '../src/model'
import { openSources, choose } from './choose'

const date = (n: number) => '2030-04-' + n
const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const dialog = (p: Page) => p.getByRole('dialog').last()
const card = (p: Page, original = 17) => p.locator(`.day-cell .event[data-key$="@${date(original)}"]`)
const body = (p: Page, original = 17) => card(p, original).locator('.event-body')
const one = (p: Page) => button(dialog(p), 'Only this occurrence')
const toolbar = (p: Page, action: 'Undo' | 'Redo') => button(p.locator('.toolbar'), action).click()

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})

async function series(p: Page) {
  await p.keyboard.press('n')
  const d = dialog(p)
  const field = (name: string) => d.getByLabel(name, { exact: true })
  await field('Title').fill('Rehearsal')
  await button(d, 'Set time').click()
  await field('Start').fill('10:00')
  await field('End').fill('10:45')
  await choose(field('Repeat'), { label: 'Daily' })
  await field('Repeat until').fill(date(19))
  await button(d, 'Create').click()
  await expect(p.locator('.day-cell .event')).toHaveCount(5)
}

async function drag(p: Page, minutes: number, original = 17, resize = false) {
  const grip = resize ? card(p, original).locator('.handle.lower') : body(p, original)
  await grip.scrollIntoViewIfNeeded()
  const b = (await grip.boundingBox())!
  const x = b.x + b.width / 2,
    y = b.y + b.height / 2
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x, y + (minutes * 64) / 60, { steps: 8 })
  await p.mouse.up()
}

async function saved(p: Page) {
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await expect(p.getByRole('alert')).toHaveCount(0)
}

// Compare by original identity, even after the edited item shares Tuesday with another repeat.
async function check(p: Page, change: Partial<Occurrence> | null = {}, single = true) {
  await saved(p)
  const actual = await p.evaluate(
    async ([storage, model]) => {
      const { native, load } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      const { expand } = await import(model)
      const tasks: Task[] = (await load(false)).data.tasks
      const rows: Occurrence[] = expand(tasks, '2030-04-01', '2030-05-01')
      return rows
        .sort((a, b) => a.original!.localeCompare(b.original!))
        .map((o) => ({
          original: o.original,
          date: o.date,
          title: o.title,
          start: o.start,
          duration: o.duration,
          priority: o.priority,
          single: !!tasks.find((t) => t.id === o.id)?.skip[o.original!]?.single,
        }))
    },
    ['/src/storage.ts', '/src/model.ts'],
  )
  expect(actual).toEqual(
    [15, 16, 17, 18, 19]
      .filter((n) => n !== 17 || change !== null)
      .map((n) => ({
        original: date(n),
        date: date(n),
        title: 'Rehearsal',
        start: 600,
        duration: 45,
        priority: 0,
        single: n === 17 && single,
        ...(n === 17 ? change : {}),
      })),
  )
}

async function separate(p: Page) {
  await series(p)
  await drag(p, 60)
  await one(p).click()
  await check(p, { start: 660 })
}

test('remember one drag through undo, redo, restart, resizing, editing and quick actions', async ({
  page: p,
}) => {
  await separate(p)
  await toolbar(p, 'Undo')
  await check(p, {}, false)
  await drag(p, 30)
  await expect(one(p)).toBeVisible()
  await button(dialog(p), 'Cancel').click()
  await toolbar(p, 'Redo')
  await check(p, { start: 660 })
  await p.reload()
  await drag(p, 30)
  await check(p, { start: 690 })
  await drag(p, 15, 17, true)
  await check(p, { start: 690, duration: 60 })
  await body(p).click()
  await dialog(p).getByLabel('Title', { exact: true }).fill('Solo')
  await button(dialog(p), 'Save').click()
  const solo = { start: 690, duration: 60, title: 'Solo' }
  await check(p, solo)
  await body(p).click({ button: 'right' })
  await p.getByRole('menuitem', { name: 'Tomorrow', exact: true }).click()
  const moved = { ...solo, date: date(16) }
  await check(p, moved)
  await toolbar(p, 'Undo')
  await check(p, solo)
  await toolbar(p, 'Redo')
  await check(p, moved)
  await p.reload()
  await expect(p.locator(`.day-cell[data-day="${date(16)}"] .event`)).toHaveCount(2)
  await body(p).click({ button: 'right' })
  await p.getByRole('menuitemradio', { name: 'High', exact: true }).click()
  await check(p, { ...moved, priority: 3 })
  await drag(p, 15, 16)
  await expect(one(p)).toBeVisible()
  await button(dialog(p), 'Cancel').click()
  await check(p, { ...moved, priority: 3 })
})

test('an explicit priority scope carries over to drag, but changing the rule still needs a decision', async ({
  page: p,
}) => {
  await series(p)
  await body(p).click({ button: 'right' })
  await p.getByRole('menuitemradio', { name: 'High', exact: true }).click()
  await one(p).click()
  await check(p, { priority: 3 })
  await drag(p, 60)
  await check(p, { priority: 3, start: 660 })
  await body(p).click()
  const d = dialog(p)
  await choose(d.getByLabel('Repeat', { exact: true }), { label: 'Does not repeat' })
  await button(d, 'Save').click()
  await expect(button(d, 'Entire series')).toBeVisible()
  await expect(button(d, 'This and following')).toBeVisible()
  await expect(one(p)).toHaveCount(0)
  await button(d, 'Cancel').click()
  await check(p, { priority: 3, start: 660 })
})

test('direct deletion removes only the chosen occurrence and undo restores its scope', async ({
  page: p,
}) => {
  await separate(p)
  await body(p).click()
  await button(dialog(p), 'More actions').click()
  await dialog(p).getByRole('menuitem', { name: 'Move to Trash', exact: true }).click()
  await expect(dialog(p)).toHaveCount(0)
  await check(p, null)
  await toolbar(p, 'Undo')
  await check(p, { start: 660 })
  await drag(p, 15)
  await check(p, { start: 675 })
  await body(p).click({ button: 'right' })
  await p.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await expect(dialog(p)).toHaveCount(0)
  await check(p, null)
  await toolbar(p, 'Undo')
  await check(p, { start: 675 })
})

test('completion alone does not choose a scope', async ({ page: p }) => {
  await series(p)
  const tick = card(p).locator('.tick')
  await tick.click()
  await expect(tick).toHaveAttribute('aria-pressed', 'true')
  await drag(p, 30)
  await expect(one(p)).toBeVisible()
  await button(dialog(p), 'Cancel').click()
  await expect(tick).toHaveAttribute('aria-pressed', 'true')
  await check(p, {}, false)
})

test('a later series edit keeps the explicit choice on a completed occurrence', async ({ page: p }) => {
  await separate(p)
  const tick = card(p).locator('.tick')
  await tick.click()
  await expect(tick).toHaveAttribute('aria-pressed', 'true')
  await body(p, 18).click({ button: 'right' })
  await p.getByRole('menuitemradio', { name: 'High', exact: true }).click()
  await button(dialog(p), 'Entire series').click()
  await saved(p)
  await p.reload()
  await expect(tick).toHaveAttribute('aria-pressed', 'true')
  await drag(p, 15)
  await saved(p)
  await expect(body(p)).toHaveAccessibleName('Rehearsal · 11:15–12:00')
  await expect(tick).toHaveAttribute('aria-pressed', 'true')
})

test('a calendar import with a moved exception still asks the first time', async ({ page: p }) => {
  const source = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:rehearsal',
    'SUMMARY:Rehearsal',
    'DTSTART:20300415T100000',
    'DTEND:20300415T104500',
    'RRULE:FREQ=DAILY;COUNT=5',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:rehearsal',
    'RECURRENCE-ID:20300417T100000',
    'DTSTART:20300417T110000',
    'DTEND:20300417T114500',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
  await openSources(p)
  await dialog(p)
    .locator('input[type=file]')
    .setInputFiles({ name: 'series.ics', mimeType: 'text/calendar', buffer: Buffer.from(source) })
  await button(dialog(p), 'Import 1').click()
  await check(p, { start: 660 }, false)
  await drag(p, 30)
  await one(p).click()
  await check(p, { start: 690 })
  await drag(p, 15)
  await check(p, { start: 705 })
})

async function expectIcons(p: Page, changed: boolean) {
  await expect(p.locator('.day-cell .event')).toHaveCount(5)
  for (const day of [15, 16, 17, 18, 19]) {
    const time = card(p, day).locator('.event-time')
    await expect(time).toBeVisible()
    await expect(time.locator('svg')).toHaveCount(changed && day === 17 ? 0 : 1)
  }
}

test('only the rescheduled occurrence loses its repeat icon', async ({ page: p }) => {
  await series(p)
  await expectIcons(p, false)
  await drag(p, 60)
  await one(p).click()
  await check(p, { start: 660 })
  await expectIcons(p, true)
  await toolbar(p, 'Undo')
  await expectIcons(p, false)
  await toolbar(p, 'Redo')
  await expectIcons(p, true)
  await saved(p)
  await p.reload()
  await expectIcons(p, true)
  await drag(p, -60)
  await saved(p)
  await expectIcons(p, false)
})

test('editor and repeated moves across days keep one exception under its original key', async ({
  page: p,
}) => {
  await series(p)
  const key = await card(p).getAttribute('data-key')
  const field = (name: string) => dialog(p).getByLabel(name, { exact: true })
  await body(p).click()
  await field('Start').fill('11:00')
  await field('Title').click()
  await expect(field('End')).toHaveValue('11:45')
  await button(dialog(p), 'Save').click()
  await one(p).click()
  await check(p, { start: 660 })
  await expectIcons(p, true)

  await body(p).click()
  await field('Date').fill(date(18))
  await field('Title').click()
  await button(dialog(p), 'Save').click()
  await check(p, { date: date(18), start: 660 })
  await expectIcons(p, true)
  const target = p.locator('.day-cell[data-day="' + date(18) + '"]')
  await expect(target.locator('.event')).toHaveCount(2)
  await drag(p, 30)
  await check(p, { date: date(18), start: 690 })
  await p.reload()
  await expectIcons(p, true)
  await expect(card(p)).toHaveAttribute('data-key', key!)
  await expect(target.locator('.event')).toHaveCount(2)
  await expect(body(p)).toHaveAccessibleName('Rehearsal · 11:30–12:15')
})

test('first and later scope choices keep repeat icons on the entire series and its new tail', async ({
  page: p,
}) => {
  await series(p)
  await drag(p, 30, 15)
  await expect(one(p)).toBeVisible()
  await expect(button(dialog(p), 'This and following')).toHaveCount(0)
  await button(dialog(p), 'Entire series').click()
  await saved(p)
  await expectIcons(p, false)
  for (const day of [15, 16, 17, 18, 19])
    await expect(body(p, day)).toHaveAccessibleName('Rehearsal · 10:30–11:15')

  await drag(p, 30, 17)
  await expect(one(p)).toBeVisible()
  await expect(button(dialog(p), 'Entire series')).toBeVisible()
  await button(dialog(p), 'This and following').click()
  await saved(p)
  await p.reload()
  await expectIcons(p, false)
  for (const day of [15, 16, 17, 18, 19])
    await expect(body(p, day)).toHaveAccessibleName(
      day < 17 ? 'Rehearsal · 10:30–11:15' : 'Rehearsal · 11:00–11:45',
    )
})

test('moving only the date keeps the regular repeat in the same time slot', async ({ page: p }) => {
  await series(p)
  await body(p).click()
  await dialog(p).getByLabel('Date', { exact: true }).fill(date(16))
  await dialog(p).getByLabel('Title', { exact: true }).click()
  await button(dialog(p), 'Save').click()
  await one(p).click()
  await check(p, { date: date(16) })
  await expectIcons(p, true)
  await expect(p.locator(`.day-cell[data-day="${date(16)}"] .event`)).toHaveCount(2)
  await expect(p.locator(`.day-cell[data-day="${date(17)}"] .event`)).toHaveCount(0)
})
