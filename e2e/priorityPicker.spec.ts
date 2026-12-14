import { expect, test, type Locator, type Page } from '@playwright/test'
import { arrangeTasks } from './choose'

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const labels = ['High', 'Medium', 'Low', 'No priority']
const colors = ['rgb(255, 133, 133)', 'rgb(255, 190, 92)', 'rgb(125, 187, 255)', 'rgb(182, 182, 186)']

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

test('editor priorities keep one tab stop and respond to keyboard navigation without submitting', async ({
  page,
}, info) => {
  await button(page, 'Create').click()
  const d = page.getByRole('dialog')
  const group = d.getByRole('radiogroup', { name: 'Priority' })
  await d.getByLabel('Title', { exact: true }).fill('Prototype')
  await d.getByLabel('Notes', { exact: true }).press('Tab')
  await expect(group.getByRole('radio', { name: labels[3] })).toBeFocused()
  await checkRow(group, 3)
  for (const [key, index] of [
    ['ArrowRight', 0],
    ['ArrowDown', 1],
    ['ArrowLeft', 0],
    ['End', 3],
    ['ArrowUp', 2],
    ['Home', 0],
  ] as const) {
    await page.keyboard.press(key)
    await expect(group.getByRole('radio', { name: labels[index] })).toBeFocused()
    await checkRow(group, index)
  }
  await button(d, 'Note').click()
  await expect(group).toHaveCount(0)
  await button(d, 'Task').click()
  await checkRow(group, 0)
  await d.screenshot({ path: info.outputPath('editor-priority.png') })
})

test.describe('compact editor', () => {
  test.use({ locale: 'ru-RU', viewport: { width: 320, height: 640 } })
  test('Russian priority labels and the independent check fit in one row', async ({ page }, info) => {
    await button(page, 'Создать').click()
    const d = page.getByRole('dialog')
    const group = d.getByRole('radiogroup', { name: 'Приоритет' })
    const names = ['Высокий', 'Средний', 'Низкий', 'Без приоритета']
    for (const [i, name] of names.entries()) {
      await group.getByRole('radio', { name, exact: true }).click()
      await checkRow(group, i, names)
    }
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
