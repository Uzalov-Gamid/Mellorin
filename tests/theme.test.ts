import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { listColor } from '../src/colors'
import { MARKS, empty } from '../src/model'
import { example } from '../src/example'
import { backup, restore, readSource, importSource } from '../src/imports'
describe('desktop appearance', () => {
  it('uses a neutral dark workspace with violet primary actions and independent list colors', () => {
    const css = readFileSync('src/theme.css', 'utf8')
    expect(css).toContain('color-scheme: dark')
    expect(css).toContain('--paper: #1e1e1e')
    expect(css).toContain('--action: #5953e0')
    const data = empty()
    data.lists[0].color = '#12AC38'
    expect(listColor(restore(backup(data)).lists[0])).toBe('#12AC38')
    expect(readFileSync('docs/mark.svg', 'utf8')).toBe(
      readFileSync('src-tauri/icons/icon-source.svg', 'utf8'),
    )
  })
  it('keeps identity and fallback colors for lists without a custom accent', () => {
    const s = example('2030-04-15', true)
    expect(s.lists.map((l) => l.mark)).toEqual([...MARKS])
    expect(new Set(s.lists.map(listColor)).size).toBe(5)
    const data = importSource(empty(), readSource('- [ ] Make tea', 'sample.md')).data
    expect(restore(backup(data)).lists.every((l) => MARKS.includes(l.mark))).toBe(true)
  })
})
