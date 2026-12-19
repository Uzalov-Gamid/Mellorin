import { test, expect, type Locator, type Page } from '@playwright/test'
import { openSources, choose } from './choose'

const button = (p: Page | Locator, name: string) => p.getByRole('button', { name, exact: true })
const handle = (p: Page) => p.getByRole('separator', { name: 'All-day row height' })
const first = (p: Page) => p.locator('.all-cell[data-day="2030-04-15"]')
const limit = (p: Page) => p.locator('.grid-wrap').evaluate((el) => Math.floor(el.clientHeight * 0.55))

async function open(p: Page, count = 1) {
  await p.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await p.goto('/')
  const dialog = p.getByRole('dialog')
  await openSources(p)
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'Example.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(
      Array.from({ length: count }, (_, i) => '- [ ] Appointment ' + i + ' @due(2030-04-15)').join('\n'),
    ),
  })
  await button(dialog, 'Import ' + count).click()
  await expect(first(p).locator('.all-item')).toHaveCount(count)
  await expect(handle(p)).toBeVisible()
  await saved(p)
}
async function saved(p: Page) {
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await expect(p.getByRole('alert')).toHaveCount(0)
}

// Inspect only the isolated test context's persisted preference during a drag.
async function preference(p: Page) {
  return p.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('mellorin-web')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    try {
      return await new Promise<number | null>((resolve, reject) => {
        const req = db.transaction('calendar').objectStore('calendar').get('data')
        req.onsuccess = () =>
          resolve(
            req.result.rows.find((row: { bucket: string }) => row.bucket === 'settings').data
              .allDayHeight ?? null,
          )
        req.onerror = () => reject(req.error)
      })
    } finally {
      db.close()
    }
  })
}
async function height(p: Page, n: number) {
  await expect(handle(p)).toHaveAttribute('aria-valuenow', String(n))
  await expect
    .poll(() =>
      p.locator('.all-cell').evaluateAll((nodes) => [...new Set(nodes.map((v) => v.clientHeight))]),
    )
    .toEqual([n])
}
async function drag(p: Page, dy: number) {
  const grip = handle(p)
  const r = (await grip.boundingBox())!
  const x = r.x + r.width / 2,
    y = r.y + r.height / 2
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x, y + dy, { steps: 5 })
}

test('mouse previews stay local until release, persist through collapse and reset on double click', async ({
  page: p,
}) => {
  await open(p)
  await height(p, 34)
  await drag(p, 78)
  await height(p, 112)
  expect(await preference(p)).toBeNull()
  await p.mouse.up()
  await saved(p)
  await expect.poll(() => preference(p)).toBe(112)
  await p.reload()
  await height(p, 112)
  await button(p, 'All day').click()
  await expect(handle(p)).toHaveCount(0)
  await expect(first(p).locator('.count-pill')).toHaveText('1')
  expect(await first(p).evaluate((v) => v.clientHeight)).toBeLessThan(40)
  await saved(p)
  await p.reload()
  await expect(button(p, 'All day')).toHaveAttribute('aria-expanded', 'false')
  await first(p).locator('.count-pill').click()
  await height(p, 112)
  await handle(p).dblclick()
  await height(p, 34)
  await expect.poll(() => preference(p)).toBeNull()
  await p.reload()
  await height(p, 34)
})

test('Escape, pointer cancellation and loss of capture restore the last saved height', async ({
  page: p,
}) => {
  await open(p)
  const grip = handle(p)
  await grip.press('ArrowDown')
  await height(p, 54)
  await saved(p)
  for (const reason of ['Escape', 'pointercancel', 'lostpointercapture']) {
    await grip.evaluate((el) => {
      el.addEventListener(
        'pointerdown',
        (e) => el.setAttribute('data-test-pointer', String((e as PointerEvent).pointerId)),
        { once: true },
      )
    })
    await drag(p, 42)
    await height(p, 96)
    const pointerId = Number(await grip.getAttribute('data-test-pointer'))
    if (reason === 'Escape') await p.keyboard.press(reason)
    else if (reason === 'pointercancel') await grip.dispatchEvent(reason, { pointerId })
    else await grip.evaluate((el, id) => el.releasePointerCapture(id), pointerId)
    await p.mouse.move(300, 225)
    await p.mouse.up()
    await height(p, 54)
    expect(await preference(p)).toBe(54)
  }
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await p.reload()
  await height(p, 54)
})

test('keyboard and viewport limits keep the first and last cards reachable in a dense row', async ({
  page: p,
}) => {
  await open(p, 10)
  const grip = handle(p)
  await expect(grip).toHaveAttribute('aria-valuemin', '24')
  await expect(grip).toHaveAttribute('aria-orientation', 'horizontal')
  await height(p, 117)
  await grip.press('Home')
  await height(p, 24)
  const cell = first(p)
  const items = cell.locator('.all-item')
  const visible = (item: Locator) =>
    item.evaluate((el) => {
      const row = el.parentElement!.getBoundingClientRect()
      const card = el.getBoundingClientRect()
      return card.top >= row.top && card.bottom <= row.bottom
    })
  expect(await visible(items.first())).toBe(true)
  await cell.evaluate((el) => (el.scrollTop = el.scrollHeight))
  await expect.poll(() => visible(items.last())).toBe(true)
  await cell.evaluate((el) => (el.scrollTop = 0))
  await grip.press('ArrowDown')
  await height(p, 44)
  await grip.press('ArrowUp')
  await height(p, 24)
  const max = await limit(p)
  await grip.press('End')
  await height(p, max)
  await saved(p)
  await p.setViewportSize({ width: 900, height: 410 })
  const small = await limit(p)
  await height(p, small)
  await expect(grip).toHaveAttribute('aria-valuemax', String(small))
  expect(await visible(items.first())).toBe(true)
  expect(await preference(p)).toBe(max)
  await p.setViewportSize({ width: 1380, height: 860 })
  await height(p, max)
  await grip.press('Enter')
  await height(p, 117)
  await expect.poll(() => preference(p)).toBeNull()
  await button(p, 'Application preferences').click()
  const dialog = p.getByRole('dialog')
  await choose(dialog.getByLabel('Language', { exact: true }), 'ru')
  await button(dialog, 'Готово').click()
  const ru = p.getByRole('separator', { name: 'Высота строки «Весь день»' })
  await expect(ru).toHaveAttribute('aria-valuetext', /Автоматически/)
  await ru.press('Home')
  await expect(ru).toHaveAttribute('aria-valuenow', '24')
  await expect(first(p)).toHaveCSS('height', '24px')
})

test('all-day height menu follows the measured row, supports precise keys and resets to automatic', async ({
  page: p,
}) => {
  await open(p, 10)
  const grip = handle(p)
  await height(p, 117)
  await grip.click({ button: 'right' })
  const menu = p.getByRole('menu', { name: 'All-day row' })
  await expect(menu.getByRole('menuitem', { name: 'Reset size' })).toBeDisabled()
  await menu.getByRole('menuitem', { name: 'Shorter' }).click()
  await height(p, 97)
  await expect(grip).toBeFocused()
  await grip.press('Shift+ArrowUp')
  await height(p, 96)
  await grip.press('Shift+F10')
  await expect(menu.getByRole('menuitem', { name: 'Shorter' })).toBeFocused()
  await p.keyboard.press('End')
  await p.keyboard.press('Enter')
  await height(p, 117)
  await expect(grip).toHaveAttribute('aria-valuetext', /Automatic/)
  await expect.poll(() => preference(p)).toBeNull()
})
