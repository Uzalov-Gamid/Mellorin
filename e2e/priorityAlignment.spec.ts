import { expect, test } from '@playwright/test'

test('priority flags and labels stay aligned while the selected check moves independently', async ({
  page,
}, testInfo) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await page.getByRole('button', { name: 'Try an example week' }).click()
  const card = page.locator('.event-body').filter({ hasText: 'Write project brief' })
  const branch = page.getByRole('menuitem', { name: 'Priority', exact: true })
  const menu = page.getByRole('menu', { name: 'Priority' })
  const choices = menu.getByRole('menuitemradio')
  const labels = ['High', 'Medium', 'Low', 'No priority']
  const colors = ['rgb(255, 133, 133)', 'rgb(255, 190, 92)', 'rgb(125, 187, 255)', 'rgb(182, 182, 186)']

  for (const [index, label] of labels.entries()) {
    await card.click({ button: 'right' })
    await branch.press('ArrowRight')
    const selected = (index + 3) % 4
    await expect(choices).toHaveText(labels)
    await expect(choices.nth(selected)).toBeFocused()
    const rows = await choices.evaluateAll((items) =>
      items.map((item) => {
        const [flag, check] = item.querySelectorAll('svg')
        const bounds = item.getBoundingClientRect()
        const icon = flag.getBoundingClientRect()
        return {
          icon: icon.left - bounds.left,
          label: item.querySelector('span')!.getBoundingClientRect().left - bounds.left,
          checked: item.getAttribute('aria-checked') === 'true',
          check: check ? bounds.right - check.getBoundingClientRect().right : null,
          stroke: getComputedStyle(flag).stroke,
          fill: getComputedStyle(flag).fill,
        }
      }),
    )
    expect(rows).toEqual(
      colors.map((color, i) => ({
        icon: 9,
        label: 35,
        checked: i === selected,
        check: i === selected ? 9 : null,
        stroke: color,
        fill: i === 3 ? 'none' : color,
      })),
    )
    if (index === 1) await menu.screenshot({ path: testInfo.outputPath('priority.png') })
    if (index === 0) {
      await page.keyboard.press('Home')
      await page.keyboard.press('ArrowDown')
      await expect(choices.first()).toBeFocused()
      await page.keyboard.press('Enter')
    } else await menu.getByRole('menuitemradio', { name: label, exact: true }).click()
    await expect(menu).toHaveCount(0)
  }
  await card.click({ button: 'right' })
  await branch.click()
  await expect(choices.last()).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('ArrowLeft')
  await expect(branch).toBeFocused()
})
