import { expect, test, type Locator } from '@playwright/test'

test('timed tasks resize from plain edges and open, move or show a menu from the centre', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await page.getByRole('button', { name: 'Try an example week' }).click()
  const title = 'Write project brief'
  const body = page.locator('.event-body').filter({ hasText: title })
  const card = body.locator('..')
  await body.hover()
  await expect(body).toHaveCSS('cursor', 'grab')
  const plainEdges = async () => {
    const marks = await card
      .locator('.handle')
      .evaluateAll((handles) => handles.map((handle) => getComputedStyle(handle, '::after').content))
    expect(marks).toEqual(['none', 'none'])
  }
  await plainEdges()

  for (const [part, dy, expected] of [
    ['upper', -16, '10:00–11:45'],
    ['lower', 16, '10:00–12:00'],
    ['centre', 32, '10:30–12:30'],
  ] as const) {
    const box = (await card.boundingBox())!
    const x = box.x + box.width / 2
    const y = box.y + (part === 'upper' ? 2 : part === 'lower' ? box.height - 2 : box.height / 2)
    await page.mouse.move(x, y)
    if (part !== 'centre') {
      await expect(card.locator('.' + part + ':hover')).toHaveCSS('cursor', 'ns-resize')
      await plainEdges()
    }
    await page.mouse.down()
    await page.mouse.move(x, y + dy, { steps: 6 })
    await page.mouse.up()
    await expect(body).toHaveAccessibleName(title + ' · ' + expected)
  }

  await body.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Open', exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await body.click()
  await expect(page.getByRole('dialog').getByLabel('Title', { exact: true })).toHaveValue(title)
})

test('completion stays at the top right of calendar cards without taking over the title or Join', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await page.locator('.welcome').waitFor()
  await page.evaluate(async (dir) => {
    const { native, load, save } = await import(dir + 'storage.ts')
    if (native) throw new Error('Browser fixtures only')
    const { newTask } = await import(dir + 'model.ts')
    const store = await load(false)
    const day = '2030-04-15'
    const done = { done: true, completedOn: day }
    const tasks = [
      { ...newTask('work', day, 540, 'Budget'), ...done },
      { ...newTask('work', day, 600, 'Draft'), duration: 15, ...done },
      { ...newTask('work', day, 615, 'Brief'), duration: 30 },
      {
        ...newTask('study', day, 660, 'Class'),
        meetingUrl: 'https://calls.example.org/room/design',
        ...done,
      },
      { ...newTask('work', day, null, 'Report'), ...done },
      newTask('work', '2030-04-16', 720, 'Planning'),
    ]
    await save(store, {
      ...store.data,
      tasks,
      settings: [{ ...store.data.settings[0], mode: 'week', zoom: 64, showDone: true }],
    })
  }, '/src/')
  await page.reload()
  async function check(card: Locator, mark: string, label: string) {
    await expect(card.locator(mark)).toBeVisible()
    const frame = (await card.boundingBox())!
    const tick = (await card.locator(mark).boundingBox())!
    const title = card.locator(label)
    const box = (await title.boundingBox())!
    expect(tick.x + tick.width).toBeGreaterThanOrEqual(frame.x + frame.width - 8)
    expect(tick.x + tick.width).toBeLessThanOrEqual(frame.x + frame.width + 0.5)
    expect(tick.y - frame.y).toBeGreaterThanOrEqual(0)
    expect(tick.y - frame.y).toBeLessThanOrEqual(6)
    expect(tick.y + tick.height).toBeLessThanOrEqual(frame.y + frame.height + 0.5)
    expect(box.x + box.width).toBeLessThanOrEqual(tick.x + 0.5)
    expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  }
  const timed = (title: string) => page.locator('.event').filter({ hasText: title })
  const small = timed('Draft')
  expect((await small.boundingBox())!.height).toBeLessThan(16)
  await expect(small.locator('.tick')).toHaveCount(0)
  await expect(small.locator('.event-title')).toHaveCSS('text-decoration-line', 'line-through')
  await expect(small.locator('.event-body')).toHaveAccessibleName('Draft · 10:00–10:15')
  for (const name of ['Budget', 'Brief', 'Class']) {
    await check(timed(name), '.tick', '.event-title')
  }
  const meeting = timed('Class')
  await expect(meeting.locator('.meeting-icon')).toBeVisible()
  await meeting.locator('.meeting-join').click({ trial: true })
  const all = page.locator('.all-cell .all-item').filter({ hasText: 'Report' })
  await check(all, '.marker.filled', 'span:last-child')
  const brief = timed('Brief')
  await brief.locator('.event-body').click({ modifiers: ['Meta'] })
  await expect(brief).toHaveClass(/picked/)
  await expect(brief.locator('.tick')).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Escape')
  await brief.locator('.tick').click()
  await expect(brief.locator('.tick')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('4')
  const month = page.locator('.month .all-item').filter({ hasText: 'Planning' })
  await check(month, '.marker', 'span:last-child')
  await expect(month.locator('small')).toHaveText('12:00')
  await page.getByRole('button', { name: 'Open all tasks', exact: true }).click()
  const day = page.locator('#list-day')
  for (const name of ['Budget', 'Draft', 'Brief', 'Class', 'Report']) {
    await check(day.locator('.day-entry').filter({ hasText: name }), '.day-complete', 'strong')
  }
  await expect(day.locator('.day-entry[data-meeting] .meeting-icon')).toBeVisible()
})

test('time zoom hides the circle instead of scaling it and gives the title its room back', async ({
  page: p,
}) => {
  await p.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await p.goto('/')
  await p.locator('.welcome').waitFor()
  await p.evaluate(async (dir) => {
    const { native, load, save } = await import(dir + 'storage.ts')
    if (native) throw new Error('Browser fixtures only')
    const { newTask } = await import(dir + 'model.ts')
    const store = await load(false)
    const day = '2030-04-15'
    const tasks = [
      { ...newTask('work', day, 540, 'Planning'), duration: 60 },
      {
        ...newTask('work', day, 600, 'Review the plan and prepare the next steps'),
        duration: 15,
        id: 'brief',
      },
      {
        ...newTask('work', day, 615, 'Team call'),
        duration: 15,
        id: 'call',
        meetingUrl: 'https://calls.example.org/room/design',
      },
      { ...newTask('work', day, 630, 'Notes'), duration: 60 },
    ]
    await save(store, {
      ...store.data,
      tasks,
      settings: [{ ...store.data.settings[0], zoom: 36, mode: 'week', drawer: false }],
    })
  }, '/src/')
  await p.reload()
  const grid = p.locator('.grid-wrap')
  const brief = p.locator('.event[data-key="brief"]')
  await expect(brief).toBeVisible()
  const levels = await p.evaluate(
    async (dir) => (await import(dir)).HOUR_LEVELS as number[],
    '/src/model.ts',
  )
  for (const [i, level] of levels.entries()) {
    if (i) await p.keyboard.press('Control+=')
    await expect
      .poll(() => grid.evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--hour'))))
      .toBe(level)
    for (const name of ['brief', 'call']) {
      const card = p.locator('.event[data-key="' + name + '"]')
      const height = (await card.boundingBox())!.height
      const tick = card.locator('.tick')
      if (height < 16) {
        await expect(tick).toHaveCount(0)
        if (name === 'brief')
          expect((await card.locator('.event-title').boundingBox())!.width).toBeGreaterThan(
            (await card.boundingBox())!.width - 16,
          )
      } else {
        await expect(tick).toBeVisible()
        expect(
          await tick.evaluate((el) => {
            const mark = getComputedStyle(el, '::before')
            return [mark.width, mark.height, mark.borderRadius]
          }),
        ).toEqual(['14px', '14px', '50%'])
      }
    }
  }
  await brief.locator('.tick').click()
  await p.keyboard.press('Control+0')
  await expect(brief.locator('.tick')).toHaveCount(0)
  await expect(brief).toHaveClass(/completed/)
  await brief.locator('.event-body').click()
  await expect(p.getByRole('dialog').getByLabel('Start', { exact: true })).toHaveValue('10:00')
})
