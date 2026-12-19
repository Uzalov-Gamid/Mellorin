import { describe, expect, it } from 'vitest'
import { backup, exportIcs, importSource, readSource, restore } from '../src/imports'
import { demoMeeting, meetingFor, meetingLink, meetingLinks, meetingRange } from '../src/meeting'
import { empty, expand } from '../src/model'
import cases from './meeting-links.json'

const meet = 'https://meet.google.com/abc-defg-hij'
const zoom = 'https://us02web.zoom.us/j/12345678901?pwd=example%2Babc&omn=11111111111'
const teams = 'https://teams.microsoft.com/meet/1234567890123?p=fakeCode'
const demo = 'https://meet.google.com/aaa-aaaa-aaa'

describe('meeting detection', () => {
  it('accepts only HTTPS room routes in the shared native cases', () => {
    for (const [url, provider] of Object.entries(cases.accepted)) {
      expect(meetingLink(url), url).toMatchObject({ provider, url: new URL(url).href })
    }
    for (const url of cases.rejected) expect(meetingLink(url), url).toBeUndefined()
    expect(meetingLink(zoom + 'x'.repeat(4096))).toBeUndefined()
    expect(demoMeeting(meetingLink(demo)!)).toBe(true)
    expect(demoMeeting(meetingLink('https://my.mts-link.ru/j/MellorinExample/00000000000')!)).toBe(true)
    expect(demoMeeting(meetingLink(meet)!)).toBe(false)
  })

  it('handles punctuation and duplicate invitation links without guessing an embedded URL', () => {
    const text = 'Join: (' + meet + '), <' + zoom + '>\n[Teams](' + teams + ')\n' + meet + '.'
    expect([...meetingLinks(text).keys()]).toEqual([meet, zoom, teams])
    expect(meetingLinks('https://example.org/?url=' + meet).size).toBe(0)
    expect(meetingLinks('not' + meet).size).toBe(0)
  })

  it('selects the exact invitation without selecting another secret or an embedded link', () => {
    const second = zoom.replace('example', 'Example')
    const original = second.replace('zoom.us', 'ZOOM.us')
    const otherText = 'https://example.org/?url=' + second + '\n' + zoom + '\nInvite: ('
    expect(meetingRange(otherText, second)).toBeUndefined()
    const range = meetingRange(otherText + original + '),', second)
    expect(range).toEqual([otherText.length, otherText.length + original.length])
  })

  it('recognizes multiple services in a Russian invitation without exposing entry tokens in previews', () => {
    const mts = 'https://my.mts-link.ru/j/123456789/12345678901'
    const telemost = 'https://telemost.yandex.ru/j/12345678901234'
    const jazz = 'https://salutejazz.ru/calls/r0om42?psw=FakeExample'
    const task = {
      kind: 'task',
      title: 'Проверка макета (' + mts + ')',
      notes: 'Основная комната «' + mts + '»\nРезерв\n' + telemost + '\n' + jazz + '.',
    } as const
    const view = meetingFor(task, true)
    expect(view?.title).toBe('Проверка макета')
    expect(view?.preview).toBe('Основная комната\nРезерв')
    expect(view?.links.map((link) => link.provider)).toEqual([
      'МТС Линк',
      'Яндекс Телемост',
      'СалютДжаз',
    ])
    expect(view?.links.map((link) => link.url)).toEqual([mts, telemost, jazz])
    expect(task.notes).toContain(jazz)
  })

  it('handles an invitation label without a space and localizes the fallback room name', () => {
    const mts = 'https://my.mts-link.ru/j/123456789/12345678901'
    const jazz = 'https://salutejazz.ru/calls/r0om42?psw=FakeExample'
    const task = { kind: 'task', title: mts, notes: 'Ссылка:' + jazz } as const
    const room = meetingFor(task, true, false)
    expect(room?.title).toBe('MTS Link')
    expect(room?.preview).toBe('')
    expect(room?.links.map((link) => link.url)).toEqual([mts, jazz])
    expect(meetingFor(task, false, true)?.title).toBe('МТС Линк')
    expect(meetingLinks('https://example.org/link:' + mts).size).toBe(0)
    expect(meetingLinks('data:' + mts).size).toBe(0)
  })

  it('keeps task and event data untouched, omits join tokens from grid titles and ignores notes', () => {
    const task = { kind: 'task', title: 'Review ' + zoom, notes: 'Details\n' + zoom } as const
    const result = meetingFor(task)
    expect(result?.title).toBe('Review')
    expect(result?.links).toEqual([meetingLink(zoom)])
    expect(task.title).toBe('Review ' + zoom)
    expect(meetingFor({ ...task, kind: 'event', title: zoom })?.title).toBe('Zoom')
    expect(meetingFor({ ...task, kind: 'note' })).toBeUndefined()
    expect(meetingFor({ ...task, title: 'Review', notes: '' })).toBeUndefined()
  })

  it('hides room addresses in list summaries without stripping the agenda or unrelated links', () => {
    const agenda =
      'Compare covers\n' + zoom + '\n[Open the room](' + meet + ')\nhttps://example.org/design'
    const task = { kind: 'task', title: 'Review (' + teams + ')', notes: agenda } as const
    const view = meetingFor(task, true)
    expect(view?.title).toBe('Review')
    expect(view?.preview).toBe('Compare covers\nOpen the room\nhttps://example.org/design')
    expect(view?.links.map((v) => v.url)).toEqual([teams, zoom, meet])
    expect(task.notes).toBe(agenda)
    expect(meetingFor(task)?.preview).toBeUndefined()
    expect(meetingFor({ ...task, kind: 'note' }, true)).toBeUndefined()
  })

  it('suppresses empty previews, leaves non-meeting text intact and rejects nested URLs', () => {
    const event = { kind: 'event', title: 'Planning', notes: '<' + meet + '>\n«' + zoom + '»' } as const
    expect(meetingFor(event, true)?.preview).toBe('')
    const notes = 'Invite: https://example.org/?url=' + meet
    expect(meetingFor({ ...event, notes }, true)).toBeUndefined()
    expect(meetingFor({ ...event, title: teams, notes }, true)?.preview).toBe(notes)
    expect(meetingFor({ ...event, notes: 'Read  notes  before ' + zoom + ' now' }, true)?.preview).toBe(
      'Read notes before now',
    )
  })
})

const event = (fields: string) =>
  ['BEGIN:VEVENT', 'UID:sample', 'DTSTART:20300415T100000', 'SUMMARY:Review', fields, 'END:VEVENT'].join(
    '\n',
  )
function parse(...entries: string[]) {
  const text = ['BEGIN:VCALENDAR', 'VERSION:2.0', ...entries, 'END:VCALENDAR'].join('\n')
  const preview = readSource(text.replaceAll('\n', '\r\n'), 'synthetic.ics')
  expect(preview.skipped).toBe(0)
  return preview
}

describe('meeting imports', () => {
  it('recognizes the same room in ICS fields and pasted titles across all supported providers', () => {
    for (const [url, provider] of Object.entries(cases.accepted)) {
      const item = parse(event('CONFERENCE;FEATURE=VIDEO:' + url + '\nURL:' + url)).items[0]
      const links = [meetingLink(url)]
      expect(meetingFor(item, true), url).toMatchObject({ links, preview: '' })
      expect(meetingFor({ ...item, title: url, notes: '' }), url).toMatchObject({
        title: provider,
        links,
      })
    }
  })

  it('keeps public URL and CONFERENCE links, survives backup and export without duplication', () => {
    const preview = parse(
      event('DESCRIPTION:Agenda\nCONFERENCE;FEATURE=VIDEO:' + zoom + '\nURL:' + zoom),
    )
    const data = importSource(empty(), preview).data
    expect(data.tasks[0].notes).toBe('Agenda\n' + zoom)
    expect(restore(backup(data)).tasks[0]).toEqual(data.tasks[0])
    expect(readSource(exportIcs(data), 'again.ics').items[0].notes).toBe(data.tasks[0].notes)
    expect(importSource(data, preview).data).toBe(data)
  })

  it('retains the original description and location, without adding generic or duplicate URLs', () => {
    const content = 'Join: ' + meet
    expect(
      parse(event('LOCATION:' + meet + '\nDESCRIPTION:' + content + '\nURL:' + meet)).items[0].notes,
    ).toBe(content)
    const plain = parse(event('LOCATION:Studio\nDESCRIPTION:Agenda\nURL:https://example.org/'))
    expect(plain.items[0].notes).toBe('Studio\nAgenda')
    expect(meetingFor(plain.items[0])).toBeUndefined()
    expect(parse(event('CONFERENCE:tel:000\nURL:' + teams)).items[0].notes).toBe(teams)
    expect(parse(event('URL:' + meet + '\nCONFERENCE:' + teams)).items[0].notes).toBe(
      teams + '\n' + meet,
    )
    expect(parse(event('DESCRIPTION:' + 'a'.repeat(99999) + '\nURL:' + meet)).items[0].notes).toBe(
      'a'.repeat(99999),
    )
  })

  it('only replaces the meeting URL on the changed recurrence and preserves the agenda', () => {
    const override = (day: string, url: string) =>
      'BEGIN:VEVENT\nUID:sample\nRECURRENCE-ID:' + day + 'T100000\nURL:' + url + '\nEND:VEVENT'
    const source = parse(
      event('RRULE:FREQ=DAILY;COUNT=3\nDESCRIPTION:Agenda\nURL:' + meet),
      override('20300416', zoom),
      override('20300417', 'https://example.org'),
    )
    expect(expand(source.items, '2030-04-15', '2030-04-17').map((item) => item.notes)).toEqual([
      'Agenda\n' + meet,
      'Agenda\n' + zoom,
      'Agenda\n' + meet,
    ])
  })

  it('recognizes imported checklist titles without modifying their identity', () => {
    const task = readSource('- [ ] Review ' + meet, 'tasks.md').items[0]
    expect(meetingFor(task)?.links[0]).toEqual(meetingLink(meet))
    expect(task.title).toBe('Review ' + meet)
  })
})
