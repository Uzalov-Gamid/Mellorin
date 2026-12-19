import { openSidebar } from './choose'
import { expect, test, type Locator } from '@playwright/test'

const button = (area: Locator, name: string) => area.getByRole('button', { name, exact: true })
const field = (area: Locator, name: string) => area.getByLabel(name, { exact: true })

test('drops an undated task menu when a popout schedules the task before completion', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2030-04-15T10:27:00+03:00'))
  await page.goto('/')
  const title = 'Read the brief'
  const sidebar = page.locator('.sidebar')
  await openSidebar(page)
  await button(sidebar, 'Work').click()
  const capture = page.getByLabel('Quick add', { exact: true })
  await capture.fill(title)
  await capture.press('Enter')
  const row = button(page.locator('.list-scroll'), title)
  await expect(row).toBeVisible()
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()

  const popup = page.waitForEvent('popup')
  await row.dblclick()
  const editor = (await popup).getByRole('dialog')
  await expect(button(editor, 'No date')).toHaveAttribute('aria-pressed', 'true')
  await button(editor, 'Set time').click()
  await field(editor, 'Date').fill('2030-04-16')
  await field(editor, 'Start').fill('10:00')
  await field(editor, 'End').fill('11:00')

  // No click in the main window should be needed to dismiss the stale action.
  const complete = page.getByRole('menuitem', { name: 'Complete', exact: true })
  await row.click({ button: 'right' })
  await expect(complete).toBeVisible()
  await button(editor, 'Save').click()
  await expect(row).toContainText('10:00')
  await expect(complete).toHaveCount(0)
  await expect(page.getByText('The task changed. Open its menu again.', { exact: true })).toBeVisible()

  // A newly opened menu now completes the timed version of the same entry.
  await row.click({ button: 'right' })
  await complete.click()
  await button(sidebar, 'Completed').click()
  await expect(row).toContainText('10:00')
  await expect(page.locator('.sr[aria-live]')).toBeEmpty()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.reload()
  await row.click()
  const saved = page.getByRole('dialog')
  await expect(field(saved, 'Date')).toHaveValue('2030-04-16')
  await expect(field(saved, 'Start')).toHaveValue('10:00')
  await expect(field(saved, 'End')).toHaveValue('11:00')
})
