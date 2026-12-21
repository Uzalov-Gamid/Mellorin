import type { CSSProperties } from 'react'
import { MARKS, type List } from './model'

// Older databases have only a marker. Its fallback stays stable across renames and reordering.
const palette = ['#62C5C6', '#FA8587', '#A9A1EF', '#75BE99', '#EDB967']
export function listColor(list?: List) {
  return (
    list?.color ||
    (list?.id === 'inbox' ? '#70A5EC' : palette[Math.max(0, MARKS.indexOf(list?.mark ?? 'solid'))])
  )
}
// Keep custom colors opaque. A minimum weighted sRGB value of 145 leaves
// enough contrast for both the title and the secondary time on dark swatches.
export function calendarFill(color: string) {
  const hex = color.toUpperCase()
  // The five calendar swatches match the workspace and day panel. Keep
  // their source strokes unchanged, including on an overridden task.
  if (hex === '#70A5EC') return '#87B1FF'
  if (hex === '#FA8587') return '#ED8DAF'
  if (hex === '#A9A1EF') return '#B39FF6'
  if (hex === '#75BE99') return '#82CCB1'
  if (hex === '#EDB967') return '#F4BA64'
  const rgb = Number.parseInt(hex.slice(1), 16)
  const r = rgb >> 16,
    g = (rgb >> 8) & 255,
    b = rgb & 255
  const gray = r * 0.2126 + g * 0.7152 + b * 0.0722
  const mix = gray >= 145 ? 0.46 : Math.max(0.46, (145 - gray) / (246 - gray))
  const channel = (n: number) =>
    Math.round(n + (246 - n) * mix)
      .toString(16)
      .padStart(2, '0')
  return ('#' + channel(r) + channel(g) + channel(b)).toUpperCase()
}
export function eventColors(list?: List, override?: string) {
  const edge = listColor(list)
  const tint = override || edge
  return { '--list-edge': edge, '--tone': tint, '--card-fill': calendarFill(tint) } as CSSProperties & {
    '--card-fill': string
  }
}
