import { describe, expect, it } from 'vitest'
import { schedulePositions, nestingStyle, type Zone } from '../src/layout'
import { newTask, occurrence, type Segment, type Layer } from '../src/model'

const date = '2030-04-15'
function event(name: string, start: number, duration: number, layer: Layer = 1): Segment {
  const task = { ...newTask('work', date, start, name, layer), id: name, duration }
  return { occ: occurrence(task), start, end: start + duration, offset: 0, date }
}
const frame = (members: string[]): Zone => ({
  id: 'frame',
  title: 'Work',
  list: 'work',
  date,
  layer: 1,
  start: 480,
  end: 750,
  members,
  depth: 0,
  auto: false,
})
describe('brief entries within a longer interval', () => {
  it('uses the smallest qualifying host without changing the saved task hierarchy', () => {
    const a = event('Long visit', 480, 180)
    const b = event('Lecture', 520, 90)
    const c = event('Stretch', 550, 30)
    const items = [a, c, b]
    const before = structuredClone(items)
    const { cards } = schedulePositions(items, [], 16)
    expect(items).toEqual(before)
    expect(cards).toHaveLength(3)
    const [long, host, brief] = cards
    expect(long.width).toBe(0.5)
    expect(host.width).toBe(0.5)
    expect(host.nesting?.type).toBe('host')
    expect(brief.nesting).toEqual({ type: 'inset', parent: 'Lecture' })
    expect(brief).toMatchObject({ left: host.left, width: host.width })
  })
  it('keeps crossing, equal, other-layer and other-frame entries separate', () => {
    const host = event('Main', 540, 90)
    for (const child of [
      event('Cross', 625, 10),
      event('Equal', 540, 90),
      event('Other layer', 550, 20, 2),
    ]) {
      const { cards } = schedulePositions([host, child], [], 16)
      expect(cards.map((c) => c.width)).toEqual([0.5, 0.5])
      expect(cards.every((c) => !c.nesting)).toBe(true)
    }
    const short = event('Short', 560, 20)
    const separate = schedulePositions([host, short], [frame(['Main'])], 16)
    expect(separate.cards.every((c) => !c.nesting)).toBe(true)
    const same = schedulePositions([host, short], [frame(['Main', 'Short'])], 16)
    expect(same.cards.map((c) => c.group?.id)).toEqual(['frame', 'frame'])
    expect(same.cards[0].width).toBe(1)
    expect(same.cards[1].nesting?.type).toBe('inset')
  })
  it('fits a contained meeting even at a shared end and keeps neighbouring classes separate', () => {
    const work = event('Work', 885, 120)
    const meeting = event('Review', 960, 45)
    meeting.occ.list = 'study'
    meeting.occ.meetingUrl = 'https://calls.example.org/room/design'
    for (const zoom of [36, 64, 96, 152]) {
      const scale = zoom / 60
      for (const items of [
        [work, meeting],
        [meeting, work],
      ]) {
        const [host, child] = schedulePositions(items, [], 26 / scale).cards
        expect(host.width).toBe(1)
        expect(child.nesting).toEqual({ type: 'inset', parent: work.occ.key })
        expect(child.insetRect!.top + child.insetRect!.height).toBeLessThan(1005 * scale - 1)
      }
    }
    const college = event('College', 915, 210)
    const first = event('First', 960, 60)
    const second = event('Second', 1035, 60)
    const [main, a, b] = schedulePositions([first, second, college], [], 26).cards
    expect(main.width).toBe(1)
    expect(a.nesting).toEqual({ type: 'inset', parent: 'College' })
    expect(b.nesting).toEqual(a.nesting)
    expect(a.left).toEqual(b.left)
    expect(a.width).toEqual(b.width)
  })
  it('only nests strictly contained intervals with room for a host, including a common start', () => {
    for (const [duration, short, expected] of [
      [15, 5, false],
      [45, 10, true],
      [60, 30, true],
      [90, 45, true],
      [90, 90, false],
    ] as const) {
      const { cards } = schedulePositions(
        [event('Main', 500, duration), event('Brief', 500, short)],
        [],
        26,
      )
      expect(!!cards[1].nesting).toBe(expected)
    }
  })
  it('does not infer containment when an interval crosses the end of day', () => {
    const main = event('Evening', 1320, 120)
    const late = event('Late', 1410, 60)
    late.end = 1440
    expect(schedulePositions([main, late], [], 26).cards.every((c) => !c.nesting)).toBe(true)
  })
  it('keeps adjacent tiny insets in the same lane and the following task full width', () => {
    const host = event('Main', 540, 180)
    const { cards } = schedulePositions(
      [host, event('One', 708, 3), event('Two', 711, 9), event('Next', 720, 5)],
      [],
      16,
    )
    const [main, a, b, next] = cards
    expect(a).toMatchObject({ left: b.left, width: b.width })
    expect(next).toMatchObject({ left: 0, width: 1 })
    expect(main.width).toBe(1)
    expect(nestingStyle(main.nesting, 1, 0)).toMatchObject({
      '--caption-top': '0px',
      '--resize-start': '27px',
    })
  })
  it('gives both cards the same lane even with just eight minutes before a call', () => {
    const host = event('Work', 1005, 60)
    const call = event('Meeting', 1013, 45)
    const prior = event('Prior', 945, 60)
    const next = event('Next', 1065, 30)
    for (const zoom of [36, 44, 60, 64, 96, 120, 144, 152]) {
      const scale = zoom / 60
      const [, main, child] = schedulePositions([host, prior, call, next], [], 26 / scale).cards
      expect(child).toMatchObject({ left: 0, width: 1, nesting: { type: 'inset', parent: 'Work' } })
      const outer = main.insetRect!
      const inner = child.insetRect!
      expect(outer.top).toBeGreaterThanOrEqual(host.start * scale)
      const style = nestingStyle(main.nesting, scale, 0)
      const caption = parseFloat(style['--caption-height']!)
      expect(caption).toBeGreaterThanOrEqual(16)
      expect(inner.top).toBeGreaterThanOrEqual(outer.top + caption)
      expect(inner.top + inner.height).toBeLessThanOrEqual(outer.top + outer.height - 3 + 1e-6)
      expect(inner.height).toBeGreaterThan(0)
    }
  })
  it('keeps resize edges exposed and moves a tiny end task up into spare space', () => {
    const main = event('Work', 540, 90)
    for (const entry of [event('First', 540, 5), event('Last', 625, 5)]) {
      const [host, child] = schedulePositions([main, entry], [], 26).cards
      const a = host.insetRect!,
        b = child.insetRect!
      expect(b.top).toBeGreaterThanOrEqual(a.top + 6)
      expect(b.top + b.height).toBeLessThanOrEqual(a.top + a.height - 6)
      expect(b.height).toBeGreaterThanOrEqual(16)
    }
  })
  it('uses a horizontal heading even if successive tasks fill the entire interval', () => {
    const main = event('Main', 540, 60)
    const children = [540, 560, 580].map((t) => event(String(t), t, 20))
    const [host, ...packed] = schedulePositions([main, ...children], [], 16).cards
    const caption = nestingStyle(host.nesting, 26 / 16, 0)
    let bottom = host.insetRect!.top + parseFloat(caption['--caption-height']!)
    for (const child of packed) {
      expect(child).toMatchObject({ left: 0, width: 1 })
      const { top, height } = child.insetRect!
      expect(top).toBeGreaterThanOrEqual(bottom - 1e-6)
      expect(height).toBeGreaterThanOrEqual(15)
      bottom = top + height
    }
    expect(bottom).toBeLessThanOrEqual(host.insetRect!.top + host.insetRect!.height)
  })
  it('splits the inner lane only between genuinely concurrent siblings', () => {
    const [main, a, b, c] = schedulePositions(
      [event('Main', 540, 180), event('One', 555, 45), event('Two', 580, 40), event('Three', 620, 30)],
      [],
      26,
    ).cards
    expect(main.width).toBe(1)
    expect(a.width).toBe(0.5)
    expect(b.left).toBe(0.5)
    expect(c.width).toBe(1)
  })
})

it('packs consecutive five-minute tasks inside their host at its lower edge', () => {
  const host = event('Class', 540, 60)
  for (const zoom of [36, 44, 64, 96, 152]) {
    const scale = zoom / 60
    const a = event('Check', 590, 5)
    const b = event('Break', 595, 5)
    const { cards } = schedulePositions([host, a, b], [], 26 / scale)
    const first = cards.find((c) => c.item === a)!.insetRect!
    const second = cards.find((c) => c.item === b)!.insetRect!
    expect(first.height).toBeGreaterThanOrEqual(15)
    expect(second.height).toBeGreaterThanOrEqual(15)
    expect(first.top).toBeGreaterThanOrEqual(540 * scale)
    expect(first.top + first.height).toBeLessThanOrEqual(second.top)
    expect(second.top + second.height).toBeLessThanOrEqual(600 * scale)
  }
})
