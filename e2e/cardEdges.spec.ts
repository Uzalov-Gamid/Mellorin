import { expect, test } from '@playwright/test'

test('timed tasks resize from plain edges and open, move or show a menu from the centre', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await page.getByRole('button', { name: 'Try an example week' }).click()
  const title = 'Write project brief'
  const body = page.locator('.event-body').filter({ hasText: title })
  const card = body.locator('..')
  await body.hover()
  await expect(body).toHaveCSS('cursor', 'grab')
  const plainEdges = async () => {
    const marks = await card
      .locator('.handle')
      .evaluateAll((handles) => handles.map((handle) => getComputedStyle(handle, '::after').content))
    expect(marks).toEqual(['none', 'none'])
  }
  await plainEdges()

  for (const [part, dy, expected] of [
    ['upper', -16, '10:00–11:45'],
    ['lower', 16, '10:00–12:00'],
    ['centre', 32, '10:30–12:30'],
  ] as const) {
    const box = (await card.boundingBox())!
    const x = box.x + box.width / 2
    const y = box.y + (part === 'upper' ? 2 : part === 'lower' ? box.height - 2 : box.height / 2)
    await page.mouse.move(x, y)
    if (part !== 'centre') {
      await expect(card.locator('.' + part + ':hover')).toHaveCSS('cursor', 'ns-resize')
      await plainEdges()
    }
    await page.mouse.down()
    await page.mouse.move(x, y + dy, { steps: 6 })
    await page.mouse.up()
    await expect(body).toHaveAccessibleName(title + ' · ' + expected)
  }

  await body.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Open', exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await body.click()
  await expect(page.getByRole('dialog').getByLabel('Title', { exact: true })).toHaveValue(title)
})
