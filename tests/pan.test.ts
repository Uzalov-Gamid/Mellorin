import { describe, expect, it } from 'vitest'
import { panStep, spanWidth } from '../src/periodMotion'

describe('multi-day panning with uneven calendar columns', () => {
  const widths = [183.5, 120, 56.5]

  it('counts the pixels crossing the appropriate edge, including whole pages', () => {
    expect(spanWidth(widths, 0)).toBe(0)
    expect(spanWidth(widths, 1)).toBe(183.5)
    expect(spanWidth(widths, -1)).toBe(-56.5)
    expect(spanWidth(widths, 3)).toBe(360)
    expect(spanWidth(widths, 5)).toBe(663.5)
    expect(spanWidth(widths, -5)).toBe(-536.5)
    expect(widths).toEqual([183.5, 120, 56.5])
  })

  it('returns to rest for small movements and allows a short flick on wide days', () => {
    expect(panStep(widths, 0)).toBe(0)
    expect(panStep(widths, 31.9)).toBe(0)
    expect(panStep(widths, 32)).toBe(1)
    expect(panStep(widths, -28)).toBe(0)
    expect(panStep(widths, -28.25)).toBe(-1)
  })

  it('rounds subsequent days at each actual midpoint, up to one page per turn', () => {
    expect(panStep(widths, 243.49)).toBe(1)
    expect(panStep(widths, 243.5)).toBe(2)
    expect(panStep(widths, -116.49)).toBe(-1)
    expect(panStep(widths, -116.5)).toBe(-2)
    expect(panStep(widths, 331.75)).toBe(3)
    expect(panStep(widths, -268.25)).toBe(-3)
    expect(panStep(widths, 900)).toBe(3)
    expect(panStep([300], -610)).toBe(-1)
  })
})
