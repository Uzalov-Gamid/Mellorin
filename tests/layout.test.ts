import { describe, expect, it } from 'vitest'
import { empty, newTask, expand, splitDays, type Task, type Snapshot, type Block } from '../src/model'
import {
  position,
  timedCardRects,
  snap,
  steady,
  forLayer,
  buildBlocks,
  updateZone,
  overlaps,
  schedulePositions,
} from '../src/layout'

const day = '2030-04-15'
const item = (title: string, start: number, duration: number, list = 'routine'): Task => ({
  ...newTask(list, day, start, title),
  duration,
})
const agenda = (...tasks: Task[]): Snapshot => ({
  ...empty(),
  tasks,
  lists: (['routine', 'sport', 'english', 'college', 'regular'] as const).map((role) => ({
    id: role,
    role,
    title: role,
    mark: 'solid' as const,
  })),
})
const segments = (data: Snapshot) => splitDays(expand(data.tasks, day, day), [day]).get(day)!.timed
const auto = (data: Snapshot) => buildBlocks(data, day, segments(data))
const block = (keys: string[] | null): Block => ({
  id: 'group',
  title: 'Work',
  start: 540,
  end: 660,
  list: 'routine',
  layer: 1,
  members: keys,
  date: day,
})

describe('time grid', () => {
  it('lets adjacent entries reuse space and expands into a free lane', () => {
    const result = position([
      { start: 0, end: 90 },
      { start: 0, end: 20 },
      { start: 0, end: 15 },
      { start: 20, end: 40 },
      { start: 90, end: 120 },
    ])
    expect(result.map((r) => [r.lane, r.lanes, r.span])).toEqual([
      [0, 3, 1],
      [1, 3, 1],
      [2, 3, 1],
      [1, 3, 2],
      [0, 1, 1],
    ])
  })
  it('maintains disjoint lane ranges over a dense synthetic week', () => {
    for (let d = 0; d < 7; d++) {
      const rows = position(
        Array.from({ length: 75 }, (_, n) => {
          const start = (n * 59 + d * 37) % 1200
          return { start, end: start + ((n * 113) % 180) + 1 }
        }),
      )
      for (const [i, left] of rows.entries())
        for (const right of rows.slice(i + 1)) {
          if (left.item.end <= right.item.start) continue
          expect(left.lane + left.span <= right.lane || right.lane + right.span <= left.lane).toBe(true)
        }
    }
  })
  it('uses exact time boundaries for touching ranges, overlaps and point reminders', () => {
    const second = 1 / 60
    const a = { start: 540, end: 540 + second }
    const b = { start: a.end, end: a.end + second }
    expect(position([a, b]).map((row) => row.lanes)).toEqual([1, 1])
    expect(position([a, { ...b, start: a.start + second / 2 }]).map((row) => row.lanes)).toEqual([2, 2])
    const reminder = { start: 541, end: 541 }
    expect(position([reminder, { ...reminder }]).map((row) => row.lanes)).toEqual([2, 2])
  })
  it('keeps every packed row within the surrounding occupied intervals with no spare space', () => {
    const rows = [
      { start: 0, end: 540 },
      { start: 540, end: 555 },
      { start: 555, end: 570 },
      { start: 570, end: 630 },
    ]
    const rects = timedCardRects(rows, 0.6)
    expect(rects.get(rows[1])).toEqual({ top: 324, height: 9 })
    expect(rects.get(rows[2])).toEqual({ top: 333, height: 9 })
  })
  it('borrows spare height on either side of short back-to-back tasks without changing their times', () => {
    const wake = { start: 540, end: 555 }
    const breakfast = { start: 555, end: 570 }
    for (const rows of [
      [wake, breakfast],
      [{ start: 0, end: 540 }, wake, breakfast],
      [wake, breakfast, { start: 600, end: 660 }],
    ]) {
      const original = structuredClone(rows)
      const rects = timedCardRects(rows, 0.6)
      const first = rects.get(wake)!,
        second = rects.get(breakfast)!
      expect(first.height).toBeGreaterThanOrEqual(16)
      expect(second.height).toBeGreaterThanOrEqual(16)
      expect(first.top + first.height).toBeLessThanOrEqual(second.top)
      expect(rows).toEqual(original)
    }
  })
  it('fits a 15-minute wake-up and a 30-minute breakfast after sleep at minimum zoom', () => {
    const rows = [
      { start: 0, end: 540 },
      { start: 540, end: 555 },
      { start: 555, end: 585 },
      { start: 600, end: 660 },
    ]
    const rects = timedCardRects(rows, 0.6)
    expect(rects.get(rows[1])).toEqual({ top: 325, height: 16 })
    expect(rects.get(rows[2])).toEqual({ top: 343, height: 16 })
    expect(rects.get(rows[3])?.top).toBe(361)
  })
  it('keeps real overlaps anchored and adjacent rows disjoint across zooms and midnight', () => {
    const rows = [
      { start: 0, end: 15 },
      { start: 15, end: 30 },
      { start: 17, end: 44 },
      { start: 30, end: 31 },
      { start: 44, end: 45 },
      { start: 1425, end: 1440 },
    ]
    for (const scale of [0.6, 1.4, 2]) {
      const rects = timedCardRects(rows, scale)
      for (const [i, row] of rows.entries()) {
        const rect = rects.get(row)!
        expect(rect.top).toBeGreaterThanOrEqual(0)
        expect(rect.height).toBeGreaterThan(0)
        expect(rect.top + rect.height).toBeLessThanOrEqual(1440 * scale)
        for (const later of rows.slice(i + 1)) {
          if (later.start < row.end)
            expect(Math.abs(rect.top - row.start * scale)).toBeLessThanOrEqual(1)
          else expect(rect.top + rect.height).toBeLessThanOrEqual(rects.get(later)!.top)
        }
      }
    }
  })
  it('snaps whichever edge is closest while preserving duration', () => {
    expect(snap(540.8, 43)).toBe(540)
    expect(snap(541.8, 43)).toBe(542)
    expect(snap(541, 43, true)).toBe(542)
    expect(snap(-8, 30)).toBe(0)
    expect(snap(1439, 60)).toBeLessThan(1440)
  })
  it('does not jitter around the halfway point', () => {
    expect(steady(548, 555, 540, 1)).toBe(540)
    expect(steady(553, 555, 540, 1)).toBe(555)
    expect(steady(547, 540, 555, 1)).toBe(555)
  })
  it('counts shared overlap time once', () => {
    const a = item('a', 510, 45),
      b = item('b', 540, 20),
      c = item('c', 570, 60)
    const segs = segments(agenda(a, b, c))
    expect(overlaps(segs, 540, 600)).toBe(50)
    expect(overlaps(segs, 540, 600, c.id)).toBe(20)
  })
  it('reserves the entire foreground for the selected layer', () => {
    const a = item('a', 510, 45),
      b = item('b', 540, 20)
    b.layer = 2
    const l = forLayer([a, b], 2, (t) => t.layer)
    expect(l.front).toEqual([b])
    expect(l.back).toEqual([a])
    expect(forLayer([a, b], 0, (t) => t.layer).back).toEqual([])
  })
})
describe('block membership', () => {
  it('keeps meals and all-day reminders outside a training chain', () => {
    const food = item('Dinner', 720, 15)
    const reminder = newTask('routine', day, null, 'Dinner')
    const s = agenda(
      item('Get ready to leave', 510, 30),
      item('Commute', 540, 30),
      item('Gym: A', 570, 90, 'sport'),
      item('Commute', 660, 30),
      item('Take a shower', 690, 30),
      food,
      reminder,
    )
    expect(auto(s)).toMatchObject([{ title: 'Gym', start: 510, end: 720, auto: true }])
    expect(auto(s)[0].members).toEqual(s.tasks.slice(0, 5).map((t) => t.id))
  })
  it('stops at a gap or ambiguous travel segment', () => {
    const gym = item('Зал', 540, 60, 'sport')
    const s = agenda(
      item('Сборы', 510, 10),
      item('Дорога', 525, 15),
      gym,
      item('Дорога', 600, 30),
      item('Поездка', 600, 40),
    )
    expect(auto(s)[0].members).toEqual([s.tasks[1].id, gym.id])
  })
  it('groups touching language lessons, keeps separated sessions separate and college breaks inside', () => {
    const s = agenda(
      item('Listen', 540, 30, 'english'),
      item('Speak', 570, 30, 'english'),
      item('Read', 610, 20, 'english'),
      item('Math', 720, 30, 'college'),
      item('History', 800, 30, 'college'),
    )
    expect(auto(s).map((b) => [b.title, b.start, b.end])).toEqual([
      ['English', 540, 600],
      ['English', 610, 630],
      ['College', 720, 830],
    ])
  })
  it('moves only explicitly selected members, unless just resizing a block', () => {
    const a = item('a', 540, 20),
      b = item('b', 580, 20)
    const s = agenda(a, b),
      group = block([a.id])
    s.blocks = [group]
    const current = auto(s)[0],
      next = { ...group, date: '2030-04-16', start: 570, end: 690 }
    const moved = updateZone(s, current, next, expand(s.tasks, day, day), true)
    expect(moved.tasks[0]).toMatchObject({ date: next.date, start: 570 })
    expect(moved.tasks[1]).toBe(b)
    expect(moved.blocks).toEqual([next])
    expect(updateZone(s, current, next, expand(s.tasks, day, day), false).tasks).toBe(s.tasks)
  })
  it('gives custom membership priority over automatic groups', () => {
    const job = item('Gym', 540, 60, 'sport'),
      s = agenda(job)
    s.blocks = [block([job.id])]
    expect(auto(s).map((b) => b.title)).toEqual(['Work'])
  })
  it('reserves the group handle and member column against an overlapping class', () => {
    const gym = item('Gym', 540, 60, 'sport'),
      travel = item('Commute', 525, 15)
    const lecture = item('Lecture', 525, 30, 'regular')
    lecture.layer = 2
    const s = agenda(gym, travel, lecture)
    const { groups, cards } = schedulePositions(segments(s), auto(s))
    expect(groups[0]).toMatchObject({ left: 0, width: 0.5 })
    expect(cards.find((x) => x.item.occ.id === lecture.id)).toMatchObject({ left: 0.5, width: 0.5 })
    expect(cards.filter((x) => x.group).map((x) => x.left)).toEqual([0, 0])
    const only = segments(s).filter((a) => a.occ.layer === 1)
    expect(schedulePositions(only, auto(s)).groups[0].width).toBe(1)
  })
  it('places equal, partial and nested blocks without duplicating a member', () => {
    const a = item('Prepare', 580, 15)
    const s = agenda(a)
    s.blocks = [
      block([a.id]),
      { ...block([]), id: 'equal' },
      { ...block([]), id: 'partial', start: 570, end: 720 },
      { ...block([a.id]), id: 'inner', start: 570, end: 630 },
    ]
    const { groups, cards } = schedulePositions(segments(s), auto(s))
    expect(new Set(groups.map((g) => g.left)).size).toBe(4)
    expect(cards).toHaveLength(1)
    expect(cards[0].group?.id).toBe('inner')
  })
})
