import { it, expect, describe } from 'vitest'
import { backup, restore, readSource, importSource, exportIcs } from '../src/imports'
import { empty, newTask, expand, type Snapshot } from '../src/model'
import { example } from '../src/example'

const day = '2030-04-15'
const ics = (...events: string[]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'X-WR-CALNAME:Field work',
    ...events.map((body) => 'BEGIN:VEVENT\n' + body + '\nEND:VEVENT'),
    'END:VCALENDAR',
    '',
  ]
    .join('\n')
    .replaceAll('\n', '\r\n')
const lesson = 'UID:one\nDTSTART:20300415T090000\nDTEND:20300415T101500\nSUMMARY:Practice'
const parse = (...events: string[]) => readSource(ics(...events), 'sample.ics')
const full = () => example(day, true)

describe('recovery', () => {
  it('retains the entire schedule, blocks, sources and UI when reopening a backup', () => {
    const data = importSource(full(), parse(lesson)).data
    data.blocks.push({
      id: 'b',
      title: 'Group',
      date: day,
      start: 600,
      end: 710,
      list: 'work',
      layer: 2,
      members: [],
    })
    data.tasks[0].checks.push({ id: 'item', title: 'Test', done: true })
    expect(restore(backup(data))).toEqual(data)
  })
  it('does not expose feed addresses in a portable backup', () => {
    const s = importSource(empty(), parse(lesson)).data
    s.sources[0].url = 'https://example.org/private'
    expect(backup(s)).not.toContain('example.org')
  })
  it('rejects invalid snapshots and dangling references before replacement', () => {
    for (const mutate of [
      (s: Snapshot) => s.tasks.push(s.tasks[0]),
      (s: Snapshot) => (s.tasks[0].date = '2030-02-31'),
      (s: Snapshot) => (s.tasks[0].list = 'wrong'),
      (s: Snapshot) => (s.tasks[0].rule = 'FREQ=MINUTELY'),
      (s: Snapshot) => Object.assign(s.lists[0], { mark: 'invalid' }),
      (s: Snapshot) => s.lists.forEach((l) => (l.archived = true)),
      (s: Snapshot) => (s.lists[0].id = 'constructor'),
      (s: Snapshot) => (s.tasks[0].timeZone = 'Not/AZone'),
    ]) {
      const s = full()
      mutate(s)
      expect(() => restore(backup(s))).toThrow()
    }
    expect(() => restore('{"version":2}')).toThrow()
  })
})
describe('optional import', () => {
  it('only reads markdown task markers outside code samples', () => {
    const p = readSource(
      '# Title\n- [ ] Walk @due(2030-04-15)\n  - [X] Read\n~~~\n- [ ] Nope\n~~~\n- Extra',
      'check.md',
    )
    expect(p.items).toMatchObject([
      { title: 'Walk', date: day, done: false },
      { title: 'Read', date: null, done: true },
    ])
    expect(p.name).toBe('check')
  })
  it('keeps simultaneous duplicates separate in one markdown file', () => {
    const p = readSource('- [ ] Tea\n- [ ] Tea', 'home.md')
    const first = importSource(empty(), p)
    expect(first.added).toBe(2)
    expect(importSource(first.data, p).added).toBe(0)
  })
  it('reimport preserves local edits and records only newly seen entries', () => {
    const first = importSource(empty(), parse(lesson))
    first.data.tasks[0].start = 900
    const second = importSource(first.data, parse(lesson, lesson.replace('one', 'two')))
    expect(second).toMatchObject({ added: 1, existing: 1 })
    expect(second.data.tasks.map((t) => t.start)).toEqual([900, 540])
    expect(second.data.sources).toHaveLength(1)
    expect(second.data.lists).toHaveLength(4)
  })
  it('surfaces unsupported, duplicated and cancelled records as skipped', () => {
    const p = parse(
      lesson,
      lesson,
      'UID:b\nSUMMARY:Broken',
      'UID:c\nSTATUS:CANCELLED',
      lesson.replace('one', 'd') + '\nRRULE:FREQ=HOURLY',
    )
    expect(p).toMatchObject({ name: 'Field work', skipped: 4 })
    expect(p.items).toHaveLength(1)
  })
  it('respects recurring exclusions, detached dates and extra dates', () => {
    const p = parse(
      lesson + '\nRRULE:FREQ=DAILY;COUNT=4\nEXDATE:20300416T090000\nRDATE:20300425T090000',
      'UID:one\nRECURRENCE-ID:20300417T090000\nDTSTART:20300419T113000\nSUMMARY:Extra',
      'UID:one\nRECURRENCE-ID:20300418T090000\nSTATUS:CANCELLED',
    )
    expect(p.skipped).toBe(0)
    const results = expand(p.items, day, '2030-04-26')
    expect(results.map((x) => [x.title, x.date, x.start])).toEqual([
      ['Practice', day, 540],
      ['Extra', '2030-04-19', 690],
      ['Practice', '2030-04-25', 540],
    ])
  })
  it('recognises UTC and IANA time zones', () => {
    const p = parse(
      lesson.replaceAll('00\n', '00Z\n'),
      lesson.replace('one', 'two').replace('DTSTART:', 'DTSTART;TZID=Asia/Tokyo:'),
    )
    expect(p.items.map((t) => t.timeZone)).toEqual(['UTC', 'Asia/Tokyo'])
  })
  it('round-trips an overnight event, all-day event and undated task with safe UTF-8 lines', () => {
    const s = empty()
    const first = newTask('work', day, 1410, 'Проверка, переносов; '.repeat(7).trim(), 1, 'event')
    first.notes = 'Line\nSUMMARY:example\\path'
    const allDay = newTask('work', day, null, 'All day', 1, 'event')
    const backlog = newTask('work', null, null, 'Read')
    backlog.done = true
    s.tasks = [first, allDay, backlog]
    const body = exportIcs(s)
    expect(body.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true)
    const p = readSource(body, 'Reopen.ics')
    expect(p.items).toMatchObject([
      { title: first.title, notes: first.notes, duration: 60, start: 1410 },
      { start: null, duration: 1440 },
      { done: true, date: null },
    ])
  })
})
