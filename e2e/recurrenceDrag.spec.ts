import { expect, test, type Page } from '@playwright/test'
import type { Occurrence, Task } from '../src/model'

const mon = '2030-04-15'
const tue = '2030-04-16'
const wed = '2030-04-17'
const thu = '2030-04-18'
const fri = '2030-04-19'
const zoom = 96
const modules = { model: '/src/model.ts', storage: '/src/storage.ts' }

async function seed(page: Page, fields: Partial<Task>) {
  await page.clock.setFixedTime(new Date(mon + 'T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
  await page.evaluate(
    async ({ model, storage, mon, zoom, fields }) => {
      const { native, load, save } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      const { newTask } = await import(model)
      const store = await load(false)
      const task = {
        ...newTask('work', mon, 600, 'Rehearsal'),
        id: 'series',
        rule: 'FREQ=DAILY;COUNT=5',
        ...fields,
      }
      await save(store, {
        ...store.data,
        settings: [{ ...store.data.settings[0], mode: 'week', zoom, showDone: true, sidebar: false }],
        tasks: [task],
      })
    },
    { ...modules, mon, zoom, fields },
  )
  await page.reload()
  await expect(page.locator('.grid-wrap')).toBeVisible()
}

// Read the expanded schedule, including entries moved outside the visible week.
// Series splits may change IDs, so compare actual dates, times and lengths.
async function schedule(page: Page) {
  return page.evaluate(async ({ model, storage }) => {
    const { load } = await import(storage)
    const { expand } = await import(model)
    const rows: Occurrence[] = expand((await load(false)).data.tasks, '2030-04-01', '2030-05-01')
    return rows.map((o) => [o.date, o.start, o.duration, o.done])
  }, modules)
}

async function drag(page: Page, minutes: number, scope: string) {
  // Tuesday's occurrence is visible on Wednesday in both fixtures.
  const body = page.locator(`.day-cell[data-day="${wed}"] [data-key="series@${tue}"] .event-body`)
  await body.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const box = (await body.boundingBox())!
  const x = box.x + box.width * 0.72
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + (minutes * zoom) / 60, { steps: 10 })
  await page.mouse.up()
  await applyScope(page, scope)
}

async function applyScope(page: Page, scope: string) {
  const scopeDialog = page.getByRole('dialog')
  await scopeDialog.getByRole('button', { name: scope, exact: true }).click()
  await expect(scopeDialog).toHaveCount(0)
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await page.reload()
  await expect(page.locator('.grid-wrap')).toBeVisible()
}

for (const scope of ['Only this occurrence', 'This and following', 'Entire series']) {
  test(
    'dragging a previously moved and lengthened occurrence by 30 minutes · ' + scope,
    async ({ page }) => {
      await seed(page, {
        skip: {
          [tue]: { date: wed, start: 795, duration: 90 },
          [thu]: { done: true },
        },
      })
      await expect
        .poll(() => schedule(page))
        .toEqual([
          [mon, 600, 60, false],
          [wed, 600, 60, false],
          [wed, 795, 90, false],
          [thu, 600, 60, true],
          [fri, 600, 60, false],
        ])
      await drag(page, 30, scope)
      const later = scope === 'Only this occurrence' ? 600 : 630
      expect(await schedule(page)).toEqual([
        [mon, scope === 'Entire series' ? 630 : 600, 60, false],
        [wed, later, 60, false],
        [wed, 825, 90, false],
        [thu, 600, 60, true],
        [fri, later, 60, false],
      ])
    },
  )
}

test('dragging the middle day of a 26-hour occurrence past midnight preserves a 27-hour exception', async ({
  page,
}) => {
  await seed(page, {
    rule: 'FREQ=DAILY;COUNT=4',
    start: 1410,
    duration: 1560,
    skip: { [mon]: { done: true }, [thu]: { start: 1320, duration: 1620 } },
  })
  await drag(page, 60, 'Entire series')
  expect(await schedule(page)).toEqual([
    [mon, 1410, 1560, true],
    [wed, 30, 1560, false],
    [thu, 30, 1560, false],
    [thu, 1380, 1620, false],
  ])
})

for (const scope of ['This and following', 'Entire series']) {
  test('editing only the start preserves a previously moved date · ' + scope, async ({ page }) => {
    await seed(page, {
      rule: 'FREQ=DAILY;COUNT=4',
      skip: { [tue]: { date: wed, start: 795, duration: 90 }, [thu]: { done: true } },
    })
    await page.locator(`[data-key="series@${tue}"] .event-body`).click()
    const dialog = page.getByRole('dialog')
    const field = (name: string) => dialog.getByLabel(name, { exact: true })
    await field('Start').fill('13:45')
    await field('Title').click()
    await expect(field('Date')).toHaveValue(wed)
    await expect(field('End')).toHaveValue('15:15')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await applyScope(page, scope)
    expect(await schedule(page)).toEqual([
      [mon, scope === 'Entire series' ? 630 : 600, 60, false],
      [wed, 630, 60, false],
      [wed, 825, 90, false],
      [thu, 600, 60, true],
    ])
  })

  test('editing only the date preserves a previously moved start · ' + scope, async ({ page }) => {
    await seed(page, { rule: 'FREQ=DAILY;COUNT=4', skip: { [tue]: { start: 780 } } })
    await page.locator(`[data-key="series@${tue}"] .event-body`).click()
    const dialog = page.getByRole('dialog')
    const field = (name: string) => dialog.getByLabel(name, { exact: true })
    await field('Date').fill(wed)
    await field('Title').click()
    await expect(field('Start')).toHaveValue('13:00')
    await expect(field('End')).toHaveValue('14:00')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await applyScope(page, scope)
    expect(await schedule(page)).toEqual([
      [scope === 'Entire series' ? tue : mon, 600, 60, false],
      [wed, 780, 60, false],
      [thu, 600, 60, false],
      [fri, 600, 60, false],
    ])
  })
}

test('renaming and shifting a series from a moved instance preserves dates, offsets and closed history', async ({
  page,
}) => {
  await seed(page, {
    rule: 'FREQ=DAILY;COUNT=4',
    skip: {
      [mon]: { done: true },
      [tue]: { date: wed, start: 795, duration: 90 },
      [thu]: { start: 660, duration: 120 },
    },
  })
  await page.locator(`[data-key="series@${tue}"] .event-body`).click()
  const dialog = page.getByRole('dialog')
  const field = (name: string) => dialog.getByLabel(name, { exact: true })
  await field('Title').fill('Revised')
  await field('Start').fill('13:45')
  await field('Title').click()
  await expect(field('Date')).toHaveValue(wed)
  await expect(field('End')).toHaveValue('15:15')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await applyScope(page, 'Entire series')
  expect(await schedule(page)).toEqual([
    [mon, 600, 60, true],
    [wed, 630, 60, false],
    [wed, 825, 90, false],
    [thu, 690, 120, false],
  ])
  await expect(page.locator('.event.completed .event-title')).toHaveText('Rehearsal')
  await expect(page.locator('.event:not(.completed) .event-title')).toHaveText([
    'Revised',
    'Revised',
    'Revised',
  ])
})
