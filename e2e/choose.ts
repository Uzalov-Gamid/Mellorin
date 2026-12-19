import { expect, type Locator, type Page } from '@playwright/test'

// The popup is in the top layer and may be outside the trigger's dialog.
// Follow aria-controls rather than whichever listbox happens to be visible.
export async function openChoices(control: Locator) {
  // The listbox and its trigger share their label for screen readers.
  const trigger = control.and(control.page().getByRole('combobox'))
  await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  const id = await trigger.getAttribute('aria-controls')
  if (!id) throw new Error('An open combobox must identify its listbox')
  const popup = control.page().locator('.choice-popup[role="listbox"][id=' + JSON.stringify(id) + ']')
  await expect(popup).toBeVisible()
  return popup
}

export async function choose(control: Locator, choice: string | { label: string }) {
  const popup = await openChoices(control)
  const option =
    typeof choice === 'string'
      ? popup.locator('[role="option"][data-value=' + JSON.stringify(choice) + ']')
      : popup.getByRole('option', { name: choice.label, exact: true })
  await expect(option).toBeEnabled()
  await option.click()
  await expect(popup).toBeHidden()
}

export async function inspectChoices(control: Locator, inspect: (popup: Locator) => Promise<void>) {
  const popup = await openChoices(control)
  await inspect(popup)
  await control.page().keyboard.press('Escape')
  await expect(popup).toBeHidden()
  await expect(control).toHaveAttribute('aria-expanded', 'false')
}

export async function arrangeTasks(page: Page) {
  await page.getByRole('button', { name: 'More options', exact: true }).click()
  await page.locator('.pop.options').getByRole('button', { name: 'Arrange tasks', exact: true }).click()
}

// Use a second page in the same browser context with the real opener link.
// An independent context.newPage() shares IndexedDB but receives no revisions.
export async function linkedCalendar(page: Page) {
  // Reuse Vite's exact module URL, including its hot-update query. A second
  // copy would have a different registry of windows for revision messages.
  const path = '/src/windows.ts'
  const windows = (await page.requests()).find((r) => new URL(r.url()).pathname === path)?.url() || path
  const [other] = await Promise.all([
    page.waitForEvent('popup'),
    page.evaluate(
      async ({ windows, storage, model, view }) => {
        const { native, load } = await import(storage)
        if (native) throw new Error('Browser fixtures only')
        const { openWorkspace, viewport } = await import(windows)
        const { restorePosition } = await import(view)
        const { today } = await import(model)
        const saved = restorePosition((await load(false)).data)
        await openWorkspace(viewport(saved?.day || today(), undefined, saved?.selected))
      },
      { windows, storage: '/src/storage.ts', model: '/src/model.ts', view: '/src/viewState.ts' },
    ),
  ])
  await expect(other.locator('.grid-wrap, .month')).toBeVisible()
  return other
}

// A narrow calendar has no navigation rail and never mounts the Lists pane.
async function calendarOptions(page: Page) {
  const toolbar = page.locator('.calendar-main > .toolbar')
  await toolbar.getByRole('button', { name: /^(More options|Ещё)$/ }).click()
  return toolbar.locator('.more-control .options')
}

export async function openLists(page: Page) {
  const links = (await page.evaluate(() => window.innerWidth < 980))
    ? await calendarOptions(page)
    : page.locator('.workspace-rail')
  await links
    .getByRole('button', { name: /^(Open all tasks|Открыть все задачи|Open lists|Открыть списки)$/ })
    .click()
  await expect(page.locator('.list-workspace')).toBeVisible()
}

export async function openSidebar(page: Page) {
  await openLists(page)
  const toggle = page
    .locator('.ws-toolbar')
    .getByRole('button', { name: /^(Toggle sidebar|Боковая панель)$/ })
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click()
  await expect(page.locator('.task-sidebar')).toBeVisible()
}

export async function openSources(page: Page) {
  const menu = await calendarOptions(page)
  await menu.getByRole('button', { name: /^(Sources and backups|Источники и копии)$/ }).click()
}

export async function openTool(page: Page, area: string) {
  const links: Record<string, string> = {
    'Day planner': 'Open day planner',
    Countdown: 'Open countdowns',
    Focus: 'Open focus timer',
  }
  await page.locator('.workspace-rail').getByRole('button', { name: links[area], exact: true }).click()
}
