import { expect, test } from '@playwright/test'
import { openChoices } from './choose'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.locator('.welcome').waitFor()
  await page.evaluate(async (path) => {
    const { native, load, save } = await import(path)
    if (native) throw new Error('Use an isolated browser profile')
    const store = await load(false)
    const lists = store.data.lists.map((list: { id: string }) =>
      list.id !== 'work'
        ? list
        : {
            ...list,
            sections: Array.from({ length: 21 }, (_, i) => ({
              id: 's' + i,
              title: ['Ready', 'Review', 'Done'][i] || 'Column ' + i,
            })),
          },
    )
    await save(store, { ...store.data, lists })
  }, '/src/storage.ts')
  await page.reload()
  await expect(page.locator('.toolbar')).toBeVisible()
  await page.keyboard.press('n')
  await page.getByLabel('Title', { exact: true }).fill('Choose a destination')
})

test('hover previews the columns in place, committing the list and column together', async ({
  page,
}) => {
  await page.setViewportSize({ width: 366, height: 465 })
  const form = page.getByRole('dialog')
  const field = form.getByRole('combobox', { name: 'List', exact: true })
  const popup = await openChoices(field)
  const work = popup.getByRole('option', { name: 'Work', exact: true })
  const before = await work.boundingBox()
  await work.hover()
  await expect(work).not.toHaveAttribute('title')
  const column = popup.getByRole('option', { name: 'Review', exact: true })
  await expect(column).toBeInViewport()
  expect(await work.boundingBox()).toEqual(before)
  await expect(field).toHaveAttribute('value', 'inbox')
  await column.click()
  await expect(popup).toBeHidden()
  await expect(field).toHaveAccessibleDescription('Work › Review')
  await expect(field).not.toHaveAttribute('title')
  await expect(field).toBeFocused()
  await form.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(form).toBeHidden()
  await expect
    .poll(() =>
      page.evaluate(async (path) => {
        const { load } = await import(path)
        const task = (await load(false)).data.tasks[0]
        return [task?.list, task?.section]
      }, '/src/storage.ts'),
    )
    .toEqual(['work', 's1'])
})

test('keyboard enters and leaves columns without changing the draft until confirmed', async ({
  page,
}) => {
  const field = page.getByRole('combobox', { name: 'List', exact: true })
  const menu = await openChoices(field)
  const active = menu.locator('[data-current=true]')
  await field.press('ArrowDown')
  await field.press('ArrowRight')
  await expect(active).toHaveText('Ready')
  await field.press('End')
  await expect(active).toHaveText('Column 20')
  await expect(active).toBeInViewport()
  await field.press('Escape')
  await expect(active).toHaveText('Work')
  await field.press('Enter')
  await field.press('ArrowLeft')
  await field.press('Escape')
  await expect(menu).toBeHidden()
  await expect(field).toHaveText('Inbox')
  await openChoices(field)
  await menu.getByRole('option', { name: 'Work', exact: true }).click()
  await field.press('d')
  await expect(active).toHaveText('Done')
  await field.press('Enter')
  await expect(field).toHaveAccessibleDescription('Work › Done')
  await openChoices(field)
  await expect(menu.getByRole('option', { selected: true })).toHaveText('Done')
  await menu.getByRole('option', { name: 'Study', exact: true }).click()
  await expect(field).toHaveText('Study')
})

test('list search leaves the draft unchanged until a matching section is picked', async ({ page }) => {
  const d = page.getByRole('dialog')
  const field = d.getByRole('combobox', { name: 'List', exact: true })
  const menu = await openChoices(field)
  const query = page.getByRole('searchbox', { name: 'Find a list' })
  await field.press('/')
  await expect(query).toBeFocused()
  await query.fill('Nothing by this name')
  await expect(page.getByText('No matching lists', { exact: true })).toBeVisible()
  await query.press('Enter')
  await expect(field).toHaveAttribute('value', 'inbox')
  await query.fill('orK')
  await expect(menu.getByRole('option', { name: 'Work', exact: true })).toBeVisible()
  await expect(menu.getByRole('option', { name: 'Inbox', exact: true })).toHaveCount(0)
  await menu.getByRole('option', { name: 'Review', exact: true }).click()
  await expect(field).toHaveAccessibleDescription('Work › Review')
  await expect(field).toBeFocused()
  await openChoices(field)
  await expect(query).toHaveValue('')
  await query.fill('study')
  await query.press('Escape')
  await expect(field).toHaveAccessibleDescription('Work › Review')
})
