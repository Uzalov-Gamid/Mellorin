import { test, expect, type Locator, type Page } from '@playwright/test'
import type { Store } from '../src/storage'

const today = '2030-04-15'
const tomorrow = '2030-04-16'
const button = (parent: Page | Locator, name: string) =>
  parent.getByRole('button', { name, exact: true })

async function readStore(page: Page): Promise<Store> {
  return page.evaluate(async (storage) => {
    const { load, native } = await import(storage)
    if (native) throw new Error('Browser fixtures only')
    return load(false)
  }, '/src/storage.ts')
}

test('dragging a proposed time to another day updates the preview and saves the whole plan in one undoable step', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(today + 'T10:27:00+03:00'))
  await page.goto('/')
  const planner = button(page, 'Planner')
  await expect(planner).toBeVisible()
  await page.evaluate(
    async ({ model, storage, today }) => {
      const { load, save, native } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      const { newTask } = await import(model)
      const store = await load(false)
      const tasks = [
        { ...newTask('work', null, null, 'Draft outline'), duration: 30, priority: 2 },
        { ...newTask('study', null, null, 'Read notes'), duration: 30 },
        newTask('work', today, 870, 'Interview', 2, 'event'),
      ]
      await save(store, { ...store.data, tasks })
    },
    { model: '/src/model.ts', storage: '/src/storage.ts', today },
  )
  await page.reload()
  const before = await readStore(page)
  await planner.click()
  const panel = page.getByRole('complementary', { name: 'Planner', exact: true })
  const draft = button(panel, 'Open task Draft outline')
  const notes = button(panel, 'Open task Read notes')
  await expect(draft).toContainText('10:30–11:00')
  await expect(notes).toContainText('11:05–11:35')

  const from = page.locator('.day-cell[data-day="' + today + '"]')
  const to = page.locator('.day-cell[data-day="' + tomorrow + '"]')
  const proposal = button(from, 'Proposed time · Draft outline · 10:30–11:00')
  await proposal.scrollIntoViewIfNeeded()
  const card = (await proposal.boundingBox())!
  const target = (await to.boundingBox())!
  const y = card.y + card.height / 2
  await page.mouse.move(card.x + card.width / 2, y)
  await page.mouse.down()
  try {
    // Move one hour down regardless of grid zoom, keeping the grab point inside the card.
    await page.mouse.move(target.x + target.width / 2, y + target.height / 24, { steps: 12 })
    await expect(to.locator('.ghost')).toContainText('Draft outline')
    await expect(to.locator('.ghost')).toContainText('11:30')
  } finally {
    await page.mouse.up()
  }

  await expect(proposal).toHaveCount(0)
  await expect(button(to, 'Proposed time · Draft outline · 11:30–12:00')).toBeVisible()
  await expect(draft).toContainText('Tomorrow')
  await expect(draft).toContainText('11:30–12:00')
  await expect(notes).toContainText('10:30–11:00')
  expect(await readStore(page)).toEqual(before)

  await button(panel, 'Schedule all').click()
  await expect(panel).toHaveCount(0)
  const [outline, reading, meeting] = before.data.tasks
  await expect
    .poll(() => readStore(page))
    .toMatchObject({
      revision: before.revision + 1,
      data: {
        tasks: [
          { ...outline, date: tomorrow, start: 690 },
          { ...reading, date: today, start: 630 },
          meeting,
        ],
      },
    })
  await page.keyboard.press('Control+z')
  await expect.poll(() => readStore(page)).toEqual({ revision: before.revision + 2, data: before.data })
})
