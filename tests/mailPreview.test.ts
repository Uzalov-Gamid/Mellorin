import { expect, test } from 'vitest'
import { matchingThreads, preview } from '../src/mailView'
import type { MailThread } from '../src/mail'

const link = 'http://tracking.example.test/click?token=searchable-' + 'a'.repeat(1200)
const secure = link.replace('http:', 'https:')

test('removes long tracking links and wrappers before shortening an inbox excerpt', () => {
  expect(preview('Привет, Анна!\r\nКурс <' + link + '>, урок ( ' + secure + ' ).\nГотово 💡')).toBe(
    'Курс, урок. Готово 💡',
  )
  expect(preview('<' + link + '>\nStart studying')).toBe('Start studying')
  expect(preview('Logo <' + link.slice(0, 130))).toBe('Logo tracking.example.test')
})

test('keeps a readable domain for a bare or link-only preview and preserves short links', () => {
  expect(preview('( ' + link + ' )')).toBe('tracking.example.test')
  expect(preview('<' + secure + '>')).toBe('tracking.example.test')
  expect(preview('Visit ' + secure)).toBe('Visit tracking.example.test')
  expect(preview('Hello!\nRead (https://example.org) today')).toBe('Read (https://example.org) today')
  expect(preview('x'.repeat(1000))).toHaveLength(800)
})

test('the original tracking URL remains searchable and the subject remains unchanged', () => {
  const body = 'Learn more <' + link + '>'
  const thread: MailThread = {
    id: 'm',
    accountId: 'local',
    folder: 'inbox',
    starred: false,
    unread: true,
    subject: 'Совет 💡',
    messages: [
      { id: 'm', body, date: '2026-01-01', from: 'a@example.test', fromName: 'A', to: 'b@example.test' },
    ],
  }
  expect(preview(thread.messages[0].body)).toBe('Learn more')
  expect([...matchingThreads([thread], 'inbox', '', 'searchable').values()]).toEqual([[thread]])
  expect(thread.subject).toBe('Совет 💡')
  expect(thread.messages[0].body).toBe(body)
})
