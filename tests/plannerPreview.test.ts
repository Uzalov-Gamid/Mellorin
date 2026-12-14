import { TIME_BLOCKS_ENABLED } from '../src/features'
import { describe, expect, it } from 'vitest'
import { empty, expand, newTask, sumDays, type Task } from '../src/model'
import { durationKey } from '../src/deskPlan'
import { recordChanges, replay } from '../src/history'
import {
  applyPlannerPreview,
  moveProposal,
  plannerDefaults,
  plannerPreview,
  resetProposal,
  skipProposal,
} from '../src/plannerPreview'

const day = '2030-04-15'
const next = sumDays(day, 1)
const yesterday = sumDays(day, -1)
const before = new Date(yesterday + 'T20:33:00')
const task = (id: string, patch: Partial<Task> = {}): Task => ({
  ...newTask('work', null, null, id),
  id,
  ...patch,
})
const setup = (...tasks: Task[]) => ({ ...empty(), tasks })
const plan = plannerDefaults()

describe('local planning preview', () => {
  it('keeps overdue tasks for review without silently moving them or regenerating closed history', () => {
    const earlier = sumDays(day, -35)
    const data = setup(
      task('late', { date: earlier }),
      task('expired', { date: earlier, rule: 'FREQ=DAILY;COUNT=3' }),
      task('skipped', { date: earlier, rule: 'FREQ=DAILY;COUNT=1', skip: { [earlier]: null } }),
      task('done', { date: earlier, done: true }),
      task('timed', { date: earlier, start: 500 }),
      task('eligible'),
    )
    const now = new Date(day + 'T10:27:00')
    const draft = moveProposal(plan, 'eligible', day, 628)
    const preview = plannerPreview(data, day, draft, now)
    expect(preview.unplaced.map(({ occ, reason }) => [occ.id, reason])).toEqual([
      ['late', 'past'],
      ['expired', 'past'],
    ])
    expect(preview.slots).toMatchObject([{ key: 'eligible', start: 628 }])
    const saved = applyPlannerPreview(data, day, draft, preview, now)!
    expect(saved.tasks.slice(0, 5)).toEqual(data.tasks.slice(0, 5))
  })

  it('reserves work across layers but ignores point tasks and disabled frames', () => {
    const data = setup(
      task('overnight', { date: yesterday, start: 1380, duration: 625, layer: 2 }),
      task('point', { date: day, start: 600, duration: 0 }),
      task('meeting', { date: day, start: 630, duration: 75, list: 'study', layer: 3 }),
      task('done', { date: day, start: 707, duration: 13, done: true }),
      task('priority', { duration: 50, priority: 3 }),
      task('other', { duration: 61 }),
    )
    data.lists[2].hidden = true
    data.settings[0].showDone = false
    data.settings[0].layer = 1
    data.blocks.push({
      id: 'frame',
      title: 'Reserved',
      date: day,
      start: 720,
      end: 800,
      list: 'study',
      layer: 2,
      members: [],
    })
    const snapshot = structuredClone(data)
    const result = plannerPreview(data, day, plan, before)
    expect(result.slots.map(({ key, start, end }) => [key, start, end])).toEqual([
      ['priority', 570, 620],
      TIME_BLOCKS_ENABLED ? ['other', 805, 866] : ['other', 725, 786],
    ])
    expect(data).toEqual(snapshot)
    const saved = applyPlannerPreview(data, day, plan, result, before)!
    expect(saved.blocks).toEqual(snapshot.blocks)
    expect(saved.tasks[1]).toBe(data.tasks[1])
    expect(saved.tasks[4]).toMatchObject({ date: day, start: 570, duration: 50 })
    expect(saved.tasks[5]).toMatchObject({
      date: day,
      start: TIME_BLOCKS_ENABLED ? 805 : 725,
      duration: 61,
    })
    const change = { before: data, after: recordChanges(data, saved), restore: false }
    expect(replay(change.after, change).tasks).toEqual(data.tasks)
  })

  it('keeps task dates fixed even when they collide or fall on a weekend and prioritises them ahead of the backlog', () => {
    const friday = sumDays(day, 4),
      saturday = sumDays(day, 5),
      monday = sumDays(day, 7)
    const data = setup(
      task('large', { date: friday, duration: 100 }),
      task('weekend', { date: saturday, duration: 15 }),
      task('on friday', { date: friday, duration: 30 }),
      task('floating', { duration: 31, priority: 3 }),
      task('outside', { date: sumDays(monday, 1) }),
      task('closed', { done: true }),
      task('abandoned', { abandoned: true }),
      task('note', { kind: 'note' }),
      task('hidden', { list: 'study' }),
    )
    data.lists[2].hidden = true
    data.settings[0].workStart = 740
    data.settings[0].workEnd = 800
    const result = plannerPreview(data, friday, { ...plan, weekends: false }, before)
    expect(result.slots.map(({ key, date, start }) => [key, date, start])).toEqual([
      ['on friday', friday, 740],
      ['floating', monday, 740],
    ])
    expect(result.unplaced.map(({ key, reason }) => [key, reason])).toEqual([
      ['large', 'length'],
      ['weekend', 'weekend'],
    ])
  })

  it('never shortens explicit durations or moves all-day tasks to a different day', () => {
    const data = setup(
      task('trip', { kind: 'event', date: day, duration: 1440 }),
      task('fixed', { date: day, duration: 40 }),
      task('multi', { date: next, duration: 2880 }),
      task('estimate'),
      task('explicit', { duration: 79 }),
      task('generic', { duration: 0 }),
      task('all day', { date: next, duration: 1440 }),
    )
    data.settings[0].defaultDuration = 45
    data.journal.push({
      id: 'preferences',
      durations: { [durationKey(data.tasks[3])]: 33, [durationKey(data.tasks[4])]: 10 },
    })
    const preview = plannerPreview(data, day, plan, before)
    expect(preview.slots.map(({ key, date, duration }) => [key, date, duration])).toEqual([
      ['all day', next, 45],
      ['estimate', next, 33],
      ['explicit', next, 79],
      ['generic', next, 45],
    ])
    expect(preview.unplaced.map((u) => u.key)).toEqual(['fixed', 'multi'])
    const slot = plannerPreview(data, day, { ...plan, defaultMinutes: 30 }, before).slots
    expect(slot.map((s) => s.duration)).toEqual([30, 33, 79, 30])
  })

  it('preserves the master, completed and deleted repeats, extra dates and fields of moved occurrences', () => {
    const moved = sumDays(day, -3),
      extra = sumDays(day, 2)
    const recurring = task('week', {
      date: moved,
      rule: 'FREQ=WEEKLY;COUNT=4',
      duration: 35,
      extra: [yesterday, day, next, extra],
      timeZone: 'Europe/London',
      skip: {
        [yesterday]: { done: true, notes: 'Done once', start: 650 },
        [day]: null,
        [moved]: { date: day, notes: 'Exception', priority: 3, tags: ['special'] },
        [next]: { duration: 44, list: 'study' },
      },
    })
    const data = setup(recurring)
    const preview = plannerPreview(data, day, plan, before)
    expect(preview.slots.map(({ occ, date, duration }) => [occ.original, date, duration])).toEqual([
      [moved, day, 35],
      [next, next, 44],
      [extra, extra, 35],
    ])
    const updated = applyPlannerPreview(data, day, plan, preview, before)!.tasks
    expect(updated).toHaveLength(1)
    expect({ ...updated[0], skip: recurring.skip }).toEqual(recurring)
    expect(updated[0].skip).toMatchObject({
      [yesterday]: recurring.skip[yesterday],
      [day]: null,
      [moved]: { ...recurring.skip[moved], start: 540 },
      [next]: { list: 'study', duration: 44, start: 540 },
      [extra]: { start: 540 },
    })
    expect(expand(updated, day, sumDays(day, 4)).map((o) => o.start)).toEqual([540, 540, 540, null])
  })

  it('holds explicit times, rejects collisions, and allows a skipped entry to return without persistence', () => {
    const data = setup(task('first'), task('second'), task('third', { date: day, duration: 20 }))
    const fixed = moveProposal(plan, 'first', next, 600)
    const conflict = moveProposal(fixed, 'second', next, 660)
    const preview = plannerPreview(data, day, conflict, before)
    expect(preview.slots.find((s) => s.key === 'first')).toMatchObject({
      date: next,
      start: 600,
      end: 660,
    })
    expect(preview.unplaced).toMatchObject([{ key: 'second', reason: 'busy', manual: true }])
    expect(applyPlannerPreview(data, day, conflict, preview, before)).toBeNull()
    const skipped = skipProposal(conflict, 'second')
    const valid = plannerPreview(data, day, skipped, before)
    expect(valid.skipped.map((s) => s.key)).toEqual(['second'])
    expect(applyPlannerPreview(data, day, skipped, valid, before)!.tasks[1]).toBe(data.tasks[1])
    expect(resetProposal(skipped, 'second')).toEqual(fixed)
    const wrongDay = moveProposal(fixed, 'third', next, 850)
    expect(plannerPreview(data, day, wrongDay, before).unplaced[0]).toMatchObject({
      reason: 'date',
      manual: true,
    })
    expect(
      plannerPreview(data, day, moveProposal(fixed, 'second', day, 1030), before).unplaced[0].reason,
    ).toBe('hours')
    expect(plan).toEqual(plannerDefaults())
  })

  it('rechecks time, availability, edits, folder visibility and removal before a single commit', () => {
    const data = setup(task('demo'))
    const now = new Date(day + 'T10:27:00')
    const preview = plannerPreview(data, day, plan, now)
    expect(preview.slots[0].start).toBe(630)
    expect(applyPlannerPreview(data, day, plan, preview, new Date(day + 'T10:31:00'))).toBeNull()
    for (const newer of [
      setup(),
      setup(task('demo', { title: 'Renamed' })),
      setup(task('demo', { done: true })),
      setup(task('demo', { date: day, start: 940 })),
      setup(...data.tasks, task('busy', { date: day, start: 650 })),
      { ...data, lists: data.lists.map((l) => ({ ...l, hidden: true })) },
      { ...data, settings: [{ ...data.settings[0], workStart: 720 }] },
    ])
      expect(applyPlannerPreview(newer, day, plan, preview, now)).toBeNull()
    const unrelated = setup(...data.tasks, task('notes', { kind: 'note' }))
    expect(applyPlannerPreview(unrelated, day, plan, preview, now)!.tasks[1]).toBe(unrelated.tasks[1])
  })

  it('honours workday boundaries and buffers on both sides of midnight', () => {
    const data = setup(
      task('gap', { duration: 40 }),
      task('other', { date: day, start: 1410, duration: 29 }),
    )
    data.settings[0].workStart = 0
    data.settings[0].workEnd = 1440
    const draft = moveProposal(plan, 'gap', next, 0)
    expect(plannerPreview(data, day, draft, before).unplaced[0].reason).toBe('busy')
    expect(plannerPreview(data, next, plan, before).slots[0].start).toBe(4)
    data.tasks = [task('a', { duration: 40 }), task('b', { duration: 80 })]
    const pinned = moveProposal(moveProposal(plan, 'a', day, 1400), 'b', next, 3)
    expect(plannerPreview(data, day, pinned, before).unplaced[0]).toMatchObject({
      key: 'b',
      reason: 'busy',
    })
    expect(plannerPreview(data, day, { ...pinned, breakMinutes: 0 }, before).slots).toHaveLength(2)
  })

  it('keeps the first open step only and respects a selected list without forgetting other busy lists', () => {
    const data = setup(
      task('parent'),
      task('Step 2. File', { parent: 'parent' }),
      task('Step 1. Review', { parent: 'parent' }),
      task('unrelated', { list: 'study' }),
      task('other list', { list: 'study', date: day, start: 540 }),
    )
    const preview = plannerPreview(data, day, { ...plan, list: 'work' }, before)
    expect(preview.slots).toMatchObject([{ key: 'Step 1. Review', start: 605 }])
    expect(
      plannerPreview(data, day, { ...plan, days: 1 }, new Date(next + 'T01:00:00')).slots,
    ).toHaveLength(0)
  })
})
