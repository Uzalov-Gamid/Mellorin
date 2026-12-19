import { expect, test } from '@playwright/test'

test('first-level priority flags stay centered while the selected check moves independently', async ({
  page,
}, testInfo) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await page.getByRole('button', { name: 'Try an example week' }).click()
  const card = page.locator('.event-body').filter({ hasText: 'Write project brief' })
  const menu = page.getByRole('menu', { name: 'Task actions' })
  const choices = menu.getByRole('menuitemradio')
  const labels = ['High', 'Medium', 'Low', 'No priority']
  const colors = ['rgb(255, 133, 133)', 'rgb(255, 190, 92)', 'rgb(125, 187, 255)', 'rgb(179, 179, 183)']

  for (const [index, label] of labels.entries()) {
    await card.click({ button: 'right' })
    const selected = (index + 3) % 4
    await expect(choices).toHaveCount(4)
    for (const [i, name] of labels.entries()) await expect(choices.nth(i)).toHaveAccessibleName(name)
    await menu.getByRole('menuitem', { name: 'Open', exact: true }).press('ArrowUp')
    await expect(choices.nth(selected)).toBeFocused()
    const rows = await choices.evaluateAll((items) =>
      items.map((item) => {
        const [flag, check] = item.querySelectorAll('svg')
        const bounds = item.getBoundingClientRect()
        const icon = flag.getBoundingClientRect()
        return {
          centered: Math.abs(icon.left + icon.width / 2 - (bounds.left + bounds.width / 2)) < 1,
          aligned: Math.abs(icon.top + icon.height / 2 - (bounds.top + bounds.height / 2)) < 1,
          checked: item.getAttribute('aria-checked') === 'true',
          check: check ? check.getBoundingClientRect().left > icon.right : false,
          stroke: getComputedStyle(flag).stroke,
          fill: getComputedStyle(flag).fill,
        }
      }),
    )
    expect(rows).toEqual(
      colors.map((color, i) => ({
        centered: true,
        aligned: true,
        checked: i === selected,
        check: i === selected,
        stroke: color,
        fill: i === 3 ? 'none' : color,
      })),
    )
    if (index === 1) await menu.screenshot({ path: testInfo.outputPath('priority.png') })
    if (index === 0) {
      await page.keyboard.press('ArrowRight')
      await expect(choices.first()).toBeFocused()
      await page.keyboard.press('Enter')
    } else await menu.getByRole('menuitemradio', { name: label, exact: true }).click()
    await expect(menu).toHaveCount(0)
  }
  await card.click({ button: 'right' })
  await expect(choices.last()).toHaveAttribute('aria-checked', 'true')
  await choices.last().press('ArrowLeft')
  await expect(choices.nth(2)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
})
