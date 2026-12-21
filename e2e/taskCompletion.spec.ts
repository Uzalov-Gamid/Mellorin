import { expect, test, type Locator } from '@playwright/test'

async function expectRound(control: Locator, pseudo = '') {
  await expect(control).toBeVisible()
  expect(
    await control.evaluate((el, part) => {
      const { width, height, borderRadius } = getComputedStyle(el, part || null)
      return [width, height, borderRadius]
    }, pseudo),
  ).toEqual(['14px', '14px', '50%'])
}

for (const theme of ['dark', 'light'] as const) {
  test('completion stays round in Arrange, lists, board and editor in ' + theme, async ({ page }) => {
    await page.goto('/')
    await page.locator('.welcome').waitFor()
    await page.evaluate(
      async ({ dir, theme }) => {
        const { native, load, save } = await import(dir + 'storage.ts')
        if (native) throw new Error('Browser fixtures only')
        const { newTask } = await import(dir + 'model.ts')
        const store = await load(false)
        const task = newTask('work', null, null, 'Plan review')
        await save(store, {
          ...store.data,
          tasks: [
            { ...task, checks: [{ id: 'item', title: 'Find dates', done: true }] },
            { ...newTask('work', null, null, 'Pick a room'), parent: task.id },
          ],
          settings: [{ ...store.data.settings[0], drawer: true, theme }],
        })
      },
      { dir: '/src/', theme },
    )
    await page.reload()
    const arranged = page.locator('.tools-arrange .panel-line').filter({ hasText: 'Plan review' })
    await arranged.hover()
    await expectRound(arranged.locator('.tick'), '::before')
    await page.getByRole('button', { name: 'Open all tasks', exact: true }).click()
    const card = page.locator('.list-card').filter({ hasText: 'Plan review' })
    await expectRound(card.locator('.tick'), '::before')
    await page.getByRole('button', { name: 'Board', exact: true }).click()
    await expectRound(card.locator('.tick'), '::before')
    await card.locator('.card-title').click()
    const editor = page.getByRole('dialog')
    await expect(editor.locator('.editor-completion svg circle')).toHaveCount(1)
    for (const selector of ['.editor-subtask', '.editor-check']) {
      const control = editor.locator(selector).getByRole('checkbox')
      await expectRound(control)
      const state = await control.isChecked()
      await control.focus()
      await expect(control).not.toHaveCSS('box-shadow', 'none')
      await control.press('Space')
      await expect(control).toBeChecked({ checked: !state })
      await expect(control).toBeFocused()
      await expectRound(control)
    }
  })
}

test('Lists day hides completed marks when the card cannot fit a circle', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await page.locator('.welcome').waitFor()
  await page.evaluate(async (dir) => {
    const { native, load, save } = await import(dir + 'storage.ts')
    if (native) throw new Error('Browser fixtures only')
    const { newTask } = await import(dir + 'model.ts')
    const store = await load(false)
    const day = '2030-04-15'
    const task = (title: string, start: number, duration: number) => ({
      ...newTask('work', day, start, title),
      duration,
      done: true,
      completedOn: day,
    })
    await save(store, {
      ...store.data,
      tasks: [
        task('Previous', 480, 60),
        task('Short', 540, 5),
        task('Next', 545, 15),
        task('Standard', 600, 60),
        ...Array.from({ length: 7 }, (_, i) => task('Parallel ' + i, 690, 45)),
      ],
      settings: [{ ...store.data.settings[0], showDone: true }],
    })
  }, '/src/')
  await page.reload()
  await page.getByRole('button', { name: 'Open all tasks', exact: true }).click()
  const entry = (title: string) => page.locator('#list-day .day-entry').filter({ hasText: title })
  for (const title of ['Next', 'Standard']) {
    const mark = entry(title).locator('.day-complete')
    await expect(mark).toHaveCSS('width', '14px')
    await expect(mark).toHaveCSS('height', '14px')
    await expect(mark.locator('circle')).toHaveCount(1)
  }
  for (const title of ['Short', 'Parallel 0']) {
    await expect(entry(title).locator('.day-complete')).toBeHidden()
    await expect(entry(title).locator('strong')).toBeVisible()
  }
})
