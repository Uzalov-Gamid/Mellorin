import { expect, test } from 'vitest'
import { fitDayWidths } from '../src/dayWidths'

test('days share the grid evenly when the longest title fits', () => {
  expect(fitDayWidths([0, 81, 60, 0, 0], 500)).toEqual([100, 100, 100, 100, 100])
  expect(fitDayWidths([220, 0, 0, 0, 0], 500)).toEqual([220, 70, 70, 70, 70])
})

test('crowded days share space without exceeding the grid or pushing out quiet dates', () => {
  for (const budget of [260, 415, 580, 773, 1150]) {
    for (let count = 1; count <= 14; count++) {
      const requests = Array.from({ length: count }, (_, i) => [1200, 0, 300, 180, 0][i % 5])
      const tracks = fitDayWidths(requests, budget)
      expect(tracks).toHaveLength(count)
      expect(tracks.reduce((a, b) => a + b, 0)).toBeCloseTo(budget, 6)
      expect(Math.min(...tracks)).toBeGreaterThanOrEqual(Math.min(32, (budget / count) * 0.68) - 0.001)
      expect(Math.max(...tracks)).toBeCloseTo(tracks[0], 6)
    }
  }
})
