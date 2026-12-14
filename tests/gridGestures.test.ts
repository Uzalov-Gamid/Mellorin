import { describe, it, expect } from 'vitest'
import { nearestZoom, rulerStep, swipeTracker } from '../src/gridGestures'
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
    expect(track(34, 510)).toBe(0)
    expect(track(32, 525)).toBe(1)
    expect(track(-60, 535)).toBe(-1)
    expect(track(-55, 840)).toBe(-1)
  })
  it('does not let distant gestures or opposite directions add up', () => {
    const track = swipeTracker()
    expect(track(40, 0)).toBe(0)
    expect(track(28, 220)).toBe(0)
    expect(track(-40, 230)).toBe(0)
    expect(track(32, 240)).toBe(0)
    expect(track(21, 250)).toBe(0)
    expect(track(3, 255)).toBe(1)
  })
})
