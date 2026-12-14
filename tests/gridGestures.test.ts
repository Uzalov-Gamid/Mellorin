import { describe, it, expect } from 'vitest'
import { nearestZoom, rulerStep, swipeTracker } from '../src/gridGestures'
import { resizeMinute } from '../src/drag'
import { HOUR_LEVELS } from '../src/model'

describe('hour scale and trackpad swipes', () => {
  it('uses the same scale stops for buttons and gestures and refines the ruler at two thresholds', () => {
    for (const n of HOUR_LEVELS) expect(nearestZoom(n)).toEqual(n)
    expect(nearestZoom(3)).toBe(36)
    expect(nearestZoom(800)).toBe(152)
    expect([52, 56, 84, 96, 152].map(rulerStep)).toEqual([60, 30, 30, 15, 15])
  })
  it('handles long momentum as one turn, with a second impulse even before a long pause', () => {
    const track = swipeTracker()
    expect(
      [18, 30, 45, 38, 31, 26, 23, 19, 17, 11, 8, 7, 5, 4, 3, 2, 1]
        .map((n, i) => track(n, 30 * i))
        .filter(Boolean),
    ).toEqual([1])
    expect(track(34, 510)).toBe(1)
    expect(track(32, 525)).toBe(0)
    expect(track(-60, 535)).toBe(-1)
    expect(track(-55, 840)).toBe(-1)
  })
  it('does not let distant gestures or opposite directions add up', () => {
    const track = swipeTracker()
    expect(track(24, 0)).toBe(0)
    expect(track(28, 220)).toBe(0)
    expect(track(-30, 230)).toBe(0)
    expect(track(20, 240)).toBe(0)
    expect(track(10, 250)).toBe(0)
    expect(track(2, 255)).toBe(1)
  })
})

it('previews partial movement immediately and suppresses inertial feedback after a turn', () => {
  const hints: number[] = []
  const track = swipeTracker((delta) => hints.push(delta))
  expect(track(-7, 0)).toEqual(0)
  expect(track(-17, 8)).toEqual(0)
  expect(track(-8, 16)).toEqual(-1)
  expect(track(-12, 24)).toEqual(0)
  expect(track(20, 32)).toEqual(0)
  expect(hints).toEqual([7, 24, -20])
})

it('keeps minute precision at rest and never snaps a short pull in the opposite direction', () => {
  for (const zoom of HOUR_LEVELS) {
    const scale = zoom / 60
    for (const end of [0, 1, 15, 58, 60, 63, 74, 1439]) {
      expect(resizeMinute(end, 2 / scale, scale)).toBe(end)
      expect(resizeMinute(end, 5 / scale, scale)).toBeGreaterThan(end)
      expect(resizeMinute(end, -5 / scale, scale)).toBeLessThan(end)
    }
  }
})

it('ignores a noisy vertical or reversed sample in the inertial tail', () => {
  const swipe = swipeTracker()
  const samples = [31, 31, 0, 29, -1, 21, 17, 15, 7, 5]
  expect(samples.map((dx, i) => swipe(dx, 10 * i)).filter(Boolean)).toEqual([1])
  expect(swipe(-65, 110)).toBe(-1)
})

it.each([-1, 1])('accepts three quick strokes in direction %i without following momentum', (sign) => {
  const swipe = swipeTracker()
  expect(swipe(sign * 90, 0)).toBe(sign)
  expect(swipe(sign * 37, 95)).toBe(sign)
  expect(swipe(sign * 90, 190)).toBe(sign)
  for (const [i, dx] of [74, 46, 31, 24, 20, 15, 11, 8, 6, 4, 2, 1].entries())
    expect(swipe(sign * dx, 200 + i * 10)).toBe(0)
  expect(swipe(sign * 8, 320)).toBe(0)
  expect(swipe(sign * 24, 330)).toBe(sign)
})

it('tracks a short precise pull on the first input and commits on the fourth', () => {
  const offsets: number[] = []
  const swipe = swipeTracker((x) => offsets.push(x))
  expect(Array.from({ length: 9 }, (_, i) => swipe(8, i * 10))).toEqual([0, 0, 0, 1, 0, 0, 0, 0, 0])
  expect(offsets).toEqual([-8, -16, -24])
})
