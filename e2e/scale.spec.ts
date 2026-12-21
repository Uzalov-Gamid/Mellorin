import { test, expect, type Page } from '@playwright/test'

const grid = (p: Page) => p.locator('.grid-wrap')
const day = (p: Page, n = 15) => p.locator('.day-cell[data-day="2030-04-' + n + '"]')
const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const hour = (p: Page) =>
  grid(p).evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--hour')))
const ready = async (p: Page) => {
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await expect(p.getByRole('alert')).toHaveCount(0)
}
const instant = (p: Page) =>
  day(p).evaluate((el) => {
    const rect = el.getBoundingClientRect()
    const y =
      el.closest('.timegrid')!.querySelector('.grid-header')!.getBoundingClientRect().bottom + 168
    return ((y - rect.top) * 1440) / rect.height
  })
const gesture = (p: Page, name: string, scale = 1) =>
  grid(p).evaluate(
    (el, [name, scale]) => {
      const event = Object.assign(new Event(name as string, { bubbles: true, cancelable: true }), {
        clientY: el.querySelector('.grid-header')!.getBoundingClientRect().bottom + 168,
        scale,
      })
      el.dispatchEvent(event)
      return event.defaultPrevented
    },
    [name, scale],
  )
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})
test('keyboard scale stops, reset and adaptive time labels persist without resizing the rest of the interface', async ({
  page: p,
}) => {
  await btn(p, 'Hide hint').click()
  const header = await p.locator('.grid-header').boundingBox()
  await expect(grid(p)).toHaveAttribute('data-step', '30')
  await expect(p.locator('.hour-labels span')).toHaveCount(48)
  for (let i = 0; i < 3; i++) await p.keyboard.press('Control+=')
  await expect(grid(p)).toHaveAttribute('data-step', '15')
  await expect(p.locator('.hour-labels span')).toHaveCount(96)
  await expect.poll(() => hour(p)).toBe(96)
  expect(await p.locator('.grid-header').boundingBox()).toEqual(header)
  await ready(p)
  await p.reload()
  await expect(grid(p)).toHaveAttribute('data-step', '15')
  await p.keyboard.press('Meta+0')
  await expect.poll(() => hour(p)).toBe(64)
  await p.keyboard.press('Control+-')
  await p.keyboard.press('Control+-')
  await expect(grid(p)).toHaveAttribute('data-step', '60')
  await expect(p.locator('.hour-labels span')).toHaveCount(24)
  await p.keyboard.press('Control+0')
  await expect.poll(() => hour(p)).toBe(64)
})
test('a WebKit pinch and control-wheel zoom keep the time under the pointer fixed', async ({
  page: p,
}) => {
  const start = await instant(p)
  expect(await gesture(p, 'gesturestart')).toBeTruthy()
  expect(await gesture(p, 'gesturechange', 1.5)).toBeTruthy()
  await expect.poll(() => hour(p)).toBe(96)
  expect(Math.abs((await instant(p)) - start)).toBeLessThan(1.1)
  expect(await gesture(p, 'gesturechange', 2)).toBeTruthy()
  await expect.poll(() => hour(p)).toBe(128)
  expect(Math.abs((await instant(p)) - start)).toBeLessThan(1.1)
  expect(await gesture(p, 'gestureend')).toBeTruthy()
  const handled = await grid(p).evaluate((el) => {
    const wheel = new WheelEvent('wheel', {
      deltaY: 50,
      ctrlKey: true,
      cancelable: true,
      bubbles: true,
      clientY: el.querySelector('.grid-header')!.getBoundingClientRect().bottom + 168,
    })
    el.dispatchEvent(wheel)
    return wheel.defaultPrevented
  })
  expect(handled).toBeTruthy()
  await expect.poll(() => hour(p)).toBe(64)
  expect(Math.abs((await instant(p)) - start)).toBeLessThan(1.2)
  await ready(p)
})
for (const theme of ['light', 'dark']) {
  test(
    'completed tasks keep the same hatch across zoom levels and calendar views in ' + theme,
    async ({ page }) => {
      await page.evaluate(
        async ({ dir, theme }) => {
          const { native, load, save } = await import(dir + 'storage.ts')
          if (native) throw new Error('Browser fixtures only')
          const { newTask } = await import(dir + 'model.ts')
          const store = await load(false)
          const date = '2030-04-15'
          await save(store, {
            ...store.data,
            tasks: [
              { ...newTask('work', date, 420, 'Exercise'), duration: 180 },
              { ...newTask('work', date, null, 'Document'), done: true, completedOn: date },
            ],
            settings: [{ ...store.data.settings[0], theme, mode: 'week', zoom: 64, showDone: true }],
          })
        },
        { dir: '/src/', theme },
      )
      await page.reload()
      const card = day(page).locator('.event').filter({ hasText: 'Exercise' })
      await expect(card).toHaveCSS('background-image', 'none')
      await card.locator('.tick').click()
      await page.mouse.move(10, 30)
      await expect(card).toHaveCSS('background-image', /^linear-gradient/)
      const pattern = await card.evaluate((el) => getComputedStyle(el).backgroundImage)
      await gesture(page, 'gesturestart')
      for (const zoom of [36, 44, 96, 152]) {
        await gesture(page, 'gesturechange', zoom / 64)
        await expect.poll(() => hour(page)).toBe(zoom)
        await expect(card).toHaveCSS('background-image', pattern)
        await expect(card).toHaveCSS('background-size', '8px 8px')
        await expect(card).toHaveCSS('background-repeat', 'repeat')
      }
      await gesture(page, 'gestureend')
      await expect(grid(page).locator('.all-item').filter({ hasText: 'Document' })).toHaveCSS(
        'background-size',
        '8px 8px',
      )
      await page.keyboard.press('4')
      await expect(page.locator('.month .all-item').filter({ hasText: 'Exercise' })).toHaveCSS(
        'background-size',
        '8px 8px',
      )
      await btn(page, 'Open all tasks').click()
      await expect(page.locator('#list-day .day-entry').filter({ hasText: 'Exercise' })).toHaveCSS(
        'background-size',
        '8px 8px',
      )
    },
  )
}
test('a horizontal gesture shifts by visible days and still fits a narrow week', async ({ page: p }) => {
  const move = async (count: number, first: string) => {
    const consumed = await grid(p).evaluate((el, count) => {
      const width = el.querySelector('.period-strip > .day-cell')!.getBoundingClientRect().width
      const deltas = [31, 33, 26, 19, 13, 9, 5, 3]
      const scale = (width * count) / deltas.reduce((a, b) => a + b)
      return deltas.map((d) => {
        const e = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: d * scale })
        el.dispatchEvent(e)
        return e.defaultPrevented
      })
    }, count)
    expect(consumed.every(Boolean)).toBeTruthy()
    await expect(grid(p).locator('.period-strip > .day-cell').first()).toHaveAttribute('data-day', first)
    await expect(grid(p).locator('.period-edge')).toHaveCount(0)
    await expect(grid(p).locator('.day-cell')).toHaveCount(7)
  }
  await move(1, '2030-04-16')
  await p.setViewportSize({ width: 413, height: 770 })
  await expect
    .poll(() => grid(p).evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1)
  await expect(day(p, 22)).toBeInViewport()
  await move(3, '2030-04-19')
  await expect(day(p, 25)).toBeInViewport()
})
test('remaining time starts at eight or now, excludes expired days and counts overlapping time once', async ({
  page: p,
}) => {
  const labels = p.locator('.day-label .day-free')
  await expect(labels.first()).toHaveText('13 h 33 min')
  await expect(labels.nth(1)).toHaveText('16 h')
  for (const [name, start, end] of [
    ['Design', '10:00', '11:30'],
    ['Review', '11:00', '12:15'],
  ]) {
    await p.keyboard.press('n')
    const d = p.getByRole('dialog')
    await d.getByLabel('Title', { exact: true }).fill(name)
    await d.getByRole('button', { name: 'Set time', exact: true }).click()
    await d.getByLabel('Start', { exact: true }).fill(start)
    await d.getByLabel('End', { exact: true }).fill(end)
    await d.getByRole('button', { name: 'Create', exact: true }).click()
    await ready(p)
  }
  await expect(labels.first()).toHaveText('11 h 45 min')
  await btn(p, 'Previous period').click()
  await expect(labels).toHaveText(['', '', '', '', '', '', ''])
})

test('a partial swipe previews the direction, cancels cleanly and respects reduced motion', async ({
  page,
}) => {
  await btn(page, 'Hide hint').click()
  const wrap = grid(page)
  const pan = (deltaX: number, deltaY = 0) =>
    wrap.evaluate(
      (el, [x, y]) => {
        const wheel = new WheelEvent('wheel', { deltaX: x, deltaY: y, bubbles: true, cancelable: true })
        el.dispatchEvent(wheel)
        return {
          consumed: wheel.defaultPrevented,
          offset: el.querySelector<HTMLElement>('.timed-days .period-strip')!.style.translate,
        }
      },
      [deltaX, deltaY],
    )
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const start = await wrap.evaluate((el) => el.scrollTop)
  const preview = await pan(24)
  expect(preview.consumed).toBeTruthy()
  expect(preview.offset).toBe('-24px')
  await page.keyboard.press('Escape')
  expect(
    await wrap.evaluate(
      (el) => el.querySelector<HTMLElement>('.timed-days .period-strip')!.style.translate,
    ),
  ).toBe('')
  expect((await pan(10, 48)).consumed).toBeFalsy()
  await expect(day(page, 15)).toHaveCount(1)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // WebKit dispatches the change on existing MediaQueryLists at the next frame.
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
  expect((await pan(24)).offset).toBe('')
  await pan(60)
  await expect(wrap.locator('.day-cell').first()).toHaveAttribute('data-day', '2030-04-16')
  await expect(day(page, 22)).toHaveCount(1)
  expect(await day(page, 22).evaluate((el) => el.closest('.period-strip')!.getAnimations().length)).toBe(
    0,
  )
  expect(await wrap.evaluate((el) => el.scrollTop)).toBe(start)
})

test('touch swipes over completed tasks preserve the task, vertical position and viewport', async ({
  page,
}) => {
  await btn(page, 'Try an example week').click()
  await page.keyboard.press('3')
  const wrap = grid(page)
  const card = page.locator('.event').filter({ hasText: 'Write project brief' })
  await card.locator('.tick').click()
  await expect(card).toHaveClass(/completed/)
  const scroll = await wrap.evaluate((el) => el.scrollTop)
  const swipe = (dx: number, action = 'pointerup') =>
    card.locator('.event-body').evaluate(
      (node, { dx, action }) => {
        const rect = node.getBoundingClientRect()
        for (const [type, x] of [
          ['pointerdown', 0],
          ['pointermove', dx],
          [action, dx],
        ] as const) {
          node.dispatchEvent(
            new PointerEvent(type, {
              pointerType: 'touch',
              pointerId: 6,
              isPrimary: true,
              button: 0,
              clientX: rect.left + rect.width / 2 + x,
              clientY: rect.top + rect.height / 2,
              bubbles: true,
              cancelable: true,
            }),
          )
        }
      },
      { dx, action },
    )
  await swipe(-72, 'pointercancel')
  await expect(wrap.locator('.day-cell').first()).toHaveAttribute('data-day', '2030-04-15')
  await swipe(-72)
  await expect(wrap.locator('.day-cell').first()).toHaveAttribute('data-day', '2030-04-16')
  await swipe(72)
  await expect(wrap.locator('.day-cell').first()).toHaveAttribute('data-day', '2030-04-15')
  await expect(card).toHaveClass(/completed/)
  await expect(card.locator('.event-body')).toHaveAccessibleName('Write project brief · 10:15–11:45')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.ghost')).toHaveCount(0)
  expect(await wrap.evaluate((el) => el.scrollTop)).toBe(scroll)
})

test('trackpad keeps the ruler fixed and accepts a new flick during the previous settling animation', async ({
  page,
}) => {
  await btn(page, 'Hide hint').click()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const result = await grid(page).evaluate(async (el) => {
    const rects = () =>
      ['.day-label', '.all-cell', '.day-cell', '.hour-labels'].map(
        (selector) => el.querySelector(selector)!.getBoundingClientRect().left,
      )
    const send = (deltaX: number) => {
      const event = new WheelEvent('wheel', { deltaX, cancelable: true, bubbles: true })
      el.dispatchEvent(event)
      return event.defaultPrevented
    }
    const before = rects()
    send(8)
    const movement = rects().map((x, i) => Math.round(x - before[i]))
    send(24)
    // Wait for the first column to commit, then interrupt the animation
    // with a two-day flick, including the decaying tail from the trackpad.
    const strip = el.querySelector('.timed-days .period-strip')!
    const deadline = performance.now() + 2000
    while (!strip.getAnimations().length && performance.now() < deadline)
      await new Promise(requestAnimationFrame)
    const animating = strip.getAnimations().length > 0
    const first = strip.querySelector('.day-cell')!.getAttribute('data-day')
    const consumed = [90, 90, 65, 40, 25, 12, 8, 2].map(send).every(Boolean)
    return { movement, animating, first, consumed }
  })
  expect(result).toEqual({
    movement: [-8, -8, -8, 0],
    animating: true,
    first: '2030-04-16',
    consumed: true,
  })
  await expect(grid(page).locator('.period-strip > .day-cell').first()).toHaveAttribute(
    'data-day',
    '2030-04-18',
  )
  await expect
    .poll(() =>
      grid(page).evaluate((el) =>
        Array.from(el.querySelectorAll<HTMLElement>('.period-strip')).every(
          (row) => !row.getAnimations().length && !row.style.translate,
        ),
      ),
    )
    .toBe(true)
})

test('hiding the window during a swipe drops noninteractive neighbours and keeps the selected week', async ({
  page,
}) => {
  await btn(page, 'Hide hint').click()
  const content = grid(page)
  const first = content.locator('.period-strip > .day-cell').first()
  const flick = (amount: number) =>
    content.evaluate((el, dx) => {
      const event = new WheelEvent('wheel', { deltaX: dx, cancelable: true, bubbles: true })
      el.dispatchEvent(event)
      return event.defaultPrevented
    }, amount)
  expect(await flick(90)).toBe(true)
  await expect(first).toHaveAttribute('data-day', '2030-04-16')
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(content.locator('.period-edge')).toHaveCount(0)
  expect(await flick(-90)).toBe(true)
  await expect(first).toHaveAttribute('data-day', '2030-04-15')
  await expect(content.locator('.day-cell')).toHaveCount(7)
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(first).toHaveAttribute('data-day', '2030-04-15')
})
