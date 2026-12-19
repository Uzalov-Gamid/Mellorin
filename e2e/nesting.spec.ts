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
test('a crowded frame leaves all titles, checkboxes and edges reachable at minimum zoom', async ({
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
  await event(p, 'B').locator('.tick').click()
  await expect(event(p, 'B').locator('.tick')).toHaveAttribute('aria-pressed', 'true')
  await expect(event(p, 'C').locator('.tick')).toHaveAttribute('aria-pressed', 'false')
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
  expect(
    await buttons.evaluateAll((nodes) =>
      nodes.flatMap((n): string[] => {
        const name = n.getAttribute('aria-label') || n.className
        const rect = n.getBoundingClientRect()
        if (rect.width < 24 || rect.height < 24) return [name + ' ' + rect.width + '×' + rect.height]
        if (!n.matches('.tick')) return []
        for (const x of [2, 22])
          for (const y of [2, 22]) {
            const hit = document.elementFromPoint(rect.x + x, rect.y + y)
            if (!hit || !n.contains(hit))
              return [name + ' at (' + x + ', ' + y + ') hit ' + (hit?.className || 'nothing')]
          }
        return []
      }),
    ),
  ).toEqual([])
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
