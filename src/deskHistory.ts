import { z } from 'zod'
import { distance, mins, validDay, type Snapshot, type Day } from './model'
import { journalSchema, type Journal } from './deskData'
import { legacyText, localId } from './toolsId'
import type { Gap } from './deskLogic'

const day = z.string().refine(validDay)
const meal = z.number().int().min(0).nullable()
const meals = z.object({
  Завтрак: meal.optional(),
  Обед: meal.optional(),
  Ужин: meal.optional(),
  breakfast: meal.optional(),
  lunch: meal.optional(),
  dinner: meal.optional(),
})
const stamp = z.iso.datetime({ offset: true })
const sleepDay = z.object({ date: day, done: z.object({ spans: z.array(z.tuple([stamp, stamp])) }) })
const history = z
  .object({
    days: z.record(day, z.object({ meals: meals.optional() })).optional(),
    durations: journalSchema.shape.durations,
    sleepWeek: z.object({ days: z.array(sleepDay) }).optional(),
    activity: z
      .object({
        rows: z.record(
          z.string(),
          z.array(z.object({ date: day, title: z.string(), id: z.string().optional() })),
        ),
      })
      .optional(),
  })
  .refine((v) => v.days || v.durations || v.sleepWeek || v.activity)

// The old journal names meals in Russian and keeps sleep as local ISO
// intervals. Copy the displayed wall times and never follow a note path.
const food = [
  ['breakfast', 'Завтрак'],
  ['lunch', 'Обед'],
  ['dinner', 'Ужин'],
] as const
const offset = (date: Day, stamp: string) =>
  distance(date, stamp.slice(0, 10)) * 1440 + mins(stamp.slice(11, 16))
type Entry = NonNullable<Journal['activity']>[number]
const key = (r: Entry) => JSON.stringify([r.area, r.id, r.title])

function merge(current: Journal, incoming: Journal): Journal {
  let next = current
  const add = (patch: Partial<Journal>) => {
    next = { ...next, ...patch }
  }
  if (incoming.meals)
    for (const [name] of food) {
      if (incoming.meals[name] !== undefined && next.meals?.[name] === undefined)
        add({ meals: { ...next.meals, [name]: incoming.meals[name] } })
    }
  if (incoming.sleepSpans?.length && !current.sleepSpans?.length)
    add({ sleepSpans: incoming.sleepSpans })
  if (incoming.durations && Object.keys(incoming.durations).some((k) => !current.durations?.[k]))
    add({ durations: { ...incoming.durations, ...current.durations } })
  if (incoming.activity?.length) {
    const seen = new Set(current.activity?.map(key))
    const rows = incoming.activity.filter((v) => {
      const id = key(v)
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })
    if (rows.length) add({ activity: [...(current.activity || []), ...rows] })
  }
  return next === current ? current : journalSchema.parse(next)
}
export function readJournal(text: string, existing: Journal[]) {
  const input = history.parse(JSON.parse(text))
  const previous = new Map(existing.map((v) => [v.id, v]))
  const pending = new Map<string, Journal>()
  function entry(id: string) {
    const row = pending.get(id) ?? { id }
    pending.set(id, row)
    return row
  }
  if (input.durations)
    entry('preferences').durations = Object.fromEntries(
      Object.entries(input.durations).map(([v, n]) => {
        const slash = v.indexOf('/')
        return [
          localId('list', v.slice(0, slash)) +
            '/' +
            legacyText(v.slice(slash + 1), 500)
              .toLowerCase()
              .replace(/\s+/g, ' '),
          n,
        ]
      }),
    )
  for (const [date, { meals }] of Object.entries(input.days ?? {})) {
    if (!meals) continue
    const values: NonNullable<Journal['meals']> = {}
    for (const [en, ru] of food) {
      const amount = meals[ru] !== undefined ? meals[ru] : meals[en]
      if (amount !== undefined) values[en] = amount
    }
    entry(date).meals = values
  }
  for (const v of input.sleepWeek?.days ?? []) {
    entry(v.date).sleepSpans = v.done.spans.map(([a, b]): Gap => [offset(v.date, a), offset(v.date, b)])
  }
  for (const [area, rows] of Object.entries(input.activity?.rows ?? {})) {
    for (const { date, title, id } of rows) {
      const row = entry(date)
      ;(row.activity ??= []).push({
        area: legacyText(area, 500),
        title: legacyText(title, 500),
        id: id ? localId('task', id) : undefined,
      })
    }
  }
  const changed: Journal[] = []
  for (const incoming of pending.values()) {
    const current = previous.get(incoming.id) || { id: incoming.id }
    const next = merge(current, journalSchema.parse(incoming))
    if (next !== current) changed.push(next)
  }
  return changed
}
export function mergeJournal(data: Snapshot, rows: Journal[]): Snapshot {
  const result = new Map(data.journal.map((v) => [v.id, v]))
  for (const row of rows) result.set(row.id, merge(result.get(row.id) ?? { id: row.id }, row))
  return { ...data, journal: [...result.values()] }
}
