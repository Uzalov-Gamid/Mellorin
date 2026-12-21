import { expect, it } from 'vitest'
import { attachAccount, canSendFrom, emptyMail, forgetAccount, mergeInbox } from '../src/mailData'

const reader = { id: 'a', provider: 'imap' as const, email: 'reader@example.test' }
const sender = { id: 'b', provider: 'google' as const, email: 'sender@example.test' }

it('keeps read-only mail out of outgoing addresses even when the previous default is removed', () => {
  const reading = attachAccount(emptyMail(), reader, true)
  expect(reading.settings.defaultAccountId).toBeUndefined()
  const both = attachAccount(reading, sender)
  expect(both.accounts.filter(canSendFrom).map((a) => a.id)).toEqual(['b'])
  expect(both.settings.defaultAccountId).toBe('b')
  const last = forgetAccount(both, sender.id)
  expect(last.settings.defaultAccountId).toBeUndefined()
  const reconnected = attachAccount(last, reader, false)
  expect(reconnected.accounts).toHaveLength(1)
  expect(reconnected.settings.defaultAccountId).toBe('a')
})

it('Keychain recovery checks access on sync before enabling outgoing mail', () => {
  const restored = attachAccount(emptyMail(), reader, null)
  expect(restored.accounts.some(canSendFrom)).toBe(false)
  const full = mergeInbox(restored, { ...restored.accounts[0], readOnly: false }, [])
  expect(full.accounts.some(canSendFrom)).toBe(true)
  expect(full.settings.defaultAccountId).toBe('a')
  const restricted = mergeInbox(full, { ...full.accounts[0], readOnly: true }, [])
  expect(restricted.accounts.some(canSendFrom)).toBe(false)
  expect(restricted.settings.defaultAccountId).toBeUndefined()
  expect(canSendFrom({ ...full.accounts[0], localOnly: true })).toBe(false)
  expect(canSendFrom(undefined)).toBe(false)
})
