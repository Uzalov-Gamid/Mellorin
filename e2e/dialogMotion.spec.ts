import { expect, test, type Page } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await page.getByRole('button', { name: 'Try an example week' }).click()
})

async function openEvent(page: Page) {
  await page.locator('.day-cell .event-body').filter({ hasText: 'Design review' }).click()
  return page.getByRole('dialog', { name: 'Edit event' })
}

test('opening an event protects the title until explicitly focused, even during animation', async ({
  page,
}) => {
  // Hold a real frame before Playwright's click returns, even on a busy runner.
  await page.evaluate(() => {
    document.addEventListener('animationstart', (event) => {
      const dialog = event.target
      if (!(dialog instanceof HTMLDialogElement) || event.animationName !== 'sheet-in') return
      const opening = dialog
        .getAnimations()
        .find((a) => a instanceof CSSAnimation && a.animationName === 'sheet-in')
      if (!opening) return
      opening.pause()
      opening.currentTime = 105
    })
  })
  const dialog = await openEvent(page)
  await expect(dialog).toHaveCSS('animation-name', 'sheet-in')
  await expect(dialog).toHaveCSS('animation-duration', '0.21s')
  await expect
    .poll(() => dialog.evaluate((el) => el.getAnimations().some((a) => a.playState === 'paused')))
    .toBe(true)
  const opacity = () => dialog.evaluate((el) => Number(getComputedStyle(el).opacity))
  expect(await opacity()).toBeGreaterThan(0)
  expect(await opacity()).toBeLessThan(1)
  const title = dialog.getByLabel('Title', { exact: true })
  await expect(title).not.toBeFocused()
  await page.keyboard.press('Backspace')
  await expect(title).toHaveValue('Design review')
  await page.keyboard.press('Tab')
  await expect(title).toBeFocused()
  await title.fill('New title')
  await expect(title).toHaveValue('New title')
  expect(await opacity()).toBeLessThan(1)
  await dialog.evaluate((el) =>
    el
      .getAnimations()
      .find((a) => a.playState === 'paused')!
      .finish(),
  )
  await expect(dialog).toHaveCSS('opacity', '1')
})

for (const source of ['system', 'app']) {
  test(`the event editor opens immediately with reduced motion from the ${source}`, async ({ page }) => {
    if (source === 'system') {
      await page.emulateMedia({ reducedMotion: 'reduce' })
    } else {
      await page
        .locator('.workspace-rail')
        .getByRole('button', { name: 'Application preferences', exact: true })
        .click()
      const settings = page.getByRole('dialog')
      await settings.getByRole('button', { name: 'Calendar', exact: true }).click()
      await settings.getByRole('switch', { name: 'Reduce motion', exact: true }).check()
      await settings.getByRole('button', { name: 'Done', exact: true }).click()
      await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', 'true')
    }
    const dialog = await openEvent(page)
    await expect(dialog).toHaveCSS('animation-name', 'none')
    await expect(dialog).toHaveCSS('opacity', '1')
    await expect(dialog.getByLabel('Title', { exact: true })).not.toBeFocused()
  })
}
