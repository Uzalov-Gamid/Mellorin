import { describe, expect, it } from 'vitest'
import { cardsFor, changeCards, defaultCards, cardPaint } from '../src/cardAppearance'
import { backup, restore } from '../src/imports'
import { empty } from '../src/model'

describe('card appearance', () => {
  it('respects legacy settings and keeps the arrange panel opaque by default', () => {
    expect(cardsFor({}, 'calendar').fill).toBe('muted')
    expect(cardsFor({ softCards: false }, 'calendar').fill).toBe('solid')
    expect(cardsFor({ softCards: true }, 'arrange').fill).toBe('solid')
    expect(defaultCards('calendar')).toMatchObject({
      stripe: false,
      planned: 'solid',
      suggested: 'dotted',
      completed: 'striped',
    })
  })
  it('round-trips changes independently, copies them explicitly and restores only the targeted view', () => {
    const data = empty()
    const prefs = data.settings[0]
    const patch = changeCards(prefs, 'calendar', {
      opacity: 38,
      fill: 'outline',
      weight: 'bold',
      stripe: true,
      completion: 'hidden',
      size: 15,
    })
    expect(prefs.cardAppearance).toBeUndefined()
    const customized = { ...prefs, ...patch }
    const copied = { ...customized, ...changeCards(customized, 'calendar', {}, ['day', 'month']) }
    expect(cardsFor(copied, 'arrange')).toEqual(defaultCards('arrange'))
    data.settings[0] = { ...copied, ...changeCards(copied, 'calendar', defaultCards('calendar')) }
    const restored = restore(backup(data)).settings[0]
    expect(cardsFor(restored, 'calendar')).toEqual(defaultCards('calendar'))
    expect(cardsFor(restored, 'day')).toEqual(cardsFor(customized, 'calendar'))
    expect(cardsFor(restored, 'month')).toEqual(cardsFor(customized, 'calendar'))
  })
  it('rejects invalid opacity, non-suggestion dots and arbitrary font names in backups', () => {
    const data = empty()
    data.settings[0].cardAppearance = { calendar: defaultCards('calendar') }
    for (const bad of [
      { opacity: 101 },
      { planned: 'dotted' },
      { completed: 'dotted' },
      { font: 'user string' },
      { size: 99 },
    ]) {
      const copy = JSON.parse(backup(data))
      Object.assign(copy.data.settings[0].cardAppearance.calendar, bad)
      expect(() => restore(JSON.stringify(copy))).toThrow()
    }
  })
  it('retains legible foregrounds as the list fill approaches a dark background', () => {
    const prefs = defaultCards('calendar')
    expect(cardPaint({ ...prefs, opacity: 12 }, '#ED8DAF')).toEqual({ '--task-ink': '#fff' })
    expect(cardPaint({ ...prefs, opacity: 94 }, '#ED8DAF')).toEqual({ '--task-ink': '#060609' })
  })
})
