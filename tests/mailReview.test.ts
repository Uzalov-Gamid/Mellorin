import { test, expect } from 'vitest'
import { exampleMail } from '../src/mailExamples'
import { requestsFor, reviewInbox } from '../src/mailReviewModel'
test('separates a reply from delivery, preserving the original phrases and stable per-message IDs', () => {
  const data = exampleMail()
  const thread = data.threads[0]
  const last = thread.messages.at(-1)!
  last.body =
    'Пришлите слайды к пятнице. Подтвердите получение!\n> Можно убрать ссылку?\nОт: Другой адрес\nПожалуйста, позвоните.'
  const [reply, task, ...rest] = requestsFor(thread)
  expect(reply).toMatchObject({
    reply: true,
    quote: 'Подтвердите получение!',
    id: JSON.stringify([last.id, 1]),
  })
  expect(task).toMatchObject({ reply: false, time: 'к пятнице', id: JSON.stringify([last.id, 0]) })
  expect(rest).toHaveLength(0)
  thread.dismissedRequestIds = [reply.id, task.id]
  expect(reviewInbox(data, '').attention.some((a) => a.thread.id === thread.id)).toBe(false)
  last.id = 'next'
  expect(requestsFor(thread).every((r) => !r.dismissed)).toBe(true)
})
test('review reports only opted-in local inbox items, including locally readable mail during outages', () => {
  const data = exampleMail()
  const account = data.accounts[0]
  account.error = 'offline'
  data.settings.briefAccountIds = [account.id]
  data.threads[0].folder = 'trash'
  const result = reviewInbox(data, '')
  expect(result.accounts).toEqual([account])
  expect(result.total).toBe(
    data.threads.filter((t) => t.accountId === account.id && t.folder === 'inbox').length,
  )
  expect(
    result.attention.every((a) => a.thread.folder === 'inbox' && a.thread.accountId === account.id),
  ).toBe(true)
  expect(reviewInbox(data, data.accounts[1].id).total).toBe(0)
})
