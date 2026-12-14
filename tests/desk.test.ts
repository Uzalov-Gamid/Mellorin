import { describe, expect, it } from 'vitest'
import { empty, expand, newTask, occurrence, sumDays, type Snapshot } from '../src/model'
import { backup, restore } from '../src/imports'
import { readJournal, mergeJournal } from '../src/deskHistory'
import { localId } from '../src/toolsId'
import { changes } from '../src/storage'
import { countdownSchema, timerSchema, type Countdown } from '../src/deskData'
import {
  advanceTimer,
  countOnDay,
  deadline,
  eventDate,
  firstWindow,
  initialTimer,
  liveTotals,
  markerTitle,
  measured,
  mergeMarkers,
  overview,
  readCountdowns,
  readPrayers,
  readSessions,
  timerLabel,
  upcoming,
} from '../src/deskLogic'
import {
  activityMap,
  activityRecords,
  estimate,
  journalRow,
  book,
  dayPlan,
  energyTarget,
  fitTask,
  freeWindows,
  sleepSummary,
  sleepWeek,
  summarizeSleep,
  writeJournal,
} from '../src/deskPlan'

const day = '2030-04-15'
const minute = 60000
const at = (n: number) => new Date(day + 'T00:00:00').getTime() + n * minute
const prayers = JSON.stringify({
  date: day,
  times: { Фаджр: '05:15', Зухр: '12:00', Аср: '15:45', Магриб: '18:30', Иша: '20:00' },
})
const birthday: Countdown = { id: 'birthday', kind: 'birthday', date: '2008-02-29', title: 'Leap Day' }
const next = (s: Snapshot, action: Parameters<typeof advanceTimer>[1], n: number) =>
  advanceTimer(s, action, at(n), () => String(n))
const state = (s: Snapshot) => s.settings[0].timer!
const active = (s: Snapshot) => state(s).active!

describe('local focus timer', () => {
  it('resumes work after pausing and restart and finishes at the original deadline, not at a later app launch', () => {
    const initial = initialTimer()
    expect(timerLabel(initial, at(0))).toBe('60:00')
    const timer = next(empty(), { type: 'task', task: { id: 't', title: 'Sketch' } }, 0)
    const start = next(timer, { type: 'start', mode: 'pomo' }, 1)
    const pause = next(start, { type: 'pause', id: '1' }, 16)
    const switched = next(pause, { type: 'mode', mode: 'stopwatch' }, 21)
    expect(measured(active(switched), at(41))).toBe(15 * minute)
    expect(timerLabel(state(switched), at(41))).toBe('00:00')
    expect(next(switched, { type: 'start', mode: 'stopwatch' }, 41)).toBe(switched)
    const again = next(restore(backup(switched)), { type: 'resume', id: '1' }, 46)
    expect(deadline(active(again))).toBe(at(91))
    const result = next(again, { type: 'settle', id: '1' }, 121)
    expect(state(result).active).toBeNull()
    expect(result.sessions[0]).toMatchObject({
      durationMs: 60 * minute,
      endedAt: at(91),
      segments: [
        [at(1), at(16)],
        [at(46), at(91)],
      ],
      task: { id: 't', title: 'Sketch' },
    })
    expect(next(result, { type: 'settle', id: '1' }, 141)).toBe(result)
    expect(
      changes(again, result)
        .map((r) => r.bucket)
        .sort(),
    ).toEqual(['sessions', 'settings'])
  })
  it('rejects invalid durations, repeated clicks, stale commands and a pause at the deadline', () => {
    const base = empty()
    for (const n of [0, -1, 1.3, Infinity, Number.NaN, 999999])
      expect(next(base, { type: 'duration', minutes: n }, 0)).toBe(base)
    const start = next(base, { type: 'start', mode: 'pomo' }, 0)
    expect(next(start, { type: 'start', mode: 'pomo' }, 40)).toBe(start)
    expect(next(start, { type: 'finish', id: 'previous' }, 44)).toBe(start)
    const completed = next(start, { type: 'pause', id: '0' }, 60)
    expect(state(completed).active).toBeNull()
    expect(completed.sessions).toHaveLength(1)
    const fresh = next(completed, { type: 'start', mode: 'pomo' }, 64)
    expect(next(fresh, { type: 'finish', id: '0' }, 65)).toBe(fresh)
    expect(
      timerSchema.safeParse({ ...state(fresh), active: { ...active(fresh), targetMs: null } }).success,
    ).toBe(false)
  })
  it('crosses midnight using only recorded segments and excludes incomplete Pomodoros from the count', () => {
    let s = next(empty(), { type: 'duration', minutes: 10 }, -10)
    s = next(s, { type: 'start', mode: 'pomo' }, -5)
    s = next(s, { type: 'pause', id: '-5' }, -2)
    s = next(s, { type: 'resume', id: '-5' }, 2)
    expect(liveTotals(overview([], day), active(s), at(4))).toMatchObject({
      todayMs: 2 * minute,
      totalMs: 5 * minute,
    })
    s = next(s, { type: 'finish', id: '-5' }, 4)
    expect(overview(s.sessions, day)).toMatchObject({
      todayMs: 2 * minute,
      totalMs: 5 * minute,
      todayPomos: 0,
      totalPomos: 0,
    })
    s = next(s, { type: 'start', mode: 'pomo' }, 15)
    s = next(s, { type: 'settle', id: '15' }, 60)
    expect(overview(s.sessions, day)).toMatchObject({
      todayMs: 12 * minute,
      totalMs: 15 * minute,
      todayPomos: 1,
      totalPomos: 1,
    })
  })
  it('retains the hour part of a long stopwatch and skips empty sessions', () => {
    const timer = next(empty(), { type: 'mode', mode: 'stopwatch' }, 1)
    const s = next(timer, { type: 'start', mode: 'stopwatch' }, 1)
    expect(timerLabel(state(s), at(76) + 2000)).toBe('1:15:02')
    expect(next(s, { type: 'finish', id: '1' }, 1).sessions).toEqual([])
  })
  it('imports local history once and honours its own duration even when recorded boundaries are rounded', () => {
    const imported = {
      id: 'record',
      mode: 'pomo',
      startedAt: at(-10),
      endedAt: at(10),
      durationMs: 10 * minute - 200,
      targetMs: 60 * minute,
      pomoCount: 1,
      segments: [
        [at(-10), at(-5)],
        [at(5), at(10)],
      ],
    }
    const text = JSON.stringify({ focusHistory: [imported, imported] })
    const rows = readSessions(text, [])
    expect(rows).toHaveLength(1)
    expect(overview(rows, day)).toMatchObject({
      todayMs: 5 * minute - 100,
      totalMs: 10 * minute - 200,
      todayPomos: 1,
      totalPomos: 1,
    })
    expect(readSessions(text, rows)).toEqual([])
    expect(() => readSessions(JSON.stringify([{ ...imported, segments: [[10, 3]] }]), [])).toThrow()
  })
})

describe('countdowns and dated markers', () => {
  it('accepts a yearless birthday only for valid month and day and measures leap-day anniversaries', () => {
    expect(eventDate(birthday, '2027-02-26')).toEqual({ on: '2027-02-28', days: 2, age: 19 })
    expect(eventDate(birthday, '2027-03-01')).toEqual({ on: '2028-02-29', days: 365, age: 20 })
    expect(eventDate({ ...birthday, date: '02-29' }, '2028-02-28')).toEqual({
      on: '2028-02-29',
      days: 1,
      age: null,
    })
    for (const [year, lastDay] of [
      [2000, '29'],
      [2031, '28'],
      [2100, '28'],
    ] as const) {
      expect(eventDate({ ...birthday, date: '02-29' }, year + '-02-27')).toEqual({
        on: year + '-02-' + lastDay,
        days: Number(lastDay) - 27,
        age: null,
      })
    }
    expect(eventDate(birthday, '2007-12-31')).toMatchObject({ on: '2008-02-29', age: 0 })
    for (const date of ['', '0000-01-01', '2027-02-29', '04-31', '00-01', '2-29', '2030-01-01\n'])
      expect(countdownSchema.safeParse({ ...birthday, date }).success).toBe(false)
    expect(countdownSchema.safeParse({ ...birthday, kind: 'countdown', date: '02-29' }).success).toBe(
      false,
    )
  })
  it('preserves local pins on reimport and limits grid events to the chosen civil year', () => {
    const rows = readCountdowns(
      JSON.stringify({
        local: [birthday, { id: 'opening', kind: 'countdown', title: 'Opening', date: '2027-03-01' }],
      }),
      [],
    )
    const s = empty()
    rows[0].pinned = true
    s.countdowns = rows
    expect(countOnDay(s, '2027-02-28')).toBe(0)
    s.settings[0].showCountdowns = true
    expect(countOnDay(s, '2027-02-28')).toBe(1)
    expect(countOnDay(s, '2028-02-28')).toBe(0)
    expect(countOnDay(s, '2028-02-29')).toBe(1)
    expect(countOnDay(s, '2028-03-01')).toBe(0)
    expect(upcoming(rows, '2027-03-01')[0]).toMatchObject({
      id: localId('local-countdown', 'birthday'),
      pinned: true,
    })
    expect(readCountdowns(JSON.stringify({ local: [birthday] }), rows)).toEqual([])
    expect(restore(backup(s))).toEqual(s)
  })
  it('validates all five prayer times before replacing the selected day', () => {
    const s = empty(),
      records = readPrayers(prayers)
    expect(records.map((m) => m.minute)).toEqual([315, 720, 945, 1110, 1200])
    expect(markerTitle(records[1], false)).toBe('Dhuhr')
    s.markers = mergeMarkers(s, records)
    const revised = readPrayers(prayers.replace('05:15', '05:19'))
    s.markers = mergeMarkers(s, revised)
    expect(s.markers).toHaveLength(5)
    expect(s.markers[0].minute).toBe(319)
    expect(mergeMarkers(s, readPrayers(prayers.replace(day, '2030-04-16')))).toHaveLength(10)
    for (const text of [
      prayers.replace('05:15', '25:15'),
      prayers.replace(day, '2030-02-29'),
      prayers.replace('Фаджр', '???'),
      'null',
      '{}',
    ])
      expect(() => readPrayers(text)).toThrow()
    expect(restore(backup(s))).toEqual(s)
  })
  it('calculates the first actual free minute after a marker even outside planning hours', () => {
    const gaps = freeWindows(
      [
        { start: 0, end: 1440, allDay: true },
        { start: 406, end: 470 },
      ],
      [],
    )
    expect(firstWindow(gaps, 385)).toEqual([385, 406])
    expect(firstWindow(gaps, 406)).toEqual([470, 1440])
    expect(firstWindow(gaps, 1439)).toEqual([1439, 1440])
    expect(
      freeWindows(
        [
          { start: -15, end: 402.5 },
          { start: 406.8, end: 795 },
          { start: 795, end: 1500 },
        ],
        [],
      ),
    ).toEqual([[403, 406]])
    expect(firstWindow([[403, 406]], 406)).toBeUndefined()
    const block = freeWindows(
      [
        { start: 590, end: 625 },
        { start: 775, end: 815 },
      ],
      [
        { start: 625, end: 780 },
        { start: 805, end: 850 },
        { start: 815, end: 835 },
      ],
      588,
    )
    expect(block).toEqual([
      [588, 590],
      [850, 1440],
    ])
  })
})

describe('planning and activity', () => {
  it('reserves breaks between longer tasks and rechecks the exact slot before saving', () => {
    const s = empty()
    const proposed = newTask('work', null, null, 'Read')
    s.tasks = [newTask('work', day, 540, 'One'), newTask('work', day, 690, 'Two'), proposed]
    const plan = dayPlan(s, day, 540)
    expect(plan.gaps[0]).toEqual({ start: 600, end: 690, before: 15, after: 15 })
    const point = fitTask(occurrence(proposed), plan.gaps[0], 60)!
    expect(point).toEqual({ start: 615, end: 675, duration: 60 })
    expect(fitTask(occurrence(proposed), plan.gaps[0], 61)).toBeNull()
    expect(book(s, day, proposed.id, point, undefined, 590)?.tasks.at(-1)).toMatchObject({
      id: proposed.id,
      date: day,
      start: 615,
      duration: 60,
    })
    expect(book(s, day, proposed.id, point, undefined, 616)).toBeNull()
    s.tasks.push(newTask('inbox', day, 650, 'Conflict'))
    expect(book(s, day, proposed.id, point, undefined, 590)).toBeNull()
  })
  it('preserves the rest of a series when booking one occurrence and keeps nested work inside a reserved parent', () => {
    const s = empty()
    const parent = newTask('work', day, 540, 'Focus block')
    const child = { ...newTask('work', null, null, 'Subtask'), parent: parent.id }
    const series = { ...newTask('work', day, null, 'Read'), rule: 'FREQ=DAILY' }
    s.tasks = [parent, child, series]
    const plan = dayPlan(s, day, 540)
    const gap = plan.gaps[0]
    expect(gap.parent).toBe(parent.id)
    expect(fitTask(occurrence(series), gap, 30)).toBeNull()
    expect(fitTask(occurrence(child), gap, 30)).toMatchObject({ start: 540, end: 570 })
    const next = book(s, day, occurrence(series).key, { start: 600, end: 630 }, undefined, 540)!
    expect(expand(next.tasks, day, day).find((o) => o.id === series.id)?.start).toBe(600)
    expect(
      expand(next.tasks, sumDays(day, 1), sumDays(day, 1)).find((o) => o.id === series.id)?.start,
    ).toBeNull()
  })
  it('uses the wake-up day for a split night and counts overlaps once while excluding breaks', () => {
    const s = empty()
    const task = (d: string, time: number, duration: number) => ({
      ...newTask('inbox', d, time, 'Sleep'),
      duration,
      done: true,
    })
    s.tasks = [
      task(sumDays(day, -1), 1380, 300),
      task(day, 210, 90),
      task(day, 330, 120),
      task(day, 900, 20),
    ]
    const week = sleepWeek(s, day)
    expect(week[0].recorded).toMatchObject({ total: 500, bed: -60, wake: 450 })
    expect(week[0].recorded.spans).toHaveLength(3)
    expect(sleepSummary(week)).toEqual({ total: 500, mean: 500, count: 1, bed: -60, wake: 450 })
    expect(summarizeSleep([[800, 830]])).toMatchObject({ total: 30, bed: undefined, wake: undefined })
    const manual = writeJournal(s, { id: day, sleep: { bed: 1380, wake: 420 } })
    expect(sleepWeek(manual, day)[0].recorded.total).toBe(480)
  })
  it('retains unknown calories and the original effective date of a saved estimate in a portable backup', () => {
    const active = {
      effective: '2030-01-01',
      birth: '2000-04-16',
      weight: 65,
      height: 175,
      factor: 1.6,
      extra: 50,
    }
    const snapshot = writeJournal(writeJournal(empty(), { id: 'preferences', energy: active }), {
      id: day,
      meals: { breakfast: 400, lunch: null },
    })
    expect(restore(backup(snapshot))).toEqual(snapshot)
    expect(energyTarget(active, '2029-01-01')).toBeNull()
    expect(energyTarget({ ...active, birth: '2020-01-01' }, day)).toBeNull()
    expect(energyTarget(active, day)).toBe(
      Math.round(((10 * 65 + 6.25 * 175 - 5 * 29 + 5) * 1.6 + 50) / 50) * 50,
    )
    expect(() =>
      restore(backup({ ...snapshot, journal: [{ id: day, meals: { lunch: -1 } }] })),
    ).toThrow()
  })
  it('filters history by list and includes completed occurrences on the date of completion', () => {
    const s = empty()
    const a = { ...newTask('work', '2030-03-01', null, 'Plan'), done: true, completedOn: day }
    const repeated = {
      ...newTask('inbox', day, null, 'Review'),
      rule: 'FREQ=DAILY',
      skip: { [day]: { done: true } },
    }
    s.tasks = [a, repeated]
    expect(activityMap(s, day, day).get(day)).toHaveLength(2)
    expect(
      activityMap(s, day, day, 'work')
        .get(day)
        ?.map((o) => o.id),
    ).toEqual([a.id])
  })
})

describe('local transfer from the previous calendar', () => {
  it('applies old edits in either file order, keeps independent IDs and avoids duplicate grid items', () => {
    const source = JSON.stringify({ countdown: [birthday] })
    const overrides = JSON.stringify({
      version: 1,
      local: [{ ...birthday, title: 'Also local' }],
      overrides: [{ id: 'birthday', pinned: true, title: 'Edited' }],
    })
    const rows = readCountdowns(source, [], [overrides])
    expect(rows).toEqual(readCountdowns(overrides, [], [source]))
    expect(rows.map((v) => v.title)).toEqual(['Edited', 'Also local'])
    expect(rows[0].id).toBe(localId('countdown', 'birthday'))
    expect(rows[0].linkedTask).toBe(localId('task', 'birthday'))
    expect(rows[1].linkedTask).toBeUndefined()
    const base = empty()
    base.countdowns = rows
    base.settings[0].showCountdowns = true
    expect(countOnDay(base, '2029-02-28')).toBe(2)
    expect(countOnDay(base, '2029-02-28', new Set([localId('task', 'birthday')]))).toBe(1)
    expect(readCountdowns(overrides, rows)).toEqual([])
    expect(readCountdowns(overrides, readCountdowns(source, []))).toEqual(rows)
    const edited = [{ ...rows[0], title: 'New version', modified: true }, rows[1]]
    expect(readCountdowns(overrides, edited)).toEqual([])
    expect(restore(backup(base))).toEqual(base)
  })
  it('uses the same private identifiers for historical task, list and focus records', () => {
    const session = {
      id: 'old-session',
      mode: 'stopwatch',
      startedAt: at(5),
      endedAt: at(9),
      durationMs: 4 * minute,
    }
    const result = readSessions(
      JSON.stringify({
        focusHistory: [
          { ...session, task: { title: 'Read', id: 'old-task', pid: 'old-list' } },
          { ...session, id: 'old-other', task: { title: 'Unknown', id: null, pid: null } },
        ],
      }),
      [],
    )
    expect(result[0].id).toBe(localId('session', 'old-session'))
    expect(result[0].task).toEqual({
      id: localId('task', 'old-task'),
      list: localId('list', 'old-list'),
      title: 'Read',
    })
    expect(result[1].task?.title).toBe('Unknown')
    expect(JSON.stringify(result)).not.toContain('old-')
  })
  it('merges missing meals, split nights, estimates and history without replacing local values or retaining paths', () => {
    const source = JSON.stringify({
      days: { [day]: { meals: { Завтрак: 350, Обед: null, Ужин: 0 } } },
      durations: { 'old-list/read a book': 50 },
      sleepWeek: {
        days: [
          {
            date: day,
            done: {
              spans: [
                ['2030-04-14T23:30:00+03:00', '2030-04-15T03:00:00+03:00'],
                ['2030-04-15T03:15:00+03:00', '2030-04-15T07:00:00+03:00'],
              ],
            },
          },
        ],
      },
      activity: {
        rows: {
          Group: [
            { date: day, id: 'old-task', title: 'Session' },
            { date: day, title: 'Note', path: '/private/location' },
          ],
        },
      },
    })
    const s = empty()
    s.journal = [{ id: day, meals: { breakfast: 900 } }]
    s.tasks = [{ ...newTask('work', day, null, 'Session'), id: localId('task', 'old-task'), done: true }]
    const result = mergeJournal(s, readJournal(source, s.journal))
    expect(journalRow(result, day).meals).toEqual({ breakfast: 900, lunch: null, dinner: 0 })
    expect(sleepWeek(result, day)[0].recorded).toMatchObject({ total: 435, bed: -30, wake: 420 })
    const job = occurrence(newTask(localId('list', 'old-list'), null, null, 'Read a BOOK  '))
    expect(estimate(journalRow(result, 'preferences'), job)).toBe(50)
    expect(estimate(journalRow(result, 'preferences'), { ...job, list: 'other' })).toBeUndefined()
    expect(activityRecords(result, day, day, '', '').records.get(day)).toHaveLength(2)
    expect(activityRecords(result, day, day, 'work', '').records.get(day)).toHaveLength(1)
    expect(activityRecords(result, day, day, '', 'Group').records.get(day)?.[0].occ?.id).toBe(
      s.tasks[0].id,
    )
    expect(JSON.stringify(result)).not.toMatch(/old-task|old-list|private/)
    expect(readJournal(source, result.journal)).toEqual([])
    expect(restore(backup(result))).toEqual(result)
    expect(() => readJournal(source.replace('350', '-350'), [])).toThrow()
    expect(() => readJournal(source.replace('03:00:00', '30:00:00'), [])).toThrow()
  })
  it('applies list visibility to detached instances and suggests the next numbered subtask', () => {
    const s = empty()
    s.lists[0].hidden = true
    const a = {
      ...newTask('inbox', day, 540, 'Weekly'),
      rule: 'FREQ=WEEKLY',
      skip: { [day]: { list: 'work' } },
    }
    const b = {
      ...newTask('work', day, 600, 'Invisible'),
      rule: 'FREQ=WEEKLY',
      skip: { [day]: { list: 'inbox' } },
    }
    const parent = newTask('work', null, null, 'Steps')
    const tasks = ['Step 2. Draw', 'Step 1. Read'].map((v) => ({
      ...newTask('work', null, null, v),
      parent: parent.id,
    }))
    s.tasks = [a, b, parent, ...tasks]
    const plan = dayPlan(s, day, 480)
    expect(plan.timed.map((v) => v.occ.title)).toEqual(['Weekly'])
    expect(plan.candidates.map((v) => v.title)).toEqual(['Step 1. Read'])
    tasks[1].done = true
    expect(dayPlan(s, day, 480).candidates.map((v) => v.title)).toEqual(['Step 2. Draw'])
  })
})
