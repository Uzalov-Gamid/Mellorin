import { test, expect, type Locator, type Page } from '@playwright/test'
import { choose, linkedCalendar } from './choose'
import { TIME_BLOCKS_ENABLED } from '../src/features'

const button = (surface: Page | Locator, name: string) =>
  surface.getByRole('button', { name, exact: true })
const field = (surface: Page | Locator, name: string) => surface.getByLabel(name, { exact: true })
const editor = (p: Page) => p.getByRole('dialog').last()
const card = (p: Page, title: string) => p.locator('.event-body').filter({ hasText: title })

async function draft(p: Page, title: string, timed = false) {
  await p.keyboard.press('n')
  const d = editor(p)
  await expect(field(d, 'Title')).toBeFocused()
  await field(d, 'Title').fill(title)
  if (timed) await button(d, 'Set time').click()
  return d
}
async function saved(p: Page) {
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await expect(p.getByRole('alert')).toHaveCount(0)
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})

test('undated note survives outside click, switches back to task and saves with keyboard', async ({
  page: p,
}) => {
  const d = await draft(p, 'Field journal')
  await expect(button(d, 'No date')).toHaveAttribute('aria-pressed', 'true')
  await choose(field(d, 'List'), { label: 'Work' })
  await button(d, 'Note').click()
  await field(d, 'Note text').fill('Review the map\nAsk about the route')
  await p.mouse.click(4, 4)
  await expect(d).toHaveCount(0)
  await p.keyboard.press('n')
  await expect(field(d, 'Title')).toHaveValue('Field journal')
  await expect(field(d, 'Note text')).toHaveValue('Review the map\nAsk about the route')
  await expect(field(d, 'List')).toHaveAttribute('value', 'work')
  await button(d, 'Task').click()
  await button(d, 'Details').click()
  await expect(field(d, 'Notes')).toHaveValue('Review the map\nAsk about the route')
  await button(d, 'Note').click()
  await button(d, 'Set time').click()
  await field(d, 'Note text').press('Control+Enter')
  await saved(p)
  await p.reload()
  await card(p, 'Field journal').click()
  await expect(field(d, 'Note text')).toHaveValue('Review the map\nAsk about the route')
  await expect(field(d, 'List')).toHaveAttribute('value', 'work')
  await p.keyboard.press('Escape')
  const newDraft = await draft(p, 'Will cancel')
  await p.mouse.click(4, 4)
  await p.keyboard.press('n')
  await expect(field(newDraft, 'Title')).toHaveValue('Will cancel')
  await p.keyboard.press('Escape')
  await p.keyboard.press('n')
  await expect(field(newDraft, 'Title')).toHaveValue('')
})
test('date and time pickers preserve focus and minute precision, including a midnight span', async ({
  page: p,
}) => {
  const d = await draft(p, 'Night route')
  await button(d, 'Pick date').click()
  await expect(button(d, '2030-04-15')).toBeFocused()
  await p.keyboard.press('ArrowRight')
  await expect(button(d, '2030-04-16')).toBeFocused()
  await p.keyboard.press('Enter')
  await expect(field(d, 'Date')).toHaveValue('2030-04-16')
  await button(d, 'Choose date').click()
  await p.keyboard.press('Escape')
  await expect(button(d, 'Choose date')).toBeFocused()
  await button(d, 'Set time').click()
  await button(d, 'Choose start time').click()
  await choose(field(d, 'Hours'), '23')
  await choose(field(d, 'Minutes'), '47')
  await button(d, 'Apply').click()
  await expect(field(d, 'Start')).toHaveValue('23:47')
  await field(d, 'End').fill('00:10')
  await expect(field(d, 'End date')).toHaveValue('2030-04-17')
  await field(d, 'End date').fill('2030-04-18')
  await button(d, 'Create').click()
  await saved(p)
  await p.reload()
  await expect(card(p, 'Night route')).toHaveCount(3)
  await card(p, 'Night route').first().click()
  await expect(field(d, 'Start')).toHaveValue('23:47')
  await expect(field(d, 'End')).toHaveValue('00:10')
  await expect(field(d, 'End date')).toHaveValue('2030-04-18')
})
test('the last minute of the day keeps a reachable card below the final hour line', async ({ page }) => {
  const d = await draft(page, 'Last minute', true)
  await button(d, 'No end time').click()
  await field(d, 'Start').fill('23:59')
  await button(d, 'Create').click()
  await saved(page)
  const item = card(page, 'Last minute')
  await expect(item).toHaveCount(1)
  await page.locator('.grid-wrap').evaluate((grid) => {
    grid.scrollTop = grid.scrollHeight
  })
  await expect
    .poll(() =>
      item.evaluate((el) => {
        const rect = el.getBoundingClientRect()
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
        return hit?.closest('.event-body') === el
      }),
    )
    .toBe(true)
  await item.click()
  await expect(field(d, 'Start')).toHaveValue('23:59')
})

test('selects weekly days, recurrence basis and a custom reminder, with separate scopes at the start', async ({
  page: p,
}) => {
  const d = await draft(p, 'Workshop', true)
  await choose(field(d, 'Repeat'), { label: 'Weekly' })
  await button(d, 'We').click()
  await field(d, 'Interval').fill('2')
  await field(d, 'Repeat until').fill('2030-06-01')
  await choose(field(d, 'Repeat from'), 'completion')
  await choose(field(d, 'Reminder'), 'custom')
  await choose(field(d, 'Reminder unit'), '60')
  await field(d, 'Reminder amount').fill('3')
  await button(d, 'Create').click()
  await saved(p)
  await p.reload()
  await expect(card(p, 'Workshop')).toHaveCount(2)
  await card(p, 'Workshop').first().click()
  await expect(field(d, 'Repeat until')).toHaveValue('2030-06-01')
  await expect(field(d, 'Repeat from')).toHaveAttribute('value', 'completion')
  await expect(field(d, 'Interval')).toHaveValue('2')
  await expect(field(d, 'Reminder amount')).toHaveValue('3')
  await expect(field(d, 'Reminder unit')).toHaveAttribute('value', '60')
  await field(d, 'Title').fill('Kickoff')
  await button(d, 'Save').click()
  await expect(button(d, 'This and following')).toHaveCount(0)
  await button(d, 'Only this occurrence').click()
  await expect(card(p, 'Kickoff')).toHaveCount(1)
  await card(p, 'Workshop').click()
  await field(d, 'Title').fill('Coaching')
  await button(d, 'Save').click()
  await expect(button(d, 'This and following')).toBeVisible()
  await button(d, 'This and following').click()
  await saved(p)
  await expect(card(p, 'Coaching')).toHaveCount(1)
  await expect(card(p, 'Kickoff')).toHaveCount(1)
})
test('template preview asks before replacing content and preserves schedule, list and checklist order', async ({
  page: p,
}) => {
  const d = await draft(p, 'Review materials')
  await button(d, 'Details').click()
  await field(d, 'Notes').fill('Check references')
  for (const name of ['Review', 'Print']) {
    await field(d, 'Add a checklist item').fill(name)
    await field(d, 'Add a checklist item').press('Enter')
  }
  await button(d, 'Move item up').last().click()
  await d.getByRole('checkbox', { name: 'Print' }).check()
  await field(d, 'Tags').fill('notes, reading')
  await button(d, 'Templates').click()
  await button(d, 'Save as template').click()
  await field(d, 'Template name').fill('Research')
  await button(d, 'Save template').click()
  await expect(d).toContainText('Template saved')
  await expect(d).toContainText('Check references')
  await p.keyboard.press('Escape')
  await expect(field(d, 'Title')).toHaveValue('Review materials')
  await button(d, 'Cancel').click()
  await saved(p)
  await p.reload()
  await draft(p, 'Unsaved text', true)
  await choose(field(d, 'List'), 'study')
  await field(d, 'Start').fill('09:15')
  await button(d, 'Templates').click()
  await field(d, 'Search templates').fill('research')
  await button(d, 'Research').click()
  await button(d, 'Use template').click()
  await button(d, 'Replace draft').click()
  await expect(field(d, 'Title')).toHaveValue('Review materials')
  await expect(field(d, 'List')).toHaveAttribute('value', 'study')
  await expect(field(d, 'Start')).toHaveValue('09:15')
  await expect(d.getByRole('checkbox', { name: 'Print' })).not.toBeChecked()
  await expect(field(d, 'Checklist item').first()).toHaveValue('Print')
  await button(d, 'Create').click()
  await saved(p)
  await p.reload()
  await card(p, 'Review materials').click()
  await expect(field(d, 'Notes')).toHaveValue('Check references')
  await button(d, 'Templates').click()
  await button(d, 'Rename template').click()
  await field(d, 'Template name').fill('Research plan')
  await button(d, 'Save template').click()
  await expect(button(d, 'Research plan')).toHaveCount(1)
  await button(d, 'Remove template').click()
  await button(d, 'Confirm removal').click()
  await expect(button(d, 'Research plan')).toHaveCount(0)
  await button(d, 'Back').click()
  await expect(field(d, 'Title')).toHaveValue('Review materials')
})
test('subtasks are independent records in the same list and can be reopened through their parent', async ({
  page: p,
}) => {
  const d = await draft(p, 'Prepare a talk', true)
  await choose(field(d, 'List'), 'work')
  await button(d, 'Details').click()
  await button(d, 'Add subtask').click()
  await field(d, 'Subtask title').fill('Collect citations')
  await button(d, 'Create').click()
  await saved(p)
  await p.reload()
  await card(p, 'Prepare a talk').click()
  await button(d, 'Collect citations').click()
  await expect(field(d, 'List')).toHaveAttribute('value', 'work')
  await expect(button(d, 'No date')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(d, 'Open parent task')).toHaveText('Prepare a talk')
  await button(d, 'Open parent task').click()
  await expect(field(d, 'Title')).toHaveValue('Prepare a talk')
  await button(d, 'Add subtask').click()
  await field(d, 'Subtask title').fill('Send recording')
  await field(d, 'Subtask title').press('Enter')
  await button(d, 'Send recording').click()
  await expect(button(d, 'Open parent task')).toHaveText('Prepare a talk')
  await expect(field(d, 'Title')).toHaveValue('Send recording')
  await button(d, 'Set time').click()
  await field(d, 'Start').fill('13:00')
  await button(d, 'Done').click()
  await expect(field(d, 'Title')).toHaveValue('Prepare a talk')
  await button(d, 'Save').click()
  await saved(p)
  await expect(card(p, 'Send recording')).toHaveCount(1)
})
test('compact Russian form remains usable with long text and a note spanning two days', async ({
  page: p,
}) => {
  await button(p, 'Settings').click()
  const d = editor(p)
  await choose(field(d, 'Language'), 'ru')
  await button(d, 'Готово').click()
  await p.setViewportSize({ width: 360, height: 580 })
  await p.keyboard.press('n')
  await button(d, 'Заметка').click()
  await field(d, 'Название').fill('Журнал'.repeat(60))
  await field(d, 'Текст заметки').fill('Очень длинное сообщение '.repeat(20))
  await button(d, 'Весь день').click()
  await button(d, 'Добавить дату окончания').click()
  await field(d, 'Дата окончания').fill('2030-04-16')
  await button(d, 'Детали').click()
  await field(d, 'Теги').fill('записи, прогулки')
  expect(
    await d.locator('.dialog-content').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1)
  await button(d, 'Создать').click()
  await saved(p)
  await p.reload()
  await expect(p.locator('.all-item')).toHaveCount(2)
})

if (TIME_BLOCKS_ENABLED) {
  test('automatically previews matching block members and moves only selected entries across weeks', async ({
    page: p,
  }) => {
    for (const [name, list, start, end] of [
      ['Focus work', 'inbox', '10:00', '10:30'],
      ['Meeting', 'work', '10:15', '10:45'],
    ]) {
      const form = await draft(p, name, true)
      await choose(field(form, 'List'), list)
      await field(form, 'Start').fill(start)
      await field(form, 'End').fill(end)
      await button(form, 'Create').click()
      await saved(p)
    }
    await button(p, 'More options').click()
    await button(p, 'New time block').click()
    const d = editor(p)
    const members = d.locator('.editor-members')
    await field(d, 'Block name').fill('Morning')
    await field(d, 'Block start').fill('10:00')
    await field(d, 'Block end').fill('11:00')
    await choose(field(d, 'List'), 'inbox')
    await expect(members).toContainText('Focus work')
    await expect(members).not.toContainText('Meeting')
    await field(d, 'Only include tasks from the selected list').uncheck()
    await expect(members).toContainText('Meeting')
    await field(d, 'Only include tasks from the selected list').check()
    await button(d, 'Save block').click()
    await saved(p)
    await p.reload()
    const block = p.locator('.block-name').filter({ hasText: 'Morning' })
    await block.click()
    await expect(field(d, 'Automatically include tasks within these hours')).toBeChecked()
    await field(d, 'Block start').fill('11:00')
    await field(d, 'Block end').fill('12:00')
    await expect(d).toContainText('Outside these hours')
    await field(d, 'Move the included entries with the block').check()
    await expect(d).not.toContainText('Outside these hours')
    await expect(members).toContainText('11:00–11:30')
    await button(d, 'Save block').click()
    await saved(p)
    await expect(card(p, 'Focus work')).toHaveAccessibleName('Focus work · 11:00–11:30')
    await expect(card(p, 'Meeting')).toHaveAccessibleName('Meeting · 10:15–10:45')
    await button(p, 'More options').click()
    await button(p, 'New time block').click()
    await d.getByText('Edit a block on this day', { exact: false }).click()
    await d.getByRole('button', { name: /Morning/ }).click()
    await field(d, 'Automatically include tasks within these hours').uncheck()
    await expect(d.getByRole('checkbox', { name: /Focus work/ })).toBeChecked()
    await expect(d.getByRole('checkbox', { name: /Meeting/ })).not.toBeChecked()
    await field(d, 'Block date').fill('2030-05-01')
    await field(d, 'Move the included entries with the block').check()
    await button(d, 'Save block').click()
    await saved(p)
    await expect(card(p, 'Focus work')).toHaveAccessibleName('Focus work · 11:00–11:30')
    await expect(card(p, 'Meeting')).toHaveCount(0)
    await block.click()
    await expect(field(d, 'Block date')).toHaveValue('2030-05-01')
    await expect(field(d, 'Automatically include tasks within these hours')).not.toBeChecked()
    await expect(d.getByRole('checkbox', { name: /Focus work/ })).toBeChecked()
  })
} else {
  test('new and existing lists hide grouping rules while renaming preserves a stored role', async ({
    page: p,
  }) => {
    const d = editor(p)
    await button(p, 'Add list').click()
    await expect(field(d, 'Name')).toBeVisible()
    await expect(d.getByText('Automatic blocks', { exact: true })).toHaveCount(0)
    await expect(field(d, 'Automatic blocks')).toHaveCount(0)
    await button(d, 'Cancel').click()

    await p.evaluate(async (storage) => {
      const { load, save, native } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      const s = await load(false)
      const lists = s.data.lists.map((list: { id: string }) =>
        list.id === 'work' ? { ...list, role: 'college' } : list,
      )
      await save(s, { ...s.data, lists })
    }, '/src/storage.ts')
    await p.reload()
    await button(p, 'Edit Work').click()
    await expect(field(d, 'Name')).toHaveValue('Work')
    await expect(d.getByText('Automatic blocks', { exact: true })).toHaveCount(0)
    await expect(field(d, 'Automatic blocks')).toHaveCount(0)
    await field(d, 'Name').fill('Courses')
    await button(d, 'Save').click()
    await saved(p)
    await p.reload()
    await expect(button(p, 'Edit Courses')).toBeVisible()
    const list = await p.evaluate(async (storage) => {
      const { load, native } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      return (await load(false)).data.lists.find((list: { id: string }) => list.id === 'work')
    }, '/src/storage.ts')
    expect(list).toMatchObject({ title: 'Courses', role: 'college' })
  })
}

test('children inherit their parent section and changing the list disconnects them', async ({
  page: p,
}) => {
  const side = p.locator('.sidebar')
  await button(side, 'Work').click()
  await button(p, 'Add section').click()
  const d = editor(p)
  await field(d, 'Section name').fill('Drafts')
  await button(d, 'Save').click()
  await saved(p)
  await button(p, 'Create').click()
  await expect(field(d, 'Title')).toBeFocused()
  await field(d, 'Title').fill('Manuscript')
  await button(d, 'Set time').click()
  await choose(field(d, 'List'), { label: 'Drafts' })
  await button(d, 'Details').click()
  await button(d, 'Add subtask').click()
  await field(d, 'Subtask title').fill('References')
  await button(d, 'Create').click()
  await saved(p)
  await button(side, 'Calendar').click()
  await card(p, 'Manuscript').click()
  await button(d, 'References').click()
  await expect(field(d, 'List')).toHaveAttribute('title', 'Work › Drafts')
  await button(d, 'Details').click()
  const parent = field(d, 'Parent task')
  await expect(parent).toHaveText('Manuscript')
  await choose(field(d, 'List'), { label: 'Tasks' })
  await expect(parent).toHaveText('Manuscript')
  await expect(field(d, 'List')).toHaveAttribute('title', 'Work › Tasks')
  await choose(parent, '')
  await expect(parent).toHaveAttribute('value', '')
  await choose(parent, { label: 'Manuscript' })
  await expect(field(d, 'List')).toHaveAttribute('title', 'Work › Drafts')
  await choose(field(d, 'List'), 'study')
  await expect(parent).toHaveCount(0)
  await expect(field(d, 'Section')).toHaveCount(0)
  await button(d, 'Set time').click()
  await field(d, 'Start').fill('14:00')
  await button(d, 'Done').click()
  await expect(field(d, 'Title')).toHaveValue('Manuscript')
  await button(d, 'Save').click()
  await saved(p)
  await p.reload()
  await card(p, 'References').click()
  await expect(field(d, 'List')).toHaveAttribute('value', 'study')
  await button(d, 'Details').click()
  await expect(button(d, 'Open parent task')).toHaveCount(0)
  await button(d, 'Cancel').click()
  await card(p, 'Manuscript').click()
  await button(d, 'Details').click()
  await expect(button(d, 'References')).toHaveCount(0)
})

test('all-day reminders explain midnight and that the app must remain open', async ({ page: p }) => {
  const d = await draft(p, 'Anniversary')
  await button(d, 'All day').click()
  await choose(field(d, 'Reminder'), '60')
  await expect(d).toContainText('No reminders are sent while Mellorin is closed.')
  await expect(d).toContainText('00:00')
  await button(d, 'Create').click()
  await saved(p)
  await p.reload()
  await p.locator('.all-item').filter({ hasText: 'Anniversary' }).click()
  await expect(field(d, 'Reminder')).toHaveAttribute('value', '60')
  await expect(d).toContainText('00:00')
})

test('expanding an overnight event respects the next focus change before paint', async ({ page }) => {
  const d = await draft(page, 'Night train')
  await button(d, 'Event').click()
  // Move straight to the new end-time field as soon as the expanded controls mount.
  await d.evaluate((dialog) => {
    const observer = new MutationObserver(() => {
      if (!dialog.querySelector('#task-end-date')) return
      observer.disconnect()
      dialog.querySelector<HTMLInputElement>('input[aria-label="End"]')!.focus()
    })
    observer.observe(dialog, { childList: true, subtree: true })
  })
  // A 15-minute default must cross midnight to mount the end date.
  await field(d, 'Start').fill('23:50')
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())))
  await expect(field(d, 'End')).toBeFocused()
  await page.keyboard.insertText('02:00')
  await expect(field(d, 'End')).toHaveValue('02:00')
  await expect(field(d, 'End date')).toHaveValue('2030-04-16')
})

test('invalid end dates block saving and the one-day button removes the overnight range', async ({
  page: p,
}) => {
  const d = await draft(p, 'Overnight')
  await button(d, 'Event').click()
  await expect(button(d, 'No date')).toHaveCount(0)
  await field(d, 'Start').fill('23:30')
  await field(d, 'End').fill('02:00')
  const last = field(d, 'End date')
  await expect(last).toHaveValue('2030-04-16')
  await last.fill('2030-04-15')
  await expect(d.getByRole('alert')).toContainText('The end must be later')
  await button(d, 'Create').click()
  await expect(last).toHaveAttribute('aria-invalid', 'true')
  await last.fill('2030-04-17')
  await expect(d.getByRole('alert')).toHaveCount(0)
  await button(d, 'One day').click()
  await expect(last).toHaveCount(0)
  await expect(field(d, 'End')).toHaveValue('23:59')
  await button(d, 'Create').click()
  await saved(p)
  await expect(card(p, 'Overnight')).toHaveCount(1)
  await card(p, 'Overnight').click()
  await expect(button(d, 'Event')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(d, 'Complete')).toHaveCount(0)
})

test('the tag picker and duplicate action keep entries independent and status changes persist', async ({
  page: p,
}) => {
  const d = await draft(p, 'Walk', true)
  await button(d, 'Details').click()
  await field(d, 'Tags').fill('outdoors, Places')
  await field(d, 'Add a checklist item').fill('Pack')
  await button(d, 'Add item').click()
  await field(d, 'Pack').check()
  await button(d, 'Create').click()
  await saved(p)
  await card(p, 'Walk').click()
  await button(d, 'Duplicate').click()
  await expect(field(d, 'Pack')).not.toBeChecked()
  await field(d, 'Title').fill('Run')
  await field(d, 'Start').fill('14:20')
  await button(d, 'Choose tags').click()
  await button(d, '#Places').click()
  await field(d, 'Find or add a tag').fill('Footwear')
  await field(d, 'Find or add a tag').press('Enter')
  await expect(field(d, 'Tags')).toHaveValue('outdoors, Footwear')
  await button(d, 'Create').click()
  await saved(p)
  await card(p, 'Walk').click()
  await expect(field(d, 'Tags')).toHaveValue('outdoors, Places')
  await expect(field(d, 'Pack')).toBeChecked()
  await choose(field(d, 'Status'), 'done')
  await button(d, 'Save').click()
  await saved(p)
  await p.reload()
  await card(p, 'Walk').click()
  await expect(field(d, 'Status')).toHaveAttribute('value', 'done')
  await button(d, 'Reopen').click()
  await saved(p)
  await card(p, 'Run').click()
  await expect(field(d, 'Status')).toHaveAttribute('value', 'open')
  await expect(field(d, 'Tags')).toHaveValue('outdoors, Footwear')
})

test('a stale draft can be saved as a copy without overwriting the other window', async ({
  page: p,
}) => {
  const d = await draft(p, 'Shared entry', true)
  await button(d, 'Create').click()
  await saved(p)
  const other = await linkedCalendar(p)
  await card(p, 'Shared entry').click()
  await field(d, 'Title').fill('My local copy')
  await button(d, 'Details').click()
  await field(d, 'Notes').fill('Local notes')
  await field(d, 'Add a checklist item').fill('Reviewed')
  await button(d, 'Add item').click()
  await field(d, 'Reviewed').check()
  await card(other, 'Shared entry').click()
  await field(editor(other), 'Title').fill('Saved elsewhere')
  await button(editor(other), 'Save').click()
  await saved(other)
  await expect(d.getByRole('alert')).toContainText('changed in another window')
  await expect(button(d, 'Save')).toBeDisabled()
  await expect(button(d, 'Delete')).toBeDisabled()
  await button(d, 'Save as copy').click()
  await expect(field(d, 'Title')).toHaveValue('My local copy')
  await expect(field(d, 'Notes')).toHaveValue('Local notes')
  await expect(field(d, 'Reviewed')).toBeChecked()
  await button(d, 'Create').click()
  await saved(p)
  await expect(card(other, 'My local copy')).toHaveCount(1)
  await expect(card(other, 'Saved elsewhere')).toHaveCount(1)
  await other.close()
  await p.reload()
  await expect(card(p, 'Saved elsewhere')).toHaveCount(1)
  await expect(card(p, 'My local copy')).toHaveCount(1)
})

test('repeat rules need at least one occurrence before the end, including a match on the last day', async ({
  page: p,
}) => {
  const d = await draft(p, 'Fieldwork', true)
  await choose(field(d, 'Repeat'), { label: 'Weekly' })
  await button(d, 'We').click()
  await button(d, 'Mo').click()
  await field(d, 'Repeat until').fill('2030-04-16')
  await button(d, 'Create').click()
  await expect(d.getByRole('alert')).toContainText('No repeat falls within these dates')
  await expect(field(d, 'Title')).toHaveValue('Fieldwork')
  await field(d, 'Repeat until').fill('2030-04-17')
  await button(d, 'Create').click()
  await saved(p)
  await expect(card(p, 'Fieldwork')).toHaveCount(1)
  await card(p, 'Fieldwork').click()
  await expect(field(d, 'Date')).toHaveValue('2030-04-17')
  await button(d, 'Fr').click()
  await button(d, 'We').click()
  await button(d, 'Save').click()
  await expect(d.getByRole('alert')).toContainText('No repeat falls within these dates')
  await field(d, 'Repeat until').fill('2030-04-19')
  await button(d, 'Save').click()
  await button(d, 'Entire series').click()
  await saved(p)
  await p.reload()
  await expect(card(p, 'Fieldwork')).toHaveCount(1)
  await card(p, 'Fieldwork').click()
  await expect(field(d, 'Date')).toHaveValue('2030-04-19')
})

async function importAdditionalDates(p: Page) {
  const source = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'X-WR-CALNAME:Field work',
    'BEGIN:VEVENT',
    'UID:MONTHLY',
    'DTSTART:20300415T090000',
    'DTEND:20300415T101500',
    'SUMMARY:Sparse days',
    'RRULE:FREQ=MONTHLY;BYMONTHDAY=31;UNTIL=20300430',
    'RDATE:20300419T090000',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:DAILY',
    'DTSTART:20300415T103000',
    'DTEND:20300415T105000',
    'SUMMARY:Extra meetings',
    'RRULE:FREQ=DAILY;UNTIL=20300416',
    'RDATE:20300418T103000',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
  await button(p, 'Connect a source').click()
  const d = editor(p)
  await d
    .locator('input[type=file]')
    .setInputFiles({ name: 'training.ics', mimeType: 'text/calendar', buffer: Buffer.from(source) })
  await button(d, 'Import 2').click()
  await saved(p)
  return d
}

test('additional imported dates remain editable after the cutoff or outside a sparse monthly rule', async ({
  page: p,
}) => {
  const d = await importAdditionalDates(p)
  for (const [name, date] of [
    ['Extra meetings', '2030-04-18'],
    ['Sparse days', '2030-04-19'],
  ]) {
    await card(p, name).last().click()
    await expect(field(d, 'Date')).toHaveValue(date)
    await field(d, 'Title').fill('Updated ' + name)
    await button(d, 'Save').click()
    await button(d, 'Only this occurrence').click()
    await saved(p)
  }
  await p.reload()
  await expect(card(p, 'Updated Extra meetings')).toHaveCount(1)
  await expect(card(p, 'Updated Sparse days')).toHaveCount(1)
})

test('a new copy cannot use an imported BYMONTHDAY rule that never occurs in the requested month', async ({
  page: p,
}) => {
  const d = await importAdditionalDates(p)
  const other = await linkedCalendar(p)
  await card(p, 'Sparse days').click()
  await field(d, 'Title').fill('My local item')
  await card(other, 'Sparse days').click()
  await field(editor(other), 'Title').fill('Updated elsewhere')
  await button(editor(other), 'Save').click()
  await button(editor(other), 'Only this occurrence').click()
  await button(d, 'Save as copy').click()
  await button(d, 'Create').click()
  await expect(d.getByRole('alert')).toContainText('No repeat falls within these dates')
  await expect(field(d, 'Title')).toHaveValue('My local item')
  await choose(field(d, 'Repeat'), { label: 'Does not repeat' })
  await button(d, 'Create').click()
  await saved(p)
  await expect(card(other, 'My local item')).toHaveCount(1)
  await expect(card(other, 'Updated elsewhere')).toHaveCount(1)
  await other.close()
})

test('a skipped date cannot become the sole occurrence when changing a repeat rule', async ({
  page: p,
}) => {
  const d = await draft(p, 'Fieldwork', true)
  await choose(field(d, 'Repeat'), { label: 'Daily' })
  await field(d, 'Repeat until').fill('2030-04-17')
  await button(d, 'Create').click()
  await saved(p)
  await expect(card(p, 'Fieldwork')).toHaveCount(3)
  await card(p, 'Fieldwork').last().click()
  await button(d, 'Delete').click()
  await button(d, 'Delete entry').click()
  await button(d, 'Only this occurrence').click()
  await saved(p)
  await expect(card(p, 'Fieldwork')).toHaveCount(2)
  await card(p, 'Fieldwork').first().click()
  await choose(field(d, 'Repeat'), { label: 'Weekly' })
  await button(d, 'We').click()
  await button(d, 'Mo').click()
  await field(d, 'Repeat until').fill('2030-04-17')
  await button(d, 'Save').click()
  await expect(d.getByRole('alert')).toContainText('No repeat falls within these dates')
  await field(d, 'Repeat until').fill('2030-04-24')
  await button(d, 'Save').click()
  await button(d, 'Entire series').click()
  await saved(p)
  await button(p, 'All tasks').click()
  await button(p, 'Fieldwork').click()
  await expect(field(d, 'Date')).toHaveValue('2030-04-24')
})
test('same title in two lists stays independent through checklist edits, completion and restart', async ({
  page: p,
}) => {
  const side = p.locator('.sidebar')
  const title = 'Read the brief'
  for (const [list, item] of [
    ['work', 'Read the numbers'],
    ['study', 'Read the footnotes'],
  ]) {
    const d = await draft(p, title)
    await choose(field(d, 'List'), list)
    await button(d, 'Details').click()
    await field(d, 'Add a checklist item').fill(item)
    await field(d, 'Add a checklist item').press('Enter')
    await button(d, 'Create').click()
    await saved(p)
  }
  await p.reload()
  await button(side, 'Work').click()
  const row = () => button(p.locator('.list-scroll'), title)
  await row().press('Enter')
  const d = editor(p)
  await expect(field(d, 'Checklist item')).toHaveValue('Read the numbers')
  await d.getByRole('checkbox', { name: 'Read the numbers' }).check()
  await button(d, 'Save').click()
  await saved(p)
  await button(p, 'Complete ' + title).click()
  await saved(p)
  await p.reload()
  await button(side, 'Completed').click()
  await row().press('Enter')
  await expect(field(d, 'List')).toHaveAttribute('value', 'work')
  await expect(d.getByRole('checkbox', { name: 'Read the numbers' })).toBeChecked()
  await p.keyboard.press('Escape')
  await button(side, 'Study').click()
  await expect(button(p, 'Complete ' + title)).toBeVisible()
  await row().press('Enter')
  await expect(d.getByRole('checkbox', { name: 'Read the footnotes' })).not.toBeChecked()
  await expect(button(d, 'No date')).toHaveAttribute('aria-pressed', 'true')
})
