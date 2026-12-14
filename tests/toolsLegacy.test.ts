import { describe, it, expect } from 'vitest'
import { empty, expand, type Snapshot } from '../src/model'
import { backup, restore } from '../src/imports'
import { legacyText, localId } from '../src/toolsId'
import { readCountdowns, readSessions } from '../src/deskLogic'
import { previewLegacy } from '../src/toolsLegacy'

const date = '2030-04-15'
const stamp = '2030-04-15T07:00:00Z'
const at = String(Date.parse(stamp) / 1000)
const pid = 'old-list-id'
const entry = { id: 'series', at, start: 600, end: 660, allDay: false }
const frame = { id: 'box', label: 'Afternoon', pid, date, start: 900, end: 1020, listOnly: true }
const series = {
  id: 'series',
  pid,
  title: 'Practice',
  status: 0,
  priority: 5,
  body: 'Description',
  start: stamp,
  end: '2030-04-15T08:00:00Z',
  allDay: false,
  recurrence: {
    timeZone: 'Europe/Moscow',
    repeatFlag: 'RRULE:FREQ=DAILY;UNTIL=20300420',
    repeatFrom: 1,
    exDates: ['2030-04-16T22:00:00Z'],
  },
  reminders: ['TRIGGER:-PT15M'],
  ticktickSnapshot: {
    id: 'series',
    columnId: 'column',
    tags: ['music', 'draft', 'music'],
    sortOrder: 3000,
    items: [
      { id: 'secret-row', sortOrder: 20, title: 'Play', status: 0 },
      { sortOrder: 10, title: 'Listen', status: 1 },
    ],
    account: 'never-keep',
    token: 'never-keep',
    version: 'never-keep',
    url: 'https://example.test/never-keep',
  },
}
const sample = {
  calendarSchema: 1,
  calendarPickers: {
    projectOrder: ['extra', pid],
    sections: { [pid]: { column: 'In progress' } },
    projectFolders: { [pid]: 'f' },
    folders: { f: 'Skills' },
    listViews: { [pid]: 'board' },
    archivedProjects: { closed: 'Archive' },
    inbox: 'inbox123',
  },
  tasks: {
    series,
    child: {
      id: 'child',
      pid,
      title: 'Chords',
      parent: 'series',
      priority: 3,
      items: [{ title: 'A', done: true }],
      status: 0,
    },
    note: {
      id: 'note',
      pid,
      title: 'Notes',
      body: 'Intro',
      ticktickSnapshot: { kind: 'NOTE' },
      status: 0,
    },
    historical: {
      id: 'historical',
      pid: 'closed',
      title: 'Finished',
      status: 2,
      historyOnly: true,
      ticktickSnapshot: { completedTime: stamp },
    },
    abandoned: { id: 'abandoned', pid, title: 'Old', status: -1 },
  },
  week: {
    projects: { [pid]: 'Studio', extra: 'Empty' },
    days: [
      {
        date,
        entries: [entry],
        zones: [{ label: 'Study', pid, start: 600, end: 660, members: [['series', at]] }],
      },
    ],
  },
  blocks: [frame],
  account: 'never-keep',
  password: 'never-keep',
  sources: [{ url: 'https://example.test/never-keep' }],
}
function read(raw: unknown, data = empty()) {
  const result = previewLegacy(data, JSON.stringify(raw))
  expect(result).not.toBeNull()
  return result!
}
function compatible(data: Snapshot) {
  expect(restore(backup(data))).toEqual(data)
}

describe('filling in lists created from unnamed history', () => {
  const history = {
    schema: 2,
    periods: { week: [{ id: 'prior', projectId: pid, title: 'Read the score', completedTime: stamp }] },
  }
  const full = {
    calendarSchema: 1,
    week: { projects: { [pid]: 'Studio' }, days: [] },
    calendarPickers: { sections: { [pid]: { first: 'Rehearsal', second: 'Concert' } } },
    tasks: {},
  }
  const id = localId('list', pid)
  const section = (key: string, title: string) => ({ id: localId('section', id, key), title })
  const sections = [section('first', 'Rehearsal'), section('second', 'Concert')]

  it('previews a list-only update after a backup and produces the same sections in either order', () => {
    const saved = restore(backup(read(history, empty(true)).data))
    const placeholder = 'Импортированный список 1'
    expect(saved.lists.at(-1)).toMatchObject({ title: placeholder, provisionalTitle: placeholder })
    saved.settings[0].language = 'en'
    const preview = read(full, saved)
    expect(preview).toMatchObject({
      added: 0,
      lists: 0,
      listUpdates: [
        { id, previousTitle: placeholder, title: 'Studio', sections: ['Rehearsal', 'Concert'] },
      ],
    })
    expect(saved.lists.at(-1)?.title).toBe(placeholder)
    expect(saved.lists.at(-1)?.sections).toBeUndefined()
    expect(preview.data.tasks).toBe(saved.tasks)
    expect(preview.data.lists.at(-1)).toMatchObject({ id, title: 'Studio', sections })
    expect(preview.data.lists.at(-1)).not.toHaveProperty('provisionalTitle')
    const reverse = read(history, read(full, empty(true)).data)
    expect(reverse.listUpdates).toEqual([])
    expect(reverse.data.lists).toEqual(preview.data.lists)
    expect(reverse.data.tasks).toEqual(preview.data.tasks)
    const restored = restore(backup(preview.data))
    expect(read(history, restored).data).toBe(restored)
    expect(read(full, restored).data).toBe(restored)
  })

  it('retains user names, sections, task edits and list settings and appends missing sections only once', () => {
    const saved = read(history).data
    const local = saved.lists.at(-1)!
    Object.assign(local, {
      title: 'Local music',
      folder: 'Hobbies',
      view: { mode: 'timeline' },
      hidden: true,
      archived: true,
      sections: [section('first', 'My title'), { id: 'manual', title: 'Private' }],
    })
    saved.tasks[0].title = 'My revision'
    const before = structuredClone(saved)
    const preview = read(full, saved)
    expect(saved).toEqual(before)
    expect(preview.listUpdates).toEqual([
      { id, previousTitle: 'Local music', title: 'Local music', sections: ['Concert'] },
    ])
    const expected = { ...local, sections: [...local.sections!, sections[1]] }
    delete expected.provisionalTitle
    expect(preview.data.lists.at(-1)).toEqual(expected)
    expect(preview.data.tasks[0].title).toBe('My revision')
    const restored = restore(backup(preview.data))
    restored.lists.at(-1)!.sections!.pop()
    expect(read(full, restored).data).toBe(restored)
  })

  it('assigns newly imported tasks to the new section and leaves local archive status unchanged', () => {
    const saved = read(history).data
    const preview = read(
      {
        ...full,
        calendarPickers: { ...full.calendarPickers, archivedProjects: { [pid]: 'Studio' } },
        tasks: { rehearse: { pid, title: 'Dress rehearsal', columnId: 'first', status: 2 } },
      },
      saved,
    )
    expect(preview.data.lists.at(-1)?.archived).toBeUndefined()
    expect(preview.data.tasks.at(-1)?.section).toBe(sections[0].id)
    expect(preview.data.tasks[0]).toBe(saved.tasks[0])
    compatible(preview.data)
  })

  it('does not infer provisional state from titles, ordinary lists, weekly snapshots or unrelated IDs', () => {
    const saved = read(history).data
    expect(read({ ...full.week, tasks: {} }, saved).data).toBe(saved)
    expect(
      read({ ...full, calendarPickers: {}, week: { projects: { other: 'Other' } } }, saved).data
        .lists[3],
    ).toBe(saved.lists[3])
    delete saved.lists.at(-1)!.provisionalTitle
    expect(read(full, saved).data).toBe(saved)
    const named = read({
      ...history,
      periods: { week: [{ ...history.periods.week[0], project: 'Private name' }] },
    }).data
    expect(named.lists.at(-1)?.provisionalTitle).toBeUndefined()
    expect(read(full, named).data).toBe(named)
  })

  it('uses distinct temporary names and consumes a matching marker even when the user has renamed the list', () => {
    const saved = read(history).data
    const second = read(
      {
        ...history,
        periods: { week: [{ ...history.periods.week[0], id: 'other', projectId: 'other' }] },
      },
      saved,
    ).data
    expect(second.lists.slice(-2).map((l) => l.provisionalTitle)).toEqual([
      'Imported list 1',
      'Imported list 2',
    ])
    second.lists[3].title = 'Keep this name'
    const result = read({ ...full, calendarPickers: {} }, second)
    expect(result.listUpdates).toEqual([
      { id, previousTitle: 'Keep this name', title: 'Keep this name', sections: [] },
    ])
    expect(result.data.lists[3]).not.toHaveProperty('provisionalTitle')
    expect(result.data.lists[4]).toBe(second.lists[4])
    expect(read(full, result.data).data).toBe(result.data)
  })
})

describe('one-off Obsidian calendar import', () => {
  it('only recognizes legacy formats and leaves native backups to the normal restore path', () => {
    for (const text of [
      '',
      'not JSON',
      'null',
      '{}',
      '[]',
      '{"tasks":{},"calendarSchema":2}',
      backup(empty()),
    ])
      expect(previewLegacy(empty(), text)).toBeNull()
    expect(previewLegacy(empty(), '\ufeff' + JSON.stringify(sample))?.added).toBe(5)
  })
  it('maps lists, empty sections, notes, subtask chains, checklist order, repeats and explicit blocks', () => {
    const initial = empty()
    const result = read(sample, initial)
    expect(result).toMatchObject({
      added: 5,
      lists: 3,
      blocks: 2,
      skipped: 0,
      pending: false,
      warnings: [],
    })
    expect(initial.tasks).toHaveLength(0)
    expect(initial.lists).toHaveLength(3)
    const s = result.data
    const [emptyList, studio, closed] = s.lists.slice(3)
    expect(emptyList.title).toBe('Empty')
    expect(studio).toMatchObject({
      title: 'Studio',
      folder: 'Skills',
      view: { mode: 'board' },
      sections: [{ title: 'In progress' }],
    })
    expect(closed.archived).toBe(true)
    const [parent, child, note, history, gone] = s.tasks
    expect(parent).toMatchObject({
      date,
      start: 600,
      duration: 60,
      priority: 3,
      notes: 'Description',
      list: studio.id,
      tags: ['music', 'draft'],
      timeZone: 'Europe/Moscow',
      section: studio.sections![0].id,
      rank: 3000,
      checks: [
        { title: 'Listen', done: true },
        { title: 'Play', done: false },
      ],
      repeatFrom: 'completion',
      rule: 'FREQ=DAILY',
      until: '2030-04-20',
      skip: { '2030-04-17': null },
      reminder: true,
      remindBefore: 15,
    })
    expect(expand([parent], date, '2030-04-28')).toHaveLength(5)
    expect(child).toMatchObject({
      parent: parent.id,
      priority: 2,
      checks: [{ title: 'A', done: true }],
      date: null,
    })
    expect(note).toMatchObject({ kind: 'note', notes: 'Intro', date: null })
    expect(history).toMatchObject({
      list: closed.id,
      done: true,
      completedOn: date,
      completedUndated: true,
      start: null,
    })
    expect(gone).toMatchObject({ abandoned: true, done: false })
    expect(s.blocks[0]).toMatchObject({ members: null, list: studio.id, title: 'Afternoon' })
    expect(s.blocks[1]).toMatchObject({ members: [parent.id + '@' + date], list: studio.id })
    expect(s.sources).toEqual([])
    expect(JSON.stringify(result)).not.toMatch(
      /never-keep|inbox123|old-list-id|secret-row|https?:|ticktickSnapshot/,
    )
    compatible(s)
  })
  it('adds new IDs without overwriting local renames, moved tasks or deleted sections', () => {
    const s = read(sample).data
    s.tasks[0].title = 'My revision'
    s.tasks[0].priority = 0
    s.lists[4].title = 'My studio'
    s.lists[4].sections = []
    s.blocks[0].start = 890
    const same = read(sample, s)
    expect(same).toMatchObject({ added: 0, existing: 5, lists: 0, blocks: 0 })
    expect(same.data).toBe(s)
    const changed = read(
      { ...sample, tasks: { ...sample.tasks, extra: { pid, title: 'New', columnId: 'column' } } },
      s,
    )
    expect(changed).toMatchObject({ added: 1, existing: 5, lists: 0, blocks: 0 })
    expect(changed.data.tasks[0]).toMatchObject({ title: 'My revision', priority: 0 })
    expect(changed.data.tasks[5].section).toBeUndefined()
    expect(changed.data.lists[4].title).toBe('My studio')
    expect(changed.data.blocks[0].start).toBe(890)
    compatible(changed.data)
  })
  it('handles weekly snapshots and repeated cached history without inventing future data', () => {
    const weekly = read({ ...sample.week, tasks: sample.tasks })
    expect(weekly.added).toBe(5)
    const day = { date, entries: [{ ...entry, completed: true }], zones: [] }
    const archive = {
      schema: 1,
      day,
      checked: Date.parse(stamp),
      account: 'never-keep',
      projects: sample.week.projects,
      tasks: { series: { ...series, start: '2030-03-10T07:00:00Z', end: '2030-03-10T08:00:00Z' } },
    }
    const imported = read(archive)
    expect(imported.data.tasks[0]).toMatchObject({ start: 600, date, rule: '', done: true })
    expect(read(archive, imported.data).added).toBe(0)
    expect(read({ ...archive, day: { ...day, pending: true } })).toMatchObject({
      added: 0,
      lists: 0,
      pending: true,
    })
    expect(read({ ...archive, day: { ...day, historyPreview: true } })).toMatchObject({
      added: 0,
      lists: 0,
    })
    compatible(imported.data)
  })
  it.each(['calendar first', 'history first'])(
    'keeps a late completion separate from the next open occurrence (%s)',
    (order) => {
      const calendar = {
        calendarSchema: 1,
        week: { projects: { [pid]: 'Studio' }, days: [] },
        tasks: {
          series: { id: 'series', pid, title: 'Practice', start: stamp, repeatFlag: 'RRULE:FREQ=DAILY' },
        },
      }
      const history = {
        schema: 2,
        periods: {
          week: [
            {
              id: 'series',
              projectId: pid,
              title: 'Practice',
              startDate: '2030-04-14T07:00:00Z',
              completedTime: stamp,
            },
          ],
        },
      }
      const [first, second] = order === 'calendar first' ? [calendar, history] : [history, calendar]
      const result = read(second, read(first).data)
      expect(result).toMatchObject({ added: 1, existing: 0 })
      expect(result.data.tasks).toHaveLength(2)
      expect(result.data.tasks.find((t) => !t.done)).toMatchObject({ date, rule: 'FREQ=DAILY' })
      expect(result.data.tasks.find((t) => t.done)).toMatchObject({
        date: '2030-04-14',
        completedOn: date,
        rule: '',
      })
      const reopened = restore(backup(result.data))
      for (const file of [calendar, history]) {
        const again = read(file, reopened)
        expect(again).toMatchObject({ added: 0, existing: 1 })
        expect(again.data).toBe(reopened)
      }
    },
  )
  it('matches a completed task across files without merging a different occurrence completed the same day', () => {
    const finished = {
      id: 'past',
      title: 'Practice',
      projectId: pid,
      startDate: stamp,
      completedTime: stamp,
    }
    const saved = read({ calendarSchema: 1, tasks: { past: { ...finished, status: 2 } } }).data
    const earlier = {
      ...finished,
      startDate: '2030-04-14T07:00:00Z',
      completedTime: '2030-04-15T06:00:00Z',
    }
    const history = { schema: 2, periods: { week: [finished, earlier] } }
    const result = read(history, saved)
    expect(result).toMatchObject({ added: 1, existing: 1 })
    expect(result.data.tasks.map((t) => t.date)).toEqual([date, '2030-04-14'])
    expect(read(history, result.data).data).toBe(result.data)
  })
  it('keeps distinct completed instances and skips overlaps between history periods', () => {
    const row = {
      projectId: pid,
      id: 'past',
      title: 'Practice',
      completedTime: stamp,
      content: 'Review',
    }
    const input = {
      schema: 2,
      day: date,
      periods: { first: [row], second: [row, { ...row, completedTime: '2030-04-18T07:00:00Z' }] },
    }
    const result = read(input)
    expect(result).toMatchObject({ added: 2, existing: 1, lists: 1 })
    expect(result.data.tasks.map((t) => t.completedOn)).toEqual([date, '2030-04-18'])
    expect(result.data.tasks.every((t) => t.done && t.completedUndated)).toBe(true)
    result.data.tasks[0].completedOn = undefined
    result.data.tasks[0].done = false
    expect(read(input, result.data).data).toBe(result.data)
    compatible(result.data)
  })
  it('distinguishes scheduled days completed at exactly the same instant in a batch', () => {
    const row = { projectId: pid, id: 'bulk', title: 'Practice', completedTime: stamp }
    const input = {
      schema: 2,
      periods: {
        first: [
          { ...row, startDate: '2030-04-14T07:00:00Z' },
          { ...row, startDate: '2030-04-15T07:00:00Z' },
        ],
      },
    }
    const result = read(input)
    expect(result.data.tasks.map((t) => t.date)).toEqual(['2030-04-14', date])
    expect(read(input, result.data).data).toBe(result.data)
  })
  it('does not execute or trust projected writes, conflicts, deleted tasks or queued aliases', () => {
    const outbox = {
      schema: 1,
      entries: [
        { op: 'create', status: 'sending', req: { id: 'local', title: 'never-keep' } },
        { op: 'delete', status: 'pending', req: { id: 'child' } },
      ],
      aliases: { local: 'series' },
      blocks: [frame],
    }
    const pending = read(outbox)
    expect(pending).toMatchObject({ added: 0, pending: true, blocks: 1 })
    expect(JSON.stringify(pending)).not.toContain('never-keep')
    const result = read(
      {
        ...sample,
        outbox,
        tasks: {
          ...sample.tasks,
          note: { ...sample.tasks.note, localStatus: 'conflict' },
          gone: { pid, title: 'gone', deleted: true },
        },
      },
      empty(true),
    )
    expect(result).toMatchObject({ added: 2, skipped: 4, pending: true, blocks: 2 })
    expect(result.warnings.join(' ')).toContain('Неподтверждённые')
    expect(JSON.stringify(result)).not.toContain('never-keep')
    expect(result.data.tasks.map((t) => t.title)).toEqual(['Finished', 'Old'])
    compatible(result.data)
  })
  it('imports local blocks independently and keeps both list-only and all-list ranges', () => {
    const blocks = [
      frame,
      { ...frame, id: 'second', listOnly: false },
      { ...frame, id: 'bad', end: 850 },
    ]
    const result = read(blocks)
    expect(result).toMatchObject({ added: 0, lists: 1, blocks: 2, skipped: 1 })
    expect(result.data.blocks.map((b) => !!b.allLists)).toEqual([false, true])
    expect(read({ 'jery-calendar-blocks': blocks }, result.data).blocks).toBe(0)
    compatible(result.data)
  })
  it('discards malformed rows, breaks cycles and keeps one event for unsupported recurrence', () => {
    const input = {
      calendarSchema: 1,
      tasks: {
        a: {
          pid,
          title: 'A',
          parent: 'b',
          start: stamp,
          repeatFlag: 'RRULE:FREQ=MINUTELY',
          timeZone: 'invalid/location',
        },
        b: { pid, title: 'B', parent: 'a', priority: { toString: 0 } },
        c: { pid, title: 'C', start: '2030-13-40' },
        d: { pid, title: 'D', start: '2030-04-15', end: '2030-04-18', allDay: true },
        e: null,
      },
    }
    const result = read(input)
    expect(result).toMatchObject({ added: 3, skipped: 2 })
    expect(result.data.tasks[0].rule).toBe('')
    expect(result.data.tasks[1].parent).toBeUndefined()
    expect(result.data.tasks[2]).toMatchObject({ start: null, duration: 4320 })
    expect(result.warnings.join(' ')).toMatch(/cyclic/)
    compatible(result.data)
  })
  it('normalizes reminders, daylight-saving times and local end limits', () => {
    const task = {
      ...series,
      timeZone: 'America/New_York',
      start: '2026-03-08T06:30:00Z',
      end: '2026-03-08T07:30:00Z',
      repeatFlag: 'RRULE:FREQ=WEEKLY;BYDAY=SU;UNTIL=20260322T040000Z',
      reminders: ['TRIGGER:-P1D', 'TRIGGER:-PT15M'],
    }
    const result = read({ calendarSchema: 1, tasks: { series: task } })
    expect(result.data.tasks[0]).toMatchObject({
      start: 90,
      duration: 60,
      until: '2026-03-21',
      timeZone: 'America/New_York',
      remindBefore: 1440,
    })
    expect(result.warnings.join(' ')).toContain('one supported reminder')
    compatible(result.data)
  })
  it('filters destinations, untrusted account metadata, credentials and oversized labels', () => {
    const detail =
      'Text https://example.test/private secret=never-keep Authorization: Bearer never-keep acct@example.test'
    const result = read({
      calendarSchema: 1,
      tasks: { note: { ...sample.tasks.note, body: detail, title: 'x'.repeat(650) } },
    })
    expect(result.data.tasks[0].title).toHaveLength(500)
    expect(result.data.tasks[0].notes).toContain('Text')
    expect(JSON.stringify(result)).not.toMatch(/https:|example.test|never-keep|@/)
    expect(legacyText('obsidian://path?token=never-keep', 60)).toBe('[…]')
    compatible(result.data)
  })
  it('shares stable local identifiers for countdowns, focus sessions, and calendar journal entries', () => {
    const ms = Date.parse(stamp)
    const extras = {
      countdown: [{ id: 'series', title: 'Milestone', date, kind: 'countdown' }],
      focusHistory: [
        {
          id: 'old-session',
          mode: 'stopwatch',
          task: { id: 'series', pid, title: 'Practice' },
          startedAt: ms,
          endedAt: ms + 60000,
          durationMs: 60000,
          segments: [[ms, ms + 60000]],
          targetMs: null,
        },
      ],
      activity: { rows: { Music: [{ id: 'series', title: 'Practice', date, path: 'never-keep' }] } },
      sleepWeek: {
        days: [{ date, done: { spans: [['2030-04-14T23:00:00+03:00', '2030-04-15T06:00:00+03:00']] } }],
      },
    }
    const result = read({ ...sample, ...extras })
    const data = result.data
    expect(result).toMatchObject({ countdowns: 1, sessions: 1, journal: 1 })
    expect(data.sessions[0].task).toMatchObject({ id: data.tasks[0].id, list: data.tasks[0].list })
    expect(data.journal[0]).toMatchObject({
      id: date,
      sleepSpans: [[-60, 360]],
      activity: [{ area: 'Music', id: data.tasks[0].id }],
    })
    expect(data.countdowns[0].id).toBe(localId('countdown', 'series'))
    expect(readSessions(JSON.stringify(extras), data.sessions)).toEqual([])
    expect(readCountdowns(JSON.stringify(extras), data.countdowns)).toEqual([])
    expect(read({ ...sample, ...extras }, data).data).toBe(data)
    expect(JSON.stringify(data)).not.toContain('never-keep')
    compatible(data)
  })
})
