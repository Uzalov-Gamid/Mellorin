import { openSidebar } from './choose'
import { test, expect, type Locator, type Page } from '@playwright/test'

const btn = (p: Page | Locator, name: string) => p.getByRole('button', { name, exact: true })
const card = (p: Page, text: string) => p.locator('.event-body').filter({ hasText: text })
const lane = (p: Page, n: number) => p.locator('.day-cell[data-day="2030-04-' + n + '"]')
const all = (p: Page, n: number) => p.locator('.all-cell[data-day="2030-04-' + n + '"]')
const launch = (p: Page) => btn(p, 'Try an example week').click()
const center = async (l: Locator) => {
  const r = (await l.boundingBox())!
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}
async function begin(p: Page, l: Locator) {
  const pt = await center(l)
  await p.mouse.move(pt.x, pt.y)
  await p.mouse.down()
  return pt
}
async function across(p: Page, el: Locator, x: number, y: number) {
  const pt = await begin(p, el)
  await p.mouse.move(pt.x + x, pt.y + y, { steps: 10 })
  await p.mouse.up()
}
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})
test('keeps the proposed slot visible across the recurring scope prompt, also on cancel', async ({
  page,
}) => {
  await launch(page)
  const w = (await lane(page, 17).boundingBox())!.width
  const event = card(page, 'Weekly check-in')
  await across(page, event, w, 64)
  const sheet = page.getByRole('dialog')
  await expect(btn(sheet, 'Only this occurrence')).toBeVisible()
  await expect(lane(page, 18).locator('.ghost')).toContainText('12:00')
  await btn(sheet, 'Cancel').click()
  await expect(page.locator('.ghost')).toHaveCount(0)
  await expect(lane(page, 17).locator('.event-body').filter({ hasText: 'Weekly check-in' })).toHaveCount(
    1,
  )
  await across(page, event, w, 64)
  await btn(sheet, 'Only this occurrence').click()
  await expect(
    lane(page, 18).locator('.event-body').filter({ hasText: 'Weekly check-in' }),
  ).toHaveAccessibleName('Weekly check-in · 12:00–12:45')
})
test('previews all selected cards with the same displacement and undoes the change once', async ({
  page,
}) => {
  await launch(page)
  const a = card(page, 'Design review'),
    b = card(page, 'Write project brief')
  await a.click({ modifiers: ['Meta'] })
  await b.click({ modifiers: ['Meta'] })
  await expect(page.locator('.event.picked')).toHaveCount(2)
  const pt = await begin(page, a)
  await page.mouse.move(pt.x, pt.y + 64, { steps: 8 })
  await expect(page.locator('.ghost')).toHaveCount(2)
  await expect(lane(page, 15).locator('.ghost')).toContainText('11:30')
  await expect(lane(page, 16).locator('.ghost')).toContainText('11:15')
  await page.mouse.up()
  await expect(a).toHaveAccessibleName('Design review · 11:30–13:00')
  await expect(b).toHaveAccessibleName('Write project brief · 11:15–12:45')
  await btn(page.locator('.toolbar'), 'Undo').click()
  await expect(b).toHaveAccessibleName('Write project brief · 10:15–11:45')
})
test('a timed item can be dropped on the sticky all-day row and back into the clock grid', async ({
  page,
}) => {
  await launch(page)
  const event = card(page, 'Design review')
  await begin(page, event)
  const end = await center(all(page, 16))
  await page.mouse.move(end.x, end.y, { steps: 12 })
  await expect(all(page, 16).locator('.all-ghost')).toContainText('Design review')
  await page.mouse.up()
  await expect(event).toHaveCount(0)
  const source = all(page, 16).locator('.all-item').filter({ hasText: 'Design review' })
  await expect(source).toBeVisible()
  const target = lane(page, 15)
  await begin(page, source)
  const rect = (await target.boundingBox())!
  const move = () => page.mouse.move(rect.x + rect.width / 2, rect.y + (11 * rect.height) / 24)
  await move()
  await move()
  await page.mouse.up()
  await expect(event).toHaveAccessibleName('Design review · 11:00–12:30')
})
test('carries a card from an open list via Calendar to an exact hour without losing its identity', async ({
  page,
}) => {
  const side = page.locator('.sidebar')
  await openSidebar(page)
  await btn(side, 'Work').click()
  const field = page.getByLabel('Quick add', { exact: true })
  await field.fill('Write scope')
  await field.press('Enter')
  const item = page.locator('.list-card').filter({ hasText: 'Write scope' })
  const key = await item.getAttribute('data-key')
  await begin(page, item)
  const via = await center(btn(side, 'Calendar'))
  await page.mouse.move(via.x, via.y, { steps: 14 })
  await page.mouse.move(via.x + 4, via.y)
  await expect(lane(page, 15)).toBeVisible()
  const rect = (await lane(page, 16).boundingBox())!
  const to = { x: rect.x + rect.width / 2, y: rect.y + (10 * rect.height) / 24 }
  await page.mouse.move(to.x, to.y, { steps: 10 })
  await page.mouse.move(to.x, to.y)
  await page.mouse.up()
  await expect(card(page, 'Write scope')).toHaveAccessibleName('Write scope · 10:00–11:00')
  await expect(page.locator('.event')).toHaveAttribute('data-key', key!)
  await expect(page.locator('.carrying-list')).toHaveCount(0)
  await openSidebar(page)
  await btn(side, 'Work').click()
  await expect(item).toHaveCount(1)
})
test('multi-day steps one date and restores the chosen range and scroll on a same-day relaunch', async ({
  page,
}) => {
  await page.keyboard.press('3')
  const days = page.locator('.day-cell')
  await expect(days).toHaveCount(3)
  await btn(page, 'Next period').click()
  await expect(days.first()).toHaveAttribute('data-day', '2030-04-16')
  await btn(page, 'Next period').click()
  await expect(days.first()).toHaveAttribute('data-day', '2030-04-17')
  await btn(page, 'Previous period').click()
  const wrap = page.locator('.grid-wrap')
  await wrap.evaluate((el) => (el.scrollTop = 676))
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const r = indexedDB.open('mellorin-web')
          r.onsuccess = () => resolve(r.result)
          r.onerror = () => reject(r.error)
        })
        try {
          return await new Promise<number>((resolve) => {
            const r = db.transaction('calendar').objectStore('calendar').get('data')
            r.onsuccess = () =>
              resolve(
                r.result?.rows.find((v: { bucket: string }) => v.bucket === 'settings')?.data.viewport
                  ?.scroll,
              )
          })
        } finally {
          db.close()
        }
      }),
    )
    .toBe(676)
  await page.reload()
  await expect(days.first()).toHaveAttribute('data-day', '2030-04-16')
  await expect.poll(() => wrap.evaluate((el) => el.scrollTop)).toBe(676)
  await page.clock.setFixedTime(new Date('2030-04-19T10:27:00+03:00'))
  await page.reload()
  await expect(days.first()).toHaveAttribute('data-day', '2030-04-19')
})
