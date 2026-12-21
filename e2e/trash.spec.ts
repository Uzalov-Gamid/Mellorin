import { openSidebar } from './choose'
import { expect, test, type Locator, type Page } from '@playwright/test'

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const side = (page: Page) => page.locator('.sidebar')
const card = (page: Page, title: string) => page.locator('.event-body').filter({ hasText: title })
const dialog = (page: Page) => page.getByRole('dialog').last()

async function seed(page: Page, fixture: 'tasks' | 'series' | 'ru') {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
  await page.evaluate(
    async ({ model, storage, fixture }) => {
      const { native, load, save } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      const { newTask } = await import(model)
      const store = await load(fixture === 'ru')
      const day = '2030-04-15'
      const tasks =
        fixture === 'tasks'
          ? [newTask('work', day, 600, 'Sketch'), newTask('study', day, 720, 'Outline')]
          : fixture === 'series'
            ? [
                {
                  ...newTask('work', day, 600, 'Rehearsal'),
                  rule: 'FREQ=DAILY;COUNT=4',
                  skip: {
                    [day]: { start: 540 },
                    '2030-04-16': { date: '2030-04-17', start: 795, title: 'Soundcheck', list: 'study' },
                  },
                },
              ]
            : []
      const trash =
        fixture === 'ru'
          ? Array.from({ length: 101 }, (_, i) => ({
              id: 'deleted-' + i,
              scope: 'all',
              task: newTask(
                'work',
                null,
                null,
                i === 100 ? 'Ёлка ' + 'Иллюстрация'.repeat(12) : 'Заметка ' + i,
              ),
              deletedAt: Date.now() - (100 - i) * 60000,
            }))
          : []
      await save(store, { ...store.data, tasks, trash })
    },
    { model: '/src/model.ts', storage: '/src/storage.ts', fixture },
  )
  await page.reload()
  await expect(page.locator('.grid-wrap')).toBeVisible()
}

async function remove(page: Page, title: string, scope?: string) {
  await card(page, title).click()
  await button(dialog(page), 'More actions').click()
  await dialog(page).getByRole('menuitem', { name: 'Move to Trash', exact: true }).click()
  if (scope) await button(dialog(page), scope).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await expect(card(page, title)).toHaveCount(0)
}

test('Trash survives restart and restores multiple tasks by keyboard from the calendar rail', async ({
  page,
}) => {
  await seed(page, 'tasks')
  await remove(page, 'Sketch')
  await remove(page, 'Outline')
  await page.reload()
  const rail = page.locator('.workspace-rail')
  await expect(button(rail, 'Application preferences')).toBeInViewport()
  await button(rail, 'Trash').press('Enter')
  const d = dialog(page)
  const search = d.getByRole('searchbox')
  await expect(search).toBeFocused()
  await expect(d.getByRole('article')).toHaveCount(2)
  await search.fill(' WORK ')
  await expect(d.getByRole('article')).toHaveCount(1)
  await expect(d.getByRole('article')).toContainText('Sketch')
  await search.fill('absent')
  await expect(d.getByRole('status')).toContainText('No matches')
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(d.getByRole('article')).toHaveCount(2)
  await search.press('Tab')
  await expect(button(d, 'Restore').first()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(button(d, 'Restore')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(d.getByRole('status')).toContainText('Trash is empty')
  await expect(search).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(button(rail, 'Trash')).toBeFocused()
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await page.reload()
  await expect(card(page, 'Sketch')).toHaveCount(1)
  await expect(card(page, 'Outline')).toHaveCount(1)
  await button(rail, 'Trash').click()
  await expect(dialog(page).getByRole('status')).toContainText('Trash is empty')
})

test('context menu deletion and restoration both participate in Undo and Redo', async ({ page }) => {
  await seed(page, 'tasks')
  const task = card(page, 'Sketch')
  const d = dialog(page)
  const toolbar = page.locator('.toolbar')
  await task.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await expect(d).toHaveCount(0)
  await expect(task).toHaveCount(0)
  await button(toolbar, 'Undo').click()
  await expect(task).toHaveCount(1)
  await button(page.locator('.workspace-rail'), 'Trash').click()
  await expect(d.getByRole('status')).toContainText('Trash is empty')
  await button(d, 'Close').click()
  await button(toolbar, 'Redo').click()
  await expect(task).toHaveCount(0)
  await button(page.locator('.workspace-rail'), 'Trash').click()
  await expect(d.getByRole('article')).toContainText('Sketch')
  await button(d, 'Restore').click()
  await button(d, 'Close').click()
  await expect(task).toHaveCount(1)
  await button(toolbar, 'Undo').click()
  await expect(task).toHaveCount(0)
  await button(page.locator('.workspace-rail'), 'Trash').click()
  await expect(d.getByRole('article')).toContainText('Sketch')
  await button(d, 'Close').click()
  await button(toolbar, 'Redo').click()
  await expect(task).toHaveCount(1)
  await expect(card(page, 'Outline')).toHaveCount(1)
})

test('context menu goes directly to scope for a series and applies the choice once', async ({
  page,
}) => {
  await seed(page, 'series')
  const item = card(page, 'Soundcheck')
  const chooseDelete = async () => {
    await item.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
    await expect(dialog(page)).toHaveAccessibleName('Which occurrences should be deleted?')
  }
  await chooseDelete()
  await page.keyboard.press('Escape')
  await expect(item).toHaveCount(1)
  await chooseDelete()
  await button(dialog(page), 'Only this occurrence').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(item).toHaveCount(0)
  await expect(card(page, 'Rehearsal')).toHaveCount(3)
  await button(page.locator('.toolbar'), 'Undo').click()
  await expect(item).toHaveCount(1)
})

for (const [scope, remaining] of [
  ['Only this occurrence', 3],
  ['This and following', 1],
  ['Entire series', 0],
] as const) {
  test('Trash identifies and restores a moved repeat after restart · ' + scope, async ({ page }) => {
    await seed(page, 'series')
    await remove(page, 'Soundcheck', scope)
    await expect(card(page, 'Rehearsal')).toHaveCount(remaining)
    await page.reload()
    await button(page.locator('.workspace-rail'), 'Trash').click()
    const d = dialog(page)
    const row = d.getByRole('article')
    await expect(row).toContainText(scope)
    await expect(row).toContainText('Deleted 15 Apr 2030 · 10:27')
    if (scope === 'Entire series') {
      await expect(row).toContainText('Rehearsal')
      await expect(row).toContainText('Work')
      await expect(row).toContainText('15 Apr 2030 · 10:00')
    } else {
      await expect(row).toContainText('Soundcheck')
      await expect(row).toContainText('Study')
      await expect(row).toContainText('17 Apr 2030 · 13:15')
    }
    await button(row, 'Restore').click()
    await expect(d.getByRole('status')).toContainText('Trash is empty')
    await button(d, 'Close').click()
    await expect(page.locator('.sr[aria-live]')).toBeEmpty()
    await page.reload()
    await expect(card(page, 'Rehearsal')).toHaveCount(3)
    const moved = page
      .locator('.day-cell[data-day="2030-04-17"] .event-body')
      .filter({ hasText: 'Soundcheck' })
    await expect(moved).toHaveAccessibleName('Soundcheck · 13:15–14:15')
  })
}

test('Russian Trash keeps long unscheduled entries and Settings accessible at 320px', async ({
  page,
}) => {
  await seed(page, 'ru')
  await page.setViewportSize({ width: 320, height: 590 })
  await openSidebar(page)
  await expect(button(side(page), 'Настройки')).toBeInViewport({ ratio: 1 })
  await button(side(page), 'Корзина').click()
  const d = dialog(page)
  const rows = d.getByRole('article')
  await expect(rows).toHaveCount(100)
  await expect(rows.first()).toContainText('Ёлка')
  await button(d, 'Показать ещё · 1').click()
  await expect(rows).toHaveCount(101)
  await d.getByRole('searchbox').fill('елка')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Без даты')
  await expect(rows).toContainText('Работа')
  await expect(button(rows, 'Восстановить')).toBeInViewport({ ratio: 1 })
  expect(await d.locator('.task-results').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await button(rows, 'Восстановить').click()
  await expect(d.getByRole('status')).toContainText('Ничего не найдено')
  await button(d, 'Очистить поиск').click()
  await expect(rows).toHaveCount(100)
  await button(d, 'Закрыть').click()
  await button(page, 'Боковая панель').click()
  await button(side(page), 'Настройки').click()
  await expect(dialog(page)).toBeVisible()
})
