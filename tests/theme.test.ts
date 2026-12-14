import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { listColor } from '../src/colors'
import { MARKS, empty } from '../src/model'
import { example } from '../src/example'
import { backup, restore, readSource, importSource } from '../src/imports'
describe('desktop appearance', () => {
  it('uses a neutral dark workspace with dark teal primary actions and independent list colors', () => {
    const css = readFileSync('src/theme.css', 'utf8')
    expect(css).toContain('color-scheme: dark')
    expect(css).toContain('--paper: #1e1e1e')
    expect(css).toContain('--action: #0c716f')
    const data = empty()
    data.lists[0].color = '#12AC38'
    expect(listColor(restore(backup(data)).lists[0])).toBe('#12AC38')
    expect(readFileSync('docs/mark.svg', 'utf8')).toBe(
      readFileSync('src-tauri/icons/icon-source.svg', 'utf8'),
    )
  })
  it('keeps action labels, selected items and focus accents legible', () => {
    const css = readFileSync('src/theme.css', 'utf8') + readFileSync('src/preferences.css', 'utf8')
    const colors = new Map(
      Array.from(css.matchAll(/--([\w-]+): #([\da-f]{3,6});/g), (m) => [m[1], m[2]]),
    )
    function luminance(name: string) {
      const hex = colors.get(name)!
      const full = hex.length === 3 ? Array.from(hex, (c) => c + c).join('') : hex
      const [r, g, b] = [0, 2, 4].map((i) => {
        const c = parseInt(full.slice(i, i + 2), 16) / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const ratio = (light: string, dark: string) => (luminance(light) + 0.05) / (luminance(dark) + 0.05)
    for (const bg of ['action', 'accent-hover'])
      expect(ratio('accent-label', bg)).toBeGreaterThanOrEqual(4.5)
    expect(ratio('accent', 'panel')).toBeGreaterThanOrEqual(4.5)
    expect(ratio('menu-selected', 'menu-active')).toBeGreaterThanOrEqual(4.5)
    expect(ratio('accent-hover', 'pref-bg')).toBeGreaterThanOrEqual(3)
  })
  it('keeps identity and fallback colors for lists without a custom accent', () => {
    const s = example('2030-04-15', true)
    expect(s.lists.map((l) => l.mark)).toEqual([...MARKS])
    expect(new Set(s.lists.map(listColor)).size).toBe(5)
    const data = importSource(empty(), readSource('- [ ] Make tea', 'sample.md')).data
    expect(restore(backup(data)).lists.every((l) => MARKS.includes(l.mark))).toBe(true)
  })
})
