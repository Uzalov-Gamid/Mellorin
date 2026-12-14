import { test, expect, type Page } from '@playwright/test'

const divider = (p: Page) => p.getByRole('separator', { name: 'All-day row height' })

test.beforeEach(async ({ page }) => {
  // Keep the current-time line above the sampled part of the grid.
  await page.clock.setFixedTime(new Date('2030-04-15T07:27:00+03:00'))
  await page.goto('/')
  await page.locator('.welcome').waitFor()
})

async function pull(p: Page, fraction: number, dy: number) {
  const row = divider(p)
  const box = (await row.boundingBox())!
  const x = box.x + box.width * fraction
  const y = (await p.locator('.grid-header').boundingBox())!
  const edge = y.y + y.height
  const initial = Number(await row.getAttribute('aria-valuenow'))
  await p.mouse.move(x, edge)
  await p.mouse.down()
  await p.mouse.move(x, edge + dy, { steps: 8 })
  await expect(row).toHaveAttribute('aria-valuenow', String(initial + dy))
  await expect(row).toHaveAttribute('data-resizing', '')
  await expect(row).toHaveCSS('outline-style', 'none')
  expect(await row.evaluate((el) => getComputedStyle(el, '::after').content)).toMatch(/^(none|normal)$/)
}

// Sample the actual painted pixels, not just computed backgrounds. A cropped
// strip through the body of each task spans several hour and half-hour lines.
async function checkPaint(p: Page) {
  const { clip, xs } = await p.locator('.grid-wrap').evaluate((grid) => {
    const rect = grid.getBoundingClientRect()
    const clip = {
      x: Math.ceil(rect.left),
      y: Math.ceil(grid.querySelector('.grid-header')!.getBoundingClientRect().bottom) + 6,
      width: Math.floor(rect.width) - 2,
      height: 170,
    }
    const xs = [17, 18, 19, 20].map((n) => {
      const column = grid
        .querySelector('[data-day="2030-04-' + n + '"].day-cell')!
        .getBoundingClientRect()
      return column.left + column.width / 2 - clip.x
    })
    return { clip, xs }
  })
  const png = (await p.screenshot({ clip })).toString('base64')
  const changes = await p.evaluate(
    async ({ png, xs }) => {
      const image = new Image()
      image.src = 'data:image/png;base64,' + png
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(image, 0, 0)
      return xs.map((x) => {
        const { data } = ctx.getImageData(Math.round(x * devicePixelRatio), 0, 1, image.height)
        let delta = 0
        for (let i = 4; i < data.length; i++) delta = Math.max(delta, Math.abs(data[i] - data[i % 4]))
        return delta
      })
    },
    { png, xs },
  )
  const [solid, faded, done, empty] = changes
  expect(Math.max(solid, faded, done)).toBeLessThanOrEqual(2)
  expect(empty).toBeGreaterThan(8)
}

test.describe('all-day divider on a high-density screen', () => {
  test.use({ deviceScaleFactor: 2 })
  test('hour rules stay in empty space throughout a resize over solid, background and completed cards', async ({
    page: p,
  }) => {
    await p.evaluate(
      async ([storage, model]) => {
        const { native, load, save } = await import(storage)
        if (native) throw new Error('Browser fixtures only')
        const { newTask } = await import(model)
        const store = await load(false)
        const tasks = [
          { ...newTask('work', '2030-04-17', 480, 'Solid'), duration: 420 },
          { ...newTask('study', '2030-04-18', 480, 'Behind', 2), duration: 420 },
          { ...newTask('work', '2030-04-19', 480, 'Closed'), duration: 420, done: true },
          newTask('inbox', '2030-04-18', null, 'All-day'),
        ]
        const settings = [{ ...store.data.settings[0], layer: 1, zoom: 64, showDone: true }]
        await save(store, { ...store.data, tasks, settings })
      },
      ['/src/storage.ts', '/src/model.ts'],
    )
    await p.reload()
    await expect(p.locator('.event.faded')).toHaveCount(1)
    await expect(p.locator('.event.completed')).toHaveCount(1)
    await p.locator('.grid-wrap').evaluate((el) => (el.scrollTop = 9 * 64 + 13))
    await pull(p, 0.02, 47)
    await checkPaint(p)
    await p.mouse.up()
    await pull(p, 0.98, -42)
    await checkPaint(p)
    await p.mouse.up()
    await checkPaint(p)
    await divider(p).press('ArrowDown')
    await expect(divider(p)).toHaveAttribute('aria-valuenow', '59')
    await expect(divider(p)).toHaveCSS('outline-style', 'solid')
  })
})

test('dragging over the resized divider still schedules cards in both directions with another layer visible', async ({
  page: p,
}) => {
  await p.getByRole('button', { name: 'Try an example week' }).click()
  await p.keyboard.press('Shift+1')
  await expect(p.locator('.event.faded').first()).toBeVisible()
  await pull(p, 0.5, 58)
  await p.mouse.up()
  const event = p.locator('.event-body').filter({ hasText: 'Design review' })
  const day = p.locator('.all-cell[data-day="2030-04-16"]')
  await event.dragTo(day)
  const item = day.locator('.all-item').filter({ hasText: 'Design review' })
  await expect(item).toBeVisible()
  const target = p.locator('.day-cell[data-day="2030-04-15"]')
  const box = (await target.boundingBox())!
  await item.dragTo(target, { targetPosition: { x: box.width / 2, y: (box.height * 11) / 24 } })
  await expect(event).toHaveAccessibleName('Design review · 11:00–12:30')
  await expect(divider(p)).toHaveAttribute('aria-valuenow', '92')
})
