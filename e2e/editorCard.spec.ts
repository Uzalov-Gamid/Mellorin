import { test, expect, type Locator, type Page } from '@playwright/test'
import { choose, inspectChoices } from './choose'

const button = (within: Page | Locator, name: string) =>
  within.getByRole('button', { name, exact: true })
const field = (within: Page | Locator, name: string) => within.getByLabel(name, { exact: true })
const popup = (p: Page) => p.getByRole('dialog').last()
const card = (p: Page, title: string) => p.locator('.event-body').filter({ hasText: title })

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})

test('a calendar click opens the short form, Tab goes straight to the description, and priority persists', async ({
  page,
}) => {
  const d = popup(page)
  const cell = page.locator('.day-cell[data-day="2030-04-16"]')
  await button(page, 'Hide hint').click()
  const rect = (await cell.boundingBox())!
  await page.mouse.click(rect.x + rect.width / 2, rect.y + (rect.height * 11.25) / 24)
  const title = field(d, 'Title')
  await expect(title).toBeFocused()
  await expect(button(d, 'Schedule')).toHaveAttribute('aria-expanded', 'false')
  await expect(field(d, 'Date')).toHaveValue('2030-04-16')
  expect(await d.evaluate((el) => el.clientHeight)).toBeLessThan(325)
  const position = await d.evaluate((el) => {
    const top = (name: string) => el.querySelector(name)!.getBoundingClientRect().top
    return [
      top('.editor-task-head'),
      top('.title-input'),
      top('.editor-description'),
      top('.editor-list-choice'),
    ]
  })
  expect(position).toEqual([...position].sort((a, b) => a - b))
  await title.fill('Gallery project')
  await page.keyboard.press('Tab')
  await expect(field(d, 'Notes')).toBeFocused()
  await page.keyboard.insertText('First impressions\nFinal checklist')
  await choose(field(d, 'Priority'), '3')
  await choose(field(d, 'List'), { label: 'Work' })
  await field(d, 'Notes').press('Control+Enter')
  await expect(d).toHaveCount(0)
  await expect(card(page, 'Gallery project')).toHaveCount(1)
  await page.reload()
  await card(page, 'Gallery project').click()
  await expect(field(d, 'Notes')).toHaveValue('First impressions\nFinal checklist')
  await expect(field(d, 'List')).toHaveAttribute('value', 'work')
  await expect(field(d, 'Priority')).toHaveAttribute('value', '3')
  await expect(button(d, 'Complete')).toBeVisible()
  await title.fill('Gallery')
  await title.press('Enter')
  await expect(d).toHaveCount(0)
  await expect(card(page, 'Gallery')).toHaveCount(1)
})

test('a saved task opens safely, but a new title accepts the first keystroke', async ({ page }) => {
  const d = popup(page)
  const title = field(d, 'Title')
  await page.keyboard.press('n')
  await expect(title).toBeFocused()
  await page.keyboard.type('Review draft')
  await button(d, 'Set time').click()
  await button(d, 'Create').click()
  await card(page, 'Review draft').click()
  await expect(d).toBeVisible()
  await expect(title).not.toBeFocused()
  for (const key of ['x', 'Backspace', 'Delete', 'Space', 'Enter']) {
    await page.keyboard.press(key)
    await expect(title).toHaveValue('Review draft')
  }
  await expect(button(d, 'Complete')).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Tab')
  await expect(title).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Review draft today')
  await page.keyboard.press('Enter')
  await expect(d).toHaveCount(0)
  await expect(card(page, 'Review draft today')).toBeVisible()
  await page.reload()
  await card(page, 'Review draft today').click()
  await title.click()
  await expect(title).toBeFocused()
  await title.fill('Unsaved edit')
  await page.keyboard.press('Backspace')
  await expect(title).toHaveValue('Unsaved edi')
  await page.keyboard.type('t')
  await page.keyboard.press('Escape')
  await card(page, 'Review draft today').click()
  await expect(title).toHaveValue('Unsaved edit')
  await page.keyboard.press('Delete')
  await expect(title).toHaveValue('Unsaved edit')
  await button(d, 'Cancel').click()
  await expect(card(page, 'Review draft today')).toBeVisible()
})

test('one click or an arrow changes the task layer and preserves the all-layers view', async ({
  page,
}) => {
  const d = popup(page)
  await button(page.locator('.workspace-rail'), 'Application preferences').click()
  await button(d, 'Lists & layers').click()
  await field(d, 'Layer 2').fill('Practice')
  await button(d, 'Done').click()
  await page.keyboard.press('n')
  await field(d, 'Title').fill('Sketches')
  await button(d, 'Set time').click()
  await button(d, 'Schedule').click()
  const group = d.getByRole('radiogroup', { name: 'Layer' })
  const one = group.getByRole('radio', { name: 'Layer 1' })
  const two = group.getByRole('radio', { name: 'Layer 2 · Practice' })
  const three = group.getByRole('radio', { name: 'Layer 3' })
  await expect(one).toBeChecked()
  await field(d, 'Priority').press('Tab')
  await expect(one).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(two).toBeChecked()
  await expect(two).toBeFocused()
  await three.click()
  await expect(three).toBeChecked()
  await expect(button(d, 'Details')).toHaveAttribute('aria-expanded', 'false')
  await button(d, 'Details').click()
  await expect(group.getByRole('radio')).toHaveCount(3)
  await expect(d.getByRole('combobox', { name: 'Layer' })).toHaveCount(0)
  await button(d, 'Create').click()
  await card(page, 'Sketches').click()
  await expect(three).toBeChecked()
  await two.click()
  await button(d, 'Cancel').click()
  await card(page, 'Sketches').click()
  await expect(three).toBeChecked()
  await two.click()
  await button(d, 'Save').click()
  await expect(d).toHaveCount(0)
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await page.reload()
  await card(page, 'Sketches').click()
  await expect(two).toBeChecked()
  await button(d, 'Cancel').click()
  await button(page, 'Calendar layers').click()
  await expect(button(page.locator('.layer-picker .pop'), 'All layers')).toHaveAttribute(
    'aria-pressed',
    'true',
  )
})

test('a single-layer view follows the saved task only after the user confirms the move', async ({
  page,
}) => {
  const d = popup(page)
  const active = page.locator('.layer-picker > button small')
  const task = card(page, 'Proofread')
  await page.keyboard.press('Shift+Digit1')
  await expect(active).toHaveText('1')
  await page.keyboard.press('n')
  await field(d, 'Title').fill('Proofread')
  await button(d, 'Set time').click()
  await button(d, 'Create').click()
  await task.click()
  const second = d.getByRole('radio', { name: 'Layer 2' })
  await second.click()
  await expect(active).toHaveText('1')
  await button(d, 'Cancel').click()
  await expect(active).toHaveText('1')
  await task.click()
  await expect(d.getByRole('radio', { name: 'Layer 1' })).toBeChecked()
  await second.click()
  await button(d, 'Save').click()
  await expect(active).toHaveText('2')
  await expect(task).toBeVisible()
  await page.keyboard.press('Shift+Digit1')
  await expect(task).toHaveCount(0)
  await page.keyboard.press('Shift+Digit0')
  await expect(task).toHaveCount(1)
  await task.click()
  await expect(second).toBeChecked()
})

async function captureMenu(d: Locator, menu: Locator, path: string) {
  const box = (await d.boundingBox())!
  const list = (await menu.boundingBox())!
  const x = Math.min(box.x, list.x) - 8
  const y = Math.min(box.y, list.y) - 8
  await d.page().screenshot({
    path,
    animations: 'disabled',
    clip: {
      x,
      y,
      width: Math.max(box.x + box.width, list.x + list.width) - x + 8,
      height: Math.max(box.y + box.height, list.y + list.height) - y + 8,
    },
  })
}

test.describe('calendar card in Russian', () => {
  test.use({ locale: 'ru-RU', deviceScaleFactor: 2 })
  test('the list and column picker preserves the layer and priority on a new card', async ({
    page,
  }, info) => {
    await button(page, 'Пример недели').click()
    await page.keyboard.press('n')
    const d = popup(page)
    await field(d, 'Название').fill('Подготовить слайды')
    await choose(field(d, 'Приоритет'), '2')
    const layer = d.getByRole('radio', { name: 'Слой 3' })
    await layer.click()
    const list = d.getByRole('combobox', { name: 'Список', exact: true })
    await list.click()
    const menu = page.getByRole('listbox', { name: 'Список', exact: true })
    await menu.getByRole('option', { name: 'Работа', exact: true }).hover()
    const column = menu.getByRole('option', { name: 'Подготовка', exact: true })
    await expect(column).toBeVisible()
    await captureMenu(d, menu, info.outputPath('dropdown-ru.png'))
    await column.click()
    await expect(list).toHaveAccessibleDescription('Работа › Подготовка')
    await expect(layer).toBeChecked()
    await expect(field(d, 'Приоритет')).toHaveText('Средний')
    await button(d, 'Отмена').click()
  })

  test('the short form keeps priority, layer and named actions visible after restart', async ({
    page,
  }, info) => {
    const d = popup(page)
    const title = 'Обсудить эскизы'
    await page.keyboard.press('n')
    await field(d, 'Название').fill(title)
    await button(d, 'Ко времени').click()
    await field(d, 'Начало').fill('11:30')
    await field(d, 'Конец').fill('12:00')
    await button(d, 'Когда').click()
    await field(d, 'Заметки').fill('Сравнить два варианта обложки')
    await d.getByRole('radio', { name: 'Слой 2' }).click()
    await choose(field(d, 'Приоритет'), '3')
    await button(d, 'Создать').click()
    await expect(card(page, title)).toBeVisible()
    await expect(page.locator('.sr[aria-live]')).toBeEmpty()
    await page.reload()
    await card(page, title).click()
    await expect(field(d, 'Название')).not.toBeFocused()
    await expect(d.getByRole('radio', { name: 'Слой 2' })).toBeChecked()
    await expect(field(d, 'Приоритет')).toHaveText('Высокий')
    await expect(button(d, 'Детали')).toHaveAttribute('aria-expanded', 'false')
    await d.screenshot({ path: info.outputPath('editor-saved.png') })
    await inspectChoices(field(d, 'Приоритет'), async (menu) => {
      await captureMenu(d, menu, info.outputPath('editor-choices.png'))
    })
    await page.setViewportSize({ width: 320, height: 480 })
    await expect(button(d, 'Сохранить')).toBeInViewport({ ratio: 1 })
    expect(await field(d, 'Дата').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
      1,
    )
    await d.screenshot({ path: info.outputPath('editor-saved-narrow.png') })
  })
})

test('the description fits its text, shrinks after edits and keeps long notes reachable', async ({
  page,
}, info) => {
  const d = popup(page)
  const notes = field(d, 'Notes')
  const height = () => notes.evaluate((el) => el.clientHeight)
  await page.keyboard.press('n')
  await field(d, 'Title').fill('Long notes')
  await button(d, 'Set time').click()
  await button(d, 'Schedule').click()
  await expect(notes).toHaveCSS('resize', 'none')
  const empty = await height()
  expect(empty).toBeLessThan(42)
  await notes.fill('First line\nSecond line\nThird line')
  await expect.poll(height).toBeGreaterThan(empty + 25)
  await notes.fill('short')
  await expect.poll(height).toBe(empty)
  const long = 'Notes for the next design meeting. '.repeat(60)
  await notes.fill(long)
  await expect.poll(height).toBeGreaterThan(empty + 60)
  await button(d, 'Create').click()
  await expect(d).toHaveCount(0)
  await expect(card(page, 'Long notes')).toBeVisible()
  await page.reload()
  await card(page, 'Long notes').click()
  await expect(notes).toHaveValue(long)
  await expect.poll(height).toBeGreaterThan(empty + 60)
  await page.setViewportSize({ width: 340, height: 450 })
  await expect(button(d, 'Save')).toBeInViewport({ ratio: 1 })
  await expect(button(d, 'Cancel')).toBeInViewport({ ratio: 1 })
  await expect.poll(() => notes.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  await d.screenshot({ path: info.outputPath('editor-long.png') })
  await notes.fill('')
  await expect.poll(height).toBe(empty)
  await button(d, 'Cancel').click()
  await card(page, 'Long notes').click()
  await expect(notes).toHaveValue(long)
})

test('descriptions also follow reflow in WebViews without field-sizing', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.evaluate(() => {
    const supports = CSS.supports.bind(CSS)
    CSS.supports = (property: string, value?: string) =>
      property !== 'field-sizing' &&
      (value === undefined ? supports(property) : supports(property, value))
  })
  await page.addStyleTag({ content: '.editor-description { field-sizing: fixed !important }' })
  await page.keyboard.press('n')
  const notes = field(popup(page), 'Notes')
  const height = () => notes.evaluate((el) => el.clientHeight)
  const empty = await height()
  await notes.fill('Review sketches and label revisions. '.repeat(5))
  await expect.poll(height).toBeGreaterThan(empty + 25)
  const wide = await height()
  await page.setViewportSize({ width: 320, height: 640 })
  await expect.poll(height).toBeGreaterThan(wide)
  await notes.fill('')
  await expect.poll(height).toBe(empty)
  expect(errors).toEqual([])
})

test('the schedule opens on demand, returns focus and edits times in place', async ({ page }) => {
  const d = popup(page)
  await page.keyboard.press('n')
  await field(d, 'Title').fill('Essay')
  await button(d, 'Set time').press('Enter')
  await expect(field(d, 'Start')).toBeFocused()
  await field(d, 'Start').fill('10:15')
  await field(d, 'End').fill('11:30')
  await field(d, 'End').press('Escape')
  const toggle = button(d, 'Schedule')
  await expect(toggle).toBeFocused()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(field(d, 'Start')).toHaveValue('10:15')
  await field(d, 'End').fill('11:15')
  await toggle.press('Enter')
  await expect(field(d, 'Date')).toBeFocused()
  await expect(field(d, 'End')).toHaveValue('11:15')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await choose(field(d, 'Reminder'), '15')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await button(d, 'Create').click()
  await expect(d).toHaveCount(0)
  await card(page, 'Essay').click()
  await expect(field(d, 'Reminder')).toHaveAttribute('value', '15')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await choose(field(d, 'Repeat'), { label: 'Weekly' })
  await expect(button(d, 'Mo')).toBeVisible()
  await toggle.click()
  await expect(button(d, 'Mo')).toBeVisible()
  await button(d, 'Tu').click()
  await expect(button(d, 'Tu')).toHaveAttribute('aria-pressed', 'true')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
})

test.describe('native time formats', () => {
  test.use({ locale: 'en-US' })
  test('the short form reserves the full width of a time with an AM/PM control', async ({ page }) => {
    const d = popup(page)
    await page.keyboard.press('n')
    await field(d, 'Title').fill('Review')
    await button(d, 'Set time').click()
    await field(d, 'Start').fill('15:35')
    await field(d, 'End').fill('17:50')
    for (const expanded of [true, false]) {
      await expect(button(d, 'Schedule')).toHaveAttribute('aria-expanded', String(expanded))
      for (const name of ['Start', 'End']) {
        // The native clock reflects the webview locale. Compare with the same control at intrinsic width.
        const clipped = await field(d, name).evaluate((input) => {
          const before = input.getBoundingClientRect().width
          const width = input.style.width
          input.style.width = 'auto'
          const natural = input.getBoundingClientRect().width
          input.style.width = width
          return natural - before
        })
        expect(clipped).toBeLessThanOrEqual(1)
      }
      if (expanded) await button(d, 'Schedule').click()
    }
    await button(d, 'Create').click()
    await expect(card(page, 'Review')).toHaveAccessibleName('Review · 15:35–17:50')
  })
})
