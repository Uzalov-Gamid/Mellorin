import { expect, test, type Locator, type Page } from '@playwright/test'
import { arrangeTasks, choose, inspectChoices } from './choose'

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const labels = ['High', 'Medium', 'Low', 'No priority']
const colors = ['rgb(255, 133, 133)', 'rgb(255, 190, 92)', 'rgb(125, 187, 255)', 'rgb(179, 179, 183)']

async function checkRow(picker: Locator, selected: number, names = labels) {
  const choices = picker.getByRole('radio')
  await expect(choices).toHaveText(names)
  await expect(choices.nth(selected)).toBeChecked()
  await expect(picker.locator('[tabindex="0"]')).toHaveCount(1)
  await expect(choices.nth(selected)).toHaveAttribute('tabindex', '0')
  await expect(picker.locator('.priority-check')).toHaveCount(1)
  const items = await choices.evaluateAll((buttons) =>
    buttons.map((b) => {
      const flag = b.querySelector('svg')!
      const check = b.querySelector('.priority-check')
      const text = b.querySelector('span')!.getBoundingClientRect()
      const box = b.getBoundingClientRect()
      return {
        iconY: flag.getBoundingClientRect().top,
        stroke: getComputedStyle(flag).stroke,
        fill: getComputedStyle(flag).fill,
        separate: check
          ? check.getBoundingClientRect().left >= flag.getBoundingClientRect().right
          : null,
        fits: text.left >= box.left && text.right <= box.right && text.bottom <= box.bottom,
      }
    }),
  )
  expect(items).toEqual(
    colors.map((color, i) => ({
      iconY: items[0].iconY,
      stroke: color,
      fill: i === 3 ? 'none' : color,
      separate: i === selected ? true : null,
      fits: true,
    })),
  )
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})

async function checkFlag(picker: Locator, index: number, names = labels) {
  const flag = picker.locator('svg[data-priority]')
  await expect(flag).toHaveCount(1)
  await expect(flag).toHaveCSS('stroke', colors[index])
  await expect(flag).toHaveCSS('fill', index === 3 ? 'none' : colors[index])
  await expect(picker).toHaveText(names[index])
  await expect(picker).toHaveAttribute('value', String(3 - index))
}

test('one editor flag opens a keyboard picker and Escape leaves the task untouched', async ({
  page,
}, info) => {
  await page.keyboard.press('n')
  const d = page.getByRole('dialog')
  const priority = d.getByRole('combobox', { name: 'Priority' })
  await d.getByLabel('Title', { exact: true }).fill('Prototype')
  await d.getByLabel('Notes', { exact: true }).press('Tab')
  await expect(button(d, 'Add subtask')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(button(d, 'Link existing task')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(priority).toBeFocused()
  await checkFlag(priority, 3)
  await page.keyboard.press('Enter')
  const menu = page.getByRole('listbox', { name: 'Priority' })
  await expect(menu.getByRole('option')).toHaveText(labels)
  await page.keyboard.press('Home')
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(priority).toBeFocused()
  await checkFlag(priority, 3)
  for (const [key, index] of [
    ['Home', 0],
    ['ArrowDown', 1],
    ['End', 3],
    ['ArrowUp', 2],
  ] as const) {
    await page.keyboard.press('Enter')
    await page.keyboard.press(key)
    await page.keyboard.press('Enter')
    await expect(menu).toBeHidden()
    await checkFlag(priority, index)
  }
  await button(d, 'Note').click()
  await expect(priority).toHaveCount(0)
  await expect(d.getByRole('radiogroup', { name: 'Layer' })).toBeVisible()
  await button(d, 'Task').click()
  await checkFlag(priority, 2)
  await d.screenshot({ path: info.outputPath('editor-priority.png') })
})

test.describe('compact editor', () => {
  test.use({ locale: 'ru-RU', viewport: { width: 320, height: 640 } })
  test('Russian priorities, layers and action labels fit a narrow calendar card', async ({
    page,
  }, info) => {
    await page.keyboard.press('n')
    const d = page.getByRole('dialog')
    await d.getByLabel('Название', { exact: true }).fill('Обсудить эскизы')
    await button(d, 'Ко времени').click()
    await button(d, 'Когда').click()
    const priority = d.getByRole('combobox', { name: 'Приоритет' })
    const names = ['Высокий', 'Средний', 'Низкий', 'Без приоритета']
    for (const [i, name] of names.entries()) {
      await choose(priority, { label: name })
      await checkFlag(priority, i, names)
    }
    await inspectChoices(priority, async (popup) => {
      await expect(popup).toBeInViewport({ ratio: 1 })
      await expect(popup.getByRole('option')).toHaveText(names)
    })
    await d.getByRole('radio', { name: 'Слой 2' }).check()
    await expect(d.getByRole('radio', { name: 'Слой 2' })).toBeChecked()
    for (const label of ['Повтор', 'Напоминание', 'Детали', 'Задача', 'Заметка', 'Событие']) {
      const text = d.getByText(label, { exact: true }).filter({ visible: true })
      await expect(text).toBeInViewport({ ratio: 1 })
      expect(await text.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    }
    expect(
      await d.locator('.dialog-content').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    await d.screenshot({ path: info.outputPath('editor-ru-priority.png') })
  })
})

test('bulk priorities start on the selected radio, apply to both tasks and undo together', async ({
  page,
}, info) => {
  const drawer = page.locator('.tools-arrange')
  await arrangeTasks(page)
  const names = ['Plan', 'Review']
  for (const name of names) {
    await drawer.getByLabel('Quick add', { exact: true }).fill(name)
    await button(drawer, 'Add task').click()
  }
  const d = page.getByRole('dialog')
  const group = d.getByRole('radiogroup', { name: 'Priority' })
  await button(drawer, 'Select').click()
  for (const name of names) await drawer.getByLabel('Select ' + name, { exact: true }).check()
  await drawer.getByRole('button', { name: /Edit selected/ }).click()
  await button(d, 'Priority').click()
  await expect(group.getByRole('radio', { name: 'No priority' })).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await checkRow(group, 2)
  await group.getByRole('radio', { name: 'Medium' }).click()
  await checkRow(group, 1)
  await d.screenshot({ path: info.outputPath('bulk-priority.png') })
  await button(d, 'Apply').click()
  await expect(d).toHaveCount(0)
  await button(drawer, 'Cancel').click()
  const flags = drawer.locator('.task-line .flag')
  await expect(flags).toHaveText(['!!', '!!'])
  await button(page.locator('.toolbar'), 'Undo').click()
  await expect(flags).toHaveCount(0)
  await button(page.locator('.toolbar'), 'Redo').click()
  await expect(flags).toHaveText(['!!', '!!'])
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await page.reload()
  await expect(flags).toHaveText(['!!', '!!'])
})
