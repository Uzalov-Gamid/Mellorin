import { expect, test, type Locator, type Page } from '@playwright/test'
import type { Task } from '../src/model'
import { choose } from './choose'

const dialog = (page: Page) => page.getByRole('dialog').last()
const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const field = (root: Locator, name: string) => root.getByLabel(name, { exact: true })
const card = (p: Page, title: string) => p.locator('.event-body').filter({ hasText: title })
const menu = (p: Page, name: string) => p.getByRole('menuitem', { name, exact: true })

async function seed(page: Page, options: { ru?: boolean; rule?: string } = {}) {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
  await page.evaluate(
    async ({ dir, ru, rule }) => {
      const { native, load, save } = await import(dir + 'storage.ts')
      if (native) throw new Error('Browser fixtures only')
      const { empty, newTask } = await import(dir + 'model.ts')
      const data = empty(ru)
      const day = '2030-04-15'
      const parent = newTask('work', day, 540, 'Slides')
      data.tasks.push(
        { ...parent, rule, notes: 'Original', tags: ['review'] },
        { ...newTask('work', null, null, 'Read brief'), parent: parent.id },
        {
          ...newTask('work', day, 645, 'Standup https://meet.google.com/abc-defg-hij?token=sample'),
          duration: 45,
        },
        { ...newTask('work', day, 780, 'Print'), duration: 60 },
      )
      Object.assign(data.settings[0], { language: ru ? 'ru' : 'en', theme: ru ? 'light' : 'dark' })
      await save(await load(ru), data)
    },
    { dir: '/src/', ru: !!options.ru, rule: options.rule || '' },
  )
  await page.reload()
  await expect(card(page, 'Slides').first()).toBeVisible()
  return dialog(page)
}

async function saved(page: Page): Promise<Task[]> {
  return page.evaluate(async (file) => {
    const { load, native } = await import(file)
    if (native) throw new Error('Browser fixtures only')
    return (await load(false)).data.tasks
  }, '/src/storage.ts')
}
async function group(page: Page, titles = ['Slides', 'Standup', 'Print']) {
  for (const name of titles)
    await card(page, name)
      .first()
      .click({ modifiers: ['Meta'] })
  await button(page.locator('.grid-tools'), 'Edit selected').click()
  return dialog(page)
}

test('group previews a meeting, keeps Delete available after deselection and leaves the omitted task intact', async ({
  page,
}, info) => {
  await seed(page)
  const d = await group(page)
  await expect(d).toHaveAttribute('data-editor-position', 'panel')
  await expect(d.locator('.selection-row')).toHaveCount(3)
  await expect(d.locator('.selection-row').filter({ hasText: 'Standup' })).toContainText('Google Meet')
  await expect(d).not.toContainText('token=sample')
  await d.screenshot({ path: info.outputPath('group.png') })
  await expect(button(d, 'Delete with subtasks')).toBeEnabled()
  await d.getByRole('button', { name: /Deselect · Print/ }).click()
  await expect(button(d, 'Delete selected')).toBeEnabled()
  await expect(page.locator('.event.picked')).toHaveCount(2)
  await button(d, 'Postpone').click()
  const meeting = d.locator('.selection-row').filter({ hasText: 'Standup' })
  await expect(meeting).toContainText('10:45')
  await expect(meeting.locator('.selection-after')).toContainText('11:00')
  await button(d, 'Apply').click()
  await expect.poll(async () => (await saved(page)).map((t) => t.start)).toEqual([555, null, 660, 780])
  await page.reload()
  expect((await saved(page))[2].title).toContain('token=sample')
})

test('changing layer and clearing a partially applied tag at narrow width', async ({ page }, info) => {
  await seed(page)
  await page.setViewportSize({ width: 840, height: 700 })
  const d = await group(page, ['Slides', 'Standup'])
  await button(d, 'Tags').click()
  const minus = button(d, 'Remove tag review')
  await expect(minus).toBeInViewport()
  await minus.click()
  await expect(minus).toHaveAttribute('aria-pressed', 'true')
  await d.screenshot({ path: info.outputPath('mixed-tag.png') })
  await button(d, 'Apply').click()
  await expect.poll(async () => (await saved(page))[0].tags).toEqual([])
  await group(page, ['Slides', 'Standup'])
  await page.setViewportSize({ width: 360, height: 650 })
  await expect(d).not.toHaveAttribute('data-editor-position', 'panel')
  await button(d, 'Change layer').click()
  await choose(field(d, 'Layer'), '2')
  await d.getByRole('button', { name: /Deselect · Slides/ }).click()
  await expect(d.locator('.selection-row')).toHaveCount(1)
  await expect(
    d.locator('.dialog-content').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).resolves.toBeTruthy()
  await button(d, 'Apply').click()
  await expect.poll(async () => (await saved(page)).map((t) => t.layer)).toEqual([1, 1, 2, 1])
})

test('subtask menu supports keyboard, draft rename, panel, detach and restore', async ({
  page,
}, info) => {
  const d = await seed(page)
  await card(page, 'Slides').click()
  await field(d, 'Title').fill('Revised slides')
  await button(d, 'Read brief').press('Shift+F10')
  await expect(menu(page, 'Open in panel')).toBeFocused()
  await page.keyboard.press('End')
  await expect(menu(page, 'Move to Trash')).toBeFocused()
  await page.keyboard.press('Escape')
  const actions = button(d, 'Subtask actions · Read brief')
  await expect(actions).toBeFocused()
  await actions.click()
  await menu(page, 'Open in panel').click()
  await expect(d).toHaveAttribute('data-editor-position', 'panel')
  await button(d, 'Done').click()
  await button(d, 'Read brief').click({ button: 'right' })
  await menu(page, 'Rename').click()
  await expect(field(d, 'Title')).toBeFocused()
  await page.keyboard.type('Read report')
  await button(d, 'Done').click()
  await expect(field(d, 'Title')).toHaveValue('Revised slides')
  const next = button(d, 'Subtask actions · Read report')
  await next.click()
  await d.screenshot({ path: info.outputPath('child-menu.png') })
  await menu(page, 'Remove from parent').click()
  await expect(button(d, 'Restore link')).toBeVisible()
  await button(d, 'Done').click()
  await button(d, 'Restore link').click()
  expect((await saved(page))[1].title).toBe('Read brief')
  await button(d, 'Save').click()
  await expect.poll(async () => (await saved(page))[1].title).toBe('Read report')
  await page.reload()
  const tasks = await saved(page)
  expect(tasks[1].parent).toBe(tasks[0].id)
  expect(tasks[0].title).toBe('Revised slides')
})

test('stored child moves straight out of the parent draft and into Trash on save', async ({ page }) => {
  const d = await seed(page)
  await card(page, 'Slides').click()
  await button(d, 'Subtask actions · Read brief').click()
  await menu(page, 'Move to Trash').click()
  await expect(field(d, 'Title')).toHaveValue('Slides')
  await expect(button(d, 'Read brief')).toHaveCount(0)
  expect((await saved(page)).some((task) => task.title === 'Read brief')).toBe(true)
  await button(d, 'Save').click()
  await expect.poll(async () => (await saved(page)).length).toBe(3)
  await button(page.locator('.workspace-rail'), 'Trash').click()
  await expect(d.getByRole('article')).toHaveCount(1)
  await button(d, 'Restore').click()
  await expect.poll(async () => (await saved(page)).length).toBe(4)
  const rows = await saved(page)
  expect(rows.find((t) => t.title === 'Read brief')?.parent).toBe(
    rows.find((t) => t.title === 'Slides')!.id,
  )
})

for (const withChildren of [false, true]) {
  test(
    'direct bulk delete respects the omitted task and child choice · ' + withChildren,
    async ({ page }) => {
      await seed(page)
      const d = await group(page)
      await d.getByRole('button', { name: /Deselect · Print/ }).click()
      await button(d, withChildren ? 'Delete with subtasks' : 'Delete selected').click()
      await expect(d).toHaveCount(0)
      await expect
        .poll(async () => (await saved(page)).map((t) => t.title))
        .toEqual(withChildren ? ['Print'] : ['Read brief', 'Print'])
      await button(page.locator('.toolbar'), 'Undo').click()
      await expect.poll(async () => (await saved(page)).length).toBe(4)
      await card(page, 'Slides').click({ button: 'right' })
      await menu(page, withChildren ? 'Delete with subtasks' : 'Delete').click()
      await expect(d).toHaveCount(0)
      await expect.poll(async () => (await saved(page)).length).toBe(withChildren ? 2 : 3)
      await page.reload()
      await button(page.locator('.workspace-rail'), 'Trash').click()
      await expect(d.getByRole('article')).toHaveCount(withChildren ? 2 : 1)
    },
  )
}

test('custom repeat retains interval and end when switching frequency, date and restoring the original rule', async ({
  page,
}) => {
  const rule = 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20300601'
  const d = await seed(page, { rule })
  await card(page, 'Slides').first().click()
  const repeat = field(d, 'Repeat')
  await choose(repeat, 'custom')
  await choose(field(d, 'Repeat frequency'), 'FREQ=MONTHLY')
  await expect(field(d, 'Interval')).toHaveValue('2')
  await expect(field(d, 'Repeat until')).toHaveValue('2030-06-01')
  await button(d, 'Restore previous repeat').click()
  await button(d, 'No date').click()
  await button(d, 'Set time').click()
  await expect(field(d, 'Interval')).toHaveValue('2')
  await expect(button(d, 'We')).toHaveAttribute('aria-pressed', 'true')
  await button(d, 'Cancel').click()
  expect((await saved(page))[0].rule).toBe(rule)
})

test('replacing a recurring group rule requires a fresh confirmation even for a single scope', async ({
  page,
}) => {
  const rule = 'FREQ=DAILY;COUNT=4'
  await seed(page, { rule })
  const d = await group(page, ['Slides', 'Print'])
  await button(d, 'Change date').click()
  await button(d, 'Duration').click()
  await choose(field(d, 'Repeat'), '')
  await expect(field(d, 'Scope for Slides')).toContainText('Entire series')
  const confirm = d.getByRole('checkbox', { name: /Remove the repeat rule/ })
  await expect(button(d, 'Apply')).toBeDisabled()
  await confirm.check()
  await button(d, 'Date').click()
  await button(d, 'Duration').click()
  await expect(field(d, 'Repeat')).toHaveAttribute('value', '')
  await expect(confirm).not.toBeChecked()
  await confirm.check()
  await d.getByRole('button', { name: /Deselect · Print/ }).click()
  await expect(confirm).not.toBeChecked()
  await button(d, 'Cancel').click()
  await card(page, 'Slides').first().click()
  await choose(field(d, 'Repeat'), 'source')
  await choose(field(d, 'Repeat'), 'FREQ=YEARLY')
  await button(d, 'Restore imported rule').click()
  await expect(d).toContainText(rule)
  await button(d, 'Save').click()
  await expect(d).toHaveCount(0)
  expect((await saved(page))[0].rule).toBe(rule)
})

test('Russian labels fit on a narrow panel and removing the final row simply exits', async ({
  page,
}, info) => {
  await seed(page, { ru: true })
  await page.setViewportSize({ width: 840, height: 690 })
  for (const name of ['Slides', 'Standup'])
    await card(page, name)
      .first()
      .click({ modifiers: ['Meta'] })
  await button(page.locator('.grid-tools'), 'Изменить выбранные').click()
  const d = dialog(page)
  await expect(button(d, 'Сменить слой')).toBeVisible()
  await expect(
    d.locator('.dialog-content').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).resolves.toBeTruthy()
  await d.screenshot({ path: info.outputPath('group-ru.png') })
  await d.getByRole('button', { name: /Снять выделение · Slides/ }).click()
  await d.getByRole('button', { name: /Снять выделение · Standup/ }).click()
  await expect(d).toHaveCount(0)
  expect((await saved(page)).map((t) => t.start)).toEqual([540, null, 645, 780])
})

test('editor actions can be browsed and dismissed without copying or removing the task', async ({
  page,
}) => {
  const d = await seed(page)
  const before = await saved(page)
  await card(page, 'Print').first().click()
  const more = button(d, 'More actions')
  await more.press('ArrowDown')
  await expect(menu(page, 'Templates')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu(page, 'Duplicate')).toBeFocused()
  await page.keyboard.press('End')
  await expect(menu(page, 'Move to Trash')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu(page, 'Templates')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
  await more.press('Enter')
  await page.keyboard.press('Tab')
  await expect(button(d, 'Cancel')).toBeFocused()
  await more.click()
  await field(d, 'Title').click()
  await expect(d.getByRole('menu')).toHaveCount(0)
  await more.click()
  await menu(page, 'Move to Trash').press('Escape')
  await button(d, 'Cancel').click()
  expect(await saved(page)).toEqual(before)
})

test('Duration and End stay synchronized across midnight and invalid lengths cannot be saved', async ({
  page,
}) => {
  const d = await seed(page)
  await card(page, 'Print').first().click()
  await button(d, 'Schedule').click()
  const minutes = field(d, 'Duration')
  await expect(minutes).toHaveValue('60')
  await minutes.fill('45')
  await expect(field(d, 'End')).toHaveValue('13:45')
  await field(d, 'End').fill('14:15')
  await expect(minutes).toHaveValue('75')
  for (const bad of ['', '0', '1.5', '527041']) {
    await minutes.fill(bad)
    await button(d, 'Save').click()
    await expect(minutes).toBeFocused()
    await expect(field(d, 'End')).toHaveValue('14:15')
  }
  await minutes.fill('725')
  await expect(field(d, 'End')).toHaveValue('01:05')
  await expect(field(d, 'End date')).toHaveValue('2030-04-16')
  await minutes.press('Escape')
  await expect(button(d, 'Schedule')).toBeFocused()
  await button(d, 'Save').click()
  await expect(d).toHaveCount(0)
  await expect.poll(async () => (await saved(page)).find((t) => t.title === 'Print')?.duration).toBe(725)
})

test('Russian task actions and duration fit a narrow editor', async ({ page }) => {
  const d = await seed(page, { ru: true })
  await card(page, 'Print').first().click()
  await page.setViewportSize({ width: 320, height: 590 })
  await button(d, 'Когда').click()
  await field(d, 'Длительность').fill('35')
  await expect(field(d, 'Конец')).toHaveValue('13:35')
  await button(d, 'Другие действия').click()
  const list = d.getByRole('menu', { name: 'Действия с задачей' })
  await expect(list.getByRole('menuitem', { name: 'Переместить в корзину' })).toBeInViewport()
  for (const el of [list, d.locator('.dialog-content'), d.locator('footer')]) {
    expect(await el.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
  }
  await page.keyboard.press('Escape')
  await button(d, 'Отмена').click()
  expect((await saved(page)).find((t) => t.title === 'Print')?.duration).toBe(60)
})
