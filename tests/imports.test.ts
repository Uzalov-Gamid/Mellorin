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

describe('calendar exchange across time zones and repeated imports', () => {
  function reopen(data: Snapshot) {
    const text = exportIcs(data)
    const preview = readSource(text, 'Reopened.ics')
    expect(preview.skipped).toBe(0)
    return { text, preview }
  }
  it('uses DUE as the end for a timed VTODO but also accepts a due-only task', () => {
    const calendar = ics(
      'UID:dated\nDTSTART:20300415T090000\nDUE:20300415T093000\nSUMMARY:Plan',
      'UID:due\nDUE;VALUE=DATE:20300416\nSUMMARY:Pay',
    ).replaceAll('VEVENT', 'VTODO')
    const p = readSource(calendar, 'to-do.ics')
    expect(p.items).toMatchObject([
      { kind: 'task', date: day, start: 540, duration: 30 },
      { kind: 'task', date: '2030-04-16', start: null, duration: 1440 },
    ])
  })
  it('measures elapsed time for mixed zones and daylight-saving transitions, including a repeated local hour', () => {
    const p = parse(
      'UID:tokyo\nDTSTART;TZID=Asia/Tokyo:20300415T090000\nDTEND:20300415T003000Z',
      'UID:new-york\nDTSTART;TZID=America/New_York:20260308T013000\nDTEND;TZID=America/New_York:20260308T033000',
      'UID:fall\nDTSTART;TZID=America/New_York:20261101T003000\nDTEND:20261101T063000Z',
      'UID:all\nDTSTART;VALUE=DATE:20260308\nDTEND;VALUE=DATE:20260309',
    )
    expect(p.skipped).toBe(0)
    expect(p.items.map((t) => t.duration)).toEqual([30, 60, 120, 1440])
    const { text, preview } = reopen(importSource(empty(), p).data)
    expect(text).toContain('DTEND;TZID=America/New_York:20260308T033000')
    expect(preview.items.map((t) => [t.uid, t.duration, t.timeZone])).toEqual(
      p.items.map((t) => [t.uid, t.duration, t.timeZone]),
    )
  })
  it('maps UTC recurrence IDs, exclusions, extras and inclusive cutoffs to the master date', () => {
    const p = parse(
      'UID:tokyo\nDTSTART;TZID=Asia/Tokyo:20300415T013000\nDURATION:PT45M\nRRULE:FREQ=DAILY;UNTIL=20300419T163000Z\nEXDATE:20300415T163000Z\nRDATE:20300422T163000Z',
      'UID:tokyo\nRECURRENCE-ID:20300416T163000Z\nSTATUS:CANCELLED',
      'UID:tokyo\nRECURRENCE-ID:20300417T163000Z\nDTSTART:20300418T045000Z\nSUMMARY:Later',
    )
    expect(p.skipped).toBe(0)
    const t = p.items[0]
    expect(t).toMatchObject({
      timeZone: 'Asia/Tokyo',
      rule: 'FREQ=DAILY;UNTIL=20300420',
      extra: ['2030-04-23'],
      skip: { '2030-04-16': null, '2030-04-17': null, '2030-04-18': { title: 'Later' } },
    })
    const after = reopen(importSource(empty(), p).data)
    expect(after.text).toContain('UNTIL=20300419T163000Z')
    expect(after.preview.items[0].skip).toEqual(t.skip)
    const read = (tasks: typeof p.items) =>
      expand(tasks, '2030-04-13', '2030-04-25').map((o) => [
        o.original,
        o.date,
        o.start,
        o.duration,
        o.title,
      ])
    expect(read(after.preview.items)).toEqual(read(p.items))
    expect(read(after.preview.items).map((row) => row[0])).toEqual([
      day,
      '2030-04-18',
      '2030-04-19',
      '2030-04-20',
      '2030-04-23',
    ])
  })
  it('preserves metadata-only changes, completion and reminders without pinning a zoned repeat to the importing device', () => {
    const row = newTask('work', day, 540, 'Reading')
    row.rule = 'FREQ=DAILY;COUNT=4'
    row.timeZone = 'Asia/Tokyo'
    row.priority = 3
    row.tags = ['first', 'comma,inside', 'λ']
    row.reminder = true
    row.remindBefore = 35
    row.skip['2030-04-16'] = {
      done: true,
      completedOn: '2030-04-17',
      priority: 0,
      tags: [],
      reminder: false,
    }
    row.skip['2030-04-17'] = { title: 'Review' }
    const note = { ...newTask('work', null, null, 'A note', 1, 'note'), notes: 'Words' }
    const archived = { ...newTask('work', day, null, 'Later'), abandoned: true }
    const result = reopen({ ...empty(), tasks: [row, note, archived] }).preview.items
    expect(result[0]).toMatchObject({
      kind: 'task',
      priority: 3,
      tags: row.tags,
      reminder: true,
      remindBefore: 35,
    })
    expect(result[0].skip['2030-04-16']).toMatchObject({
      done: true,
      tags: [],
      priority: 0,
      reminder: false,
      completedOn: '2030-04-17',
    })
    expect(result[0].skip['2030-04-17']).toEqual({ title: 'Review' })
    expect(result[1]).toMatchObject({ kind: 'note', date: null, notes: 'Words' })
    expect(result[2]).toMatchObject({ kind: 'task', date: day, abandoned: true })
  })
  it('recognises original UIDs across filenames, preserves edits, and does not create an empty source or list', () => {
    const p = readSource(ics(lesson).replace('X-WR-CALNAME:Field work', ''), 'first.ics')
    const first = importSource(empty(), p).data
    first.tasks[0].title = 'Local edit'
    const second = readSource(ics(lesson).replace('X-WR-CALNAME:Field work', ''), 'renamed.ics')
    const plan = importSource(first, second)
    expect(plan).toMatchObject({ added: 0, existing: 1 })
    expect(plan.data).toBe(first)
    const third = importSource(first, {
      ...second,
      items: [...second.items, ...parse(lesson.replace('one', 'two')).items],
    })
    expect(third).toMatchObject({ added: 1, existing: 1 })
    expect(third.data.tasks[0].title).toBe('Local edit')
    expect(third.data.tasks[1].list).toBe(first.tasks[0].list)
    expect(third.data.sources).toHaveLength(1)
    const exported = reopen(third.data)
    expect(exported.text).toContain('UID:one\r\n')
    expect(importSource(third.data, exported.preview).data).toBe(third.data)
  })
  it('recognises local task and note identities on reimport, keeping Markdown title ordinals scoped to a list', () => {
    const a = importSource(empty(), readSource('- [ ] Buy tea\n- [ ] Buy tea', 'A.md'))
    const b = importSource(a.data, readSource('- [ ] Buy tea', 'B.md'))
    expect(b.added).toBe(1)
    b.data.tasks.push(
      newTask('work', day, 600, 'Shipment'),
      newTask('study', null, null, 'Idea', 1, 'note'),
    )
    const exported = reopen(b.data)
    const plan = importSource(b.data, exported.preview)
    expect(plan).toMatchObject({ added: 0, existing: 5 })
    expect(plan.data).toBe(b.data)
  })
})
it('preserves independent additional starts and never extends a counted branch beyond its original end', () => {
  const p = parse(
    'UID:week\nDTSTART:20300415T090000\nDURATION:PT30M\nRRULE:FREQ=DAILY;COUNT=2\nRDATE:20300418T131500,20300428T120000',
  )
  const s = importSource(empty(), p).data
  s.tasks[0].until = '2030-04-20'
  const result = readSource(exportIcs(s), 'week.ics')
  expect(result.skipped).toBe(0)
  expect(expand(result.items, day, '2030-04-30').map((o) => [o.date, o.start])).toEqual([
    [day, 540],
    ['2030-04-16', 540],
    ['2030-04-18', 795],
  ])
})

describe('reviewing the file before adding entries', () => {
  it('distinguishes invalid dates and duplicate lines, preserving their source locations', () => {
    const preview = readSource(
      '\n- [ ] Walk @due(2030-04-15)\n- [ ] Review @due(2030-04-31)\n- [ ] Walk @due(2030-04-15)\n- [x] Walk @due(2030-04-15)\n- [ ] Walk @due(2030-04-16)',
      'day.md',
    )
    expect(preview.issues).toMatchObject([{ reason: 'date', line: 3 }])
    expect(preview.items).toHaveLength(4)
    expect([...preview.duplicateLines!]).toEqual([preview.items[1].id])
    expect(preview.lines?.get(preview.items[1].id)).toBe(4)
  })
  it('imports into an existing list without adding a list or losing the source identity', () => {
    const first = importSource(empty(), parse(lesson), undefined, 'work')
    expect(first.data.lists).toHaveLength(3)
    expect(first.data.tasks[0].list).toBe('work')
    expect(restore(backup(first.data))).toEqual(first.data)
    const next = importSource(
      first.data,
      parse(lesson, lesson.replace('one', 'two')),
      undefined,
      'study',
    )
    expect(next.data.tasks.map((row) => row.list)).toEqual(['work', 'study'])
    expect(next.already.map((row) => row.uid)).toEqual(['one'])
    expect(next.extra.map((row) => row.uid)).toEqual(['two'])
    expect(next.data.sources).toEqual([
      { ...first.data.sources[0], updated: next.data.sources[0].updated },
    ])
    const hidden = empty()
    hidden.lists[1].archived = true
    expect(() => importSource(hidden, parse(lesson), undefined, 'work')).toThrow('missing list')
  })
  it('separates duplicate, cancelled and unsupported calendar entries', () => {
    const file = parse(lesson, lesson, 'UID:skip\nSTATUS:CANCELLED', 'UID:bad\nSUMMARY:Incomplete')
    expect(file.issues.map((row) => row.reason)).toEqual(['duplicate', 'cancelled', 'invalid'])
  })
})
