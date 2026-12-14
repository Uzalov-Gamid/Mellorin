import { expect, test, type Page, type Locator } from '@playwright/test'
import { choose } from './choose'

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const day = (page: Page, date: number) => page.locator('.day-cell[data-day="2030-04-' + date + '"]')
const preview = (page: Page) => page.locator('.grid-wrap [data-draft]')

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await button(page, 'Hide hint').click()
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
})

async function select(page: Page, date: number, from: number, to: number) {
  const lane = day(page, date)
  await expect(lane).toBeVisible()
  const box = (await lane.boundingBox())!
  const x = box.x + box.width / 2
  const y = (hour: number) => box.y + (box.height * hour) / 24
  await page.mouse.move(x, y(from))
  await page.mouse.down()
  await page.mouse.move(x, y(to), { steps: 6 })
  const ghost = lane.locator('.ghost')
  await expect(ghost).toBeVisible()
  const duringDrag = await ghost.boundingBox()
  await page.mouse.up()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Title', { exact: true })).toBeFocused()
  await expect(preview(page)).toHaveCount(1)
  await expect(preview(page)).toBeInViewport()
  expect(await preview(page).boundingBox()).toEqual(duringDrag)
  return dialog
}

async function besideEditor(page: Page) {
  await expect
    .poll(async () => {
      const box = await preview(page).boundingBox()
      const editor = await page.getByRole('dialog').boundingBox()
      return !!box && !!editor && (editor.x >= box.x + box.width || box.x >= editor.x + editor.width)
    })
    .toBe(true)
}

test('new interval stays visible while editing, follows date and time, and becomes one saved entry', async ({
  page,
}) => {
  const dialog = await select(page, 16, 10, 11.5)
  const field = (name: string) => dialog.getByLabel(name, { exact: true })
  await expect(preview(page)).toContainText('10:00 – 11:30')
  await expect(preview(page)).toHaveCSS('pointer-events', 'none')
  await besideEditor(page)
  await field('Title').fill('Rehearse')
  await field('Start').fill('10:15')
  await field('End').fill('12:45')
  await field('Date').fill('2030-04-17')
  await field('Title').focus()
  await expect(day(page, 16).locator('.ghost')).toHaveCount(0)
  await expect(day(page, 17).locator('.ghost')).toContainText('10:15 – 12:45')
  await expect(preview(page)).toHaveCSS('height', '160px')
  await besideEditor(page)
  await choose(field('List'), 'work')
  await expect(preview(page)).toHaveCSS('--list-edge', '#FA8587')
  await expect(page.locator('.event')).toHaveCount(0)
  await button(dialog, 'Create').click()
  await expect(preview(page)).toHaveCount(0)
  const saved = day(page, 17).locator('.event-body')
  await expect(saved).toHaveAccessibleName('Rehearse · 10:15–12:45')
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await page.reload()
  await expect(saved).toHaveCount(1)
  await saved.click()
  await expect(dialog).toBeVisible()
  await expect(preview(page)).toHaveCount(0)
})

test('reverse selection, all day and no date can be cancelled without creating anything', async ({
  page,
}) => {
  const dialog = await select(page, 20, 12, 11.25)
  await expect(preview(page)).toContainText('11:15 – 12:00')
  await besideEditor(page)
  await button(dialog, 'Schedule').click()
  await button(dialog, 'All day').click()
  await expect(page.locator('.all-cell[data-day="2030-04-20"] .all-ghost')).toBeVisible()
  await expect(page.locator('.day-cell .ghost')).toHaveCount(0)
  await button(dialog, 'No date').click()
  await expect(preview(page)).toHaveCount(0)
  await button(dialog, 'Cancel').click()
  await select(page, 16, 11, 11.25)
  await expect(preview(page)).toHaveCSS('height', '16px')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(preview(page)).toHaveCount(0)
  await page.reload()
  await expect(day(page, 16)).toBeVisible()
  await expect(page.locator('.ghost,.all-ghost,.event,.all-item')).toHaveCount(0)
})

test('a midnight draft occupies both days only while its editor is open', async ({ page }) => {
  const dialog = await select(page, 16, 10, 11)
  await dialog.getByLabel('Start', { exact: true }).fill('23:45')
  await dialog.getByLabel('End', { exact: true }).fill('00:15')
  await expect(preview(page)).toHaveCount(2)
  for (const date of [16, 17])
    await expect(day(page, date).locator('.ghost')).toContainText('23:45 – 00:15')
  await page.mouse.click(5, 5)
  await expect(dialog).toHaveCount(0)
  await expect(preview(page)).toHaveCount(0)
  await button(page, 'Create').click()
  await expect(dialog).toBeVisible()
  await expect(preview(page)).toHaveCount(0)
})
