import { expect, test, type Locator, type Page } from '@playwright/test'
import { choose, openChoices } from './choose'

async function openSettings(page: Page) {
  await page.keyboard.press('Control+Comma')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Search settings')).toBeVisible()
  return dialog
}

async function expectContrast(text: Locator, surface: Locator) {
  function luminance(rgb: number[]) {
    const [r, g, b] = rgb.map((n) => {
      const channel = n / 255
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  // Browsers serialize color-mix as color(srgb …) or rgb(…). Sample the rendered sRGB.
  const [ink, paper] = await surface.evaluate(
    (el, foreground) => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 1
      const ctx = canvas.getContext('2d')!
      return [foreground, getComputedStyle(el).backgroundColor].map((css) => {
        ctx.clearRect(0, 0, 1, 1)
        ctx.fillStyle = css
        ctx.fillRect(0, 0, 1, 1)
        const [r, g, b, alpha] = ctx.getImageData(0, 0, 1, 1).data
        if (alpha !== 255) throw new Error('Expected an opaque color: ' + css)
        return [r, g, b]
      })
    },
    await text.evaluate((el) => getComputedStyle(el).color),
  )
  const [low, high] = [luminance(ink), luminance(paper)].sort((a, b) => a - b)
  expect((high + 0.05) / (low + 0.05), ink + ' on ' + paper).toBeGreaterThanOrEqual(4.5)
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  await expect(page.locator('.grid-wrap')).toBeVisible()
})

test('switches immediately, remembers the choice, and supports keyboard and narrow settings', async ({
  page,
}) => {
  const root = page.locator('html')
  await expect(root).toHaveAttribute('data-theme', 'dark')
  await expect(root).toHaveCSS('background-color', 'rgb(19, 19, 20)')
  const settings = await openSettings(page)
  const theme = settings.getByRole('combobox', { name: 'Theme', exact: true })
  await expect(theme).toHaveAttribute('value', 'dark')
  await settings.getByLabel('Search settings').fill('светлая')
  await theme.press('Enter')
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await expect(root).toHaveCSS('color-scheme', 'light')
  await expect(settings).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expectContrast(settings, settings)
  await settings.getByRole('button', { name: 'Done' }).click()
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await page.reload()
  await expect(root).toHaveAttribute('data-theme', 'light')
  await page.setViewportSize({ width: 360, height: 640 })
  await openSettings(page)
  await expect(theme).toHaveAttribute('value', 'light')
  const menu = await openChoices(theme)
  const selected = menu.getByRole('option', { name: 'Light' })
  await selected.hover()
  await expectContrast(selected, selected)
  await expect(menu).toBeInViewport({ ratio: 1 })
  await menu.getByRole('option', { name: 'Dark' }).click()
  await expect(root).toHaveCSS('color-scheme', 'dark')
  await settings.getByRole('button', { name: 'Done' }).click()
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await page.reload()
  await expect(root).toHaveAttribute('data-theme', 'dark')
})

test('planner removal stays readable on subtle proposals and on hover in either theme', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('button', { name: 'Try an example week' }).click()
  await page.getByRole('button', { name: 'Planner', exact: true }).click()
  const proposal = page.locator('.event.proposal').first()
  const remove = proposal.getByRole('button', { name: /^Remove proposal/ })
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') {
      const settings = await openSettings(page)
      await choose(settings.getByLabel('Theme', { exact: true }), theme)
      await settings.getByRole('button', { name: 'Done' }).click()
    }
    await page.mouse.move(1, 1)
    await expect(remove).toBeVisible()
    await expectContrast(remove.locator('svg'), proposal)
    await remove.hover()
    await expectContrast(remove.locator('svg'), remove)
  }
})

for (const subtle of [true, false]) {
  test(
    'preserves task contrast and list stripes with ' + (subtle ? 'subtle' : 'bright') + ' fills',
    async ({ page }) => {
      await page.evaluate(
        async ({ model, storage }) => {
          const { native, load, save } = await import(storage)
          if (native) throw new Error('Browser fixtures only')
          const { newTask } = await import(model)
          const store = await load(false)
          const tasks = [
            newTask('work', '2030-04-15', 570, 'Work sample'),
            newTask('inbox', '2030-04-16', 600, 'Inbox sample'),
            { ...newTask('study', '2030-04-17', 630, 'Black sample'), color: '#000000' },
            { ...newTask('work', '2030-04-18', 660, 'White sample'), color: '#FFFFFF' },
          ]
          await save(store, { ...store.data, tasks })
        },
        { model: '/src/model.ts', storage: '/src/storage.ts' },
      )
      await page.reload()
      const cards = page.locator('.event').filter({ hasText: 'sample' })
      await expect(cards).toHaveCount(4)
      const shell = page.locator('.app-shell')
      await expect(shell).toHaveAttribute('data-soft-cards', 'true')
      if (!subtle) {
        await page.getByRole('button', { name: 'More options' }).click()
        await page.getByRole('button', { name: 'Subtle card colors' }).click()
        await expect(shell).toHaveAttribute('data-soft-cards', 'false')
        await page.keyboard.press('Escape')
      }
      await page.mouse.move(1, 1)
      const palette = () =>
        cards.evaluateAll((items) =>
          items.map((el) => [
            getComputedStyle(el).backgroundColor,
            getComputedStyle(el, '::before').backgroundColor,
          ]),
        )
      const original = await palette()
      expect(original.map(([, stripe]) => stripe)).toEqual([
        'rgb(250, 133, 135)',
        'rgb(112, 165, 236)',
        'rgb(169, 161, 239)',
        'rgb(250, 133, 135)',
      ])
      async function checkCards() {
        for (const card of await cards.all()) {
          await expectContrast(card.locator('.event-title'), card)
          await expectContrast(card.locator('.event-time'), card)
        }
      }
      await checkCards()
      const settings = await openSettings(page)
      await choose(settings.getByLabel('Theme', { exact: true }), 'light')
      await settings.getByRole('button', { name: 'Done' }).click()
      await expect(page.locator('html')).toHaveCSS('color-scheme', 'light')
      await page.mouse.move(1, 1)
      const light = await palette()
      expect(light.map(([, stripe]) => stripe)).toEqual(original.map(([, stripe]) => stripe))
      if (subtle) expect(light).not.toEqual(original)
      else expect(light).toEqual(original)
      await checkCards()
      await cards.first().locator('.event-body').click()
      const editor = page.getByRole('dialog')
      await expect(editor).toHaveCSS('color-scheme', 'light')
      await expectContrast(editor.locator('.title-input'), editor)
      const save = editor.getByRole('button', { name: 'Save', exact: true })
      await expect(save).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expectContrast(save, editor)
    },
  )
}
