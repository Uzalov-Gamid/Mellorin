import { test, expect, type Locator, type Page } from '@playwright/test'
import { openSidebar, arrangeTasks, choose } from './choose'
import { TIME_BLOCKS_ENABLED } from '../src/features'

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
  await openSidebar(page)
  await button(page, 'Add list').click()
  await field(d, 'Name').fill('Studio')
  await button(d, 'Custom color').click()
  await field(d, 'HEX color').fill('b273f0')
  await field(d, 'HEX color').press('Enter')
  await expect(button(d, 'Custom color')).toHaveAttribute('aria-pressed', 'true')
  await button(d, 'Save').click()
  await saved(page)
  await page.reload()
  await button(page, 'Add to selected day').click()
  await choose(field(d, 'List'), { label: 'Studio' })
  await expect(button(d, 'Task color')).toHaveAccessibleDescription('#B273F0')
  await choose(field(d, 'List'), { label: 'Work' })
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
  await page.keyboard.press('n')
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
  await button(d, 'More actions').click()
  await d.getByRole('menuitem', { name: 'Duplicate', exact: true }).click()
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
  await page.keyboard.press('n')
  await field(d, 'Title').fill('Stretch')
  const color = button(d, 'Task color')
  const original = await color.getAttribute('aria-description')
  await color.click()
  await button(d, 'Orange').click()
  await button(d, 'Set time').click()
  await choose(field(d, 'Repeat'), { label: 'Daily' })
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

if (TIME_BLOCKS_ENABLED) {
  test('blocks have their own override and revert to the selected list', async ({ page }) => {
    const d = editor(page)
    await button(page, 'More options').click()
    await button(page, 'New time block').click()
    await field(d, 'Block name').fill('Morning')
    await field(d, 'Block start').fill('10:00')
    await field(d, 'Block end').fill('12:00')
    await choose(field(d, 'List'), { label: 'Work' })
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
} else {
  test('a saved frame color stays separate when a task reverts to its list color', async ({ page }) => {
    await page.evaluate(
      async ({ model, storage }) => {
        const { load, save, native } = await import(storage)
        if (native) throw new Error('Browser fixtures only')
        const { newTask } = await import(model)
        const s = await load(false)
        const date = '2030-04-15'
        await save(s, {
          ...s.data,
          lists: s.data.lists.map((list: { id: string }) =>
            list.id === 'work' ? { ...list, color: '#B273F0' } : list,
          ),
          tasks: [{ ...newTask('work', date, 600, 'Review'), color: '#1144AA' }],
          blocks: [
            {
              id: 'morning',
              title: 'Morning',
              list: 'work',
              date,
              start: 540,
              end: 720,
              layer: 1,
              members: null,
              color: '#AC52EE',
            },
          ],
        })
      },
      { model: '/src/model.ts', storage: '/src/storage.ts' },
    )
    await page.reload()
    const review = card(page, 'Review')
    const d = editor(page)
    const color = button(d, 'Task color')
    await review.click()
    await expect(color).toHaveAccessibleDescription('#1144AA')
    await color.click()
    await button(d, 'Reset color').click()
    await expect(color).toHaveAccessibleDescription('#B273F0')
    await button(d, 'Save').click()
    await saved(page)
    await page.reload()
    await review.click()
    await expect(color).toHaveAccessibleDescription('#B273F0')
    await expect(page.locator('.block, .band')).toHaveCount(0)
    const frames = await page.evaluate(async (storage) => {
      const { load, native } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      return (await load(false)).data.blocks
    }, '/src/storage.ts')
    expect(frames).toMatchObject([{ id: 'morning', color: '#AC52EE' }])
  })
}

test('narrow Russian editor keeps the action row visible through long forms and color validation', async ({
  page,
}) => {
  await button(page, 'Application preferences').click()
  const d = editor(page)
  await choose(field(d, 'Language'), 'ru')
  await button(d, 'Готово').click()
  await expect(d).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 480 })
  await page.keyboard.press('n')
  await field(d, 'Название').fill('Текст '.repeat(60))
  await button(d, 'Ко времени').click()
  await choose(field(d, 'Повтор'), { label: 'Еженедельно' })
  await button(d, 'Детали').click()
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

test('classic cards keep exact fills and list metadata without a painted stripe', async ({ page }) => {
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
  await button(page, 'More options').click()
  const subtle = button(page, 'Subtle card colors')
  await expect(subtle).toHaveAttribute('aria-pressed', 'true')
  await subtle.click()
  await page.keyboard.press('Escape')
  const blue = 'rgb(135, 177, 255)',
    pink = 'rgb(237, 141, 175)'
  const inbox = '#70a5ec',
    work = '#fa8587'
  async function check(item: Locator, fill: string, edge: string, completed = false) {
    await expect(item).toHaveCSS('background-color', fill)
    await expect(item).toHaveCSS('opacity', completed ? '0.78' : '1')
    await expect(item).toHaveCSS('color', 'rgb(23, 24, 29)')
    expect(await item.evaluate((el) => getComputedStyle(el, '::before').content)).toBe('none')
    const listColor = await item.evaluate((el) =>
      getComputedStyle(el).getPropertyValue('--list-edge').trim().toLowerCase(),
    )
    expect(listColor).toBe(edge)
  }
  async function titleFirst(item: Locator, ink = 'rgb(35, 36, 41)') {
    const title = item.locator('.event-title')
    const time = item.locator('.event-time')
    await expect(time).toHaveCSS('color', ink)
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
  await check(task, blue, inbox, true)
  await expect(task.locator('.event-title')).toHaveCSS('text-decoration-line', 'line-through')
  await button(page, 'Planner').click()
  const suggestion = page.locator('.event.proposal').filter({ hasText: 'Read chapter' })
  await expect(suggestion).toHaveCSS('background-image', /^radial-gradient/)
  await expect(suggestion).toHaveCSS('background-size', '14px 14px')
  expect(
    await suggestion.evaluate((el) =>
      getComputedStyle(el).getPropertyValue('--list-edge').trim().toLowerCase(),
    ),
  ).toBe(inbox)
  await titleFirst(suggestion, 'rgb(229, 229, 230)')
  await button(page, 'Close planner').click()
  await page.keyboard.press('4')
  await check(travel, blue, work)
  const month = page.locator('.month .all-item').filter({ hasText: 'Book lesson' })
  await check(month, blue, inbox, true)
  await expect(month.locator('span').last()).toHaveCSS('text-decoration-line', 'line-through')
  await expect(month.locator('small')).toHaveText('09:00')
  await button(page.locator('.workspace-rail'), 'Application preferences').click()
  const preferences = page.getByRole('dialog')
  await button(preferences, 'Tasks').click()
  await preferences.getByRole('switch', { name: 'Dim completed tasks' }).click()
  await button(preferences, 'Done').click()
  await expect(month).toHaveCSS('opacity', '1')
  await page.reload()
  await page.keyboard.press('2')
  await expect(task).toHaveCSS('opacity', '1')
  await expect(task.locator('.event-title')).toHaveCSS('text-decoration-line', 'line-through')
  await expect(task.locator('.tick')).toHaveAttribute('aria-pressed', 'true')
})

test('circular completion marks keep their contrast and keyboard actions across the grid, lists and board', async ({
  page,
}) => {
  await page.evaluate(
    async ({ model, storage }) => {
      const { load, save, native } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      const { newTask } = await import(model)
      const s = await load(false)
      s.data.lists[0].color = '#FFFFFF'
      s.data.lists[2].color = '#000000'
      const tasks = [
        { ...newTask('inbox', '2030-04-15', 540, 'Contrast'), color: '#000000' },
        newTask('work', '2030-04-16', 540, 'Weekly review'),
        { ...newTask('work', '2030-04-16', null, 'Travel'), done: true, completedOn: '2030-04-16' },
        newTask('work', null, null, 'Read chapter'),
        newTask('study', null, null, 'Study notes'),
      ]
      await save(s, { ...s.data, tasks })
    },
    { model: '/src/model.ts', storage: '/src/storage.ts' },
  )
  await page.reload()
  async function checkMark(control: Locator) {
    await expect(control).toBeVisible()
    const result = await control.evaluate((el) => {
      const style = getComputedStyle(el),
        circle = getComputedStyle(el, '::before')
      const canvas = document.createElement('canvas').getContext('2d')!
      function luminance(color: string) {
        canvas.fillStyle = color
        canvas.fillRect(0, 0, 1, 1)
        const [r, g, b] = Array.from(canvas.getImageData(0, 0, 1, 1).data).map((n) => {
          const x = n / 255
          return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const surface = el.closest('.event, .tools-arrange .panel-line')
      const ink = luminance(style.color),
        bg = luminance(surface ? getComputedStyle(surface).backgroundColor : '#343437')
      canvas.clearRect(0, 0, 1, 1)
      canvas.fillStyle = circle.backgroundColor
      canvas.fillRect(0, 0, 1, 1)
      const box = el.getBoundingClientRect(),
        icon = el.querySelector('svg')?.getBoundingClientRect()
      return {
        radius: circle.borderRadius,
        contrast: (Math.max(ink, bg) + 0.05) / (Math.min(ink, bg) + 0.05),
        size: Math.min(box.width, box.height),
        alpha: canvas.getImageData(0, 0, 1, 1).data[3],
        offset: icon
          ? Math.hypot(
              box.x + box.width / 2 - icon.x - icon.width / 2,
              box.y + box.height / 2 - icon.y - icon.height / 2,
            )
          : 0,
      }
    })
    expect(result.radius).toBe('50%')
    expect(result.contrast).toBeGreaterThanOrEqual(3)
    expect(result.size).toBeGreaterThanOrEqual(24)
    expect(result.alpha).toBeLessThan(128)
    expect(result.offset).toBeLessThan(1)
  }
  for (const name of ['Contrast', 'Weekly review']) {
    const tick = card(page, name).locator('..').locator('.tick')
    await checkMark(tick)
    await tick.press('Space')
    await expect(tick).toHaveAttribute('aria-pressed', 'true')
    await expect(tick.locator('..')).toHaveCSS('opacity', '0.78')
    await expect(card(page, name).locator('.event-title')).toHaveCSS(
      'text-decoration-line',
      'line-through',
    )
    await expect(tick.locator('svg')).toHaveCSS(
      'color',
      await tick.evaluate((el) => getComputedStyle(el).color),
    )
    await checkMark(tick)
  }
  await expect(page.locator('.all-item .marker.filled')).toHaveCSS('border-radius', '50%')
  await arrangeTasks(page)
  const arrange = page.locator('.tools-arrange')
  await choose(field(arrange, 'Choose list'), { label: 'Work' })
  await button(arrange, 'Complete Read chapter').focus()
  await checkMark(button(arrange, 'Complete Read chapter'))
  await button(arrange, 'Close tasks').click()
  await openSidebar(page)
  const side = page.locator('.sidebar')
  await button(side, 'Expand tasks in Work').click()
  await expect(
    button(side, 'Complete in sidebar · Read chapter').locator('.sidebar-task-box'),
  ).toHaveCSS('border-radius', '50%')
  await button(side, 'Study').click()
  const list = page.locator('.list-workspace')
  const complete = button(list, 'Complete Study notes')
  await checkMark(complete)
  await complete.press('Enter')
  const reopen = button(list, 'Reopen Study notes')
  await checkMark(reopen)
  await expect(reopen.locator('..')).toHaveCSS('opacity', '0.78')
  await button(page, 'Board').click()
  await checkMark(reopen)
  await reopen.press('Space')
  await expect(complete).toHaveAttribute('aria-pressed', 'false')
})
