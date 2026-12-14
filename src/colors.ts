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
export function eventColors(list?: List, override?: string) {
  const edge = listColor(list)
  const tint = override || edge
  return { '--list-edge': edge, '--tone': tint } as CSSProperties
}
