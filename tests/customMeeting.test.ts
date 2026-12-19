import { describe, expect, it } from 'vitest'
import { customMeeting, explicitMeeting, validMeetingUrl } from '../src/customMeeting'
import { demoMeeting, meetingFor, meetingName, suggestedMeeting } from '../src/meeting'
import shared from './custom-meetings.json'

const room = 'https://meet.example.org/room/design#key=sample'
const mts = 'https://my.mts-link.ru/j/123456789/12345678901'
const entry = { title: 'Review', kind: 'task', notes: 'Agenda\n' + room } as const

describe('manually attached rooms', () => {
  it('shares the external confirmation boundary with the desktop command', () => {
    for (const raw of shared.accepted)
      expect(customMeeting(raw), raw).toMatchObject({ provider: 'Custom', url: new URL(raw).href })
    for (const raw of shared.rejected) expect(customMeeting(raw), raw).toBeUndefined()
    expect(validMeetingUrl(room + '0'.repeat(4096))).toBe(false)
    expect(demoMeeting(explicitMeeting('https://meet.google.com/aaa-aaaa-aaa')!)).toBe(true)
  })

  it('never promotes an ordinary link in free text or picks among ambiguous suggestions', () => {
    expect(meetingFor(entry)).toBeUndefined()
    expect(suggestedMeeting(entry)).toBe(room)
    expect(suggestedMeeting({ ...entry, title: room })).toBe(room)
    expect(suggestedMeeting({ ...entry, kind: 'note' })).toBeUndefined()
    expect(suggestedMeeting({ ...entry, title: 'https://vc.example.org/another' })).toBeUndefined()
    expect(
      suggestedMeeting({ ...entry, notes: 'https://host.example.org/?url=' + room }),
    ).toBeUndefined()
  })

  it('hides only the linked room in previews and falls back to its host', () => {
    const linked = {
      ...entry,
      meetingUrl: room,
      title: room,
      notes: entry.notes + '\nhttps://docs.example.org/a',
    }
    const card = meetingFor(linked, true)
    expect(card?.title).toBe('meet.example.org')
    expect(card?.preview).toBe('Agenda\nhttps://docs.example.org/a')
    expect(card?.links).toEqual([explicitMeeting(room)])
    expect(linked.notes).toContain('#key')
    expect(meetingFor({ ...linked, meetingUrl: '' })).toBeUndefined()
    expect(meetingFor({ ...linked, kind: 'note' })).toBeUndefined()
    expect(meetingFor({ ...linked, meetingUrl: 'file:///local' })).toBeUndefined()
  })

  it('keeps distinct links in the editor and deduplicates known rooms from any field', () => {
    const combined = meetingFor({ ...entry, meetingUrl: room, title: 'Room ' + mts })
    expect(combined?.links.map((x) => x.url)).toEqual([room, mts])
    const known = meetingFor({ ...entry, meetingUrl: mts, title: mts, notes: mts })
    expect(known?.links).toEqual([explicitMeeting(mts)])
    expect(meetingName(known!.links[0], false)).toBe('MTS Link')
    expect(meetingName(known!.links[0], true)).toBe('МТС Линк')
  })
})
