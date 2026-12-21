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
type Interval = { start: number; end: number }
// Point reminders at the same minute also need independent lanes.
const until = (item: Interval) => (item.end > item.start ? item.end : item.start + 1)
export function position<T extends Interval>(items: T[]) {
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
}
type Nesting = { type: 'inset'; parent: string } | HostCaption
type CardRect = { top: number; height: number }
type Card = Placed<Segment> & { nesting?: Nesting; insetRect?: CardRect }

// Visual containment only. Never change task parents, selection or block membership.
// Work from the shortest intervals upwards. A card already holding other
// entries stays on the main grid, so no task can disappear down a third level.
function pairContained(row: (Zone | Segment)[], nested: Map<Segment, Segment[]>, minMinutes: number) {
  const events = row
    .filter((item): item is Segment => 'occ' in item && item.end > item.start)
    .sort(
      (a, b) =>
        a.end - a.start - (b.end - b.start) || a.start - b.start || a.occ.key.localeCompare(b.occ.key),
    )
  if (events.length < 2) return row
  const inset = new Set<Segment>()
  for (const [i, entry] of events.entries()) {
    if (nested.has(entry)) continue
    let target: Segment | undefined
    for (let j = i + 1; j < events.length; j++) {
      const host = events[j]
      // Leave space for the host's own controls. Equal or crossing ranges
      // need separate lanes, even if they look contained after midnight.
      if (
        host.occ.layer !== entry.occ.layer ||
        host.end - host.start < minMinutes ||
        host.start > entry.start ||
        host.end < entry.end ||
        (host.start === entry.start && host.end === entry.end)
      )
        continue
      const outer = host.occ.start! - host.offset
      const inner = entry.occ.start! - entry.offset
      if (outer > inner || outer + host.occ.duration < inner + entry.occ.duration) continue
      // Prefer a containing card with room for both labels. A smaller host
      // will use a single-line caption if it is the only one.
      target ??= host
      if (host.end - host.start >= 2 * minMinutes) {
        target = host
        break
      }
    }
    if (!target) continue
    const children = nested.get(target) ?? []
    children.push(entry)
    nested.set(target, children)
    inset.add(entry)
  }
  return row.filter((item) => !('occ' in item) || !inset.has(item))
}

// Reserve an independent pointer target and two pixels of separation. Only
// display geometry uses this footprint. Time, duration and conflicts stay exact.
export const cardHitSize = 24
export const cardPitch = cardHitSize + 2

// Size the painted rows separately from lane allocation and snapping. A short
// task can use open space, but must stop before the next task in its lane.
// Parallel entries (including nested tasks) keep their real start positions.
export function timedCardRects<T extends Interval>(items: T[], scale: number, gutter = 2) {
  return fitRows(items, scale, gutter, 0, 1440)
}

// A nested lane has the same packing constraints as a day, but may only
// borrow space inside its host. The heading is fitted to the remaining space.
function fitRows<T extends Interval>(
  items: T[],
  scale: number,
  gutter: number,
  from: number,
  to: number,
) {
  const rects = new Map<T, CardRect>()
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end)
  const dayEnd = to * scale
  let latestEnd = 0
  const rows = sorted.map((item, i) => {
    const end = until(item)
    const parallel = latestEnd > item.start || sorted[i + 1]?.start < end
    latestEnd = Math.max(latestEnd, end)
    // First start at or beyond this end, ignoring genuine overlaps.
    let lo = i + 1,
      hi = sorted.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (sorted[mid].start < end) lo = mid + 1
      else hi = mid
    }
    const limit = lo === sorted.length ? dayEnd : sorted[lo].start * scale
    return { item, start: item.start * scale, end: end * scale, limit, parallel }
  })
  const readable = 16 + gutter
  let previousBottom = from * scale
  function place(item: T, top: number, bottom: number) {
    previousBottom = Math.max(previousBottom, bottom)
    const pitch = bottom - top
    const gap = pitch >= readable ? gutter : pitch >= 14 ? 1 : 0
    rects.set(item, { top: top + Math.floor(gap / 2), height: pitch - gap })
  }
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (row.parallel || row.limit - row.start >= readable) {
      place(
        row.item,
        row.start,
        Math.min(row.limit, Math.max(row.end, row.start + cardHitSize + gutter)),
      )
      continue
    }
    // Fit a chain of short labels together. Don't slide regular cards, cross
    // busy time or consume an unbounded gap in the middle of a quiet day.
    const first = i
    while (
      rows[i].limit - rows[i].start < readable &&
      rows[i + 1] &&
      !rows[i + 1].parallel &&
      rows[i + 1].end - rows[i + 1].start <= readable
    )
      i++
    const last = rows[i]
    const count = i - first + 1
    // A tiny last inset can borrow space *before* it when the end is fixed.
    const shortfall = count * readable - (last.limit - row.start)
    const allowance = Math.max(readable / 2, Math.min(2 * readable, shortfall))
    const lower = Math.max(previousBottom, row.start - allowance)
    const upper = Math.min(last.limit, last.end + 2 * readable)
    const pitch = Math.min(readable, (upper - lower) / count)
    const anchor = (row.start + last.start - (count - 1) * pitch) / 2
    const top = clamp(anchor, lower, upper - count * pitch)
    for (let n = 0; n < count; n++) place(rows[first + n].item, top + n * pitch, top + (n + 1) * pitch)
  }
  return rects
}

// Keep the full width for the inset. Only the painted rows move to clear
// the heading and resize edges. Stored times and drag anchors stay exact.
function fitInsets(
  host: Segment,
  children: Segment[],
  scale: number,
  group: Zone | undefined,
  occupied: ReadonlyMap<Interval, CardRect>,
) {
  const rects = fitRows(children, scale, 2, host.start, host.end)
  const rows = [...rects.values()]
  const first = Math.min(...rows.map((r) => r.top))
  const last = Math.max(...rows.map((r) => r.top + r.height))
  const bottom = Math.max(host.end * scale, host.start * scale + cardPitch) - 1
  let top = host.start * scale + 1
  // At minimum zoom two five-minute labels can already fill the entire
  // card. Borrow at most one line above, only when that space is empty.
  const rowsHeight = Math.min(children.length === 1 ? 16 : 34, last - first)
  const shortage = 20 + 6 + rowsHeight - (bottom - top)
  if (shortage > 0 && children.length > 1 && !group) {
    let floor = 1
    for (const [other, rect] of occupied) {
      if (other.start < host.start) floor = Math.max(floor, rect.top + rect.height + 2)
    }
    top -= Math.max(0, Math.min(cardPitch, shortage, top - floor))
  }
  const height = bottom - top
  const head =
    group && bottom - group.start * scale > 2 * cardPitch
      ? Math.max(top, group.start * scale + cardPitch + 1)
      : top
  const room = bottom - head
  const edge = clamp(bottom - host.start * scale - rowsHeight, 3, 6)
  const minimum = clamp(room - edge - rowsHeight - 1, 16, cardHitSize)
  // At an identical start prefer the gap below the inset, if large enough.
  const below = first <= head + 1 && bottom - last >= 42
  const from = Math.max(host.start * scale, below ? head + edge : head + minimum + 1)
  const to = below ? bottom - minimum - 1 : bottom - edge
  // Leave boundaries at their actual times wherever possible. When a trim
  // would crush a row, translate the run first and only then compress it.
  const trim = rows.some(
    ({ top, height }) => Math.min(to, top + height) - Math.max(from, top) < Math.min(16, height),
  )
  const span = Math.min(last - first, to - from)
  const start = clamp(first, from, to - span)
  const project = (y: number) =>
    trim && last > first ? start + ((y - first) * span) / (last - first) : clamp(y, from, to)
  const captionTop = below ? project(last) + 1 : head
  const captionBottom = below ? bottom : project(first) - 1
  for (const row of rows) {
    const next = project(row.top)
    row.height = project(row.top + row.height) - next
    row.top = next
  }
  const nesting: HostCaption = {
    type: 'host',
    start: (captionTop - top) / scale,
    end: (captionBottom - top) / scale,
    duration: height / scale,
  }
  return { rects, nesting, frame: { top, height } }
}

export function nestingStyle(nesting: Nesting | undefined, scale: number, inset: number) {
  if (nesting?.type !== 'host') return {}
  const top = Math.max(0, nesting.start * scale - inset)
  const full = nesting.duration * scale - inset
  const height = Math.min(full - top, (nesting.end - nesting.start) * scale)
  return {
    '--caption-top': top + 'px',
    '--caption-height': height + 'px',
    '--caption-padding': height >= 38 ? '5px' : Math.max(0, (height - 16) / 2) + 'px',
    '--caption-time': height >= 38 ? 'block' : 'none',
    '--resize-start': top < 7 ? '27px' : '0px',
    '--resize-end': top + 31 > full ? '27px' : '0px',
    '--host-height': full + 'px',
  }
}

// A child occupies lanes inside its nearest enclosing frame. Equal or
// crossing frames compete at the same level. Each occurrence has one owner.
export function schedulePositions(
  entries: Segment[],
  blocks: Zone[],
  minMinutes = 0,
  painted?: ReadonlyMap<Interval, CardRect>,
) {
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
  const nested = new Map<Segment, Segment[]>()
  for (const [parent, row] of children) children.set(parent, pairContained(row, nested, minMinutes))
  const scale = minMinutes ? cardPitch / minMinutes : 1
  const occupied =
    painted ?? (nested.size ? timedCardRects(entries, scale) : new Map<Interval, CardRect>())
  function place(parent: Zone | undefined, origin: number, space: number) {
    for (const { item, lane, lanes, span } of position(children.get(parent) ?? [])) {
      const left = origin + (space * lane) / lanes,
        width = (space * span) / lanes
      if ('occ' in item) {
        const brief = nested.get(item)
        if (!brief) {
          cards.push({ item, left, width, group: parent })
          continue
        }
        const { rects, nesting, frame } = fitInsets(item, brief, scale, parent, occupied)
        cards.push({ item, left, width, group: parent, nesting, insetRect: frame })
        for (const slot of position(brief)) {
          cards.push({
            item: slot.item,
            group: parent,
            left: left + (width * slot.lane) / slot.lanes,
            width: (width * slot.span) / slot.lanes,
            nesting: { type: 'inset', parent: item.occ.key },
            insetRect: rects.get(slot.item),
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
