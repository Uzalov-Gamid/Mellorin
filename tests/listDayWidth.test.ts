import { describe, expect, it } from 'vitest'
import { empty } from '../src/model'
import { backup, restore } from '../src/imports'
import { changes, windowView } from '../src/storage'

describe('day schedule width in Lists', () => {
  it('saves only a view preference and keeps it independent of the list tree', () => {
    const source = empty()
    const prefs = { ...source.settings[0], sidebarWidth: 216, listDayWidth: 521 }
    const next = { ...source, settings: [prefs] }
    expect(changes(source, next).map((r) => r.bucket)).toEqual(['settings'])
    const copy = restore(backup(next))
    expect(windowView(copy.settings[0])).toMatchObject({ sidebarWidth: 216, listDayWidth: 521 })
  })

  it('accepts earlier backups and rejects unusable sizes', () => {
    const original = JSON.parse(backup(empty()))
    expect(restore(JSON.stringify(original)).settings[0].listDayWidth).toBeUndefined()
    for (const width of [0, 255, 340.1, 65536, '320']) {
      original.data.settings[0].listDayWidth = width
      expect(() => restore(JSON.stringify(original))).toThrow()
    }
  })
})
