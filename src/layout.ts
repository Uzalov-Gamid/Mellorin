import { TIME_BLOCKS_ENABLED } from './features'
import {
  type Block,
  type Segment,
  type Occurrence,
  type Snapshot,
  type Day,
  type Layer,
  type LayerView,
  clamp,
  sumDays,
  editTasks,
  distance,
  splitDays,
  validDay,
} from './model'
import { calendarItems } from './projections'

// Kept from the plugin: if any two ranges just touch they can reuse a lane.
// A task only expands when a lane is free for its entire lifetime.
export function position<T extends { start: number; end: number }>(items: T[], minMinutes = 0) {
  return assignLanes(items, (item) => Math.max(item.end, item.start + minMinutes))
}
function assignLanes<T extends { start: number; end: number }>(items: T[], until: (item: T) => number) {
  type Slot = { item: T; lane: number; lanes: number; span: number }
  const out: Slot[] = [],
    ends: number[] = [],
    group: Slot[] = []
  function finish() {
    const lanes = ends.length
    const columns = Array.from({ length: lanes }, () => [] as T[])
    for (const slot of group) columns[slot.lane].push(slot.item)
    for (const slot of group) {
      const { item, lane } = slot
      while (
        lane + slot.span < lanes &&
        !columns[lane + slot.span].some((t) => t.start < until(item) && item.start < until(t))
      )
        slot.span++
      slot.lanes = lanes
      out.push(slot)
    }
    group.length = ends.length = 0
  }
  for (const item of [...items].sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (ends.length && ends.every((n) => n <= item.start)) finish()
    let lane = ends.findIndex((n) => n <= item.start)
    if (lane === -1) lane = ends.length
    ends[lane] = until(item)
    group.push({ item, lane, lanes: 1, span: 1 })
  }
  finish()
  return out
}
export const quarter = (n: number) => Math.round(n / 15) * 15
export function snap(raw: number, length: number, preferEnd = false, continuationOffset = 0) {
  // A continuation is drawn today but its true start is in an earlier day.
  const floor = continuationOffset > 0 ? -Infinity : 0
  const a = clamp(quarter(raw), floor, 1425)
  const b = clamp(
    quarter(raw + length) - length,
    floor,
    15 * (Math.ceil((1440 + length) / 15) - 1) - length,
  )
  const diff = Math.abs(a - raw) - Math.abs(b - raw)
  return Math.abs(diff) < 1e-6 ? (preferEnd ? b : a) : diff < 0 ? a : b
}
export function steady(raw: number, candidate: number, previous: number | undefined, scale: number) {
  if (previous === undefined || candidate === previous) return candidate
  const difference = candidate - previous
  const limit = Math.min(3, (Math.abs(difference) * scale) / 3)
  return (raw - (candidate + previous) / 2) * Math.sign(difference) * scale >= limit
    ? candidate
    : previous
}
export type Zone = Omit<Block, 'members'> & { members: string[]; auto: boolean; depth: number }
const blockNames = { Gym: 'Зал', English: 'Английский', College: 'Колледж' } as const
const trip = /^(driveway|commute|дорога|поездка)$/i
const bySize = (a: Block, b: Block) =>
  a.end - a.start - (b.end - b.start) || a.start - b.start || a.id.localeCompare(b.id)
const contains = (a: Block, b: { start: number; end: number }) => a.start <= b.start && a.end >= b.end

// Strict containment prevents cycles. Equal and crossing frames stay siblings,
// and a block on another layer cannot move with the one in front of it.
function containers(zones: Zone[]) {
  const order = [...zones].sort(bySize)
  const parents = new Map<Zone, Zone>()
  for (const zone of order) {
    const outer = order.find(
      (v) =>
        v.date === zone.date &&
        v.layer === zone.layer &&
        contains(v, zone) &&
        (v.start < zone.start || v.end > zone.end),
    )
    if (outer) parents.set(zone, outer)
  }
  return parents
}

export function visibleBlocks(data: Snapshot, date: Day, entries: Segment[]): Zone[] {
  return TIME_BLOCKS_ENABLED ? buildBlocks(data, date, entries) : []
}

export function buildBlocks(data: Snapshot, date: Day, entries: Segment[]): Zone[] {
  const local = data.blocks.filter((b) => b.date === date)
  const roles = new Map(data.lists.map((l) => [l.id, l.role]))
  const shown = new Set(data.lists.filter((l) => !l.hidden && !l.archived).map((l) => l.id))
  const timed = entries.filter((e) => e.end > e.start).sort((a, b) => a.start - b.start || b.end - a.end)
  const byKey = new Map(timed.map((v) => [v.occ.key, v]))
  const manual = local.filter((b) => !b.hidden && shown.has(b.list)).sort(bySize)
  const rolesFor = (name: string) => timed.filter((e) => roles.get(e.occ.list) === name)
  const zones: Zone[] = []
  const claimed = new Set<string>()
  const reserve = (zone: Zone) => {
    zones.push(zone)
    zone.members.forEach((k) => claimed.add(k))
  }
  const available = (s: Segment) => !claimed.has(s.occ.key)
  const add = (title: keyof typeof blockNames, group: Segment[], parent: Segment) => {
    if (!group.length) return
    const key = 'auto-' + title + '-' + parent.occ.key + '-' + date
    const { list, layer } = parent.occ
    const start = group[0].start
    const end = group.reduce((n, v) => Math.max(n, v.end), 0)
    if (local.some((b) => b.replaces === key)) return
    if (
      manual.some(
        (b) =>
          b.layer === layer &&
          (b.list === list || b.allLists) &&
          [title, blockNames[title]].some((v) => v.toLowerCase() === b.title.trim().toLowerCase()) &&
          contains(b, title === 'Gym' ? parent : { start, end }),
      )
    )
      return
    reserve({
      id: key,
      title: data.settings[0].language === 'ru' ? blockNames[title] : title,
      list,
      layer,
      date,
      auto: true,
      depth: 0,
      start,
      end,
      members: group.map((g) => g.occ.key),
    })
  }
  // An explicit choice wins over an automatic grouping. Retain the saved
  // selection itself when an entry is moved out of the visible frame.
  for (const block of manual)
    if (block.members) {
      const members = [...new Set(block.members)].filter((key) => {
        const entry = byKey.get(key)
        return !!entry && contains(block, entry) && available(entry)
      })
      reserve({ ...block, members, auto: false, depth: 0 })
    }
  const routine = rolesFor('routine')
  const trips = routine.filter((e) => trip.test(e.occ.title.trim()))
  // A journey fully between college lessons starts a new visit. The trip
  // itself and the gaps on either side stay outside the college backdrop.
  for (const role of ['college', 'english'] as const) {
    const tracks = new Map<string, Segment[]>()
    for (const entry of rolesFor(role)) {
      if (!available(entry)) continue
      const key = entry.occ.layer + '/' + entry.occ.list
      const track = tracks.get(key) ?? []
      track.push(entry)
      tracks.set(key, track)
    }
    const label = role === 'college' ? 'College' : 'English'
    for (const track of tracks.values()) {
      let chunk: Segment[] = [],
        end = -1
      for (const entry of track) {
        const split =
          role === 'college'
            ? trips.some((t) => t.start >= end && t.end <= entry.start)
            : entry.start > end
        if (chunk.length && split) {
          add(label, chunk, chunk[0])
          chunk = []
          end = -1
        }
        chunk.push(entry)
        end = Math.max(end, entry.end)
      }
      if (chunk.length) add(label, chunk, chunk[0])
    }
  }
  for (const lift of rolesFor('sport').filter(
    (e) => available(e) && /^(gym|зал)(?:\s*[:：]|$)/i.test(e.occ.title.trim()),
  )) {
    const chain = [lift]
    const extend = (before: boolean, patterns: RegExp[]) => {
      for (const match of patterns) {
        const adjacent = routine.filter(
          (e) =>
            available(e) &&
            e.occ.layer === lift.occ.layer &&
            match.test(e.occ.title.trim()) &&
            (before ? e.end === chain[0].start : e.start === chain[chain.length - 1].end),
        )
        if (adjacent.length !== 1) break
        if (before) chain.unshift(adjacent[0])
        else chain.push(adjacent[0])
      }
    }
    extend(true, [trip, /^(get ready to leave|сборы|собраться в зал)$/i])
    extend(false, [trip, /^(take a shower|душ)$/i])
    add('Gym', chain, lift)
  }
  for (const b of manual)
    if (!b.members)
      reserve({
        ...b,
        auto: false,
        depth: 0,
        members: timed
          .filter(
            (t) =>
              available(t) &&
              t.occ.layer === b.layer &&
              (b.allLists || t.occ.list === b.list) &&
              contains(b, t),
          )
          .map((t) => t.occ.key),
      })
  const parents = containers(zones)
  for (const zone of [...zones].sort(bySize).reverse()) {
    const parent = parents.get(zone)
    if (parent) zone.depth = parent.depth + 1
  }
  return zones.sort((a, b) => a.depth - b.depth || a.start - b.start || b.end - a.end)
}
export function forLayer<T>(rows: T[], layer: LayerView, get: (v: T) => Layer) {
  return {
    front: layer ? rows.filter((v) => get(v) === layer) : rows,
    back: layer ? rows.filter((v) => get(v) !== layer) : [],
  }
}
type Placed<T> = { item: T; left: number; width: number; group?: Zone }
type HostCaption = {
  type: 'host'
  start: number
  end: number
  duration: number
  shared: boolean
  startGap: number
  endGap: number
}
type Nesting = { type: 'inset'; parent: string } | HostCaption
const sharedWidth = 0.5
type Card = Placed<Segment> & { nesting?: Nesting }

// Visual containment only. Never change task parents, selection or block membership.
// A brief entry belongs to the smallest compatible interval in the same frame.
function pairBrief(row: (Zone | Segment)[], nested: Map<Segment, Segment[]>) {
  const events = row.filter((item): item is Segment => 'occ' in item)
  const brief = events.filter((s) => s.end > s.start && s.end - s.start <= 30)
  if (!brief.length) return row
  const hosts = events
    .filter((s) => s.end - s.start >= 60)
    .sort(
      (a, b) =>
        a.end - a.start - (b.end - b.start) || a.start - b.start || a.occ.key.localeCompare(b.occ.key),
    )
  if (!hosts.length) return row
  const inset = new Set<Segment>()
  for (const entry of brief) {
    const host = hosts.find(
      (s) =>
        s.occ.layer === entry.occ.layer &&
        s.start <= entry.start &&
        s.end >= entry.end &&
        s.end - s.start >= 3 * (entry.end - entry.start),
    )
    if (!host) continue
    const entries = nested.get(host) ?? []
    entries.push(entry)
    nested.set(host, entries)
    inset.add(entry)
  }
  return row.filter((item) => !('occ' in item) || !inset.has(item))
}

// Reserve an independent pointer target and two pixels of separation. Only
// display geometry uses this footprint. Time, duration and conflicts stay exact.
export const cardHitSize = 24
export const cardPitch = cardHitSize + 2

// Keep the caption and checkbox outside all inset hit areas, including the
// minimum height of tiny cards. If no clear interval exists, reserve a strip.
function caption(
  host: Segment,
  group: Zone | undefined,
  brief: Segment[],
  minMinutes: number,
): HostCaption {
  const scale = minMinutes ? cardPitch / minMinutes : 1
  const duration = host.end - host.start
  let cursor = group ? Math.max(host.start, group.start + cardPitch / scale) : host.start
  let start = 0,
    end = 0
  function gap(to: number) {
    if (to - cursor > end - start) {
      start = cursor - host.start
      end = to - host.start
    }
  }
  for (const entry of brief) {
    gap(entry.start)
    if ((end - start) * scale >= 42) break
    cursor = Math.max(cursor, entry.end, entry.start + minMinutes)
  }
  if ((end - start) * scale < 42) gap(host.end)
  const shared = (end - start) * scale < cardPitch
  // The caption search stops at the first suitable gap. Only the actual
  // inset footprints can tell us whether either resize edge is obstructed.
  let startGap = duration,
    endGap = duration
  for (const entry of brief) {
    startGap = Math.min(startGap, entry.start - host.start)
    endGap = Math.min(endGap, host.end - Math.max(entry.end, entry.start + minMinutes))
  }
  return {
    type: 'host',
    start: shared ? 0 : start,
    end: shared ? duration : end,
    duration,
    shared,
    startGap,
    endGap,
  }
}

export function nestingStyle(nesting: Nesting | undefined, scale: number, inset: number) {
  if (nesting?.type !== 'host') return {}
  const width = nesting.shared ? sharedWidth : 1
  const reserved = nesting.shared ? '48%' : '85%'
  const top = Math.max(0, nesting.start * scale - inset)
  const full = Math.max(cardHitSize, nesting.duration * scale - inset - 2)
  const height = Math.min(full - top, Math.max(cardHitSize, nesting.end * scale - inset - top - 2))
  return {
    '--caption-top': top + 'px',
    '--caption-height': height + 'px',
    '--caption-width': width * 100 + '%',
    '--caption-padding': height >= 38 ? '6px' : Math.max(0, (height - 16) / 2) + 'px',
    '--caption-time': height >= 38 ? 'block' : 'none',
    // A nested event owns the part of its host edge which it actually covers.
    '--resize-start': top < 7 ? '31px' : '0px',
    '--resize-end': top + 31 > full ? '31px' : '0px',
    '--reserve-start': nesting.startGap * scale - inset < 7 ? reserved : '0%',
    '--reserve-end': nesting.endGap * scale < 7 ? reserved : '0%',
    '--host-height': full + 'px',
    '--host-width': 100 / width + '%',
  }
}

// A child occupies lanes inside its nearest enclosing frame. Equal or
// crossing frames compete at the same level. Each occurrence has one owner.
export function schedulePositions(entries: Segment[], blocks: Zone[], minMinutes = 0) {
  const groups: Placed<Zone>[] = []
  const cards: Card[] = []
  const parents = containers(blocks)
  const children = new Map<Zone | undefined, (Zone | Segment)[]>()
  function append(parent: Zone | undefined, item: Zone | Segment) {
    const row = children.get(parent) ?? []
    row.push(item)
    children.set(parent, row)
  }
  const owners = new Map<string, Zone[]>()
  const ordered = [...blocks].sort(bySize)
  for (const block of ordered) {
    append(parents.get(block), block)
    for (const key of block.members) {
      const list = owners.get(key) ?? []
      list.push(block)
      owners.set(key, list)
    }
  }
  for (const entry of entries) {
    const owner = owners.get(entry.occ.key)?.find((b) => contains(b, entry))
    append(owner, entry)
  }
  // Keep the space needed by a short card's hit target, including the
  // last child of a nested frame. Only horizontal lane allocation uses it.
  const nested = new Map<Segment, Segment[]>()
  for (const [parent, row] of children) children.set(parent, pairBrief(row, nested))
  const projected = new Map<Zone | Segment, number>()
  const until = (v: Zone | Segment) => projected.get(v) ?? Math.max(v.end, v.start + minMinutes)
  for (const [host, insets] of nested)
    projected.set(
      host,
      insets.reduce((end, entry) => Math.max(end, until(entry)), until(host)),
    )
  if (minMinutes > 0)
    for (const block of ordered) {
      let bottom = until(block)
      for (const child of children.get(block) ?? []) bottom = Math.max(bottom, until(child))
      projected.set(block, bottom)
    }
  function place(parent: Zone | undefined, origin: number, space: number) {
    for (const { item, lane, lanes, span } of assignLanes(children.get(parent) ?? [], until)) {
      const left = origin + (space * lane) / lanes,
        width = (space * span) / lanes
      if ('occ' in item) {
        const brief = nested.get(item)
        if (!brief) {
          cards.push({ item, left, width, group: parent })
          continue
        }
        const slots = assignLanes(brief, until)
        const nesting = caption(
          item,
          parent,
          slots.map((slot) => slot.item),
          minMinutes,
        )
        cards.push({ item, left, width, group: parent, nesting })
        const margin = nesting.shared ? sharedWidth + 0.04 : 0.15
        const space = width * (1 - margin - 0.04)
        for (const slot of slots) {
          cards.push({
            item: slot.item,
            group: parent,
            left: left + width * margin + (space * slot.lane) / slot.lanes,
            width: (space * slot.span) / slot.lanes,
            nesting: { type: 'inset', parent: item.occ.key },
          })
        }
      } else {
        const inset = parent ? width * 0.035 : 0
        groups.push({ item, left: left + inset, width: width - 2 * inset, group: parent })
        place(item, left + inset, width - 2 * inset)
      }
    }
  }
  place(undefined, 0, 1)
  cards.sort((a, b) => a.item.start - b.item.start || a.left - b.left)
  return { groups, cards }
}

export type BackdropBand = { block: Zone; start: number; end: number; left: number; width: number }
// Only simultaneous root blocks split the day background. An unrelated
// parallel card may narrow a header but never cuts a hole in the fill.
export function backdropBands(zones: Zone[], entries: Segment[] = [], minMinutes = 0): BackdropBand[] {
  if (!zones.length) return []
  if (zones.length === 1) {
    const [block] = zones
    return [{ block, start: block.start, end: block.end, left: 0, width: 1 }]
  }
  const roots = schedulePositions(entries, zones, minMinutes)
    .groups.filter((v) => !v.group)
    .sort((a, b) => a.left - b.left)
    .map((v) => v.item)
  const edges = [...new Set(roots.flatMap((b) => [b.start, b.end]))].sort((a, b) => a - b)
  const bands: BackdropBand[] = []
  for (let i = 1; i < edges.length; i++) {
    const start = edges[i - 1],
      end = edges[i]
    const active = roots.filter((b) => b.start <= start && b.end >= end)
    active.forEach((block, index) =>
      bands.push({ block, start, end, left: index / active.length, width: 1 / active.length }),
    )
  }
  return bands
}

type Origin = 'editor' | 'drag'
function onDay(data: Snapshot, date: Day) {
  const events = calendarItems(data, date, date)
  return buildBlocks(data, date, splitDays(events, [date]).get(date)!.timed)
}

// A manual frame with automatic membership carries the frames it contains.
// A fixed selection is authoritative. The automatic workout is deliberately
// restricted to its own route, even with other classes entirely inside it.
export function blockContents(
  data: Snapshot,
  current: Zone,
  block: Block,
  origin: Origin = 'editor',
  zones = onDay(data, current.date),
) {
  const members = new Set((origin === 'drag' ? current.members : block.members) ?? current.members)
  const frames = new Set<string>()
  const live = zones.find((z) => z.id === current.id)
  const stored = data.blocks.find((v) => v.id === current.id)
  const explicit = !current.auto && (origin === 'drag' ? stored?.members : block.members) != null
  if (!live || explicit || (current.auto && current.id.startsWith('auto-Gym-')))
    return { members, frames }
  const parents = containers(zones)
  const visited = new Set([live])
  for (const z of zones) {
    const outer = parents.get(z)
    if (!outer || !visited.has(outer)) continue
    if (!current.auto && !block.allLists && z.list !== current.list) continue
    visited.add(z)
    if (!z.auto) frames.add(z.id)
    for (const key of z.members) members.add(key)
  }
  return { members, frames }
}

export function updateZone(
  data: Snapshot,
  current: Zone | null,
  block: Block,
  visible: Occurrence[],
  shift: boolean,
  origin: Origin = 'editor',
): Snapshot {
  if (
    !validDay(block.date) ||
    !Number.isInteger(block.start) ||
    !Number.isInteger(block.end) ||
    block.start < 0 ||
    block.end > 1440 ||
    block.start >= block.end
  )
    return data
  const move = !!(shift && current)
  const zones = move ? onDay(data, current.date) : []
  const stored = data.blocks.find((b) => b.id === current?.id)
  const delta = current ? block.start - current.start : 0
  const days = current ? distance(current.date, block.date) : 0
  const { members, frames } = move
    ? blockContents(data, current, block, origin, zones)
    : { members: new Set<string>(), frames: new Set<string>() }
  if (move && origin === 'drag') {
    const live = zones.find((z) => z.id === current.id)
    const active = new Set(live?.members)
    if (
      !live ||
      live.start !== current.start ||
      live.title !== current.title ||
      live.layer !== current.layer ||
      live.list !== current.list ||
      live.end !== current.end ||
      live.members.length !== current.members.length ||
      current.members.some((key) => !active.has(key))
    )
      return data
  }
  const edits = visible
    .filter((o) => members.has(o.key) && o.date && o.start != null)
    .map((occ) => {
      const time = occ.start! + delta
      return {
        occ,
        patch: {
          date: sumDays(occ.date!, days + Math.floor(time / 1440)),
          start: (time + 1440) % 1440,
        },
      }
    })
  // A move is one transaction. Invalid edges and missing members cannot
  // produce a partially moved frame or leave half the tasks on another day.
  if (edits.some((v) => !validDay(v.patch.date)) || (move && members.size !== edits.length)) return data
  const blocks = data.blocks.map((v) =>
    frames.has(v.id)
      ? {
          ...v,
          date: block.date,
          start: v.start + delta,
          end: v.end + delta,
        }
      : v,
  )
  if (blocks.some((b) => frames.has(b.id) && (b.start < 0 || b.end > 1440))) return data
  const next = edits.length ? editTasks(data, edits) : data
  // Dragging an automatic group does not freeze its membership. It is
  // rebuilt from the shifted occurrences. Editing can create a custom frame.
  if (origin === 'drag' && current?.auto) return { ...next, blocks }
  const saved =
    origin === 'drag' && stored
      ? { ...stored, start: block.start, end: block.end, date: block.date }
      : block
  return { ...next, blocks: [...blocks.filter((b) => b.id !== saved.id), saved] }
}
export function overlaps(segs: Segment[], start: number, end: number, except?: string) {
  const intervals = segs
    .filter((e) => e.occ.key !== except && start < e.end && end > e.start)
    .map((e) => [Math.max(start, e.start), Math.min(end, e.end)])
    .sort((a, b) => a[0] - b[0])
  let cursor = start,
    total = 0
  for (const [a, b] of intervals) {
    total += Math.max(0, b - Math.max(cursor, a))
    cursor = Math.max(cursor, b)
  }
  return total
}
