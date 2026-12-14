import { test, expect, type Locator, type Page } from '@playwright/test'

const button = (s: Page | Locator, name: string) => s.getByRole('button', { name, exact: true })
const field = (s: Locator, name: string) => s.getByLabel(name, { exact: true })

test.use({ viewport: { width: 1220, height: 820 } })

test('dense week keeps adjacent short tasks readable, aligned and editable at their actual times', async ({
  page: p,
}) => {
  await p.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await p.goto('/')
  await button(p, 'Try an example week').click()
  const d = p.getByRole('dialog')
  async function create(title: string, start?: string, end?: string) {
    await button(p, 'Create').click()
    await field(d, 'Title').fill(title)
    await button(d, start ? 'Set time' : 'All day').click()
    if (start && end) {
      await field(d, 'Start').fill(start)
      await field(d, 'End').fill(end)
    }
    await button(d, 'Create').click()
    await expect(d).toHaveCount(0)
  }
  const short = [
    ['12:00', '12:03'],
    ['12:03', '12:09'],
    ['12:09', '12:10'],
    ['12:10', '12:11'],
    ['12:12', '12:25'],
  ]
  for (let i = 1; i <= 5; i++) await create('Planning ' + i, '10:30', '11:30')
  for (const [a, b] of short) await create('Short ' + a, a, b)
  for (let i = 1; i <= 5; i++) await create('Conference ' + i)

  const lane = p.locator('.day-cell[data-day="2030-04-15"]')
  const all = p.locator('.all-cell[data-day="2030-04-15"]')
  const cards = lane.locator('.event-body').filter({ hasText: /Planning |Design review|Short / })
  await expect(cards).toHaveCount(11)
  await expect(all.locator('.all-item')).toHaveCount(5)
  await p.locator('.grid-wrap').evaluate((element) => (element.scrollTop = 9 * 64))
  const day = (await lane.boundingBox())!
  for (const target of [all, p.locator('.day-label').first()]) {
    const box = (await target.boundingBox())!
    expect(Math.abs(box.x - day.x)).toBeLessThan(2)
    expect(Math.abs(box.width - day.width)).toBeLessThan(2)
  }
  const rects = await cards.evaluateAll((entries) =>
    entries.map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return { name: el.getAttribute('aria-label'), x, y, width, height }
    }),
  )
  for (const [index, box] of rects.entries()) {
    expect(box.width, box.name || '').toBeGreaterThanOrEqual(60)
    expect(box.height, box.name || '').toBeGreaterThanOrEqual(13)
    for (const other of rects.slice(index + 1)) {
      const overlaps =
        box.x < other.x + other.width &&
        box.x + box.width > other.x &&
        box.y < other.y + other.height &&
        box.y + box.height > other.y
      expect(overlaps, box.name + ' / ' + other.name).toBe(false)
    }
  }
  for (const [a, b] of short) {
    await lane
      .locator('.event-body')
      .filter({ hasText: 'Short ' + a })
      .click()
    await expect(field(d, 'Title')).toHaveValue('Short ' + a)
    await expect(field(d, 'Start')).toHaveValue(a)
    await expect(field(d, 'End')).toHaveValue(b)
    await button(d, 'Cancel').click()
  }
  await button(p, 'Exit example').click()
  await expect(p.locator('.welcome')).toBeVisible()
})
