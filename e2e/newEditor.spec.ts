import { expect, test, type Locator, type Page } from '@playwright/test'
import type { Task } from '../src/model'

const dialog = (page: Page) => page.locator('dialog[data-editor-position][open]')
const button = (d: Locator, name: string) => d.getByRole('button', { name, exact: true })
const itemNames = (d: Locator) =>
  d.locator('.check-title').evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))
const original = ['Leg press', 'Goblet squat', 'Calf raise', 'Plank']

async function seed(page: Page, ru = false) {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
  await page.evaluate(
    async ({ dir, labels, ru }) => {
      const { native, load, save } = await import(dir + 'storage.ts')
      if (native) throw new Error('Browser fixtures only')
      const { empty, newTask } = await import(dir + 'model.ts')
      const data = empty(ru)
      const parent = newTask('work', '2030-04-15', 670, 'Gym')
      data.tasks.push({
        ...parent,
        duration: 75,
        notes: 'Record each set.',
        checks: labels.map((title, i) => ({ id: 'item-' + i, title, done: i === 0 })),
      })
      Object.assign(data.settings[0], { language: ru ? 'ru' : 'en', theme: ru ? 'light' : 'dark' })
      await save(await load(ru), data)
    },
    { dir: '/src/', labels: original, ru },
  )
  await page.reload()
  await page.locator('.event-body').filter({ hasText: 'Gym' }).click()
  return dialog(page)
}

async function saved(page: Page): Promise<Task[]> {
  return page.evaluate(async (file) => {
    const { load, native } = await import(file)
    if (native) throw new Error('Browser fixtures only')
    return (await load(false)).data.tasks
  }, '/src/storage.ts')
}

test('reorder a checklist with a grip or position, cancel an in-progress drag and save once', async ({
  page,
}, info) => {
  const d = await seed(page)
  const rows = d.locator('[data-check-row]')
  await expect(d.locator('.editor-checks .editor-progress')).toContainText('1 / 4')
  await d.screenshot({ path: info.outputPath('checklist.png') })
  const progress = d.locator('.editor-checks .editor-progress')
  await progress.click()
  await expect(rows).toHaveCount(0)
  await progress.press('Enter')
  await expect(rows).toHaveCount(4)
  const grip = rows.first().locator('.check-grip')
  await grip.dragTo(rows.nth(2))
  expect(await itemNames(d)).toEqual(['Goblet squat', 'Calf raise', 'Leg press', 'Plank'])
  await button(d, 'Item actions 3').click()
  const position = d.getByLabel('Move to position', { exact: true })
  await expect(position).toBeFocused()
  await position.fill('5')
  await expect(button(d, 'Move')).toBeDisabled()
  await position.fill('1')
  await position.press('Enter')
  expect(await itemNames(d)).toEqual(original)
  await expect(grip).toBeFocused()
  await grip.press('Alt+ArrowDown')
  const ordered = ['Goblet squat', 'Leg press', 'Calf raise', 'Plank']
  expect(await itemNames(d)).toEqual(ordered)
  await grip.hover()
  await page.mouse.down()
  const last = (await rows.last().boundingBox())!
  await page.mouse.move(last.x + 30, last.y + 10, { steps: 5 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  expect(await itemNames(d)).toEqual(ordered)
  await button(d, 'Open in panel').click()
  await expect(d).toHaveAttribute('data-editor-position', 'panel')
  await button(d, 'Save').click()
  await expect.poll(async () => (await saved(page))[0].checks.map((t) => t.title)).toEqual(ordered)
  await page.reload()
  await page.locator('.event-body').filter({ hasText: 'Gym' }).click()
  expect(await itemNames(d)).toEqual(ordered)
  await expect(d.getByLabel('Leg press')).toBeChecked()
})

test('convert a completed checklist item in the parent draft, including undo and a pending sibling', async ({
  page,
}, info) => {
  const d = await seed(page)
  for (const commit of [false, true]) {
    if (commit) await page.locator('.event-body').filter({ hasText: 'Gym' }).click()
    await button(d, 'Add subtask').click()
    await d.getByLabel('Subtask title').fill('Warm up')
    await button(d, 'Item actions 1').click()
    await button(d, 'Convert to subtask').click()
    await expect(button(d, 'Leg press')).toBeVisible()
    await expect(d.getByLabel('Subtask title')).toHaveValue('Warm up')
    expect(await itemNames(d)).toEqual(original.slice(1))
    expect(await saved(page)).toHaveLength(1)
    if (!commit) {
      await button(d, 'Cancel').click()
      await button(d, 'Discard').click()
      expect((await saved(page))[0].checks.map((c) => c.title)).toEqual(original)
      continue
    }
    await button(d, 'Leg press').click()
    await expect(d.getByLabel('Title', { exact: true })).toHaveValue('Leg press')
    await d.screenshot({ path: info.outputPath('child.png') })
    await button(d, 'Open parent task').click()
    await button(d, 'Save').click()
    await expect.poll(async () => (await saved(page)).length).toBe(3)
    const tasks = await saved(page)
    const parent = tasks.find((t) => t.title === 'Gym')!
    expect(tasks.find((t) => t.title === 'Leg press')).toMatchObject({ done: true, parent: parent.id })
    expect(tasks.find((t) => t.title === 'Warm up')).toMatchObject({ done: false, parent: parent.id })
    expect(parent.checks.map((c) => c.title)).toEqual(original.slice(1))
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(async () => (await saved(page)).length).toBe(1)
    expect((await saved(page))[0].checks.map((c) => c.title)).toEqual(original)
  }
})

test('Russian narrow card keeps controls and keyboard-only item actions reachable', async ({
  page,
}, info) => {
  const d = await seed(page, true)
  await page.setViewportSize({ width: 320, height: 505 })
  await button(d, 'Действия с пунктом 1').press('Enter')
  await expect(d.getByLabel('На позицию')).toBeFocused()
  await expect(button(d, 'Сохранить')).toBeInViewport({ ratio: 1 })
  expect(
    await d.locator('.dialog-content').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThan(2)
  await d.screenshot({ path: info.outputPath('checklist-ru.png') })
  await page.keyboard.press('Escape')
  await expect(button(d, 'Действия с пунктом 1')).toBeFocused()
  await button(d, 'Действия с пунктом 1').click()
  await button(d, 'Убрать пункт').click()
  expect(await itemNames(d)).toEqual(original.slice(1))
  await button(d, 'Отмена').click()
  expect((await saved(page))[0].checks).toHaveLength(4)
})
