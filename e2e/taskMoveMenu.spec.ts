import { expect, test, type Page } from '@playwright/test'
import type { Snapshot } from '../src/model'

const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true })
const section = (page: Page, name: string) => page.getByRole('menuitemradio', { name, exact: true })
const card = (page: Page) => page.locator('.event-body').filter({ hasText: 'Outline' })
const day = '2030-04-15'
const storage = '/src/storage.ts'
const longName = 'Исследование удобства работы с календарём на маленьком экране'

async function open(page: Page, mode: 'normal' | 'single' | 'series' = 'normal') {
  await page.clock.setFixedTime(new Date(day + 'T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
  await page.evaluate(
    async ({ storage, model, day, mode, longName }) => {
      const series = mode === 'series'
      const { native, load, save } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      const { newTask } = await import(model)
      const store = await load(false)
      const data: Snapshot = store.data
      const [inbox, work, study] = data.lists
      const source = {
        ...work,
        sections: [
          { id: 'one', title: 'To do' },
          { id: 'two', title: 'Doing' },
        ],
      }
      const dest = {
        ...study,
        folder: series ? longName : 'Studio',
        sections: [
          { id: 'three', title: series ? longName : 'Ideas' },
          { id: 'four', title: 'Review' },
        ],
      }
      await save(store, {
        ...data,
        settings: [{ ...data.settings[0], mode: 'day', sidebar: false, language: series ? 'ru' : 'en' }],
        lists:
          mode === 'single'
            ? [source]
            : [inbox, source, dest, { ...work, title: 'Archived', id: 'archived', archived: true }],
        tasks: [
          {
            ...newTask('work', series ? '2030-04-14' : day, 600, 'Outline'),
            id: 'root',
            rank: 1,
            rule: series ? 'FREQ=DAILY' : '',
            skip: series ? { '2030-04-14': { done: true, start: 625 } } : {},
          },
          {
            ...newTask('work', null, null, 'Subtask'),
            id: 'child',
            parent: 'root',
            rank: 2,
            section: 'one',
          },
          { ...newTask('work', null, null, 'Existing'), id: 'existing', rank: 80, section: 'two' },
        ],
      })
    },
    { storage, model: '/src/model.ts', day, mode, longName },
  )
  await page.reload()
  await expect(card(page)).toBeVisible()
}

async function placements(page: Page) {
  return page.evaluate(async (storage) => {
    const { load } = await import(storage)
    const data: Snapshot = (await load(false)).data
    return data.tasks
      .slice()
      .sort((a, b) => (a.rank || 0) - (b.rank || 0))
      .map((t) => [t.id, t.list, t.section || '', t.parent || ''])
  }, storage)
}

test('the only list still allows a keyboard move between sections, including an implicit first column', async ({
  page,
}) => {
  await open(page, 'single')
  const before = await placements(page)
  await card(page).click({ button: 'right' })
  const move = item(page, 'Move to list')
  await move.press('ArrowRight')
  const work = item(page, 'Work')
  await expect(work).toBeFocused()
  await work.press('ArrowRight')
  const first = section(page, 'To do')
  await expect(first).toHaveAttribute('aria-checked', 'true')
  await expect(first).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(work).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(move).toBeFocused()
  expect(await placements(page)).toEqual(before)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(first).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(section(page, 'Doing')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect
    .poll(() => placements(page))
    .toEqual([
      ['existing', 'work', 'two', ''],
      ['root', 'work', 'two', ''],
      ['child', 'work', 'two', 'root'],
    ])
  await page.keyboard.press('Control+z')
  await expect.poll(() => placements(page)).toEqual(before)
})

test('moving a family to another list waits for a section click and survives a reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 540, height: 620 })
  await open(page)
  const before = await placements(page)
  await card(page).click({ button: 'right' })
  await item(page, 'Move to list').click()
  await expect(item(page, 'Archived')).toHaveCount(0)
  const study = item(page, 'Studio / Study')
  await expect(study).toHaveAccessibleDescription('Ideas · Review')
  await study.hover()
  await page.getByRole('menu').screenshot({ path: test.info().outputPath('lists.png') })
  expect(await placements(page)).toEqual(before)
  await study.click()
  await expect(section(page, 'Ideas')).toBeFocused()
  const review = section(page, 'Review')
  await review.hover()
  await expect(review).toBeInViewport()
  expect(await placements(page)).toEqual(before)
  await review.click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  const moved = [
    ['root', 'study', 'four', ''],
    ['child', 'study', 'four', 'root'],
    ['existing', 'work', 'two', ''],
  ]
  await expect.poll(() => placements(page)).toEqual(moved)
  await page.reload()
  await card(page).click({ button: 'right' })
  await item(page, 'Move to list').click()
  await study.click()
  await expect(review).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('menu').screenshot({ path: test.info().outputPath('sections.png') })
  await page.keyboard.press('Escape')
  await expect(study).toBeFocused()
  await item(page, 'Inbox').click()
  await expect
    .poll(() => placements(page))
    .toEqual([
      ['root', 'inbox', '', ''],
      ['child', 'inbox', '', 'root'],
      ['existing', 'work', 'two', ''],
    ])
})

test('long Russian labels fit and a repeating family moves only after scope confirmation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 460, height: 610 })
  await open(page, 'series')
  const before = await placements(page)
  const menu = page.getByRole('menu')
  const fits = async () => {
    expect(await menu.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
  const target = longName + ' / Study'
  const choose = async () => {
    await card(page).click({ button: 'right' })
    await item(page, 'Перенести в список').click()
    await expect(item(page, target)).toBeVisible()
    await fits()
    await item(page, target).click()
    await expect(section(page, longName)).toBeFocused()
    await fits()
    await section(page, 'Review').click()
  }
  await choose()
  const scope = page.getByRole('dialog')
  await expect(scope).toContainText(target + ' / Review')
  await scope.getByRole('button', { name: 'Отмена', exact: true }).click()
  expect(await placements(page)).toEqual(before)
  await choose()
  await scope.getByRole('button', { name: 'Вся серия', exact: true }).click()
  const moved = [
    ['root', 'study', 'four', ''],
    ['child', 'study', 'four', 'root'],
    ['existing', 'work', 'two', ''],
  ]
  await expect.poll(() => placements(page)).toEqual(moved)
  await page.keyboard.press('Control+z')
  await expect.poll(() => placements(page)).toEqual(before)
  await page.keyboard.press('Control+Shift+z')
  await expect.poll(() => placements(page)).toEqual(moved)
  await page.reload()
  await expect(card(page)).toBeVisible()
  expect(await placements(page)).toEqual(moved)
  const history = await page.evaluate(
    async ({ storage, model }) => {
      const { load } = await import(storage)
      const { occurrence } = await import(model)
      const data: Snapshot = (await load(false)).data
      const previous = occurrence(
        data.tasks.find((task) => task.id === 'root'),
        '2030-04-14',
      )
      return [previous.list, previous.section || '', previous.rank, previous.start, previous.done]
    },
    { storage, model: '/src/model.ts' },
  )
  expect(history).toEqual(['work', '', 1, 625, true])
})
