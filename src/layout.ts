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
} from './model'

// Kept from the plugin: if any two ranges just touch they can reuse a lane.
// A task only expands when a lane is free for its entire lifetime.
export function position<T extends { start: number; end: number }>(items: T[]) {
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
        !columns[lane + slot.span].some((t) => t.start < item.end && item.start < t.end)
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
    ends[lane] = item.end
    group.push({ item, lane, lanes: 1, span: 1 })
  }
  finish()
  return out
}
export const quarter = (n: number) => Math.round(n / 15) * 15
export function snap(raw: number, length: number, preferEnd = false) {
  const a = clamp(quarter(raw), 0, 1425)
  const b = clamp(quarter(raw + length) - length, 0, 15 * (Math.ceil((1440 + length) / 15) - 1) - length)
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
export function buildBlocks(data: Snapshot, date: Day, entries: Segment[]): Zone[] {
  const local = data.blocks.filter((b) => b.date === date)
  const roles = new Map(data.lists.map((l) => [l.id, l.role]))
  const shown = new Set(data.lists.filter((l) => !l.hidden && !l.archived).map((l) => l.id))
  const rolesFor = (name: string) => entries.filter((e) => roles.get(e.occ.list) === name)
  const timed = entries.slice().sort((a, b) => a.start - b.start || b.end - a.end)
  const zones: Zone[] = []
  const claimed = new Set<string>()
  const reserve = (zone: Zone) => {
    zones.push(zone)
    zone.members.forEach((k) => claimed.add(k))
  }
  const add = (title: string, group: Segment[], parent: Segment) => {
    if (!group.length) return
    const key = 'auto-' + title + '-' + parent.occ.key + '-' + date
    if (
      local.some(
        (b) =>
          b.replaces === key ||
          (!b.hidden &&
            b.title.toLowerCase() === title.toLowerCase() &&
            b.start <= parent.start &&
            b.end >= parent.end),
      )
    )
      return
    const { list, layer } = parent.occ
    const name =
      data.settings[0].language === 'ru'
        ? ({ Gym: 'Зал', College: 'Колледж', English: 'Английский' } as Record<string, string>)[title]
        : title
    reserve({
      id: key,
      title: name,
      list,
      layer,
      date,
      auto: true,
      depth: 0,
      start: Math.min(...group.map((g) => g.start)),
      end: Math.max(...group.map((g) => g.end)),
      members: group.map((g) => g.occ.key),
    })
  }
  // Manual membership is authoritative, even if an automatic block overlaps.
  const manual = local
    .filter((b) => !b.hidden && shown.has(b.list))
    .sort((a, b) => a.end - a.start - (b.end - b.start))
  for (const b of manual) if (b.members) reserve({ ...b, members: b.members, auto: false, depth: 0 })
  const available = (s: Segment) => !claimed.has(s.occ.key)
  for (const layer of [1, 2, 3]) {
    const college = rolesFor('college').filter((e) => e.occ.layer === layer && available(e))
    if (college.length) add('College', college, college[0])
    let chunk: Segment[] = [],
      end = -1
    for (const entry of timed.filter(
      (e) => roles.get(e.occ.list) === 'english' && e.occ.layer === layer && available(e),
    )) {
      if (chunk.length && entry.start > end) {
        add('English', chunk, chunk[0])
        chunk = []
      }
      chunk.push(entry)
      end = Math.max(end, entry.end)
    }
    if (chunk.length) add('English', chunk, chunk[0])
  }
  const trip = /^(driveway|commute|дорога|поездка)$/i
  for (const lift of rolesFor('sport').filter(
    (e) => available(e) && /^(gym|зал)(?:\s*[:：]|$)/i.test(e.occ.title.trim()),
  )) {
    const chain = [lift]
    const extend = (before: boolean, patterns: RegExp[]) => {
      for (const match of patterns) {
        const adjacent = rolesFor('routine').filter(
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
              t.occ.list === b.list &&
              t.start >= b.start &&
              t.end <= b.end,
          )
          .map((t) => t.occ.key),
      })
  for (const zone of zones)
    zone.depth = zones.filter(
      (z) =>
        z.layer === zone.layer &&
        z.start <= zone.start &&
        z.end >= zone.end &&
        (z.start < zone.start || z.end > zone.end),
    ).length
  return zones.sort((a, b) => a.depth - b.depth || a.start - b.start)
}
export function forLayer<T>(rows: T[], layer: LayerView, get: (v: T) => Layer) {
  return {
    front: layer ? rows.filter((v) => get(v) === layer) : rows,
    back: layer ? rows.filter((v) => get(v) !== layer) : [],
  }
}
type Placed<T> = { item: T; left: number; width: number; group?: Zone }

// Place each block against ungrouped events first. Lay out its members inside
// the resulting column. Unrelated appointments never cover a block's handle.
export function schedulePositions(entries: Segment[], blocks: Zone[]) {
  const groups: Placed<Zone>[] = []
  const cards: Placed<Segment>[] = []
  const members = new Map<Zone, Segment[]>(blocks.map((b) => [b, []]))
  const unclaimed: Segment[] = []
  const priority = [...blocks].sort(
    (a, b) => a.end - a.start - (b.end - b.start) || Number(a.auto) - Number(b.auto),
  )
  const owners = new Map<string, Zone[]>()
  for (const block of priority)
    for (const key of block.members) {
      const list = owners.get(key) ?? []
      list.push(block)
      owners.set(key, list)
    }
  for (const entry of entries) {
    const owner = owners.get(entry.occ.key)?.find((b) => b.start <= entry.start && b.end >= entry.end)
    if (owner) members.get(owner)!.push(entry)
    else unclaimed.push(entry)
  }
  for (const { item, lane, lanes, span } of position<Zone | Segment>([...blocks, ...unclaimed])) {
    const left = lane / lanes,
      width = span / lanes
    if ('occ' in item) {
      cards.push({ item, left, width })
      continue
    }
    groups.push({ item, left, width })
    for (const slot of position(members.get(item)!)) {
      cards.push({
        item: slot.item,
        group: item,
        left: left + (width * slot.lane) / slot.lanes,
        width: (width * slot.span) / slot.lanes,
      })
    }
  }
  cards.sort((a, b) => a.item.start - b.item.start || a.left - b.left)
  return { groups, cards }
}
export function updateZone(
  data: Snapshot,
  current: Zone | null,
  block: Block,
  visible: Occurrence[],
  shift: boolean,
) {
  const members = new Set(block.members ?? current?.members ?? [])
  const delta = current ? block.start - current.start : 0
  const days = current ? distance(current.date, block.date) : 0
  const next =
    shift && current
      ? editTasks(
          data,
          visible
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
            }),
        )
      : data
  return { ...next, blocks: [...data.blocks.filter((b) => b.id !== block.id), block] }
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
