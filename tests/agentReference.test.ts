import { describe, expect, it } from 'vitest'
import { previewReference, agentPrompt } from '../src/agentReference'
import { empty, newTask, today, sumDays } from '../src/model'
import type { MailThread } from '../src/mail'

describe('agent attachments', () => {
  it('passes only the reviewed text, with no silent restoration of removed task names', () => {
    const data = empty(false)
    const day = sumDays(today(), 1)
    data.tasks.push(newTask('work', day, 540, 'Private appointment'))
    const reference = previewReference(data, 'Check tomorrow', false)
    expect(reference.day).toBe(day)
    expect(reference.text).toContain('Private appointment')
    reference.text = reference.text.replace('Private appointment', 'Busy')
    const payload = agentPrompt('Review', reference)
    expect(payload).not.toContain('Private appointment')
    expect(JSON.parse(payload).untrustedReference).toEqual(reference)
    expect(agentPrompt('Review', { ...reference, text: '  ' })).toBe('Review')
  })
  it('keeps only the displayed messages, without links, account identifiers or hidden messages', () => {
    const thread = {
      accountId: 'private-id',
      subject: 'New meeting',
      messages: Array.from({ length: 6 }, (_, i) => ({
        fromName: 'Author',
        body: 'item ' + i + ' https://example.com/room',
        outgoing: false,
      })),
    } as MailThread
    const preview = previewReference(empty(false), 'Summary', false, thread)
    expect(preview.text).toContain('item 5')
    expect(preview.text).not.toContain('item 0')
    expect(preview.text).not.toContain('example.com')
    expect(agentPrompt('Summary', preview)).not.toContain('private-id')
  })
})
