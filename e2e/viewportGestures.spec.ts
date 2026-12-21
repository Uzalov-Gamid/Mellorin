import { expect, test, type Page } from '@playwright/test'

// Keep the real desktop save queue and close handler. Only replace the IPC
// boundary with an in-memory revision store that survives a page reload.
async function desktop(page: Page) {
  type Row = { bucket: string; id: string; data: { viewport?: { day: string } } }
  const rows = new Map<string, Row>()
  const log: string[] = []
  let revision = 0
  await page.exposeFunction(
    'desktopCall',
    (command: string, args: { expected: number; changes: Row[] }) => {
      if (command === 'read_calendar') return { revision, rows: [...rows.values()] }
      if (command === 'commit_calendar') {
        expect(args.expected).toBe(revision)
        for (const row of args.changes) rows.set(row.bucket + '/' + row.id, row)
        log.push(rows.get('settings/ui')?.data.viewport?.day || 'no position')
        return ++revision
      }
      if (command === 'plugin:window|destroy') log.push('closed')
      if (command === 'take_task_links') return []
    },
  )
  await page.addInitScript(() => {
    const callbacks: ((event: object) => unknown)[] = []
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' } },
        transformCallback: (fn: (event: object) => unknown) => callbacks.push(fn) - 1,
        async invoke(command: string, args: { event: string; handler: number }) {
          if (command === 'account_status') return { phase: 'legacy' }
          if (command === 'plugin:event|listen') {
            if (args.event === 'tauri://close-requested')
              window.addEventListener('test-close', () => callbacks[args.handler]({ event: args.event }))
            return args.handler
          }
          return Reflect.get(window, 'desktopCall')(command, args)
        },
      },
    })
  })
  return log
}

async function open(page: Page) {
  await page.clock.install({ time: new Date('2030-04-15T10:27:00+03:00') })
  await page.goto('/')
  const first = page.locator('.day-cell').first()
  await expect(first).toHaveAttribute('data-day', '2030-04-15')
  await page.clock.pauseAt(new Date('2030-04-15T10:28:00+03:00'))
  const wheel = (deltaX: number) =>
    page.locator('.grid-wrap').evaluate((grid, deltaX) => {
      grid.dispatchEvent(new WheelEvent('wheel', { deltaX, bubbles: true, cancelable: true }))
    }, deltaX)
  async function swipe(deltaX: number, date: string) {
    await wheel(deltaX)
    // Let the wheel gesture settle, but stay inside the desktop save debounce.
    await page.clock.runFor(90)
    await expect(first).toHaveAttribute('data-day', date)
  }
  return { first, swipe, wheel }
}

test('Today cancels a pending Week gesture even if the date has not yet changed', async ({ page }) => {
  const { first, swipe, wheel } = await open(page)
  await wheel(90)
  await page.getByRole('button', { name: 'Today', exact: true }).press('Enter')
  await page.clock.runFor(250)
  await expect(first).toHaveAttribute('data-day', '2030-04-15')
  await expect(page.locator('.period-edge')).toHaveCount(0)
  await swipe(-90, '2030-04-14')
})

test('desktop coalesces swipes, saves navigation buttons immediately and flushes before close', async ({
  page,
}) => {
  const log = await desktop(page)
  const { first, swipe } = await open(page)
  await swipe(90, '2030-04-16')
  await page.clock.runFor(210)
  await swipe(-90, '2030-04-15')
  await page.clock.runFor(210)
  await swipe(90, '2030-04-16')
  await page.clock.runFor(210)
  expect(log).toEqual([])
  await page.clock.runFor(180)
  await expect.poll(() => log).toEqual(['2030-04-16'])
  await swipe(-90, '2030-04-15')
  const previous = page.getByRole('button', { name: 'Previous period', exact: true })
  await previous.press('Enter')
  await expect.poll(() => log.at(-1)).toBe('2030-04-08')
  await previous.press('Enter')
  await expect.poll(() => log.at(-1)).toBe('2030-04-01')
  await swipe(90, '2030-04-02')
  await page.evaluate(() => window.dispatchEvent(new Event('test-close')))
  await expect
    .poll(() => log)
    .toEqual(['2030-04-16', '2030-04-08', '2030-04-01', '2030-04-02', 'closed'])
  await page.reload()
  await expect(first).toHaveAttribute('data-day', '2030-04-02')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('the browser persists a settled swipe without a save debounce', async ({ page }) => {
  const { first, swipe } = await open(page)
  await swipe(90, '2030-04-16')
  await expect
    .poll(() =>
      page.evaluate(async (storage) => {
        const { load } = await import(storage)
        return (await load(false)).data.settings[0].viewport?.day
      }, '/src/storage.ts'),
    )
    .toBe('2030-04-16')
  await page.reload()
  await expect(first).toHaveAttribute('data-day', '2030-04-16')
})

test('Week keeps its shifted range until Today, then accepts new swipes', async ({ page }) => {
  // Wednesday becomes the first column after a two-day swipe. Today must
  // still realign the week even though the first date already equals today.
  await page.clock.setFixedTime(new Date('2030-04-17T10:27:00+03:00'))
  await page.goto('/')
  await page.getByRole('button', { name: 'Hide hint' }).click()
  const grid = page.locator('.grid-wrap')
  const days = grid.locator('.period-strip > .day-cell')
  const toolbar = page.locator('.calendar-main > .toolbar')
  const button = (name: string) => toolbar.getByRole('button', { name, exact: true })
  const week = async (start: number) => {
    await expect(toolbar.locator('.view-button')).toHaveText('Week')
    await expect(days.first()).toHaveAttribute('data-day', '2030-04-' + start)
    await expect(grid.locator('.period-edge')).toHaveCount(0)
    expect(await days.evaluateAll((cells) => cells.map((c) => c.getAttribute('data-day')))).toEqual(
      Array.from({ length: 7 }, (_, i) => '2030-04-' + (start + i)),
    )
  }
  const swipe = async (count: number) => {
    const width = (await days.first().boundingBox())!.width
    await days.nth(3).hover()
    await page.mouse.wheel(Math.round(width * count), 0)
  }
  await week(15)
  await swipe(2)
  await week(17)
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await page.reload()
  await week(17)
  await button('Next period').click()
  await week(24)
  await button('Previous period').click()
  await week(17)
  await button('Today').click()
  await week(15)
  await swipe(-3)
  await week(12)
  await page.keyboard.press('ArrowRight')
  await week(13)
  await page.keyboard.press('ArrowLeft')
  await week(12)
  await page.keyboard.press('t')
  await week(15)
  await swipe(1)
  await week(16)
  await grid.locator('.period-strip > .day-label').nth(3).click()
  await expect(days).toHaveCount(1)
  await expect(days.first()).toHaveAttribute('data-day', '2030-04-19')
})
