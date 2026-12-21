import { expect, test, type Page } from '@playwright/test'

const drawer = (page: Page) => page.locator('#arrange-tasks')
const divider = (page: Page) => page.getByRole('separator', { name: 'Arrange tasks width' })
const toggle = (page: Page) => page.getByRole('button', { name: 'Task panel', exact: true })
async function drag(page: Page, delta: number) {
  const box = (await divider(page).boundingBox())!
  const x = box.x + box.width / 2
  await page.mouse.move(x, 240)
  await page.mouse.down()
  await page.mouse.move(x + delta, 240, { steps: 5 })
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await toggle(page).click()
  await expect(drawer(page)).toHaveCSS('width', '340px')
})

test('dragging Arrange tasks resizes only the calendar and remembers the released width', async ({
  page,
}) => {
  const main = page.locator('.calendar-main')
  const width = (await main.boundingBox())!.width
  const draft = drawer(page).getByLabel('Quick add', { exact: true })
  await draft.fill('Check draft')
  await drag(page, -80)
  await expect(drawer(page)).toHaveCSS('width', '420px')
  await expect(main).toHaveCSS('width', width - 80 + 'px')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(drawer(page)).toHaveCSS('width', '340px')
  await drag(page, -124)
  await page.mouse.up()
  await expect(drawer(page)).toHaveCSS('width', '464px')
  await page.getByRole('button', { name: 'Planner', exact: true }).click()
  await expect(page.locator('.planner-panel')).toBeVisible()
  await expect(divider(page)).toBeHidden()
  await toggle(page).click()
  await expect(draft).toHaveValue('Check draft')
  await expect(drawer(page)).toHaveCSS('width', '464px')
  await toggle(page).click()
  await expect(drawer(page)).toBeHidden()
  await toggle(page).click()
  await expect(drawer(page)).toHaveCSS('width', '464px')
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await page.reload()
  await expect(drawer(page)).toHaveCSS('width', '464px')
  await drag(page, 25)
  await page.mouse.up()
  await expect(drawer(page)).toHaveCSS('width', '439px')
  await divider(page).dblclick()
  await expect(drawer(page)).toHaveCSS('width', '340px')
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await page.reload()
  await expect(drawer(page)).toHaveCSS('width', '340px')
})

test('keyboard resizing, temporary narrow layouts and mobile overlay preserve the preferred width', async ({
  page,
}) => {
  const grip = divider(page)
  await grip.press('Home')
  await expect(grip).toHaveAttribute('aria-valuenow', '264')
  await grip.press('ArrowLeft')
  await expect(drawer(page)).toHaveCSS('width', '274px')
  await grip.press('Shift+ArrowRight')
  await expect(drawer(page)).toHaveCSS('width', '273px')
  await grip.press('End')
  const chosen = Number(await grip.getAttribute('aria-valuemax'))
  await expect(drawer(page)).toHaveCSS('width', chosen + 'px')
  for (const width of [1150, 980, 820]) {
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(async () => (await drawer(page).boundingBox())!.width).toBeLessThan(chosen)
    await expect(toggle(page)).toBeVisible()
    const main = (await page.locator('.calendar-main').boundingBox())!
    expect(main.width).toBeGreaterThanOrEqual(552)
    expect(main.x + main.width).toBe((await drawer(page).boundingBox())!.x)
    await expect(grip).toBeVisible()
  }
  await page.setViewportSize({ width: 390, height: 800 })
  await expect(grip).toBeHidden()
  await expect(drawer(page)).toHaveCSS('position', 'absolute')
  await expect(drawer(page)).toBeInViewport()
  await page.setViewportSize({ width: 1600, height: 800 })
  await expect(drawer(page)).toHaveCSS('width', chosen + 'px')
  await grip.press('Enter')
  await expect(drawer(page)).toHaveCSS('width', '340px')
})
