import { openSources } from './choose'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { TIME_BLOCKS_ENABLED } from '../src/features'
import { readFile } from 'node:fs/promises'
import type { Snapshot } from '../src/model'

const button = (s: Page | Locator, name: string) => s.getByRole('button', { name, exact: true })
const event = (p: Page, id: string) => p.locator('.event[data-key="' + id + '"]')
const day = '2030-04-15'
type RecordSpec = [string, number, number]

async function load(p: Page, rows: RecordSpec[], block = false, zoom = 64) {
  await p.clock.setFixedTime(new Date(day + 'T10:27:00+03:00'))
  await p.goto('/')
  const dialog = p.getByRole('dialog')
  await openSources(p)
  const file = p.waitForEvent('download')
  await button(dialog, 'Full backup (.json)').click()
  const snapshot = JSON.parse(await readFile(await (await file).path(), 'utf8')) as {
    version: number
    data: Snapshot
  }
  const { data } = snapshot
  data.settings[0].zoom = zoom
  data.tasks = rows.map(([id, start, duration]) => ({
    id,
    title: id,
    list: 'work',
    notes: '',
    date: day,
    start,
    duration,
    kind: 'task',
    layer: 1,
    done: false,
    priority: 0,
    tags: [],
    checks: [],
    reminder: false,
    rule: '',
    skip: {},
    created: 0,
  }))
  if (block)
    data.blocks = [
      {
        id: 'frame',
        title: 'Work',
        list: 'work',
        date: day,
        start: 540,
        end: 720,
        layer: 1,
        members: null,
      },
    ]
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'Nested.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(snapshot)),
  })
  await button(dialog, 'Replace and restore').click()
  await expect(dialog).toHaveCount(0)
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await expect(p.locator('.event')).toHaveCount(rows.length)
  await p.locator('.grid-wrap').evaluate((el, zoom) => (el.scrollTop = 8 * zoom), zoom)
}
async function hitTargets(p: Page) {
  const misses = await p
    .locator('.event-body,.event>.tick,.event>.handle,.block-name')
    .evaluateAll((nodes) =>
      nodes.flatMap((node) => {
        const rect = node.getBoundingClientRect()
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        if (hit && node.contains(hit)) return []
        return [
          {
            target: node.closest('[data-key]')?.getAttribute('data-key'),
            part: node.className,
            hit: hit?.className,
          },
        ]
      }),
    )
  expect(misses).toEqual([])
}
test('inset entries and their host open, select and drag independently', async ({ page: p }) => {
  await load(p, [
    ['Workshop', 540, 180],
    ['Coffee', 540, 10],
    ['Pause', 600, 10],
    ['Check', 605, 2],
  ])
  const host = event(p, 'Workshop')
  const coffee = event(p, 'Coffee')
  const main = host.locator('.event-body')
  const inset = coffee.locator('.event-body')
  await expect(host).toHaveAttribute('data-nesting', 'host')
  await expect(p.locator('.event[data-nesting=inset]')).toHaveCount(3)
  const dayBox = (await p.locator('.day-cell').first().boundingBox())!
  expect((await host.boundingBox())!.width).toBeGreaterThan(dayBox.width * 0.9)
  await main.hover()
  await hitTargets(p)
  for (const [card, name, time] of [
    [main, 'Workshop', '09:00'],
    [inset, 'Coffee', '09:00'],
  ] as const) {
    await card.click()
    const dialog = p.getByRole('dialog')
    await expect(dialog.getByLabel('Title', { exact: true })).toHaveValue(name)
    await expect(dialog.getByLabel('Start', { exact: true })).toHaveValue(time)
    await button(dialog, 'Cancel').click()
  }
  // The portion of the background below all inset entries still opens the host.
  const background = (await host.boundingBox())!
  await p.mouse.click(background.x + background.width / 2, background.y + background.height - 16)
  await expect(p.getByRole('dialog').getByLabel('Title', { exact: true })).toHaveValue('Workshop')
  await button(p.getByRole('dialog'), 'Cancel').click()
  await main.click({ modifiers: ['Meta'] })
  await expect(main).toHaveAttribute('aria-pressed', 'true')
  await inset.click({ modifiers: ['Meta'] })
  await expect(p.locator('.event.picked')).toHaveCount(2)
  await button(p, 'Clear selection').click()
  await expect(p.locator('.event.picked')).toHaveCount(0)
  const rect = (await inset.boundingBox())!
  await p.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
  await p.mouse.down()
  await p.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2 + 32, { steps: 10 })
  await p.mouse.up()
  await expect(inset).toHaveAccessibleName('Coffee · 09:30–09:40')
  await expect(main).toHaveAccessibleName('Workshop · 09:00–12:00')
})
test('a crowded frame keeps titles and edges usable and hides undersized completion targets', async ({
  page: p,
}) => {
  await load(
    p,
    [
      ['Lecture', 540, 60],
      ['A', 540, 20],
      ['B', 560, 20],
      ['C', 580, 20],
    ],
    true,
    36,
  )
  const host = event(p, 'Lecture')
  await expect(host).toHaveAttribute('data-nesting', 'host')
  await expect(p.locator('.event[data-nesting=inset]')).toHaveCount(3)
  await hitTargets(p)
  expect((await host.locator('.event-body').boundingBox())!.width).toBeGreaterThanOrEqual(60)
  await host.locator('.tick').click()
  await expect(host.locator('.tick')).toHaveAttribute('aria-pressed', 'true')
  const small = event(p, 'B')
  expect((await small.boundingBox())!.height).toBeLessThan(16)
  await expect(small.locator('.tick')).toHaveCount(0)
  await small.locator('.event-body').click()
  await expect(p.getByRole('dialog').getByLabel('Title', { exact: true })).toHaveValue('B')
})

test('consecutive quarter hours have independent completion buttons and keep exact times at minimum zoom', async ({
  page: p,
}) => {
  await load(
    p,
    [
      ['A', 540, 15],
      ['B', 555, 15],
      ['C', 570, 15],
      ['D', 585, 15],
    ],
    true,
    36,
  )
  const buttons = p.locator('.event-body,.event>.tick,.block-name')
  await expect(buttons).toHaveCount(TIME_BLOCKS_ENABLED ? 9 : 8)
  if (!TIME_BLOCKS_ENABLED) await expect(p.locator('.block, .band')).toHaveCount(0)
  await hitTargets(p)
  const cards = await p.locator('.event').evaluateAll((nodes) =>
    nodes.map((node) => {
      const rect = node.getBoundingClientRect()
      return {
        top: rect.top,
        bottom: rect.bottom,
        width: rect.width,
        dayWidth: node.closest('.day-cell')!.getBoundingClientRect().width,
      }
    }),
  )
  for (const [index, card] of cards.entries()) {
    if (index) expect(card.top).toBeGreaterThanOrEqual(cards[index - 1].bottom)
    expect(card.width).toBeGreaterThan(card.dayWidth * 0.9)
  }
  const short = event(p, 'B')
  await short.locator('.event-body').focus()
  await expect(short.locator('.event-body')).toBeFocused()
  await expect(short.locator('.event-body')).toHaveAccessibleName('B · 09:15–09:30')
  expect(await short.evaluate((el) => getComputedStyle(el, '::after').content)).toBe('none')
  expect(
    await p.locator('.event>.tick').evaluateAll((nodes) =>
      nodes.every((node) => {
        const rect = node.getBoundingClientRect()
        for (const x of [2, rect.width - 2])
          for (const y of [2, rect.height - 2])
            if (!node.contains(document.elementFromPoint(rect.x + x, rect.y + y))) return false
        return true
      }),
    ),
  ).toBe(true)
  const tick = event(p, 'B').locator('.tick')
  await tick.click({ position: { x: 2, y: 2 } })
  await expect(tick).toHaveAttribute('aria-pressed', 'true')
  await expect(p.locator('.event.completed')).toHaveCount(1)
  await expect(event(p, 'B').locator('.event-body')).toHaveAccessibleName('B · 09:15–09:30')
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await event(p, 'C').locator('.event-body').click()
  const sheet = p.getByRole('dialog')
  await expect(sheet.getByLabel('Title', { exact: true })).toHaveValue('C')
  await expect(sheet.getByLabel('Start', { exact: true })).toHaveValue('09:30')
  await expect(sheet.getByLabel('End', { exact: true })).toHaveValue('09:45')
})

test('two quarter-hour tasks after sleep share full-width readable rows and drag by actual time', async ({
  page: p,
}) => {
  await load(
    p,
    [
      ['Sleep', 420, 120],
      ['Wake up', 540, 15],
      ['Breakfast', 555, 15],
      ['Next', 600, 60],
    ],
    false,
    36,
  )
  const wake = event(p, 'Wake up')
  const breakfast = event(p, 'Breakfast')
  await expect(wake.locator('.brief-start span')).toBeVisible()
  await expect(wake.locator('.brief-start span')).toHaveText('09:00')
  await expect(breakfast.locator('.brief-start span')).toBeVisible()
  await expect(breakfast.locator('.brief-start span')).toHaveText('09:15')
  for (const entry of [wake, breakfast]) {
    const rect = (await entry.boundingBox())!
    expect(rect.width).toBe((await event(p, 'Next').boundingBox())!.width)
    expect(rect.height).toBeGreaterThanOrEqual(16)
    expect(await entry.locator('.event-title').evaluate((el) => el.clientWidth >= el.scrollWidth)).toBe(
      true,
    )
  }
  const rect = (await wake.boundingBox())!
  expect(rect.y + rect.height).toBeLessThanOrEqual((await breakfast.boundingBox())!.y)
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x, y + 18, { steps: 8 })
  await p.mouse.up()
  await expect(wake.locator('.event-body')).toHaveAccessibleName('Wake up · 09:30–09:45')
  await expect(breakfast.locator('.event-body')).toHaveAccessibleName('Breakfast · 09:15–09:30')
})

test('an off-quarter short task keeps its exact start on horizontal moves in both directions', async ({
  page: p,
}) => {
  await load(
    p,
    [
      ['A', 540, 7],
      ['B', 547, 11],
      ['C', 558, 15],
    ],
    false,
    36,
  )
  const task = event(p, 'B')
  await expect(task.locator('.brief-start span')).toHaveText('09:07')
  for (const date of ['2030-04-16', day]) {
    const target = p.locator('.day-cell[data-day="' + date + '"]')
    const lane = (await target.boundingBox())!,
      rect = (await task.boundingBox())!
    const y = rect.y + rect.height / 2
    await p.mouse.move(rect.x + rect.width / 2, y)
    await p.mouse.down()
    await p.mouse.move(lane.x + lane.width / 2, y, { steps: 10 })
    await p.mouse.up()
    await expect(target.locator('.event[data-key="B"] .event-body')).toHaveAccessibleName(
      'B · 09:07–09:18',
    )
  }
})

test('Lists day schedule keeps touching quarter-hours stacked and actual conflicts side by side', async ({
  page: p,
}) => {
  await load(
    p,
    [
      ['Wake up', 540, 15],
      ['Breakfast', 555, 15],
      ['Work', 600, 45],
      ['Review', 630, 30],
    ],
    false,
    36,
  )
  await button(p, 'Open all tasks').click()
  const day = p.locator('#list-day')
  const box = async (title: string) =>
    (await day.locator('.day-entry').filter({ hasText: title }).boundingBox())!
  await expect(day.locator('.day-entry')).toHaveCount(4)
  const wake = await box('Wake up'),
    breakfast = await box('Breakfast'),
    work = await box('Work'),
    review = await box('Review')
  expect(wake.x).toBe(breakfast.x)
  expect(wake.width).toBe(breakfast.width)
  expect(wake.y + wake.height).toBeLessThanOrEqual(breakfast.y)
  expect(work.x + work.width).toBeLessThanOrEqual(review.x)
  expect(wake.width).toBeGreaterThan(work.width * 1.9)
  await day.locator('.day-entry-open').filter({ hasText: 'Breakfast' }).click()
  await expect(p.getByRole('dialog').getByLabel('Start', { exact: true })).toHaveValue('09:15')
})

test('resizes short cards and hosts from the middle of the bottom edge', async ({ page }) => {
  await load(page, [
    ['Host', 540, 180],
    ['Break', 540, 10],
    ['Coffee', 750, 15],
  ])
  for (const [name, expected] of [
    ['Host', 'Host · 09:00–12:30'],
    ['Coffee', 'Coffee · 12:30–13:15'],
  ]) {
    const card = event(page, name)
    const box = (await card.boundingBox())!
    const x = box.x + box.width / 2
    const y = box.y + box.height - 4
    await page.mouse.move(x, y)
    await expect(card.locator('.lower:hover')).toHaveCount(1)
    await page.mouse.down()
    await page.mouse.move(x, y + 32, { steps: 5 })
    await expect(page.locator('.ghost')).toHaveCount(1)
    await page.mouse.up()
    await expect(card.locator('.event-body')).toHaveAccessibleName(expected)
  }
  await expect(event(page, 'Break').locator('.event-body')).toHaveAccessibleName('Break · 09:00–09:10')
})

test('touch resize works on first contact and cancellation leaves the old time intact', async ({
  page,
}) => {
  await load(page, [['Break', 540, 15]])
  const card = event(page, 'Break')
  const pull = (action: 'pointercancel' | 'pointerup') =>
    card.locator('.lower').evaluate((edge, action) => {
      const box = edge.getBoundingClientRect()
      const emit = (type: string, dy: number) =>
        edge.dispatchEvent(
          new PointerEvent(type, {
            pointerType: 'touch',
            pointerId: 8,
            isPrimary: true,
            button: 0,
            clientX: box.left + box.width / 2,
            clientY: box.top + 2 + dy,
            bubbles: true,
            cancelable: true,
          }),
        )
      emit('pointerdown', 0)
      emit('pointermove', 32)
      emit(action, 32)
    }, action)
  await pull('pointercancel')
  await expect(card.locator('.event-body')).toHaveAccessibleName('Break · 09:00–09:15')
  await pull('pointerup')
  await expect(card.locator('.event-body')).toHaveAccessibleName('Break · 09:00–09:45')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('short insets stay readable inside the last minutes of a longer task', async ({ page: p }) => {
  await load(
    p,
    [
      ['Class', 540, 60],
      ['First', 590, 5],
      ['Second', 595, 5],
    ],
    false,
    36,
  )
  const host = (await event(p, 'Class').boundingBox())!
  const a = (await event(p, 'First').boundingBox())!
  const b = (await event(p, 'Second').boundingBox())!
  expect(a.height).toBeGreaterThanOrEqual(15)
  expect(b.height).toBeGreaterThanOrEqual(15)
  expect(a.y).toBeGreaterThanOrEqual(host.y)
  expect(a.y + a.height).toBeLessThanOrEqual(b.y)
  expect(b.y + b.height).toBeLessThanOrEqual(host.y + host.height)
  await hitTargets(p)
  await event(p, 'Second').locator('.event-body').click()
  const editor = p.getByRole('dialog')
  await expect(editor.getByLabel('Start', { exact: true })).toHaveValue('09:55')
  await expect(editor.getByLabel('End', { exact: true })).toHaveValue('10:00')
})

test('a same-end meeting and two hour-long sessions fit within their own cards', async ({ page: p }) => {
  await p.clock.setFixedTime(new Date(day + 'T14:00:00+03:00'))
  await p.goto('/')
  await p.locator('.welcome').waitFor()
  await p.evaluate(async (dir) => {
    const { native, load, save } = await import(dir + 'storage.ts')
    if (native) throw new Error('Browser fixtures only')
    const { newTask } = await import(dir + 'model.ts')
    const store = await load(false)
    const tasks = [
      { ...newTask('work', '2030-04-15', 885, 'Project work'), duration: 120, id: 'project' },
      {
        ...newTask('study', '2030-04-15', 960, 'Check-in'),
        duration: 45,
        id: 'call',
        meetingUrl: 'https://calls.example.org/room/design',
      },
      { ...newTask('study', '2030-04-16', 915, 'College'), duration: 210, id: 'college' },
      { ...newTask('study', '2030-04-16', 960, 'First class'), duration: 60, id: 'one' },
      { ...newTask('study', '2030-04-16', 1035, 'Second class'), duration: 60, id: 'two' },
      { ...newTask('work', '2030-04-17', 1005, 'Deep work'), duration: 60, id: 'deep' },
      {
        ...newTask('study', '2030-04-17', 1013, 'Review'),
        duration: 45,
        id: 'review',
        meetingUrl: 'https://zoom.us/j/9876543210',
      },
    ]
    await save(store, {
      ...store.data,
      tasks,
      settings: [{ ...store.data.settings[0], mode: 'week', zoom: 96, drawer: false }],
    })
  }, '/src/')
  await p.reload()
  const main = event(p, 'project')
  const call = event(p, 'call')
  await expect(main).toHaveAttribute('data-nesting', 'host')
  await call.scrollIntoViewIfNeeded()
  for (const [outer, inner] of [
    ['project', 'call'],
    ['college', 'one'],
    ['college', 'two'],
    ['deep', 'review'],
  ]) {
    const parent = event(p, outer),
      child = event(p, inner)
    await expect(child).toHaveAttribute('data-nesting', 'inset')
    const a = (await parent.boundingBox())!,
      b = (await child.boundingBox())!
    expect(b.x - a.x).toBeCloseTo(4, 1)
    expect(a.width - b.width).toBeCloseTo(8, 1)
    const title = (await parent.locator('.event-body').boundingBox())!
    expect(title.width).toBeCloseTo(a.width, 1)
    expect(b.y).toBeGreaterThanOrEqual(title.y + title.height - 0.1)
    expect(b.y).toBeGreaterThanOrEqual(a.y)
    expect(b.y + b.height).toBeLessThanOrEqual(a.y + a.height)
    expect(b.x + b.width).toBeLessThan(a.x + a.width)
    expect(a.width).toBeGreaterThan((await parent.locator('..').boundingBox())!.width * 0.9)
  }
  for (const name of ['project', 'call', 'deep', 'review']) {
    const card = event(p, name)
    const rect = (await card.boundingBox())!
    await p.mouse.move(rect.x + rect.width / 2, rect.y + rect.height - 3)
    await expect(card.locator('.lower:hover')).toHaveCount(1)
  }
  await event(p, 'review').locator('.event-body').click()
  const editor = p.getByRole('dialog')
  await expect(editor.getByLabel('Start', { exact: true })).toHaveValue('16:53')
  await button(editor, 'Cancel').click()
  await call.locator('.meeting-join').click({ trial: true })
  await expect(main.locator('.event-body')).toHaveAccessibleName('Project work · 14:45–16:45')
  await expect(call.locator('.event-body')).toHaveAccessibleName('Check-in · 16:00–16:45')
  await call.locator('.tick').click()
  await expect(call.locator('.tick')).toHaveAttribute('aria-pressed', 'true')
  await expect(main.locator('.tick')).toHaveAttribute('aria-pressed', 'false')
  await main.locator('.event-body').click()
  await expect(p.getByRole('dialog').getByLabel('Title', { exact: true })).toHaveValue('Project work')
})
