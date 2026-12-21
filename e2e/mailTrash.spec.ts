import { test, expect, type Locator, type Page } from '@playwright/test'
import { choose } from './choose'

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const sidebar = (page: Page) => page.locator('.workspace-rail')
const mail = (page: Page) => page.locator('.mail-workspace')
const slides = (page: Page) => page.locator('.mail-item').filter({ hasText: 'Slides for Friday' })
const menu = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true })

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
})

test('local Trash handles one message, keeps a linked task, and filters accounts', async ({ page }) => {
  await button(page, 'Try an example week').click()
  await button(page, 'Open mail').click()
  await slides(page).click()
  await button(mail(page), 'Create task').click()
  const dialog = page.getByRole('dialog').last()
  await dialog.getByLabel('Title', { exact: true }).fill('Prepare slides')
  await button(dialog, 'Create').click()
  await button(mail(page), 'Remove message').click()
  await expect(menu(page, 'Move to mailbox Trash')).toBeDisabled()
  await expect(page.getByRole('menu')).toContainText('linked task')
  await menu(page, 'Move to local Trash').click()
  await expect(slides(page)).toContainText('Which parts')
  await page.locator('.mail-item').filter({ hasText: 'City Library' }).first().click()
  await button(mail(page), 'Remove message').click()
  await menu(page, 'Move to local Trash').click()
  await button(sidebar(page), 'Trash').click()
  await button(dialog, 'Mail').click()
  await expect(dialog.getByRole('article')).toHaveCount(2)
  await choose(dialog.getByRole('combobox'), { label: 'jamie@example.org' })
  await expect(dialog.getByRole('article')).toHaveCount(1)
  await expect(dialog.locator('.trash-link')).toContainText('Prepare slides')
  await expect(dialog).toContainText('Only this message')
  await button(dialog, 'Restore mail').click()
  await button(dialog, 'Open message').click()
  await expect(page.locator('.mail-meta')).toContainText('3 messages')
  await button(mail(page), 'Open task').click()
  await expect(dialog.getByLabel('Title', { exact: true })).toHaveValue('Prepare slides')
})

test('Hidden is separate from Trash, does not move earlier messages and can be reversed', async ({
  page,
}) => {
  await button(page, 'Try an example week').click()
  await button(page, 'Open mail').click()
  await slides(page).click()
  await button(mail(page), 'Remove message').click()
  await menu(page, 'Hide on this device').click()
  await expect(slides(page)).toContainText('Which parts')
  await button(mail(page), 'Trash').click()
  await expect(slides(page)).toHaveCount(0)
  await button(mail(page), 'Hidden').click()
  await slides(page).click()
  await expect(page.locator('.mail-meta')).toContainText('1 message')
  await button(mail(page), 'Unhide message').click()
  await button(mail(page), 'Inbox').click()
  await slides(page).click()
  await expect(page.locator('.mail-meta')).toContainText('3 messages')
  await button(mail(page), 'Reply').click()
  await expect(button(mail(page), 'Remove message')).toBeDisabled()
})

test('an imported message survives reload in local Trash and restores without duplicates', async ({
  page,
}) => {
  await button(page, 'Open mail').click()
  await mail(page)
    .locator('input[type=file]')
    .setInputFiles({
      name: 'review.eml',
      mimeType: 'message/rfc822',
      buffer: Buffer.from(
        'From: A <sender@example.org>\r\nTo: B <recipient@example.org>\r\nSubject: Imported copy\r\n\r\nTest message',
      ),
    })
  await page.locator('.mail-item').click()
  await button(mail(page), 'Remove message').click()
  await expect(menu(page, 'Move to mailbox Trash')).toHaveCount(0)
  await menu(page, 'Move to local Trash').click()
  await expect(page.locator('.mail-reader')).toHaveCount(0)
  await page.reload()
  await button(sidebar(page), 'Trash').click()
  const dialog = page.getByRole('dialog').last()
  await expect(dialog.getByRole('article')).toContainText('Imported copy')
  await page.setViewportSize({ width: 320, height: 590 })
  await dialog.locator('.trash-details').click()
  await expect(button(dialog, 'Restore mail')).toBeInViewport()
  await button(dialog, 'Restore mail').click()
  await button(dialog, 'Open message').click()
  await expect(page.locator('.mail-body')).toContainText('Test message')
  await page.setViewportSize({ width: 1380, height: 860 })
  await page.reload()
  await button(page, 'Open mail').click()
  await expect(page.locator('.mail-item')).toHaveCount(1)
})
