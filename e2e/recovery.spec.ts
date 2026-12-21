import { test, expect, type Page } from '@playwright/test'
import { choose, openSources } from './choose'

const dialog = (page: Page) => page.getByRole('dialog')
const restore = (page: Page) => dialog(page).getByRole('button', { name: 'Replace and restore' })
const name = 'Work calendar.json'
const serialized = async (page: Page) =>
  Buffer.from(
    await page.evaluate(async (model) => {
      const { empty, newTask } = await import(model)
      const data = empty()
      data.tasks.push(newTask('inbox', '2030-04-15', null, 'Meeting from backup', 1, 'event'))
      return JSON.stringify({ version: 3, savedAt: '2030-04-15T07:27:00Z', data })
    }, '/src/model.ts'),
  )
async function preview(page: Page) {
  await openSources(page)
  const sheet = dialog(page)
  await sheet
    .locator('input[type=file]')
    .setInputFiles({ name, mimeType: 'application/json', buffer: await serialized(page) })
  await expect(sheet).toContainText(name)
  await expect(sheet).toContainText('Backup version 3')
  await expect(sheet).toContainText('Events 1')
  await expect(sheet).toContainText('Trash 0')
  await expect(sheet).toContainText('Mellorin will create a safety copy first')
  await expect(restore(page)).toBeEnabled()
}
async function storedTitles(page: Page) {
  return page.evaluate(async (storage) => {
    const { load } = await import(storage)
    return (await load(false)).data.tasks.map((t: { title: string }) => t.title)
  }, '/src/storage.ts')
}
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.calendar-main')).toBeVisible()
})

test('recovery preview keeps a verified safety copy accessible after a restart', async ({ page }) => {
  await preview(page)
  await restore(page).click()
  await expect(dialog(page)).toHaveCount(0)
  expect(await storedTitles(page)).toEqual(['Meeting from backup'])
  await page.reload()
  await openSources(page)
  await dialog(page).locator('.safety-copies summary').click()
  await dialog(page).locator('.safety-copies button').click()
  await expect(dialog(page)).toContainText('Entries 0')
  await restore(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await page.reload()
  expect(await storedTitles(page)).toEqual([])
  await openSources(page)
  await expect(dialog(page).locator('.safety-copies summary')).toContainText('· 2')
})

test('a failed safety write leaves data and preview intact and can be retried', async ({ page }) => {
  await preview(page)
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'copies') {
        IDBObjectStore.prototype.add = original
        throw new DOMException('test', 'QuotaExceededError')
      }
      return original.apply(this, args)
    }
  })
  await restore(page).click()
  await expect(dialog(page)).toContainText('Nothing was replaced')
  expect(await storedTitles(page)).toEqual([])
  await restore(page).click()
  await expect(dialog(page)).toHaveCount(0)
  expect(await storedTitles(page)).toEqual(['Meeting from backup'])
})

test('a concurrent edit missed by window notifications expires a restore before a new review', async ({
  page,
}) => {
  await preview(page)
  await page.evaluate(
    async ([storage, model]) => {
      const { load, save } = await import(storage)
      const { newTask } = await import(model)
      const store = await load(false)
      await save(store, { ...store.data, tasks: [newTask('work', '2030-04-15', null, 'Keep this')] })
    },
    ['/src/storage.ts', '/src/model.ts'],
  )
  await restore(page).click()
  await expect(restore(page)).toBeDisabled()
  expect(await storedTitles(page)).toEqual(['Keep this'])
  await dialog(page).getByRole('button', { name: 'Update preview' }).click()
  await expect(restore(page)).toBeEnabled()
  await dialog(page).getByRole('button', { name: 'Back', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.all-item')).toHaveText('Keep this')
})

test('invalid replacement after a valid preview cannot apply the previous file', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 })
  await preview(page)
  expect(
    await dialog(page)
      .locator('.dialog-content')
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1)
  const choosing = page.waitForEvent('filechooser')
  await dialog(page).getByRole('button', { name: 'Choose another file' }).click()
  await (
    await choosing
  ).setFiles({
    name: 'invalid.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"version":3,"data":{}}'),
  })
  await expect(dialog(page)).toContainText('Cannot read this file')
  await expect(restore(page)).toHaveCount(0)
  expect(await storedTitles(page)).toEqual([])
})

test('file import previews skipped lines and lets the user keep or omit duplicates in a selected list', async ({
  page,
}) => {
  await openSources(page)
  const sheet = dialog(page)
  await sheet.locator('input[type=file]').setInputFiles({
    name: 'Launch.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(
      '# Release\n- [ ] Check the build\n- [ ] Call https://meet.google.com/abc-defg-hij @due(2030-04-31)\n- [ ] Check the build\n- [x] Publish',
    ),
  })
  await expect(sheet).toContainText('To add 2')
  await expect(sheet).toContainText('Invalid date')
  await expect(sheet).not.toContainText('meet.google.com')
  await expect(sheet).toContainText('Line 3')
  await expect(sheet).toContainText('Duplicate line')
  await sheet.getByRole('switch').click()
  await expect(sheet).toContainText('To add 3')
  await sheet.getByRole('switch').click()
  await choose(sheet.getByLabel('Destination list'), 'work')
  await sheet.getByRole('button', { name: 'Import 2' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  expect(
    await page.evaluate(async (storage) => {
      const { load } = await import(storage)
      const { data } = await load(false)
      return data.tasks.map((row: { list: string; title: string }) => [row.list, row.title])
    }, '/src/storage.ts'),
  ).toEqual([
    ['work', 'Check the build'],
    ['work', 'Publish'],
  ])
})
