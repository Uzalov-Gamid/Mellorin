import { expect, test, type Page } from '@playwright/test'

async function openPanel(page: Page, theme: 'dark' | 'light', custom = false) {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await page.locator('.welcome').waitFor()
  await page.evaluate(
    async ({ dir, theme, custom }) => {
      const { native, load, save } = await import(dir + 'storage.ts')
      if (native) throw new Error('Browser fixtures only')
      const { newTask } = await import(dir + 'model.ts')
      const store = await load(false)
      if (custom) {
        store.data.lists[0].color = '#000000'
        store.data.lists[1].color = '#FFFFFF'
      }
      const tasks = [
        { ...newTask('inbox', null, null, 'Renew library card'), tags: ['reading', 'ideas'] },
        newTask('inbox', null, null, 'Books to read', 1, 'note'),
        { ...newTask('work', null, null, 'Prepare release notes'), priority: 2, tags: ['ideas'] },
        newTask('work', '2030-04-14', 630, 'Review the build'),
        { ...newTask('study', null, null, 'Finish the practice report'), id: 'report' },
        {
          ...newTask('study', null, null, 'Write the introduction'),
          parent: 'report',
          id: 'intro',
          priority: 1,
        },
        { ...newTask('study', null, null, 'Document the interface'), parent: 'intro' },
        { ...newTask('study', null, null, 'Add the test results'), parent: 'report' },
      ]
      await save(store, {
        ...store.data,
        tasks,
        settings: [{ ...store.data.settings[0], drawer: true, theme, softCards: true }],
      })
    },
    { dir: '/src/', theme, custom },
  )
  await page.reload()
  const panel = page.locator('.tools-arrange')
  await expect(panel).toBeVisible()
  return panel
}

test('Arrange retains dark text on very dark and light custom list colours', async ({ page }) => {
  const panel = await openPanel(page, 'dark', true)
  await page.mouse.move(1, 1)
  const dark = panel.locator('.panel-line').filter({ hasText: 'Renew library card' })
  const light = panel.locator('.panel-line').filter({ hasText: 'Prepare release notes' })
  await expect(dark).toHaveCSS('background-color', 'rgb(145, 145, 145)')
  await expect(light).toHaveCSS('background-color', 'rgb(251, 251, 251)')
  for (const card of [dark, light]) {
    await expect(card.locator('.row-body')).toHaveCSS('color', 'rgb(18, 20, 26)')
    await card.hover()
    await card.locator('.tick').click({ trial: true })
    await card.locator('.tools-more').click({ trial: true })
  }
})

for (const theme of ['dark', 'light'] as const) {
  test(
    'Arrange keeps opaque list rows, nested branches and right-hand actions in ' + theme,
    async ({ page }) => {
      const panel = await openPanel(page, theme)
      const row = (title: string) => panel.locator('.panel-line').filter({ hasText: title })
      const child = row('Document the interface')
      const tick = child.locator('.tick')
      await page.mouse.move(1, 1)
      await expect(panel.locator('.arrange-dot')).toHaveCount(3)
      await expect(row('Renew library card')).toHaveCSS('background-color', 'rgb(146, 175, 205)')
      await expect(row('Prepare release notes')).toHaveCSS('background-color', 'rgb(211, 153, 175)')
      await expect(child).toHaveCSS('background-color', 'rgb(174, 162, 214)')
      await expect(child.locator('.row-body')).toHaveCSS('color', 'rgb(36, 25, 57)')
      await expect(child.locator('.arrange-path i')).toHaveCount(2)
      await expect(child.locator('.arrange-path i[data-continues]')).toHaveCount(1)
      await expect(row('Add the test results').locator('i[data-continues]')).toHaveCount(0)
      await expect(row('Books to read').locator('.tick')).toHaveCount(0)
      await expect(row('Books to read').locator('.task-line > svg')).toBeVisible()
      await expect(tick).toHaveCSS('opacity', '0')
      await child.hover()
      await expect(tick).toHaveCSS('opacity', '1')
      const box = (await child.boundingBox())!
      const mark = (await tick.boundingBox())!
      const menu = (await child.locator('.tools-more').boundingBox())!
      expect(mark.x + mark.width).toBeGreaterThanOrEqual(box.x + box.width - 5)
      expect(menu.x + menu.width).toBeLessThanOrEqual(mark.x)
      await page.mouse.move(1, 1)
      await tick.focus()
      await expect(tick).toHaveCSS('opacity', '1')
      await tick.press('Space')
      await expect(child).toHaveCount(0)
      await expect(row('Write the introduction')).toHaveCount(1)
      await panel.getByRole('button', { name: 'Collapse Finish the practice report' }).click()
      await expect(row('Add the test results')).toHaveCount(0)
    },
  )
}

test('Arrange shows overdue time and list origins, and selects a multi-tag task only once', async ({
  page,
}) => {
  const panel = await openPanel(page, 'dark')
  const button = (name: string) => panel.getByRole('button', { name, exact: true })
  await button('Filter tasks').click()
  await panel.getByLabel('Include overdue').check()
  await panel.getByLabel('Hide notes').check()
  await panel.getByLabel('Hide hierarchy').check()
  await button('Filter tasks').click()
  await expect(panel.locator('.arrange-path')).toHaveCount(0)
  await expect(panel.getByText('Books to read')).toHaveCount(0)
  const overdue = panel.locator('.row-body').filter({ hasText: 'Review the build' })
  await expect(overdue.locator('small')).toContainText('10:30')
  await button('Tag').click()
  const copies = panel.locator('.row-body').filter({ hasText: 'Renew library card' })
  await expect(copies).toHaveCount(2)
  await expect(copies.first().locator('small')).toContainText('Inbox')
  await button('Select').click()
  await copies.first().click()
  await expect(panel.locator('.panel-line[data-checked]')).toHaveCount(2)
  await expect(button('Edit selected · 1')).toBeEnabled()
  await button('Cancel').click()
  await button('Priority').click()
  await expect(panel.locator('.flag')).toContainText(['!!', '!'])
})
