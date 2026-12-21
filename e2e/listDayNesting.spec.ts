import { expect, test, type Locator } from '@playwright/test'

const box = async (target: Locator) => (await target.boundingBox())!

test('Lists nests across lists and keeps both headings and meeting buttons clickable', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2030-04-15T14:18:00+03:00'))
  await page.goto('/')
  await page.locator('.welcome').waitFor()
  await page.evaluate(async (dir) => {
    const { native, load, save } = await import(dir + 'storage.ts')
    if (native) throw new Error('Browser fixtures only')
    const { newTask } = await import(dir + 'model.ts')
    const store = await load(false)
    const task = (title: string, start: number, duration: number, list = 'work', layer = 1) => ({
      ...newTask(list, '2030-04-15', start, title, layer),
      duration,
    })
    const room = { meetingUrl: 'https://calls.example.org/room/design' }
    await save(store, {
      ...store.data,
      tasks: [
        task('Same span', 420, 60),
        task('Equivalent', 420, 60),
        task('Crossing', 510, 60),
        task('Starts later', 540, 60),
        task('Foreground', 615, 90),
        task('College', 630, 15, 'study', 2),
        task('Late label', 720, 100),
        task('Opening', 720, 30),
        { ...task('Workshop', 885, 120), ...room },
        { ...task('Review', 960, 45, 'study'), ...room },
        { ...task('Short label', 1080, 60), ...room },
        task('Near full', 1080, 55),
        task('End host', 1200, 60),
        task('Tiny', 1255, 5),
      ],
      settings: [{ ...store.data.settings[0], listDayWidth: 256 }],
    })
  }, '/src/')
  await page.reload()
  await page.getByRole('button', { name: 'Open all tasks', exact: true }).click()
  const day = page.locator('#list-day')
  const entry = (name: string) => day.locator('.day-entry').filter({ hasText: name })
  await expect(day.locator('.day-entry')).toHaveCount(14)
  for (const [a, b] of [
    ['Same span', 'Equivalent'],
    ['Crossing', 'Starts later'],
    ['Foreground', 'College'],
  ]) {
    const first = await box(entry(a)),
      second = await box(entry(b))
    expect(first.x + first.width <= second.x || second.x + second.width <= first.x).toBeTruthy()
  }
  for (const [a, b] of [
    ['Workshop', 'Review'],
    ['Late label', 'Opening'],
    ['Short label', 'Near full'],
    ['End host', 'Tiny'],
  ]) {
    const host = entry(a),
      inset = entry(b)
    await expect(host).toHaveAttribute('data-nesting', 'host')
    await expect(inset).toHaveAttribute('data-nesting', 'inset')
    const outer = await box(host),
      inner = await box(inset)
    expect(inner.x - outer.x).toBeCloseTo(4)
    expect(outer.width - inner.width).toBeCloseTo(8)
    const caption = await box(host.locator('.day-entry-content'))
    expect(caption.width).toBeCloseTo(outer.width)
    expect(
      caption.y + caption.height <= inner.y + 0.5 || inner.y + inner.height <= caption.y + 0.5,
    ).toBeTruthy()
    if (a === 'Short label') await host.locator('.meeting-join').click({ trial: true })
    expect(inner.y).toBeGreaterThanOrEqual(outer.y - 0.5)
    expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height + 0.5)
    await host.locator('.day-entry-open').focus()
    for (const card of [host, inset]) {
      await card.locator('strong').click({ trial: true })
      if (a === 'Workshop') {
        const time = card.locator('.day-entry-open small')
        await expect(time).toBeVisible()
        expect(await time.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
        await card.locator('.meeting-join').click({ trial: true })
      }
    }
  }
  for (const [title, start] of [
    ['Workshop', '14:45'],
    ['Review', '16:00'],
  ]) {
    await entry(title).locator('strong').click()
    const editor = page.getByRole('dialog')
    await expect(editor.getByLabel('Start', { exact: true })).toHaveValue(start)
    await page.keyboard.press('Escape')
  }
})
