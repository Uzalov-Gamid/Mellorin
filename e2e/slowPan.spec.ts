import { expect, test } from '@playwright/test'

for (const [key, view, count, previous] of [
  ['1', 'day', 1, '2030-04-14'],
  ['2', 'week', 7, '2030-04-08'],
  ['3', 'multi-day', 3, '2030-04-14'],
] as const) {
  test(view + ' follows single pixels through short pauses and a reversal', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.clock.install({ time: new Date('2030-04-15T10:27:00+03:00') })
    await page.goto('/')
    await page.getByRole('button', { name: 'Hide hint' }).click()
    await page.keyboard.press(key)
    const grid = page.locator('.grid-wrap')
    const days = grid.locator('.period-strip > .day-cell')
    await expect(days).toHaveCount(count)
    await page.clock.pauseAt(new Date('2030-04-15T10:28:00+03:00'))
    const scroll = await grid.evaluate((el) => el.scrollTop)
    let offset = 0
    for (const delta of [38, 9, -47, -38, 3]) {
      const frames = await grid.evaluate((el, delta) => {
        const strips = Array.from(el.querySelectorAll('.period-strip'))
        const dx = Math.sign(delta)
        return Array.from({ length: Math.abs(delta) }, (_, i) => {
          const event = new WheelEvent('wheel', {
            deltaX: dx,
            // Include tiny diagonal reports after horizontal input starts.
            deltaY: i % 4 === 2 ? 1 : 0,
            bubbles: true,
            cancelable: true,
          })
          el.dispatchEvent(event)
          return [
            event.defaultPrevented,
            ...strips.map((row) =>
              Math.round(
                row.getBoundingClientRect().left - row.parentElement!.getBoundingClientRect().left,
              ),
            ),
          ]
        })
      }, delta)
      expect(frames).toEqual(
        Array.from({ length: Math.abs(delta) }, () => {
          offset -= Math.sign(delta)
          return [true, offset, offset, offset]
        }),
      )
      // A brief gap between physical reports should not decide the turn.
      await page.clock.runFor(112)
      await expect(days.first()).toHaveAttribute('data-day', '2030-04-15')
      if (offset) {
        const side = offset > 0 ? 'before' : 'after'
        await expect(grid.locator(`.period-edge.${side}:visible`)).toHaveCount(3)
        await expect(grid.locator('.period-edge:visible')).toHaveCount(3)
      }
      expect(
        await grid
          .locator('.period-strip')
          .evaluateAll((rows) => rows.every((r) => !r.getAnimations().length)),
      ).toBe(true)
    }
    await page.clock.runFor(120)
    await expect(days.first()).toHaveAttribute('data-day', previous)
    await page.clock.resume()
    await expect(grid.locator('.period-edge')).toHaveCount(0)
    await expect(grid).toHaveJSProperty('scrollTop', scroll)
  })
}
