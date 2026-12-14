import { describe, it, expect } from 'vitest'
import { empty, newTask, sumDays, splitDays, type Task, type Snapshot, type Block } from '../src/model'
import { calendarItems } from '../src/projections'
import {
  backdropBands,
  buildBlocks,
  blockContents,
  updateZone,
  schedulePositions,
  snap,
  type Zone,
} from '../src/layout'
import { changedBlock, previewBlock, zonesForDay } from '../src/editorBlocks'
import { freeWindows } from '../src/deskPlan'
import { backup, restore } from '../src/imports'

const day = '2030-04-15',
  tomorrow = sumDays(day, 1)
const job = (
  id: string,
  start: number,
  duration: number,
  list = 'work',
  extra: Partial<Task> = {},
): Task => ({
  ...newTask(list, day, start, id),
  duration,
  id,
  ...extra,
})
const frame = (id: string, start: number, end: number, extra: Partial<Block> = {}): Block => ({
  id,
  title: id,
  start,
  end,
  date: day,
  list: 'work',
  layer: 1,
  members: null,
  ...extra,
})
const data = (tasks: Task[], blocks: Block[] = []): Snapshot => {
  const s = empty()
  for (const role of ['college', 'english', 'sport', 'routine'] as const)
    s.lists.push({ id: role, role, title: role, mark: 'dotted' })
  return { ...s, tasks, blocks }
}
const visible = (s: Snapshot) => calendarItems(s, day, day)
const segments = (s: Snapshot) => splitDays(visible(s), [day]).get(day)!.timed
const layout = (s: Snapshot) => buildBlocks(s, day, segments(s))
const drag = (s: Snapshot, zone: Zone, delta: number, date = day) =>
  updateZone(
    s,
    zone,
    { ...zone, start: zone.start + delta, end: zone.end + delta, date },
    visible(s),
    true,
    'drag',
  )

describe('calendar blocks', () => {
  it('starts a new college visit only for a trip fully in a gap, leaving the time before and after each trip free', () => {
    const s = data([
      job('Driveway', 480, 60, 'routine'),
      job('Class', 600, 45, 'college'),
      job('Independent', 665, 20, 'study'),
      job('Seminar', 700, 20, 'college'),
      job('Commute', 720, 60, 'routine'),
      job('Lab', 1185, 15, 'college', { done: true }),
      job('Дорога', 1260, 60, 'routine'),
    ])
    const blocks = layout(s)
    expect(blocks.map((b) => [b.start, b.end, b.members])).toEqual([
      [600, 720, ['Class', 'Seminar']],
      [1185, 1200, ['Lab']],
    ])
    expect(freeWindows(segments(s), blocks, 540)).toEqual([
      [540, 600],
      [780, 1185],
      [1200, 1260],
      [1320, 1440],
    ])
    s.tasks[4].start = 715
    expect(layout(s).map((b) => [b.start, b.end])).toEqual([[600, 1200]])
    s.tasks[5].date = tomorrow
    expect(layout(s).map((b) => [b.start, b.end])).toEqual([[600, 720]])
    expect(zonesForDay(s, tomorrow).map((b) => [b.start, b.end])).toEqual([[1185, 1200]])
  })
  it('keeps compact groups distinct across lists sharing the same role and supports a manual replacement', () => {
    const s = data([
      job('Learn', 540, 30, 'english'),
      job('Read', 570, 30, 'english'),
      job('Listen', 540, 30, 'other'),
    ])
    s.lists.push({ id: 'other', title: 'Second', role: 'english', mark: 'dashed' })
    s.blocks = [frame('English', 540, 600, { list: 'english' })]
    expect(layout(s).map((b) => [b.list, b.auto, b.members])).toEqual([
      ['english', false, ['Learn', 'Read']],
      ['other', true, ['Listen']],
    ])
    s.settings[0].language = 'ru'
    expect(layout(s).find((b) => b.auto)?.title).toBe('Английский')
  })
  it('moves a manual group with its nested frames and their tasks on the chosen layer only', () => {
    const root = frame('Parent', 840, 930)
    const tasks = [
      job('Query', 840, 30),
      job('Review', 885, 15),
      job('Crosses', 925, 15),
      job('Elsewhere', 970, 10),
      job('Background', 890, 10, 'work', { layer: 2 }),
    ]
    const s = data(tasks, [
      root,
      frame('Nested', 875, 920),
      frame('Third', 880, 905),
      frame('Parallel', 880, 905, { layer: 2 }),
      frame('Other', 970, 1000),
    ])
    const zone = layout(s).find((z) => z.id === root.id)!
    const contents = blockContents(s, zone, root)
    expect([...contents.frames]).toEqual(['Nested', 'Third'])
    expect([...contents.members]).toEqual(['Query', 'Review'])
    const preview = previewBlock(
      s,
      zone,
      { ...root, date: tomorrow, start: 900, end: 990 },
      visible(s),
      true,
    )
    expect(preview.shift && preview.safe).toBe(true)
    expect(
      preview.moved.filter((v) => preview.selected.has(v.key)).map((v) => [v.title, v.start]),
    ).toEqual([
      ['Query', 900],
      ['Review', 945],
    ])
    const moved = restore(backup(drag(s, zone, 60, tomorrow)))
    expect(moved.tasks.slice(2)).toEqual(s.tasks.slice(2))
    expect(moved.tasks.slice(0, 2).map((t) => [t.start, t.date])).toEqual([
      [900, tomorrow],
      [945, tomorrow],
    ])
    expect(zonesForDay(moved, tomorrow).map((z) => [z.id, z.start, z.end, z.depth])).toEqual([
      ['Parent', 900, 990, 0],
      ['Nested', 935, 980, 1],
      ['Third', 940, 965, 2],
    ])
    expect(moved.blocks.find((b) => b.id === 'Parent')?.members).toBeNull()
    expect(layout(moved).map((z) => z.id)).toEqual(['Parallel', 'Other'])
    expect(zonesForDay(s, day).find((z) => z.id === 'Nested')?.start).toBe(875)
  })
  it('keeps explicit selections authoritative, rejects invalid or stale moves, and can move a frame without tasks', () => {
    const root = frame('Parent', 840, 930, { members: ['Query'] })
    const s = data([job('Query', 840, 30), job('Review', 885, 15)], [root, frame('Nested', 875, 920)])
    const zone = layout(s)[0]
    const moved = drag(s, zone, 60, tomorrow)
    expect(moved.tasks[0].start).toBe(900)
    expect(moved.tasks[1]).toEqual(s.tasks[1])
    expect(moved.blocks.find((b) => b.id === 'Nested')).toEqual(s.blocks[1])
    expect(drag(s, zone, 600)).toBe(s)
    expect(drag(s, zone, 30, '')).toBe(s)
    expect(previewBlock(s, zone, { ...root, date: '' }, visible(s), true).safe).toBe(false)
    const changed = { ...s, blocks: [{ ...root, start: 830 }, s.blocks[1]] }
    expect(changedBlock(changed, zone, root)).toBe(true)
    expect(drag(changed, zone, 15)).toBe(changed)
    const noTasks = data([], [frame('Empty', 300, 450)])
    expect(drag(noTasks, layout(noTasks)[0], 20).blocks[0]).toMatchObject({ start: 320, end: 470 })
  })
  it('keeps automatic workouts automatic and leaves dinner, contained lessons and manual frames in place', () => {
    const s = data(
      [
        job('Get ready to leave', 915, 15, 'routine'),
        job('Driveway', 930, 45, 'routine'),
        job('Gym: Strength', 975, 90, 'sport'),
        job('Commute', 1065, 45, 'routine'),
        job('Take a shower', 1110, 15, 'routine'),
        job('Dinner', 1125, 15, 'routine'),
        job('Read', 985, 15, 'english'),
        job('Call', 1010, 10),
      ],
      [frame('Work', 1005, 1035)],
    )
    const gym = layout(s).find((v) => v.title === 'Gym')!
    const moved = drag(s, gym, -30, tomorrow)
    expect(moved.blocks).toEqual(s.blocks)
    expect(moved.tasks.slice(5)).toEqual(s.tasks.slice(5))
    expect(zonesForDay(moved, tomorrow)).toMatchObject([
      { title: 'Gym', start: 885, end: 1095, auto: true },
    ])
    expect(layout(moved).some((b) => b.title === 'Gym')).toBe(false)
  })
  it('shifts one dated occurrence of a recurring task and never materialises a permanent automatic frame', () => {
    const s = data([
      job('Lesson', 600, 60, 'english', { rule: 'FREQ=DAILY;COUNT=4' }),
      job('Words', 660, 15, 'english'),
    ])
    const moved = drag(s, layout(s)[0], 45)
    expect(moved.blocks).toEqual([])
    expect(layout(moved)).toMatchObject([{ start: 645, end: 720, auto: true }])
    expect(zonesForDay(moved, tomorrow)).toMatchObject([{ start: 600, end: 660 }])
  })
})

describe('grid layout and drag', () => {
  it('separates short adjacent hit targets without changing saved times or vertical geometry', () => {
    const s = data([job('Tiny', 540, 5), job('Next', 545, 5), job('Distant', 600, 5)])
    const entries = segments(s)
    const original = structuredClone(entries)
    expect(schedulePositions(entries, []).cards.map((v) => v.width)).toEqual([1, 1, 1])
    expect(schedulePositions(entries, [], 16).cards.map((v) => [v.left, v.width])).toEqual([
      [0, 0.5],
      [0.5, 0.5],
      [0, 1],
    ])
    expect(entries).toEqual(original)
  })
  it('reserves the short final card in a nested frame without lengthening any backdrop or occupying extra time', () => {
    const s = data(
      [job('Short', 597, 3), job('Later', 600, 5, 'study')],
      [frame('Outer', 520, 600), frame('Inner', 590, 600)],
    )
    const entries = segments(s),
      zones = layout(s)
    const { cards, groups } = schedulePositions(entries, zones, 16)
    expect(cards[0].left + cards[0].width).toBeLessThanOrEqual(cards[1].left)
    expect(groups[0].width).toBe(0.5)
    expect(backdropBands(zones, entries, 16)).toMatchObject([
      { start: 520, end: 600, left: 0, width: 1 },
    ])
    expect(freeWindows(entries, zones, 520)).toEqual([[605, 1440]])
  })
  it('shares only simultaneous root bands, excluding nested frames and spanning independent occupied lanes', () => {
    const s = data(
      [job('Lecture', 20, 90, 'study')],
      [
        frame('A', 0, 60),
        frame('B', 45, 75),
        frame('C', 60, 90),
        frame('Close', 1425, 1440),
        frame('Inside', 15, 30),
      ],
    )
    const zones = layout(s)
    const bands = backdropBands(zones, segments(s))
    expect(bands.map((b) => [b.start, b.end, b.width])).toEqual([
      [0, 45, 1],
      [45, 60, 0.5],
      [45, 60, 0.5],
      [60, 75, 0.5],
      [60, 75, 0.5],
      [75, 90, 1],
      [1425, 1440, 1],
    ])
    expect(bands.some((b) => b.block.id === 'Inside')).toBe(false)
    for (const at of [0, 45, 60, 75, 1425]) {
      const active = bands.filter((b) => b.start === at)
      expect(active.reduce((sum, b) => sum + b.width, 0)).toBe(1)
      expect(active.map((b) => b.left)).toEqual(active.length === 1 ? [0] : [0, 0.5])
    }
    const first = schedulePositions(segments(s), zones)
    const inner = first.groups.find((b) => b.item.id === 'Inside')!
    expect(inner.group?.id).toBe('A')
    expect(first.cards[0].group).toBeUndefined()
    expect(first.groups.find((b) => b.item.id === 'A')!.width).toBeLessThan(1)
  })
  it('retains a negative start for the second day of an overnight occurrence without permitting an ordinary day to start before midnight', () => {
    expect(snap(-11, 35, false, 1440)).toBe(-15)
    expect(snap(-13, 35, true, 1440)).toBe(-15)
    expect(snap(-5, 35, true, 1440)).toBe(-5)
    expect(snap(-5, 35, true)).toBe(0)
  })
})
