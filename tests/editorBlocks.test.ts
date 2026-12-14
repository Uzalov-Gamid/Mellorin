import { describe, it, expect } from 'vitest'
import { type Snapshot, type Block, type Task, newTask, empty, sumDays } from '../src/model'
import { changedBlock, previewBlock, validBlock, zonesForDay } from '../src/editorBlocks'
import { calendarItems } from '../src/projections'
import { updateZone } from '../src/layout'
import { example } from '../src/example'

const date = '2030-04-15'
const make = (
  id: string,
  list: string,
  start: number | null,
  duration: number,
  extra: Partial<Task> = {},
) => ({ ...newTask(list, date, start, id), duration, id, ...extra })
const block: Block = {
  id: 'frame',
  title: 'Work',
  list: 'work',
  date,
  layer: 1,
  start: 540,
  end: 680,
  members: null,
}
const fixture = (): Snapshot => ({
  ...empty(),
  blocks: [block],
  tasks: [
    make('first', 'work', 540, 45),
    make('second', 'work', 620, 25),
    make('parallel', 'study', 540, 100),
    make('all-day', 'work', null, 1440),
    make('outside', 'work', 680, 40),
    make('layer', 'work', 570, 20, { layer: 2 }),
  ],
})
describe('block membership in the desktop editor', () => {
  it('previews automatic membership by list and layer before saving', () => {
    const s = fixture()
    const preview = previewBlock({ ...s, blocks: [] }, null, block, [], false)
    expect(preview.auto).toEqual(['first', 'second'])
    expect(preview.selected.size).toBe(2)
    const allLists = previewBlock(s, null, { ...block, allLists: true }, [], false)
    expect(allLists.auto.sort()).toEqual(['first', 'parallel', 'second'])
    expect(allLists.auto).not.toContain('layer')
    expect(allLists.auto).not.toContain('all-day')
    expect(s.tasks[1].start).toBe(620)
  })
  it('shortens the frame only and reports who will be left outside', () => {
    const s = fixture(),
      zone = zonesForDay(s, date)[0]
    const b = { ...block, end: 615 }
    const preview = previewBlock(s, zone, b, [], false)
    expect(preview.shift).toBe(false)
    expect(preview.outside.map((o) => o.id)).toEqual(['second'])
    expect(preview.auto).toEqual(['first'])
    expect(updateZone(s, zone, b, preview.rows, preview.shift).tasks).toBe(s.tasks)
  })
  it('projects a move outside the visible week with the same duration, gaps and unrelated entries', () => {
    const s = fixture(),
      zone = zonesForDay(s, date)[0]
    const target = { ...block, date: sumDays(date, 18), start: 630, end: 770 }
    const preview = previewBlock(s, zone, target, calendarItems(s, date, date), true)
    expect(preview.auto).toEqual(['first', 'second'])
    expect(preview.outside).toEqual([])
    const next = updateZone(s, zone, target, preview.rows, preview.shift)
    expect(next.tasks[0]).toMatchObject({ date: target.date, start: 630, duration: 45 })
    expect(next.tasks[1]).toMatchObject({ date: target.date, start: 710, duration: 25 })
    expect(next.tasks.slice(2)).toEqual(s.tasks.slice(2))
    expect(zonesForDay(next, target.date)[0].members).toEqual(preview.auto)
  })
  it('includes explicitly chosen cross-list entries and leaves all others in place', () => {
    const s = fixture(),
      zone = zonesForDay(s, date)[0]
    const target = { ...block, start: 590, end: 730, members: ['first', 'parallel'] }
    const preview = previewBlock(s, zone, target, [], true)
    const next = updateZone(s, zone, target, preview.rows, true)
    expect(next.tasks[0].start).toBe(590)
    expect(next.tasks[2].start).toBe(590)
    expect(next.tasks[1]).toEqual(s.tasks[1])
    expect(preview.unavailable).toHaveLength(0)
    expect(preview.moved.filter((o) => preview.selected.has(o.key)).map((o) => o.start)).toEqual([
      590, 590,
    ])
  })
  it('finds an explicit member that was previously left on a different day and flags a missing entry', () => {
    const s = fixture()
    s.tasks[0].date = sumDays(date, -18)
    const b = { ...block, members: ['first', 'missing'] }
    s.blocks = [b]
    const zone = zonesForDay(s, date)[0]
    const preview = previewBlock(s, zone, b, [], true)
    expect(preview.rows.some((o) => o.id === 'first')).toBe(true)
    expect(preview.outside.map((o) => o.id)).toEqual(['first'])
    expect(preview.unavailable).toEqual(['missing'])
  })
  it('recognises invalid frame boundaries and a changed automatic or manual block', () => {
    const s = fixture(),
      zone = zonesForDay(s, date)[0]
    expect(validBlock({ ...block, end: 1440 })).toBe(true)
    expect(validBlock({ ...block, end: block.start })).toBe(false)
    expect(validBlock({ ...block, date: '2030-02-29' })).toBe(false)
    expect(changedBlock(s, zone, block)).toBe(false)
    expect(changedBlock({ ...s, blocks: [] }, zone, block)).toBe(true)
    const gym = example(date, false),
      auto = zonesForDay(gym, sumDays(date, 2))[0]
    expect(auto.auto).toBe(true)
    expect(changedBlock(gym, auto, block)).toBe(false)
    gym.tasks = gym.tasks.filter((t) => t.title !== 'Gym')
    expect(changedBlock(gym, auto, block)).toBe(true)
  })
})
