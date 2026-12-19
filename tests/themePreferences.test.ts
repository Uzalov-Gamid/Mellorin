import { describe, expect, it } from 'vitest'
import { backup, restore } from '../src/imports'
import { empty } from '../src/model'
import { windowView } from '../src/storage'

describe('workspace theme', () => {
  it('accepts profiles created before the theme setting existed', () => {
    const data = empty()
    delete data.settings[0].theme
    expect(restore(backup(data)).settings[0].theme).toBeUndefined()
  })

  it.each(['dark', 'light'] as const)('round-trips %s as a shared setting', (theme) => {
    const data = empty()
    data.settings[0].theme = theme
    const prefs = restore(backup(data)).settings[0]
    expect(prefs.theme).toBe(theme)
    // A window can keep its own day and zoom, but not overwrite a newer theme.
    expect(windowView(prefs)).not.toHaveProperty('theme')
  })

  it.each(['system', '', 1, null])('rejects invalid theme %j in a backup', (theme) => {
    const data = empty()
    Object.assign(data.settings[0], { theme })
    expect(() => restore(backup(data))).toThrow()
  })
})
