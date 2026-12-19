import { expect, test, type Page } from '@playwright/test'

const grid = (page: Page) => page.locator('.grid-wrap')
const day = (n: number) => '2030-04-' + n

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.clock.setFixedTime(new Date(day(15) + 'T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.workspace-rail')).toBeVisible()
  await expect(page.locator('.sidebar')).toHaveCount(0)
  await page.evaluate(
    async ({ model, storage }) => {
      const { load, save, native } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      const { newTask } = await import(model)
      const store = await load(false)
      const { data } = store
      await save(store, {
        ...data,
        settings: [{ ...data.settings[0], mode: 'multi', count: 7, sidebar: true, zoom: 64 }],
        tasks: [14, 15, 22].flatMap((date) => [
          newTask('work', '2030-04-' + date, 600, 'Meeting ' + date),
          newTask('work', '2030-04-' + date, null, 'Deadline ' + date),
        ]),
      })
    },
    { model: '/src/model.ts', storage: '/src/storage.ts' },
  )
  await page.reload()
  await expect(grid(page).locator('.day-cell')).toHaveCount(7)
  await expect(grid(page).locator('.day-cell').first()).toHaveAttribute('data-day', day(15))
  await expect(grid(page).locator('.period-edge')).toHaveCount(0)
})

// Sample synchronously in the same browser turn. Even a fast test runner
// must not allow the quiet timer to settle between two wheel reports.
async function pan(page: Page, deltas: number[]) {
  const snapshot = await grid(page).evaluate((el, deltas) => {
    const first = [
      '.period-strip > .day-label',
      '.period-strip > .all-cell',
      '.period-strip > .day-cell',
      '.hour-labels',
    ]
    const left = () => first.map((q) => el.querySelector(q)!.getBoundingClientRect().left)
    const initial = left()
    const scroll = el.scrollTop
    const frames = deltas.map((deltaX) => {
      const event = new WheelEvent('wheel', { deltaX, deltaY: 1, bubbles: true, cancelable: true })
      el.querySelector('.period-strip > .day-cell')!.dispatchEvent(event)
      return {
        consumed: event.defaultPrevented,
        offset: left().map((x, i) => Math.round(x - initial[i])),
        day: el.querySelector<HTMLElement>('.period-strip > .day-cell')!.dataset.day,
        date: el.querySelector('.period-strip > .day-label b')!.textContent,
        all: el.querySelector<HTMLElement>('.period-strip > .all-cell')!.dataset.day,
      }
    })
    const side = deltas[0] > 0 ? '.after' : '.before'
    const edgeCell = side === '.after' ? ':first-child' : ':last-child'
    const incoming = ['.day-label b', '.all-cell .all-item', '.day-cell .event-body'].map((q) => {
      const [cell, content] = q.split(' ')
      const node = el.querySelector('.period-edge' + side + ' > ' + cell + edgeCell + ' ' + content)!
      const box = node.getBoundingClientRect()
      const clip = node.closest('.period-clip')!.getBoundingClientRect()
      const viewport = el.getBoundingClientRect()
      return {
        text: node.textContent,
        visible:
          box.width > 0 &&
          box.height > 0 &&
          box.right > clip.left &&
          box.left < clip.right &&
          box.top < viewport.bottom &&
          box.bottom > viewport.top,
      }
    })
    const edges = Array.from(el.querySelectorAll<HTMLElement>('.period-edge'))
    return {
      frames,
      incoming,
      scroll,
      inert:
        edges.length === 6 &&
        edges.every((node) => node.inert && node.getAttribute('aria-hidden') === 'true'),
    }
  }, deltas)
  let dx = 0
  expect(snapshot.frames).toEqual(
    deltas.map((delta) => {
      dx -= delta
      return { consumed: true, offset: [dx, dx, dx, 0], day: day(15), date: '15', all: day(15) }
    }),
  )
  expect(snapshot.inert).toBe(true)
  return snapshot
}

async function settled(page: Page, first: number, scroll: number) {
  const root = grid(page)
  await expect(root.locator('.period-strip > .day-cell').first()).toHaveAttribute('data-day', day(first))
  await expect
    .poll(() =>
      root.evaluate(
        (el) =>
          !el.querySelector('.period-edge') &&
          Array.from(el.querySelectorAll<HTMLElement>('.period-strip')).every(
            (row) =>
              !row.style.translate &&
              !row.getAnimations().length &&
              getComputedStyle(row).transform === 'none',
          ),
      ),
    )
    .toBe(true)
  await expect(root.locator('.period-strip')).toHaveCount(3)
  await expect(root.locator('.day-label b')).toHaveText(
    Array.from({ length: 7 }, (_, i) => String(first + i)),
  )
  for (const selector of ['.all-cell', '.day-cell']) {
    expect(
      await root.locator(selector).evaluateAll((cells) => cells.map((v) => v.getAttribute('data-day'))),
    ).toEqual(Array.from({ length: 7 }, (_, i) => day(first + i)))
  }
  expect(await root.evaluate((el) => el.scrollTop)).toBe(scroll)
}

for (const [mode, direction, steps, neighbor] of [
  ['multi-day', 1, 2, 22],
  ['multi-day', -1, 1, 14],
  ['week', 1, 2, 22],
  ['week', -1, 3, 14],
] as const) {
  test(
    mode + ' tracks each wheel report and reveals April ' + neighbor + ' before snapping',
    async ({ page }) => {
      if (mode === 'week') {
        await page.keyboard.press('2')
        await expect(page.locator('.view-button')).toHaveText('Week')
      }
      const size = (await grid(page).locator('.day-cell').first().boundingBox())!.width
      const deltas = Array.from({ length: Math.round((size * steps) / 10) }, () => direction * 10)
      const { incoming, scroll } = await pan(page, deltas)
      expect(incoming.every((v) => v.visible)).toBe(true)
      expect(incoming[0].text).toBe(String(neighbor))
      expect(incoming[1].text).toContain('Deadline ' + neighbor)
      expect(incoming[2].text).toContain('Meeting ' + neighbor)
      await settled(page, 15 + direction * steps, scroll)
      await expect(
        grid(page)
          .locator('.event-body')
          .filter({ hasText: 'Meeting ' + neighbor }),
      ).toHaveCount(1)
    },
  )
}

test('reversing a partial pan springs back with no duplicate dates or active animations', async ({
  page,
}) => {
  const { scroll } = await pan(page, [8, 12, 16, 14, -11, -19, -9])
  await settled(page, 15, scroll)
  await expect(grid(page).locator('.event-body')).toHaveCount(1)
  await expect(grid(page).locator('.all-item')).toHaveCount(1)
})
