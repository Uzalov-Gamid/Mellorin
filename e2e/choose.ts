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
