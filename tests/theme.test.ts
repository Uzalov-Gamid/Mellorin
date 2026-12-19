import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { listColor } from '../src/colors'
import { MARKS, empty } from '../src/model'
import { example } from '../src/example'
import { backup, restore, readSource, importSource } from '../src/imports'
describe('desktop appearance', () => {
  it('uses a neutral dark workspace with outlined primary actions and independent list colors', () => {
    const css = readFileSync('src/theme.css', 'utf8')
    expect(css).toContain('color-scheme: dark')
    expect(css).toContain('--paper: #131314')
    expect(css).toContain('--action-border: #747478')
    const data = empty()
    data.lists[0].color = '#12AC38'
    expect(listColor(restore(backup(data)).lists[0])).toBe('#12AC38')
    expect(readFileSync('docs/mark.svg', 'utf8')).toBe(
      readFileSync('src-tauri/icons/icon-source.svg', 'utf8'),
    )
  })
  it.each(['dark', 'light'])('keeps labels, selections and focus accents legible in %s', (theme) => {
    const palette = readFileSync('src/theme.css', 'utf8')
    const selector = theme === 'dark' ? ':root {' : ":root[data-theme='light'] {"
    const css = palette.split(selector)[1].split('}')[0] + readFileSync('src/preferences.css', 'utf8')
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
    const ratio = (ink: string, surface: string) => {
      const [a, b] = [luminance(ink), luminance(surface)]
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    }
    for (const bg of ['action', 'accent-hover'])
      expect(ratio(bg, 'accent-label')).toBeGreaterThanOrEqual(4.5)
    expect(ratio('accent', 'panel')).toBeGreaterThanOrEqual(4.5)
    expect(ratio('menu-selected', 'menu-active')).toBeGreaterThanOrEqual(4.5)
    for (const surface of ['paper', 'panel']) {
      expect(ratio('action', surface)).toBeGreaterThanOrEqual(3)
      expect(ratio('action-border', surface)).toBeGreaterThanOrEqual(3)
      expect(ratio('action-focus', surface)).toBeGreaterThanOrEqual(3)
    }
    for (const ink of ['ink', 'muted', 'quiet'])
      for (const surface of ['paper', 'soft', 'panel', 'menu-surface'])
        expect(ratio(ink, surface), ink + ' on ' + surface).toBeGreaterThanOrEqual(4.5)
  })
  it('keeps identity and fallback colors for lists without a custom accent', () => {
    const s = example('2030-04-15', true)
    expect(s.lists.map((l) => l.mark)).toEqual([...MARKS])
    expect(new Set(s.lists.map(listColor)).size).toBe(5)
    const data = importSource(empty(), readSource('- [ ] Make tea', 'sample.md')).data
    expect(restore(backup(data)).lists.every((l) => MARKS.includes(l.mark))).toBe(true)
  })
})
