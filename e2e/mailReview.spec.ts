import { test, expect, type Locator, type Page } from '@playwright/test'

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await button(page, 'Try an example week').click()
  await button(page, 'Open mail').click()
  await button(page, 'Inbox review').click()
})

test('inbox review honors account filters, opens the selected letter and keeps decisions local', async ({
  page,
}) => {
  const review = page.locator('.mail-review')
  await expect(review).toContainText('local conversations reviewed')
  const item = review.locator('button.mail-review-item').filter({ hasText: 'Slides for Friday' })
  await expect(item).toContainText('Requests 2')
  await item.click()
  await button(page, 'Ask agent').click()
  const chat = page.locator('.mail-requests')
  await expect(chat.locator('blockquote')).toHaveCount(2)
  await expect(chat).toContainText('before Friday')
  await button(chat, 'Dismiss').first().click()
  await expect(chat.locator('blockquote')).toHaveCount(1)
  await button(page, 'Close chat').click()
  await button(page, 'Ask agent').click()
  await expect(chat.locator('blockquote')).toHaveCount(1)
  await button(chat, 'Undo').click()
  await button(chat, 'Link to task').click()
  await expect(button(chat, 'Link to task')).toHaveCount(0)
  await expect(chat.locator('.agent-linked')).toContainText('Prepare slides')
  await button(chat, 'Create task').click()
  const d = page.getByRole('dialog').last()
  await expect(d.getByLabel('Title', { exact: true })).toHaveValue(
    'Please confirm you got this message.',
  )
  await button(d, 'Create').click()
  await expect(chat.locator('.agent-linked')).toHaveCount(2)
  await button(page, 'Close chat').click()
  await button(page, 'Back to message list').click()
  await page.locator('.mail-filter').filter({ hasText: 'home@example.net' }).click()
  await button(page, 'Inbox review').click()
  await expect(review).not.toContainText('jamie@example.org')
  await expect(item).toHaveCount(0)
  await button(review, 'Back to inbox').click()
  await expect(review).toHaveCount(0)
})
