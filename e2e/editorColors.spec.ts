import { test, expect, type Locator, type Page } from '@playwright/test'

const button = (where: Page | Locator, name: string) => where.getByRole('button', { name, exact: true })
const field = (where: Page | Locator, name: string) => where.getByLabel(name, { exact: true })
const editor = (page: Page) => page.getByRole('dialog').last()
const card = (page: Page, title: string) => page.locator('.event-body').filter({ hasText: title })

async function saved(page: Page) {
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await expect(page.getByRole('alert')).toHaveCount(0)
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})

test('custom list color survives restart, follows the list in the editor and can be reset', async ({
  page,
}) => {
  const d = editor(page)
  await button(page, 'Add list').click()
  await field(d, 'Name').fill('Studio')
  await button(d, 'Custom color').click()
  await field(d, 'HEX color').fill('b273f0')
  await field(d, 'HEX color').press('Enter')
  await expect(button(d, 'Custom color')).toHaveAttribute('aria-pressed', 'true')
  await button(d, 'Save').click()
  await saved(page)
  await page.reload()
  await button(page, 'Create').click()
  await field(d, 'List').selectOption({ label: 'Studio' })
  await expect(button(d, 'Task color')).toHaveAccessibleDescription('#B273F0')
  await field(d, 'List').selectOption({ label: 'Work' })
  await expect(button(d, 'Task color')).not.toHaveAccessibleDescription('#B273F0')
  await button(d, 'Cancel').click()
  await button(page, 'Edit Studio').click()
  await button(d, 'Custom color').click()
  await expect(field(d, 'HEX color')).toHaveValue('#B273F0')
  await button(d, 'Reset color').click()
  await button(d, 'Save').click()
  await saved(page)
  await page.reload()
  await button(page, 'Edit Studio').click()
  await expect(button(d, 'Reset color')).toHaveAttribute('aria-pressed', 'true')
})

test('keyboard navigation selects a swatch, Escape dismisses only the palette, invalid HEX never saves', async ({
  page,
}) => {
  const d = editor(page)
  await button(page, 'Create').click()
  await field(d, 'Title').fill('Workshop')
  await button(d, 'Event').click()
  const color = button(d, 'Event color')
  await color.press('Enter')
  await expect(button(d, 'Reset color')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(button(d, 'Mint')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(button(d, 'Turquoise')).toBeFocused()
  await page.keyboard.press('Space')
  await expect(color).toBeFocused()
  await expect(color).toHaveAccessibleDescription('#41C5C6')
  await color.click()
  await page.keyboard.press('End')
  await expect(button(d, 'Custom color')).toBeFocused()
  await page.keyboard.press('Enter')
  const code = field(d, 'HEX color')
  await code.fill('#A22066')
  await code.press('Escape')
  await expect(color).toBeFocused()
  await expect(color).toHaveAccessibleDescription('#41C5C6')
  await color.click()
  await button(d, 'Custom color').click()
  await code.fill('#114477FF')
  await expect(code).toHaveAttribute('aria-invalid', 'true')
  await button(d, 'Create').click()
  await expect(d).toBeVisible()
  await expect(code).toBeVisible()
  await code.fill('#1144aa')
  await button(d, 'Apply color').click()
  await expect(color).toHaveAccessibleDescription('#1144AA')
  await button(d, 'Create').click()
  await saved(page)
  await page.reload()
  await card(page, 'Workshop').click()
  await expect(color).toHaveAccessibleDescription('#1144AA')
  await button(d, 'Duplicate').click()
  await button(d, 'Note').click()
  await expect(button(d, 'Note color')).toHaveAccessibleDescription('#1144AA')
  await field(d, 'Title').fill('Workshop note')
  await button(d, 'Create').click()
  await saved(page)
  await page.reload()
  await card(page, 'Workshop note').click()
  await expect(button(d, 'Note color')).toHaveAccessibleDescription('#1144AA')
})

test('resetting one occurrence keeps its siblings colored after restart', async ({ page }) => {
  const d = editor(page)
  await button(page, 'Create').click()
  await field(d, 'Title').fill('Stretch')
  const color = button(d, 'Task color')
  const original = await color.getAttribute('aria-description')
  await color.click()
  await button(d, 'Orange').click()
  await button(d, 'Set time').click()
  await field(d, 'Repeat').selectOption({ label: 'Daily' })
  await field(d, 'Repeat until').fill('2030-04-17')
  await button(d, 'Create').click()
  await saved(page)
  const series = card(page, 'Stretch')
  await expect(series).toHaveCount(3)
  await series.nth(1).click()
  await color.click()
  await button(d, 'Reset color').click()
  await button(d, 'Save').click()
  await button(d, 'Only this occurrence').click()
  await saved(page)
  await page.reload()
  for (const index of [0, 1, 2]) {
    await series.nth(index).click()
    await expect(color).toHaveAccessibleDescription(index === 1 ? original! : '#FF9625')
    await color.click()
    await expect(button(d, index === 1 ? 'Reset color' : 'Orange')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await page.keyboard.press('Escape')
    await expect(color).toBeFocused()
    await button(d, 'Cancel').click()
  }
})

test('blocks have their own override and revert to the selected list', async ({ page }) => {
  const d = editor(page)
  await button(page, 'More options').click()
  await button(page, 'New time block').click()
  await field(d, 'Block name').fill('Morning')
  await field(d, 'Block start').fill('10:00')
  await field(d, 'Block end').fill('12:00')
  await field(d, 'List').selectOption({ label: 'Work' })
  const color = button(d, 'Block color')
  const original = await color.getAttribute('aria-description')
  await color.click()
  await button(d, 'Purple').click()
  await button(d, 'Save block').click()
  await saved(page)
  await page.reload()
  const block = page.locator('.block-name').filter({ hasText: 'Morning' })
  await block.click()
  await expect(color).toHaveAccessibleDescription('#AC52EE')
  await color.click()
  await button(d, 'Reset color').click()
  await button(d, 'Save block').click()
  await saved(page)
  await page.reload()
  await block.click()
  await expect(color).toHaveAccessibleDescription(original!)
})

test('narrow Russian editor keeps the action row visible through long forms and color validation', async ({
  page,
}) => {
  await button(page, 'Settings').click()
  const d = editor(page)
  await field(d, 'Language').selectOption('ru')
  await button(d, 'Готово').click()
  await page.setViewportSize({ width: 320, height: 480 })
  await button(page, 'Создать').click()
  await field(d, 'Название').fill('Текст '.repeat(60))
  await button(d, 'Ко времени').click()
  await field(d, 'Повтор').selectOption({ label: 'Еженедельно' })
  await button(d, 'Заметки, чек-лист и другое').click()
  await field(d, 'Теги').fill('Проект, Заметки')
  const body = d.locator('.dialog-content')
  expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await expect(button(d, 'Создать')).toBeInViewport({ ratio: 1 })
  await expect(button(d, 'Отмена')).toBeInViewport({ ratio: 1 })
  await expect(button(d, 'Цвет задачи')).toBeInViewport({ ratio: 1 })
  await button(d, 'Цвет задачи').click()
  await button(d, 'Свой цвет').click()
  await field(d, 'Цвет HEX').fill('ff')
  await expect(d.getByRole('status')).toContainText('HEX')
  await expect(d.getByRole('group', { name: 'Палитра' })).toBeInViewport({ ratio: 1 })
  expect(await d.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await button(d, 'Синий').click()
  await button(d, 'Создать').click()
  await saved(page)
})

test('opaque cards keep the list stripe, title before time and color after completion', async ({
  page,
}) => {
  await page.evaluate(
    async ({ model, storage }) => {
      const { load, save, native } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      const { newTask } = await import(model)
      const s = await load(false)
      const tasks = [
        newTask('inbox', '2030-04-15', 540, 'Book lesson with the instructor'),
        newTask('work', '2030-04-16', 630, 'Workshop', 1, 'event'),
        { ...newTask('work', '2030-04-17', 690, 'Field notes', 1, 'note'), color: '#000000' },
        { ...newTask('work', '2030-04-18', null, 'Travel'), color: '#70a5ec' },
        newTask('inbox', null, null, 'Read chapter'),
      ]
      await save(s, { ...s.data, tasks })
    },
    { model: '/src/model.ts', storage: '/src/storage.ts' },
  )
  await page.reload()
  const blue = 'rgb(174, 203, 235)',
    pink = 'rgb(247, 191, 193)'
  const inbox = 'rgb(112, 165, 236)',
    work = 'rgb(250, 133, 135)'
  async function check(item: Locator, fill: string, edge: string) {
    await expect(item).toHaveCSS('background-color', fill)
    await expect(item).toHaveCSS('opacity', '1')
    await expect(item).toHaveCSS('color', 'rgb(23, 24, 29)')
    expect(await item.evaluate((el) => getComputedStyle(el, '::before').backgroundColor)).toBe(edge)
  }
  async function titleFirst(item: Locator) {
    const title = item.locator('.event-title')
    const time = item.locator('.event-time')
    await expect(time).toHaveCSS('color', 'rgb(35, 36, 41)')
    const a = (await title.boundingBox())!,
      b = (await time.boundingBox())!,
      box = (await item.boundingBox())!
    expect(a.y + a.height).toBeLessThanOrEqual(b.y)
    expect(b.y + b.height).toBeLessThanOrEqual(box.y + box.height + 1)
  }
  const task = card(page, 'Book lesson').locator('..')
  await check(task, blue, inbox)
  await titleFirst(task)
  const tick = (await task.locator('.tick').boundingBox())!
  const title = (await task.locator('.event-title').boundingBox())!
  expect(Math.abs(tick.y + tick.height / 2 - title.y - 8)).toBeLessThan(3)
  await check(card(page, 'Workshop').locator('..'), pink, work)
  await check(card(page, 'Field notes').locator('..'), 'rgb(145, 145, 145)', work)
  const travel = page.locator('.all-item').filter({ hasText: 'Travel' })
  await check(travel, blue, work)
  await task.locator('.tick').click()
  await page.mouse.move(1, 1)
  await saved(page)
  await check(task, blue, inbox)
  await expect(task.locator('.event-title')).toHaveCSS('text-decoration-line', 'line-through')
  await button(page, 'Planner').click()
  const suggestion = page.locator('.event.proposal').filter({ hasText: 'Read chapter' })
  await check(suggestion, blue, inbox)
  await titleFirst(suggestion)
  await button(page, 'Close planner').click()
  await page.keyboard.press('4')
  await check(travel, blue, work)
  const month = page.locator('.month .all-item').filter({ hasText: 'Book lesson' })
  await check(month, blue, inbox)
  await expect(month.locator('span').last()).toHaveCSS('text-decoration-line', 'line-through')
  await expect(month.locator('small')).toHaveText('09:00')
})
