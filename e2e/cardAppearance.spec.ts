import { expect, test, type Page } from '@playwright/test'
import { choose } from './choose'
async function openCards(page: Page) {
  await page.keyboard.press('Control+Comma')
  const d = page.getByRole('dialog')
  await d.getByRole('button', { name: 'Tasks', exact: true }).click()
  await d.getByRole('button', { name: 'Card appearance', exact: true }).click()
  return d
}
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await page.locator('.welcome').waitFor()
})
for (const theme of ['dark', 'light']) {
  test('meeting and task share styling, per-view changes persist in ' + theme, async ({ page }) => {
    await page.evaluate(
      async ({ dir, theme }) => {
        const { native, load, save } = await import(dir + 'storage.ts')
        if (native) throw new Error('Browser fixtures only')
        const { newTask } = await import(dir + 'model.ts')
        const store = await load(false)
        const date = '2030-04-15'
        await save(store, {
          ...store.data,
          settings: [{ ...store.data.settings[0], theme, mode: 'day', zoom: 96, softCards: false }],
          tasks: [
            { ...newTask('work', date, 510, 'Work session'), duration: 60, rule: 'FREQ=DAILY;COUNT=2' },
            {
              ...newTask('work', date, 630, 'Team call'),
              duration: 75,
              notes: 'https://meet.google.com/abc-defg-hij',
            },
          ],
        })
      },
      { dir: '/src/', theme },
    )
    await page.reload()
    await page.mouse.move(1, 1)
    const meeting = page.locator('.event[data-meeting]')
    const task = page.locator('.event').filter({ hasText: 'Work session' })
    await expect(meeting.locator('.meeting-icon')).toBeVisible()
    await expect(meeting.locator('.meeting-join')).toBeVisible()
    await expect(meeting).toHaveCSS('background-color', 'rgb(237, 141, 175)')
    await expect(task).toHaveCSS('background-color', 'rgb(237, 141, 175)')
    await expect(task).toHaveCSS('background-image', 'none')
    const d = await openCards(page)
    const field = (name: string) => d.getByLabel(name, { exact: true })
    await expect(field('Suggested')).toHaveAttribute('value', 'dotted')
    await expect(d.locator('.appearance-suggestion')).toHaveCSS('background-image', /^radial-gradient/)
    await d.getByRole('switch', { name: 'List color stripe' }).click()
    await choose(field('Completion circle'), 'hidden')
    await choose(field('Time and duration'), 'duration')
    await choose(field('Title weight'), 'bold')
    await choose(field('Typeface'), 'mono')
    await choose(field('Title size'), '14')
    await field('Fill opacity').press('Home')
    await field('Fill opacity').press('ArrowRight')
    await expect(field('Fill opacity')).toHaveValue('1')
    await d.getByRole('button', { name: /Apply these settings/ }).click()
    await d.getByRole('checkbox', { name: 'Month' }).check()
    await d.getByRole('button', { name: 'Apply', exact: true }).click()
    await choose(field('Customize'), 'arrange')
    await expect(field('Completion circle')).toHaveAttribute('value', 'hover')
    await choose(field('Customize'), 'month')
    await expect(field('Completion circle')).toHaveAttribute('value', 'hidden')
    await d.getByRole('button', { name: 'Restore defaults' }).click()
    await expect(field('Completion circle')).toHaveAttribute('value', 'fit')
    await d.getByRole('button', { name: 'Done' }).click()
    await expect(page.locator('.sr[aria-live]')).toBeEmpty()
    await page.reload()
    await expect(meeting.locator('.tick')).toHaveCount(0)
    await expect(meeting.locator('.meeting-join')).toBeVisible()
    await expect(meeting.locator('.event-time')).toHaveText('1 h 15 min')
    await expect(task.locator('.event-title')).toHaveCSS('font-weight', '700')
    await expect(task.locator('.event-title')).toHaveCSS('font-size', '14px')
    await expect(task.locator('.event-title')).toHaveCSS('font-family', /monospace/)
    expect(await task.evaluate((el) => getComputedStyle(el, '::before').width)).toBe('3px')
    await expect(task).toHaveCSS('color', theme === 'dark' ? 'rgb(255, 255, 255)' : 'rgb(23, 24, 29)')
    await page.keyboard.press('4')
    await expect(page.locator('.month')).toHaveAttribute('data-card-check', 'fit')
  })
}
test('real planner proposals alone use dots and reflect changes to the suggested pattern', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Try an example week' }).click()
  await page.getByRole('button', { name: 'Planner', exact: true }).click()
  const proposal = page.locator('.event.proposal').first()
  await expect(proposal).toHaveCSS('background-image', /^radial-gradient/)
  await proposal.hover()
  await expect(proposal).not.toHaveAttribute('data-preview')
  await expect(proposal.locator('[title]')).toHaveCount(0)
  await expect(page.locator('.event:not(.proposal)[data-card-pattern=dotted]')).toHaveCount(0)
  const d = await openCards(page)
  await choose(d.getByLabel('Suggested', { exact: true }), 'solid')
  await d.getByRole('button', { name: 'Done' }).click()
  await expect(proposal).toHaveCSS('background-image', 'none')
})
