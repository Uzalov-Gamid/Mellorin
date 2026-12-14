import { z } from 'zod'
import type { Day } from './model'

// Kept separate from React and the calendar model so old backups can be
// validated before any data is handed to the native transaction.
const key = z
  .string()
  .min(1)
  .max(128)
  .refine((v) => !['__proto__', 'constructor', 'prototype'].includes(v) && !/[\n\r\u0000]/.test(v))
const title = z.string().trim().min(1).max(500)
const date = z
  .string()
  .refine(
    (value: Day) =>
      /^\d{4}-\d\d-\d\d$/.test(value) &&
      !value.startsWith('0000') &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value,
  )
const minute = z.number().int().min(0).max(1439)
const timestamp = z.number().int().min(0).max(8_640_000_000_000_000)
const target = z.number().int().positive().max(31_536_000_000)
const task = z.object({ id: key, title, list: key.optional() }).nullable()
const mode = z.enum(['pomo', 'stopwatch'])
const interval = z.tuple([timestamp, timestamp]).refine(([a, b]) => b > a)
const segments = z
  .array(interval)
  .max(30_000)
  .refine((items) => items.every(([start], i) => i === 0 || start >= items[i - 1][1]))
const common = {
  id: key,
  mode,
  task,
  startedAt: timestamp,
  targetMs: target.nullable(),
  segments,
}
const activeSchema = z
  .object({ ...common, since: timestamp.nullable() })
  .refine(
    (a) =>
      (a.mode === 'pomo' ? a.targetMs !== null : a.targetMs === null) &&
      a.segments.every(([start, end]) => start >= a.startedAt && (a.since === null || end <= a.since)) &&
      (a.since === null || a.since >= a.startedAt) &&
      (a.targetMs === null || a.segments.reduce((sum, [a, b]) => sum + b - a, 0) < a.targetMs),
  )
export const timerSchema = z.object({
  mode,
  minutes: z.number().int().min(1).max(525600),
  task,
  active: activeSchema.nullable(),
})
export const sessionSchema = z
  .object({
    ...common,
    endedAt: timestamp,
    durationMs: z.number().int().positive(),
    pomoCount: z.number().int().min(0).optional(),
    overviewDurationMs: z.number().int().min(0).optional(),
  })
  .refine(
    (s) => s.startedAt <= s.endedAt && s.segments.every(([a, b]) => a >= s.startedAt && b <= s.endedAt),
  )
export const countdownSchema = z
  .object({
    id: key,
    title,
    kind: z.enum(['birthday', 'countdown']),
    date: z.string(),
    pinned: z.boolean().optional(),
    showAge: z.boolean().optional(),
    linkedTask: key.optional(),
    modified: z.boolean().optional(),
  })
  .refine(
    (row) =>
      date.safeParse(row.date).success ||
      (row.kind === 'birthday' &&
        /^\d\d-\d\d$/.test(row.date) &&
        date.safeParse('2000-' + row.date).success),
  )
export const markerSchema = z.object({
  id: key,
  title,
  date,
  minute,
  kind: z.enum(['marker', 'prayer']),
})
const meal = z.number().int().min(0).max(1_000_000).nullable().optional()
const sleep = z.object({ bed: minute, wake: minute }).refine((v) => v.wake !== v.bed)
export const journalSchema = z.object({
  id: z.union([date, z.literal('preferences')]),
  meals: z.object({ breakfast: meal, lunch: meal, dinner: meal }).optional(),
  sleep: sleep.optional(),
  sleepGoal: sleep.optional(),
  calorieGoal: z.number().int().min(0).max(1_000_000).optional(),
  estimates: z.record(key, z.number().int().min(1).max(1440)).optional(),
  durations: z
    .record(
      z
        .string()
        .min(3)
        .max(700)
        .regex(/^[^\n\r\u0000]+\/.+$/),
      z.number().int().min(1).max(1440),
    )
    .optional(),
  // Historical spans are signed minutes relative to the day of waking.
  sleepSpans: z
    .array(z.tuple([z.number().int().min(-1440).max(1439), minute]).refine(([a, b]) => a < b))
    .max(500)
    .optional(),
  activity: z
    .array(z.object({ area: title, title, id: key.optional() }))
    .max(5000)
    .optional(),
  energy: z
    .object({
      birth: date,
      effective: date,
      weight: z.number().positive().max(1000),
      height: z.number().positive().max(400),
      factor: z.number().positive().max(10),
      extra: z.number().min(0).max(100000),
    })
    .optional(),
})
export type Timer = z.infer<typeof timerSchema>
export type Session = z.infer<typeof sessionSchema>
export type Countdown = z.infer<typeof countdownSchema>
export type Marker = z.infer<typeof markerSchema>
export type Journal = z.infer<typeof journalSchema>
