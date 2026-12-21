import { describe, expect, it } from 'vitest'
import { empty } from '../src/model'
import { backup, restore } from '../src/imports'
import { changes, windowView } from '../src/storage'

describe('side panel widths in Lists and Calendar', () => {
  it('saves only a view preference and keeps it independent of the list tree', () => {
    const source = empty()
    const prefs = { ...source.settings[0], sidebarWidth: 216, listDayWidth: 521, arrangeWidth: 408 }
    const next = { ...source, settings: [prefs] }
    expect(changes(source, next).map((r) => r.bucket)).toEqual(['settings'])
    const copy = restore(backup(next))
    expect(windowView(copy.settings[0])).toMatchObject({
      sidebarWidth: 216,
      listDayWidth: 521,
      arrangeWidth: 408,
    })
  })

  it('accepts earlier backups and rejects unusable sizes', () => {
    const original = JSON.parse(backup(empty()))
    const prefs = restore(JSON.stringify(original)).settings[0]
    expect(prefs.listDayWidth).toBeUndefined()
    expect(prefs.arrangeWidth).toBeUndefined()
    for (const [field, widths] of Object.entries({
      listDayWidth: [0, 255, 340.1, 65536, '320'],
      arrangeWidth: [0, 263, 340.1, 641, '320'],
    })) {
      for (const width of widths) {
        original.data.settings[0][field] = width
        expect(() => restore(JSON.stringify(original))).toThrow()
      }
      delete original.data.settings[0][field]
    }
  })
})
