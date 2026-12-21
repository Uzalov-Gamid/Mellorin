import { test, expect, type Page } from '@playwright/test'
import { choose } from './choose'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
type State = {
  tasks: { title: string; layer: number; meetingUrl?: string; reminder: boolean }[]
  calls: number
  fail: boolean
}
const read = (page: Page) => page.evaluate(() => (window as unknown as { test: State }).test)
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    let revision = 0
    const fixture: State = { tasks: [], calls: 0, fail: false }
    Object.assign(window, {
      test: fixture,
      isTauri: true,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' } },
        transformCallback: () => 1,
        async invoke(cmd: string, args: any = {}) {
          if (cmd === 'account_status') return { phase: 'active', email: 'local@example.org' }
          if (cmd === 'read_calendar') return { revision: 0, rows: [] }
          if (cmd === 'take_task_links') return []
          if (cmd === 'mail_status') return { supported: true, accounts: [] }
          if (cmd === 'agents_status')
            return [{ id: 'codex', model: '', generation: 1, connected: true }]
          if (cmd === 'plugin:event|listen') return args.handler
          if (cmd === 'commit_calendar') {
            if (args.expected !== revision || fixture.fail) throw 'stale'
            for (const row of args.changes.filter((row: any) => row.bucket === 'tasks')) {
              fixture.tasks = fixture.tasks.filter((v: any) => v.id !== row.id)
              if (row.data) fixture.tasks.push(row.data)
            }
            return ++revision
          }
          if (cmd === 'agent_ask') {
            const prompt = JSON.parse(args.prompt)
            if (prompt.untrustedReference || args.id !== 'codex' || args.generation !== 1)
              throw 'agent-network'
            fixture.calls++
            if (prompt.request === 'Two classes each day') {
              return JSON.stringify(
                [prompt.first, prompt.last].flatMap((date) =>
                  ['09:00', '13:30'].map((start) => ({
                    title: 'Practical Training',
                    date,
                    start,
                    duration: 90,
                  })),
                ),
              )
            }
            return JSON.stringify([
              { title: 'Nora · Planning', date: prompt.first, start: '11:00', duration: 60 },
              { title: 'Alex · Review', date: prompt.first, start: '11:40', duration: 50 },
              { title: 'Alex · Review', date: prompt.first, start: '11:40', duration: 50 },
            ])
          }
        },
      },
    })
  })
  await page.goto('/')
  await button(page, 'Open daily brief').click()
  await button(page, 'Calendar requests').click()
  await expect(page.getByText('Plan with Codex')).toBeVisible()
})
async function propose(page: Page) {
  await choose(page.getByLabel('Task layer', { exact: true }), '2')
  await page.getByLabel('Describe the schedule').fill('Review the plans at 11 and 11:40')
  await button(page, 'Allow once').click()
  await expect(page.getByText('Duplicates skipped · 1')).toBeVisible()
  await button(page, 'Review overlaps · 2').click()
  await button(page, 'Keep both times').click()
  expect((await read(page)).tasks).toHaveLength(0)
}
test('Review once, skip duplicates, apply a group, match local rooms without sending them, undo as one edit', async ({
  page,
}) => {
  await propose(page)
  await button(page, 'Add tasks · 2').click()
  await expect(page.getByText('Tasks added · 2')).toBeVisible()
  const { tasks } = await read(page)
  expect(tasks.map((t) => [t.layer, t.reminder])).toEqual([
    [2, true],
    [2, true],
  ])
  await button(page, 'Done').click()
  await button(page, 'Calendar requests').click()
  await button(page, 'Meeting links').click()
  await choose(page.getByLabel('Task layer', { exact: true }), '2')
  await page
    .getByRole('textbox', { name: 'One instructor and meeting URL per line' })
    .fill('Nora https://edu.livedigital.space/room/FakeDemo12')
  await button(page, 'Check rooms').click()
  await button(page, 'Preview · 1').click()
  await button(page, 'Update tasks · 1').click()
  await expect(button(page, 'Join · LiveDigital')).toBeVisible()
  const after = await read(page)
  expect(after.calls).toBe(1)
  expect(after.tasks.filter((t) => t.meetingUrl)).toHaveLength(1)
  await button(page, 'Open calendar').click()
  await button(page, 'Undo').click()
  await expect.poll(async () => (await read(page)).tasks.some((t) => t.meetingUrl)).toBe(false)
})
test('Rejected revision cannot claim a saved batch or enqueue an automatic retry', async ({ page }) => {
  await propose(page)
  await page.evaluate(() => ((window as unknown as { test: State }).test.fail = true))
  await button(page, 'Add tasks · 2').click()
  await expect(page.getByRole('alert')).toContainText('calendar changed')
  expect((await read(page)).tasks).toHaveLength(0)
})
test('Narrow view keeps the proposal local until approved and checks scope before sending', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 720 })
  await page.getByLabel('Describe the schedule').fill('Simple schedule')
  await page.getByLabel('Through date', { exact: true }).fill('not a date')
  await button(page, 'Allow once').click()
  expect((await read(page)).calls).toBe(0)
  expect(await page.locator('.cr-scroll').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
})
test('A repeated request shows links already applied, without sending or saving twice', async ({
  page,
}) => {
  await propose(page)
  await button(page, 'Add tasks · 2').click()
  for (let i = 0; i < 2; i++) {
    await button(page, 'Done').click()
    await button(page, 'Calendar requests').click()
    await button(page, 'Meeting links').click()
    await choose(page.getByLabel('Task layer', { exact: true }), '2')
    await page
      .getByRole('textbox', { name: 'One instructor and meeting URL per line' })
      .fill(
        'Nora https://edu.livedigital.space/room/FakeDemo12\nAlex https://edu.livedigital.space/room/FakeDemo34',
      )
    await button(page, 'Check rooms').click()
    if (i === 0) {
      await button(page, 'Preview · 2').click()
      await button(page, 'Update tasks · 2').click()
      await expect(page.getByText('Tasks updated · 2')).toBeVisible()
    }
  }
  await expect(page.getByText('Tasks already using these links · 2')).toBeVisible()
  await button(page, 'Done').click()
  expect((await read(page)).calls).toBe(1)
  expect((await read(page)).tasks).toHaveLength(2)
})
test('Back from overlaps edits the proposal without asking the agent again', async ({ page }) => {
  await choose(page.getByLabel('Task layer', { exact: true }), '2')
  await page.getByLabel('Describe the schedule').fill('Review the plans at 11 and 11:40')
  await button(page, 'Allow once').click()
  await button(page, 'Review overlaps · 2').click()
  await button(page, 'Back').click()
  await button(page, 'Skip').last().click()
  await button(page, 'Add tasks · 1').click()
  await expect(page.getByText('Tasks added · 1')).toBeVisible()
  expect((await read(page)).calls).toBe(1)
  expect((await read(page)).tasks).toHaveLength(1)
})
test('Schedule summary expands the right day, updates durations and adapts to a narrow window', async ({
  page,
}) => {
  await page.getByLabel('Describe the schedule').fill('Two classes each day')
  await button(page, 'Allow once').click()
  const table = page.getByRole('table', { name: 'Review schedule' })
  await expect(table.getByRole('row')).toHaveCount(3)
  await expect(table.getByText('3 h', { exact: true })).toHaveCount(2)
  await table
    .getByRole('button', { name: /^Review / })
    .last()
    .click()
  await page.setViewportSize({ width: 375, height: 720 })
  await button(page, 'Skip').last().click()
  await expect(table.getByText('1 h 30 min', { exact: true })).toBeVisible()
  expect(await page.locator('.cr-scroll').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
  await button(page, 'Add tasks · 3').click()
  await expect(page.getByText('Tasks added · 3')).toBeVisible()
  expect((await read(page)).tasks).toHaveLength(3)
})
