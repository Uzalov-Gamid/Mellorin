import { expect, test } from 'vitest'
import {
  applyRooms,
  existing,
  inspectProposal,
  inScope,
  parseRooms,
  planningPrompt,
  proposals,
  roomCandidates,
  taskReference,
} from '../src/calendarRequest'
import { empty, newTask, sumDays } from '../src/model'

const first = '2030-04-15'
const scope = { list: 'study', layer: 2 as const, first, last: sumDays(first, 4), reminder: true }
const row = { title: 'Practical Training', date: first, start: '13:50', duration: 90 }
const rooms = parseRooms(
  'Nora https://edu.livedigital.space/room/FakeDemo12\nLena https://edu.livedigital.space/room/FakeDemo34\nOwen https://edu.livedigital.space/room/FakeDemo56',
)

test('Five days, two classes a day, scoped room choices, and two independent duplicate checks', () => {
  const data = empty()
  const lessons = Array.from({ length: 10 }, (_, i) => ({
    ...row,
    date: sumDays(first, Math.floor(i / 2)),
    start: i % 2 ? '15:40' : '13:50',
  }))
  const additions = proposals(JSON.stringify(lessons), scope)
  const review = inspectProposal(data, scope, [...additions, additions[0]])
  expect(review.additions).toHaveLength(10)
  expect(review.duplicates).toHaveLength(1)
  expect(review.overlaps).toHaveLength(0)
  data.tasks = additions.map((task, i) => ({
    ...task,
    notes: i < 4 ? 'Nora' : i < 8 ? 'Lena' : 'To be assigned',
  }))
  expect(
    data.tasks.every((t) => t.layer === 2 && t.reminder && t.remindBefore === 0 && t.list === 'study'),
  ).toBe(true)
  expect(inspectProposal(data, scope, additions).additions).toHaveLength(0)
  const { candidates: matches } = roomCandidates(data, scope, rooms)
  expect(matches.filter((r) => !!r.url)).toHaveLength(8)
  const chosen = new Map(matches.map((r) => [r.task.id, r.url || rooms[2].url]))
  const result = applyRooms(data, scope, rooms, chosen)
  expect(rooms.map((room) => result.tasks.filter((t) => t.meetingUrl === room.url).length)).toEqual([
    4, 4, 2,
  ])
  expect(result.tasks.map(({ meetingUrl, ...t }) => t)).toEqual(data.tasks)
  expect(roomCandidates(result, scope, rooms)).toEqual({ candidates: [], alreadyLinked: 10 })
  expect(() => applyRooms(result, scope, rooms, chosen)).toThrow()
})

test('Model output is data. Reject invalid or out-of-range batches as a whole', () => {
  for (const bad of [
    { list: 'work' },
    { date: '2030-04-22' },
    { date: '2030-02-31' },
    { title: 'https://example.org' },
    { duration: 0 },
    { start: '23:55' },
    { start: '15:72' },
    { start: '-1:00' },
    { priority: 1 },
  ]) {
    expect(() => proposals(JSON.stringify([row, { ...row, ...bad }]), scope)).toThrow()
  }
  expect(() => proposals(JSON.stringify(Array(51).fill(row)), scope)).toThrow()
  expect(
    parseRooms(
      'Nora https://edu.livedigital.space/room/FakeDemo12\u2028Lena https://edu.livedigital.space/room/FakeDemo34',
    ),
  ).toHaveLength(2)
  expect(() => parseRooms('Unknown https://example.org/room/FakeDemo12')).toThrow()
  expect(inScope(empty(), { ...scope, last: sumDays(first, 31) })).toBe(false)
  expect(inScope(empty(), { ...scope, section: 'nonexistent' })).toBe(false)
})
test('No notes, links, archived lists or other layers shared, including moved exceptions', () => {
  const data = empty()
  const grant = newTask('study', first, 850, 'Theory https://edu.livedigital.space/room/FakeDemo12', 2)
  grant.notes = 'private notes'
  const series = newTask('study', first, 800, 'Recurring', 2)
  series.rule = 'FREQ=DAILY;COUNT=3'
  series.skip[first] = { layer: 1 }
  data.tasks = [
    grant,
    series,
    newTask('work', first, 850, 'Private work', 2),
    newTask('study', first, 850, 'Another layer', 1),
  ]
  expect(existing(data, scope)).toHaveLength(3)
  const text = taskReference(data, scope)
  expect(text).toContain('Theory')
  expect(text).not.toMatch(/FakeDemo|Private work|private notes|Another layer/)
  expect(planningPrompt('Plan', scope, '')).not.toContain('Theory')
  expect(planningPrompt('Plan', scope, 'Redacted')).not.toContain('Theory')
  const next = proposals(JSON.stringify([row]), scope)
  expect(inspectProposal(data, scope, next).overlaps).toHaveLength(1)
  data.lists.find((l) => l.id === 'study')!.archived = true
  expect(() => existing(data, scope)).toThrow()
})

test('Match a full instructor name, never a partial or ambiguous name', () => {
  const data = empty()
  data.tasks = proposals(
    JSON.stringify(
      ['Norah', 'EleNora', 'Nora & Lena', 'Lesson (NORA)'].map((title) => ({ ...row, title })),
    ),
    scope,
  )
  expect(roomCandidates(data, scope, rooms).candidates.map((r) => r.url)).toEqual([
    '',
    '',
    '',
    rooms[0].url,
  ])
})
