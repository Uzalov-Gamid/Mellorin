import { openSources } from './choose'
import { test, expect, type Page, type Locator } from '@playwright/test'
import { TIME_BLOCKS_ENABLED } from '../src/features'
import { readFile } from 'node:fs/promises'
import type { Task, Block, Snapshot } from '../src/model'

const empty = (): Snapshot => ({
  tasks: [],
  trash: [],
  journal: [],
  sessions: [],
  templates: [],
  countdowns: [],
  markers: [],
  blocks: [],
  sources: [],
  lists: [
    { id: 'work', title: 'Work', mark: 'solid', role: 'regular' },
    { id: 'study', title: 'School', mark: 'dotted', role: 'regular' },
  ],
  settings: [
    {
      id: 'ui',
      language: 'en',
      mode: 'week',
      count: 3,
      zoom: 64,
      layer: 0,
      names: ['One', 'Two', 'Three'],
      onscreen: true,
      showDone: true,
      sidebar: true,
      drawer: false,
    },
  ],
})

const day = '2030-04-15'
const [today, tomorrow] = [day, '2030-04-16']
const button = (p: Page | Locator, name: string) => p.getByRole('button', { name, exact: true })
const frame = (title: string, start: number, end: number): Block => ({
  title,
  id: title,
  list: 'work',
  date: day,
  start,
  end,
  layer: 1,
  members: null,
})
const task = (title: string, start: number, duration: number, list = 'work'): Task => ({
  id: title,
  title,
  list,
  notes: '',
  start,
  date: day,
  duration,
  kind: 'task',
  layer: 1,
  done: false,
  priority: 0,
  tags: [],
  checks: [],
  reminder: false,
  rule: '',
  skip: {},
  created: 0,
})
const col = (p: Page, date = day) => p.locator('.day-cell[data-day="' + date + '"]')
const frameTitle = (c: Locator, title: string) => c.locator('.block-name').filter({ hasText: title })
const card = (c: Locator, title: string) => c.locator('.event-body').filter({ hasText: title })

async function restore(p: Page, data: Snapshot) {
  await p.clock.setFixedTime(new Date(day + 'T10:27:00+03:00'))
  await p.goto('/')
  const d = p.getByRole('dialog')
  await openSources(p)
  await d.locator('input[type=file]').setInputFiles({
    name: 'Example.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 2, data })),
  })
  await expect(d).toContainText('Restore backup')
  if (TIME_BLOCKS_ENABLED) await expect(d).toContainText('Blocks ' + data.blocks.length)
  else await expect(d).not.toContainText('Blocks')
  await button(d, 'Replace and restore').click()
  await expect(d).toHaveCount(0)
  await saved(p)
}
async function saved(p: Page) {
  await expect(p.locator('.sr[aria-live]')).toBeEmpty()
  await expect(p.getByRole('alert')).toHaveCount(0)
}
async function shift(p: Page, lane: Locator, title: string, minutes: number, days = 0) {
  const block = frameTitle(lane, title)
  await block.scrollIntoViewIfNeeded()
  const b = (await block.boundingBox())!,
    r = (await lane.boundingBox())!
  const x = b.x + b.width / 2,
    y = b.y + b.height / 2
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x + r.width * days, y + (r.height * minutes) / 1440, { steps: 10 })
  await expect(p.locator('.ghost').first()).toBeVisible()
  await p.mouse.up()
  await expect(p.locator('.ghost')).toHaveCount(0)
  await saved(p)
}

if (TIME_BLOCKS_ENABLED) {
  test('nested manual frames move together without shifting parallel tasks, persist and retain automatic membership', async ({
    page: p,
  }) => {
    const data = empty()
    data.blocks = [frame('Work', 540, 720), frame('Research', 600, 675)]
    data.tasks = [task('Plan', 555, 30), task('Notes', 615, 30), task('Independent', 615, 30, 'study')]
    await restore(p, data)
    const source = col(p, today),
      target = col(p, tomorrow)
    await expect(frameTitle(source, 'Research')).toHaveCount(1)
    await shift(p, source, 'Work', 60, 1)
    await expect(frameTitle(target, 'Work')).toHaveCount(1)
    await expect(frameTitle(target, 'Research')).toHaveAttribute('aria-description', /11:00.+12:15/)
    await expect(card(target, 'Plan')).toHaveAccessibleName('Plan · 10:15–10:45')
    await expect(card(target, 'Notes')).toHaveAccessibleName('Notes · 11:15–11:45')
    await expect(card(source, 'Independent')).toHaveAccessibleName('Independent · 10:15–10:45')
    await button(p.locator('.toolbar'), 'Undo').click()
    await expect(frameTitle(source, 'Research')).toHaveAttribute('aria-description', /10:00.+11:15/)
    await button(p.locator('.toolbar'), 'Redo').click()
    await saved(p)
    await p.reload()
    await expect(frameTitle(target, 'Research')).toHaveAttribute('aria-description', /11:00.+12:15/)
    await frameTitle(target, 'Work').click()
    const dialog = p.getByRole('dialog')
    await expect(dialog.getByLabel('Automatically include tasks within these hours')).toBeChecked()
    await expect(dialog.locator('.editor-members')).toContainText('Notes')
    await expect(dialog.locator('.editor-members')).toContainText('Plan')
  })

  test('dragging a workout leaves a nested lesson, separate dinner and another list on their own schedules', async ({
    page: p,
  }) => {
    const data = empty()
    for (const role of ['english', 'sport', 'routine'] as const)
      data.lists.push({ id: role, role, title: role, mark: 'double' })
    data.blocks = [frame('Reminder', 650, 678)]
    data.tasks = [
      task('Get ready to leave', 525, 15, 'routine'),
      task('Driveway', 540, 30, 'routine'),
      task('Gym', 570, 120, 'sport'),
      task('Commute', 690, 30, 'routine'),
      task('Take a shower', 720, 15, 'routine'),
      task('Dinner', 735, 15, 'routine'),
      task('Study', 600, 30, 'english'),
      task('Call', 660, 15),
    ]
    await restore(p, data)
    const source = col(p, today),
      target = col(p, tomorrow)
    await shift(p, source, 'Gym', 30, 1)
    await expect(card(source, 'Study')).toHaveAccessibleName('Study · 10:00–10:30')
    await expect(card(source, 'Dinner')).toHaveAccessibleName('Dinner · 12:15–12:30')
    await expect(card(source, 'Call')).toHaveAccessibleName('Call · 11:00–11:15')
    await expect(frameTitle(target, 'Gym')).toHaveAttribute('aria-description', /09:15.+12:45/)
    await expect(card(target, 'Gym')).toHaveAccessibleName('Gym · 10:00–12:00')
    await p.reload()
    await expect(card(target, 'Take a shower')).toHaveAccessibleName('Take a shower · 12:30–12:45')
    await expect(frameTitle(source, 'Reminder')).toHaveCount(1)
  })

  test('nested captions and short adjacent cards remain individually clickable at a dense zoom', async ({
    page: p,
  }) => {
    const data = empty()
    data.settings[0].zoom = 36
    data.blocks = [frame('Work', 600, 720), frame('Research', 600, 630)]
    data.tasks = [
      task('Plan', 600, 5),
      task('Notes', 605, 5),
      task('Revise', 610, 5),
      task('Independent', 610, 30, 'study'),
    ]
    await restore(p, data)
    const lane = col(p)
    const captions = lane.locator('.block-name')
    await expect(captions).toHaveCount(2)
    const cards = lane.locator('.event-body')
    await expect(cards).toHaveCount(4)
    const hit = async (locator: Locator) =>
      locator.evaluateAll((elements) =>
        elements.map((el) => {
          const r = el.getBoundingClientRect()
          const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
          return [
            el.getAttribute('aria-description') ?? el.getAttribute('aria-label'),
            !!at && el.contains(at),
          ]
        }),
      )
    for (const elements of [captions, cards]) {
      const targets = await hit(elements)
      expect(targets.filter(([, ok]) => !ok)).toEqual([])
    }
    const clickable = frameTitle(lane, 'Research')
    await clickable.click()
    const d = p.getByRole('dialog')
    await expect(d.getByLabel('Block name')).toHaveValue('Research')
  })

  test('the full-width background remains draggable beneath an unrelated list', async ({ page: p }) => {
    const data = empty()
    data.blocks = [frame('Work', 570, 720)]
    data.tasks = [task('Plan', 585, 15), task('Independent', 610, 40, 'study')]
    await restore(p, data)
    const lane = col(p)
    const band = lane.locator('.band').first()
    await band.scrollIntoViewIfNeeded()
    const b = (await band.boundingBox())!
    const r = (await lane.boundingBox())!
    expect(b.width).toBeGreaterThan(r.width - 8)
    const x = b.x + b.width * 0.8
    const y = r.y + (r.height * 675) / 1440
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(x, y + r.height / 24, { steps: 10 })
    await expect(p.locator('.ghost').first()).toBeVisible()
    await p.mouse.up()
    await saved(p)
    await expect(frameTitle(lane, 'Work')).toHaveAttribute('aria-description', /10:30.+13:00/)
    await expect(card(lane, 'Plan')).toHaveAccessibleName('Plan · 10:45–11:00')
    await expect(card(lane, 'Independent')).toHaveAccessibleName('Independent · 10:10–10:50')
  })
} else {
  test('old manual frames stay in a full backup while their tasks move independently across days and layers', async ({
    page: p,
  }) => {
    const data = empty()
    data.blocks = [
      frame('Research', 540, 720),
      {
        ...frame('Meeting room', 600, 675),
        members: ['Notes'],
        layer: 2,
        mark: 'double',
        color: '#7057EB',
      },
    ]
    data.tasks = [
      task('Plan', 555, 30),
      { ...task('Notes', 615, 30), layer: 2 },
      task('Independent', 615, 30, 'study'),
    ]
    await restore(p, data)
    const source = col(p),
      target = col(p, tomorrow)
    const frames = p.locator('.block, .band, .block-name')
    await expect(source.locator('.event-body')).toHaveCount(3)
    await expect(frames).toHaveCount(0)
    await button(p, 'Calendar layers').click()
    await button(p.locator('.layer-picker'), 'Two').click()
    await expect(source.locator('.event.faded')).toHaveCount(2)
    await expect(frames).toHaveCount(0)
    const moving = card(source, 'Notes')
    const box = (await moving.boundingBox())!
    const dest = (await target.boundingBox())!
    const y = box.y + box.height / 2
    await p.mouse.move(box.x + box.width / 2, y)
    await p.mouse.down()
    await p.mouse.move(dest.x + dest.width / 2, y + dest.height / 24, { steps: 10 })
    await p.mouse.up()
    await expect(card(target, 'Notes')).toHaveAccessibleName('Notes · 11:15–11:45')
    await button(p.locator('.toolbar'), 'Undo').click()
    await expect(card(source, 'Notes')).toHaveAccessibleName('Notes · 10:15–10:45')
    await button(p.locator('.toolbar'), 'Redo').click()
    await saved(p)
    await p.reload()
    await expect(card(target, 'Notes')).toHaveAccessibleName('Notes · 11:15–11:45')
    await expect(frames).toHaveCount(0)

    await openSources(p)
    const file = p.waitForEvent('download')
    await button(p.getByRole('dialog'), 'Full backup (.json)').click()
    const { data: exported } = JSON.parse(await readFile(await (await file).path(), 'utf8')) as {
      data: Snapshot
    }
    expect(exported.blocks).toEqual(data.blocks)
    expect(exported.tasks).toMatchObject([
      data.tasks[0],
      { ...data.tasks[1], date: tomorrow, start: 675 },
      data.tasks[2],
    ])
  })

  test('college breaks and manual frame time remain available on the grid and in both planners', async ({
    page: p,
  }) => {
    const data = empty()
    data.lists[1].role = 'college'
    data.settings[0].minGap = 15
    data.blocks = [{ ...frame('Reserved', 600, 900), members: [], layer: 3 }]
    data.tasks = [
      task('Lecture', 600, 60, 'study'),
      task('Lab', 750, 60, 'study'),
      { ...task('Read notes', 0, 30), date: null, start: null },
    ]
    await restore(p, data)
    const gap = button(col(p), 'Free time 11:00–12:30')
    await expect(gap).toBeVisible()
    await expect(p.locator('.block, .band')).toHaveCount(0)
    await button(p, 'Planner').click()
    const panel = p.getByRole('complementary', { name: 'Planner', exact: true })
    await expect(button(panel, 'Open task Read notes')).toContainText('11:05–11:35')
    await p.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await gap.click()
    await expect(p.getByLabel('Free time', { exact: true })).toHaveText('11:00–12:30')
    await p.locator('.desk-candidates button').filter({ hasText: 'Read notes' }).click()
    const preview = p.getByRole('list', { name: 'Schedule preview' })
    await expect(preview.getByRole('listitem').filter({ hasText: 'Read notes' })).toContainText(
      '11:00–11:30',
    )
    await button(p, 'Schedule here').click()
    await saved(p)
    await button(p, 'Back to calendar').click()
    await expect(card(col(p), 'Read notes')).toHaveAccessibleName('Read notes · 11:00–11:30')
    await expect(p.locator('.block, .band')).toHaveCount(0)
  })

  test('adjacent lessons and workout travel stay separate and an uncovered interval creates a task', async ({
    page: p,
  }) => {
    const data = empty()
    for (const role of ['english', 'sport', 'routine'] as const)
      data.lists.push({ id: role, role, title: role, mark: 'double' })
    data.blocks = [frame('Work', 570, 840)]
    data.tasks = [
      task('Driveway', 540, 30, 'routine'),
      task('Gym', 570, 60, 'sport'),
      task('Commute', 630, 30, 'routine'),
      task('Lesson A', 660, 30, 'english'),
      task('Lesson B', 690, 30, 'english'),
    ]
    await restore(p, data)
    const lane = col(p)
    await expect(lane.locator('.event-body')).toHaveCount(5)
    await expect(lane.locator('.block, .band')).toHaveCount(0)
    await button(lane, 'Complete Lesson A').click()
    await expect(button(lane, 'Complete Lesson A')).toHaveAttribute('aria-pressed', 'true')
    await expect(button(lane, 'Complete Lesson B')).toHaveAttribute('aria-pressed', 'false')
    const box = (await lane.boundingBox())!
    await p.mouse.click(box.x + box.width / 2, box.y + (box.height * 750) / 1440)
    const d = p.getByRole('dialog')
    await expect(d.getByLabel('Start', { exact: true })).toHaveValue('12:30')
    await d.getByLabel('Title', { exact: true }).fill('Lunch')
    await button(d, 'Create').click()
    await saved(p)
    await p.reload()
    await expect(card(lane, 'Lunch')).toBeVisible()
    await expect(card(lane, 'Gym')).toHaveAccessibleName('Gym · 09:30–10:30')
    await expect(card(lane, 'Lesson B')).toHaveAccessibleName('Lesson B · 11:30–12:00')
    await expect(lane.locator('.block, .band')).toHaveCount(0)
  })

  test('a backup containing only an old frame still offers the first task on restart', async ({
    page: p,
  }) => {
    const data = empty()
    data.blocks = [frame('Morning', 540, 720)]
    await restore(p, data)
    await p.reload()
    await expect(p.locator('.welcome')).toBeVisible()
    await expect(p.locator('.block, .band')).toHaveCount(0)
    await button(p, 'Create task').press('Enter')
    const d = p.getByRole('dialog')
    await expect(button(d, 'No date')).toHaveAttribute('aria-pressed', 'true')
    await d.getByLabel('Title', { exact: true }).fill('First entry')
    await button(d, 'Create').click()
    await saved(p)
    await expect(p.locator('.welcome')).toHaveCount(0)
    await expect(p.locator('.drawer .row-body').filter({ hasText: 'First entry' })).toBeVisible()
  })
}
