import { openSources } from './choose'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { Snapshot } from '../src/model'

const button = (s: Page | Locator, name: string) => s.getByRole('button', { name, exact: true })
async function records(p: Page, count: number, scheduled = 0, review = 0) {
  await p.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await p.goto('/')
  const d = p.getByRole('dialog')
  await openSources(p)
  const file = p.waitForEvent('download')
  await button(d, 'Full backup (.json)').click()
  const snapshot = JSON.parse(await readFile(await (await file).path(), 'utf8')) as {
    version: number
    data: Snapshot
  }
  const { data } = snapshot
  Object.assign(data.settings[0], { area: 'lists', selectedList: 'work' })
  if (review)
    data.lists.find((l) => l.id === 'work')!.sections = [
      { id: 'tasks', title: 'Tasks' },
      { id: 'review', title: 'Review' },
    ]
  data.tasks = Array.from({ length: count }, (_, i) => ({
    id: 'entry-' + (i + 1),
    title: 'Record ' + (i + 1),
    list: 'work',
    notes: '',
    section: i >= count - review ? 'review' : undefined,
    date: i < scheduled ? '2030-04-' + (15 + (i % 10)) : null,
    start: i < scheduled ? Math.floor(i / 10) * 30 : null,
    duration: 30,
    kind: 'task',
    layer: 1,
    done: false,
    priority: 0,
    tags: [],
    checks: [],
    reminder: false,
    rule: '',
    skip: {},
    created: 10000 + i,
  }))
  await d.locator('input[type=file]').setInputFiles({
    name: 'Volume.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(snapshot)),
  })
  await button(d, 'Replace and restore').click()
  await expect(d).toHaveCount(0, { timeout: 15000 })
  await expect(p.locator('.sr[aria-live]')).toBeEmpty({ timeout: 20000 })
  await expect(p.getByRole('alert')).toHaveCount(0)
  await expect(p.locator('.list-workspace h1')).toHaveText('Work')
}
test('large lists page rendered rows and keep full search, counts and selection', async ({
  page: p,
}) => {
  test.setTimeout(60_000)
  await records(p, 50001, 221, 240)
  const cards = p.locator('.list-card')
  await expect(cards).toHaveCount(200)
  await expect(p.locator('.column-heading small').first()).toHaveText('49761')
  await button(p, 'Show more').click()
  await expect(cards).toHaveCount(400)
  await button(p, 'Select').click()
  await button(p, 'Select all').click()
  await expect(p.locator('.selection-strip span')).toHaveText('50001 / 50001')
  await expect(cards).toHaveCount(400)
  await button(p, 'Done').click()
  await p.getByLabel('Filter tasks').fill('Record 50001')
  await expect(cards).toHaveCount(1)
  await expect(cards).toContainText('Record 50001')
  await button(p, 'Clear filter').click()
  await button(p, 'Board').click()
  const left = p.getByRole('region', { name: 'Tasks', exact: true })
  const right = p.getByRole('region', { name: 'Review', exact: true })
  await expect(left.locator('.list-card')).toHaveCount(200)
  await expect(right.locator('.list-card')).toHaveCount(200)
  await expect(right.locator('.column-heading small')).toHaveText('240')
  await button(right, 'Show more').click()
  await expect(right.locator('.list-card')).toHaveCount(240)
  await expect(left.locator('.list-card')).toHaveCount(200)
  await button(p, 'Timeline').click()
  const timed = p.locator('.time-scroll')
  const undated = p.locator('.time-unscheduled')
  await expect(timed.locator('.time-row')).toHaveCount(200)
  await expect(undated.locator('.side-btn')).toHaveCount(200)
  await button(timed, 'Show more').click()
  await expect(timed.locator('.time-row')).toHaveCount(221)
  await button(undated, 'Show more').click()
  await expect(undated.locator('.side-btn')).toHaveCount(400)
  await expect(p.getByRole('alert')).toHaveCount(0)
})
test('dropping after the last rendered card preserves the hidden tail', async ({ page: p }) => {
  await records(p, 204)
  const cards = p.locator('.list-card')
  const to = cards.nth(199)
  await to.scrollIntoViewIfNeeded()
  await cards.nth(198).dragTo(to, { targetPosition: { x: 60, y: (await to.boundingBox())!.height - 4 } })
  await expect(cards.nth(198)).toHaveAttribute('data-id', 'entry-200')
  await expect(cards.nth(199)).toHaveAttribute('data-id', 'entry-199')
  await button(p, 'Show more').click()
  await expect(cards).toHaveCount(204)
  await expect(cards.nth(200)).toHaveAttribute('data-id', 'entry-201')
  await expect(button(p, 'Show more')).toHaveCount(0)
})
