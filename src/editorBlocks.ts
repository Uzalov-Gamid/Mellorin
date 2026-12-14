import {
  type Block,
  type Occurrence,
  type Snapshot,
  type Day,
  splitDays,
  validDay,
  distance,
  sumDays,
} from './model'
import { type Zone, buildBlocks, updateZone, blockContents } from './layout'
import { calendarItems, findInCalendar } from './projections'
import { sameRecord } from './storage'

export function zonesForDay(data: Snapshot, date: Day) {
  if (!validDay(date)) return []
  const visible = calendarItems(data, date, date)
  return buildBlocks(data, date, splitDays(visible, [date]).get(date)!.timed)
}

export function changedBlock(data: Snapshot, zone: Zone | null, original: Block) {
  if (!zone) return false
  const live = zonesForDay(data, zone.date).find((v) => v.id === zone.id)
  if (!live || !sameRecord(zone, live)) return true
  return (
    !zone.auto &&
    !sameRecord(
      data.blocks.find((b) => b.id === original.id),
      original,
    )
  )
}

export function validBlock(block: Block) {
  return (
    validDay(block.date) &&
    Number.isInteger(block.start) &&
    Number.isInteger(block.end) &&
    block.start >= 0 &&
    block.start < 1440 &&
    block.end > block.start &&
    block.end <= 1440
  )
}

// The preview and save path use the same projection. An edited block can be
// moved beyond the visible week, and explicit members can be on another day.
export function previewBlock(
  data: Snapshot,
  zone: Zone | null,
  block: Block,
  items: Occurrence[],
  move: boolean,
) {
  const shift = !!(
    zone &&
    move &&
    validBlock(block) &&
    (zone.date !== block.date || zone.start !== block.start)
  )
  const visible = new Map(items.map((o) => [o.key, o]))
  const expected =
    shift && zone
      ? blockContents(data, zone, block).members
      : new Set(block.members ?? zone?.members ?? [])
  if (validDay(block.date))
    for (const o of calendarItems(data, block.date, block.date)) visible.set(o.key, o)
  if (zone && zone.date !== block.date)
    for (const o of calendarItems(data, zone.date, zone.date)) visible.set(o.key, o)
  for (const key of expected) {
    if (visible.has(key)) continue
    const parts = key.match(/^(.+)@(\d{4}-\d{2}-\d{2})$/)
    const o = findInCalendar(data, parts?.[1] || key, parts?.[2])
    if (o && o.key === key) visible.set(key, o)
  }
  const rows = [...visible.values()]
    .filter((o) => o.start !== null && o.date && (o.date === block.date || expected.has(o.key)))
    .sort(
      (a, b) => a.date!.localeCompare(b.date!) || a.start! - b.start! || a.title.localeCompare(b.title),
    )
  const moved = rows.map((o) => {
    if (!zone || !shift || !expected.has(o.key)) return o
    const start = o.start! + (block.start - zone.start)
    return {
      ...o,
      start: (start + 1440) % 1440,
      date: sumDays(o.date!, distance(zone.date, block.date) + Math.floor(start / 1440)),
    }
  })
  const valid = validBlock(block) && moved.every((o) => validDay(o.date))
  const projected = valid ? updateZone(data, zone, block, rows, shift) : null
  const safe = valid && projected !== data
  const zones = projected && safe ? zonesForDay(projected, block.date) : []
  const live = zones.find((z) => z.id === block.id)
  const auto =
    projected && live ? [...blockContents(projected, live, block, 'editor', zones).members] : []
  const selected = new Set(block.members ?? auto)
  const outside = moved.filter(
    (o) =>
      (expected.has(o.key) || selected.has(o.key)) &&
      (o.date !== block.date || o.start! < block.start || o.start! + o.duration > block.end),
  )
  const available = new Set(rows.map((o) => o.key))
  const unavailable = [...expected].filter((key) => !available.has(key))
  const unselected =
    block.members === null
      ? moved.filter((o) => expected.has(o.key) && !selected.has(o.key) && !outside.includes(o))
      : []
  return { rows, selected, auto, moved, outside, unavailable, unselected, safe, shift }
}
