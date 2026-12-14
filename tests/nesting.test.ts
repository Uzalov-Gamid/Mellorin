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
    expect(brief.left).toBeGreaterThan(host.left)
    expect(brief.left + brief.width).toBeLessThan(host.left + host.width)
  })
  it('keeps partially overlapping, long, other-layer and other-frame entries separate', () => {
    const host = event('Main', 540, 90)
    for (const child of [
      event('Cross', 625, 10),
      event('Long', 550, 31),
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
  it('requires at least an hour and three times the short duration', () => {
    for (const [duration, short, expected] of [
      [59, 10, false],
      [60, 20, true],
      [60, 21, false],
      [89, 30, false],
      [90, 30, true],
    ] as const) {
      const { cards } = schedulePositions([event('Main', 500, duration), event('Brief', 500, short)], [])
      expect(!!cards[1].nesting).toBe(expected)
    }
  })
  it('keeps adjacent tiny entries separate and protects the next task from an extended hit area', () => {
    const host = event('Main', 540, 180)
    const { cards } = schedulePositions(
      [host, event('One', 708, 3), event('Two', 711, 9), event('Next', 720, 5)],
      [],
      16,
    )
    const [main, a, b, next] = cards
    expect(a.left + a.width).toBeLessThanOrEqual(b.left)
    expect(b.left + b.width).toBeLessThan(next.left)
    expect(main.width).toBe(0.5)
    expect(nestingStyle(main.nesting, 1, 0)).toMatchObject({
      '--caption-top': '0px',
      '--caption-width': '100%',
    })
  })
  it('protects only edges occupied by a rendered inset, independently of caption placement', () => {
    const host = event('Main', 840, 360)
    const style = (...insets: Segment[]) => {
      const { cards } = schedulePositions([host, ...insets], [], 26)
      return nestingStyle(cards.find((card) => card.item === host)!.nesting, 1, 0)
    }
    const middle = event('Break', 1065, 15)
    expect(style(middle)).toMatchObject({ '--reserve-start': '0%', '--reserve-end': '0%' })
    expect(style(event('Brief', 855, 5))).toMatchObject({
      '--reserve-start': '0%',
      '--reserve-end': '0%',
    })
    expect(style(event('First', 840, 5))).toMatchObject({
      '--reserve-start': '85%',
      '--reserve-end': '0%',
    })
    expect(style(middle, event('Tiny', 1170, 1))).toMatchObject({ '--reserve-end': '85%' })
    expect(style(middle, event('Earlier', 1164, 30), event('Later', 1165, 2))).toMatchObject({
      '--reserve-end': '85%',
    })
  })
  it('moves an early caption below an inset and reserves a side strip when all minutes are full', () => {
    const main = event('Main', 540, 60)
    const a = event('One', 540, 20),
      b = event('Two', 560, 20),
      c = event('Three', 580, 20)
    const early = schedulePositions([main, a], [], 16).cards
    expect(nestingStyle(early[0].nesting, 1, 0)).toMatchObject({
      '--caption-top': '20px',
      '--caption-height': '38px',
    })
    const packed = schedulePositions([main, a, b, c], [], 16).cards
    expect(nestingStyle(packed[0].nesting, 1, 0)).toMatchObject({ '--caption-width': '50%' })
    for (const entry of packed.slice(1)) expect(entry.left).toBeGreaterThan(0.5)
  })
})
