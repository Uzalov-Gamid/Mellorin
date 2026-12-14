import { expect, test } from '@playwright/test'

test('a completed 14:00–20:00 task resizes across its free lower edge under the current-time line', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2030-04-15T19:56:00+03:00'))
  await page.goto('/')
  await page.locator('.welcome').waitFor()
  await page.evaluate(
    async ([storage, model]) => {
      const { native, load, save } = await import(storage)
      if (native) throw new Error('Use an isolated browser profile')
      const { newTask } = await import(model)
      const store = await load(false)
      const day = '2030-04-15'
      const tasks = [
        { ...newTask('work', day, 840, 'Workshop'), duration: 360, done: true, completedOn: day },
        { ...newTask('study', day, 900, 'Break'), duration: 15 },
        { ...newTask('study', day, 1080, 'Review'), duration: 20 },
      ]
      const settings = [{ ...store.data.settings[0], mode: 'multi', count: 3, zoom: 64, showDone: true }]
      await save(store, { ...store.data, tasks, settings })
    },
    ['/src/storage.ts', '/src/model.ts'],
  )
  await page.reload()
  const day = page.locator('.day-cell[data-day="2030-04-15"]')
  const host = day.locator('.event[data-nesting=host]')
  await expect(host).toHaveClass(/completed/)
  await expect(day.locator('.event[data-nesting=inset]')).toHaveCount(2)
  await page.locator('.grid-wrap').evaluate((grid) => (grid.scrollTop = 13 * 64))
  const line = day.locator('.now-line')
  await expect(line).toBeInViewport()
  const box = (await host.boundingBox())!
  const now = (await line.boundingBox())!
  const y = now.y + now.height / 2
  expect(box.y + box.height - y).toBeGreaterThan(0)
  expect(box.y + box.height - y).toBeLessThan(6)

  // Sample the card itself, not the handle's box. A narrow handle would pass a centre hit on itself.
  const hits = await host.evaluate((card, y) => {
    const rect = card.getBoundingClientRect()
    return [5, 25, 50, 75, 95].map((x) => {
      const target = document.elementFromPoint(rect.left + (rect.width * x) / 100, y)
      return [x, target === card.querySelector('.handle.lower') ? 'resize' : target?.className]
    })
  }, y)
  expect.soft(hits).toEqual([5, 25, 50, 75, 95].map((x) => [x, 'resize']))
  const x = box.x + box.width / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + 32, { steps: 6 })
  await page.mouse.up()
  await expect(host.locator('.event-body')).toHaveAccessibleName('Workshop · 14:00–20:30')
  await expect(host.locator('.tick')).toHaveAttribute('aria-pressed', 'true')
  await expect(day.locator('.event[data-nesting=inset] .event-body').first()).toHaveAccessibleName(
    'Break · 15:00–15:15',
  )
  await expect(day.locator('.event[data-nesting=inset] .event-body').last()).toHaveAccessibleName(
    'Review · 18:00–18:20',
  )
})
