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
  async function swipe(deltaX: number, date: string) {
    await page.locator('.grid-wrap').evaluate((grid, deltaX) => {
      grid.dispatchEvent(new WheelEvent('wheel', { deltaX, bubbles: true, cancelable: true }))
    }, deltaX)
    await expect(first).toHaveAttribute('data-day', date)
  }
  return { first, swipe }
}

test('desktop coalesces swipes, saves navigation buttons immediately and flushes before close', async ({
  page,
}) => {
  const log = await desktop(page)
  const { first, swipe } = await open(page)
  await swipe(90, '2030-04-22')
  await page.clock.runFor(210)
  await swipe(-90, '2030-04-15')
  await page.clock.runFor(210)
  await swipe(90, '2030-04-22')
  await page.clock.runFor(210)
  expect(log).toEqual([])
  await page.clock.runFor(180)
  await expect.poll(() => log).toEqual(['2030-04-22'])
  await swipe(-90, '2030-04-15')
  const previous = page.getByRole('button', { name: 'Previous period', exact: true })
  await previous.press('Enter')
  await expect.poll(() => log.at(-1)).toBe('2030-04-08')
  await previous.press('Enter')
  await expect.poll(() => log.at(-1)).toBe('2030-04-01')
  await swipe(90, '2030-04-08')
  await page.evaluate(() => window.dispatchEvent(new Event('test-close')))
  await expect
    .poll(() => log)
    .toEqual(['2030-04-22', '2030-04-08', '2030-04-01', '2030-04-08', 'closed'])
  await page.reload()
  await expect(first).toHaveAttribute('data-day', '2030-04-08')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('the browser persists a swipe before any timer advances', async ({ page }) => {
  const { first, swipe } = await open(page)
  await swipe(90, '2030-04-22')
  await expect
    .poll(() =>
      page.evaluate(async (storage) => {
        const { load } = await import(storage)
        return (await load(false)).data.settings[0].viewport?.day
      }, '/src/storage.ts'),
    )
    .toBe('2030-04-22')
  await page.reload()
  await expect(first).toHaveAttribute('data-day', '2030-04-22')
})
