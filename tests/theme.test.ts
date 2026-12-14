import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MARKS, empty } from '../src/model'
import { example } from '../src/example'
import { backup, restore, readSource, importSource } from '../src/imports'

describe('monochrome first run', () => {
  it('uses neutral colors throughout the app, sample week and brand artwork', () => {
    const files = [
      ...readdirSync('src')
        .filter((x) => /\.(css|tsx?)$/.test(x))
        .map((x) => 'src/' + x),
      'docs/mark.svg',
      'src-tauri/icons/icon-source.svg',
    ]
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      for (const [, value] of text.matchAll(/#([a-f0-9]{8}|[a-f0-9]{6}|[a-f0-9]{4}|[a-f0-9]{3})\b/gi)) {
        const hex = value.length <= 4 ? value.replace(/./g, '$&$&') : value
        expect(hex.slice(0, 2), file + ' #' + value).toBe(hex.slice(2, 4))
        expect(hex.slice(2, 4), file + ' #' + value).toBe(hex.slice(4, 6))
      }
      expect(text, file).not.toMatch(
        /(?:background|color|stroke|fill)\s*[:=]\s*["']?(green|lime|teal|red|blue|orange|yellow|purple|pink|rgb\(|hsl\()/i,
      )
    }
    expect(readFileSync('docs/mark.svg', 'utf8')).toBe(
      readFileSync('src-tauri/icons/icon-source.svg', 'utf8'),
    )
  })
  it('keeps visual styles out of the stored identity of lists and imported calendars', () => {
    const s = example('2030-04-15', true)
    expect(s.lists.map((l) => l.mark)).toEqual([...MARKS])
    const data = importSource(empty(), readSource('- [ ] Make tea', 'sample.md')).data
    expect(restore(backup(data)).lists.every((l) => MARKS.includes(l.mark))).toBe(true)
    expect(backup(data)).not.toContain('"color"')
  })
})
