import { describe, expect, it } from 'vitest'
import { clock, defaults, displayTime, empty, parseClock } from '../src/model'
import { backup, restore } from '../src/imports'

describe('wall clock formats', () => {
  it('uses 24 hours by default in both languages and when a legacy backup lacks a preference', () => {
    for (const ru of [false, true]) {
      const prefs = defaults(ru)
      expect(prefs.hourFormat).toBe('24')
      const data = empty()
      data.settings[0] = prefs
      delete prefs.hourFormat
      const old = restore(backup(data)).settings[0]
      expect(displayTime(1035, old.hourFormat)).toBe('17:15')
      expect(displayTime(0, old.hourFormat)).toBe('00:00')
    }
  })

  it('round-trips every minute, including noon and midnight, in either format', () => {
    for (const format of ['12', '24'] as const) {
      for (let n = 0; n < 1440; n++) expect(parseClock(displayTime(n, format))).toBe(clock(n))
    }
    expect(parseClock('12:00 am')).toBe('00:00')
    expect(parseClock('12:00 PM')).toBe('12:00')
    expect(parseClock('7:08pm')).toBe('19:08')
    expect(parseClock(' 0759 ')).toBe('07:59')
  })

  it('does not silently wrap or truncate invalid times', () => {
    for (const text of [
      '',
      '24:00',
      '00:20 am',
      '13:00 PM',
      '12:60',
      '-1:05',
      '13:2',
      '09:00:00',
      '13',
      '123',
      '23591',
      '9:00 a',
    ]) {
      expect(parseClock(text)).toBeUndefined()
    }
  })
})
