import { describe, expect, it } from 'vitest'
import { empty } from '../src/model'
import { backup, restore } from '../src/imports'

describe('portable preferences', () => {
  function roundTrip(values: Record<string, unknown>) {
    const data = empty()
    Object.assign(data.settings[0], values)
    return restore(backup(data)).settings[0]
  }
  it('accepts earlier backups and preserves time boundaries, Sunday and zero-minute reminders', () => {
    expect(roundTrip({})).toMatchObject(empty().settings[0])
    for (const settings of [
      {
        hourFormat: '12',
        weekStartsOn: 0,
        showWeekends: false,
        swipeNavigation: false,
        reduceMotion: true,
        dimCompleted: false,
        remindersEnabled: false,
        defaultReminder: 0,
        defaultDuration: 5,
        defaultListId: 'work',
        workStart: 0,
        workEnd: 1,
      },
      {
        hourFormat: '24',
        weekStartsOn: 6,
        showWeekends: true,
        swipeNavigation: true,
        reduceMotion: false,
        remindersEnabled: true,
        defaultReminder: 1440,
        defaultDuration: 240,
        workStart: 1438,
        workEnd: 1439,
      },
    ])
      expect(roundTrip(settings)).toMatchObject(settings)
    for (const defaultReminder of [5, 10, 15, 30, 60])
      expect(roundTrip({ defaultReminder }).defaultReminder).toBe(defaultReminder)
  })
  it('rejects invalid defaults and work hours including inconsistent single-sided changes', () => {
    for (const bad of [
      { defaultDuration: 4 },
      { defaultDuration: 241 },
      { defaultDuration: 15.5 },
      { defaultReminder: -1 },
      { defaultReminder: 45 },
      { defaultReminder: 1441 },
      { weekStartsOn: 4 },
      { hourFormat: 'military' },
      { showWeekends: 'no' },
      { swipeNavigation: 'no' },
      { reduceMotion: 1 },
      { dimCompleted: 0 },
      { remindersEnabled: 0 },
      { workStart: -1 },
      { workEnd: 1440 },
      { workStart: 1080 },
      { workEnd: 540 },
      { workStart: 760, workEnd: 760 },
      { workStart: 1380, workEnd: 60 },
    ])
      expect(() => roundTrip(bad), JSON.stringify(bad)).toThrow()
  })
})
