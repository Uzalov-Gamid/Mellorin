import { describe, expect, it } from 'vitest'
import { colorCode } from '../src/ColorPicker'
import { calendarFill, eventColors, listColor } from '../src/colors'
import {
  applyTemplate,
  createTemplate,
  duplicateTask,
  emptyContent,
  initialFields,
} from '../src/editorModel'
import { backup, restore } from '../src/imports'
import { difference, editTasks, empty, newTask, occurrence, type Snapshot } from '../src/model'

const monday = '2030-04-15'
const tuesday = '2030-04-16'
const wednesday = '2030-04-17'
function example(): Snapshot {
  const state = empty()
  state.lists[0].color = '#970052'
  state.tasks.push({
    ...newTask(state.lists[0].id, monday, 540, 'Sketch'),
    rule: 'FREQ=DAILY;COUNT=4',
    color: '#FF9625',
  })
  state.blocks.push({
    id: 'studio',
    title: 'Studio',
    date: monday,
    list: state.lists[0].id,
    start: 480,
    end: 610,
    layer: 1,
    members: null,
    color: '#7A79F0',
  })
  return state
}
function recolor(
  state: Snapshot,
  on: string,
  color?: string,
  scope: 'one' | 'following' | 'all' = 'one',
) {
  const task = state.tasks[0]
  const occ = occurrence(task, on)
  const patch = difference(occ, { ...initialFields(task, occ), color })
  return restore(backup(editTasks(state, [{ occ, patch }], scope)))
}
describe('editor colors', () => {
  it('keeps the stripe on the source list while the card follows its own color', () => {
    const [inbox, work] = empty().lists
    expect(eventColors(inbox)).toMatchObject({ '--card-fill': '#AECBEB', '--list-edge': '#70A5EC' })
    expect(eventColors(work, '')).toMatchObject({ '--card-fill': '#F7BFC1', '--list-edge': '#FA8587' })
    expect(eventColors(work, '#70a5ec')).toMatchObject({
      '--card-fill': '#AECBEB',
      '--list-edge': '#FA8587',
    })
  })
  it('keeps the secondary time and title readable even on black or highly saturated fills', () => {
    function luminance(hex: string) {
      const linear = (offset: number) => {
        const c = parseInt(hex.slice(offset, offset + 2), 16) / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5)
    }
    const channels = ['00', '15', '33', '66', '88', 'aa', 'cc', 'ff']
    const ink = Math.max(luminance('#17181d'), luminance('#232429'))
    for (const r of channels)
      for (const g of channels)
        for (const b of channels) {
          const color = '#' + r + g + b
          const fill = calendarFill(color)
          expect(fill).toMatch(/^#[0-9A-F]{6}$/)
          expect((luminance(fill) + 0.05) / (ink + 0.05), color).toBeGreaterThanOrEqual(4.5)
        }
  })
  it('accepts six HEX digits, adds the prefix and stores a canonical code', () => {
    for (const text of ['afD013', '#AFD013', ' #afd013 ']) expect(colorCode(text)).toBe('#AFD013')
    for (const text of [
      '#fff',
      '#12345678',
      'red',
      'var(--accent)',
      '##123456',
      '12acgg',
      'aabb cc',
      '',
    ])
      expect(colorCode(text)).toBeUndefined()
    expect(colorCode('#000000')).toBe('#000000')
  })
  it('leaves old lists on their default colors and retains valid custom colors after a backup', () => {
    const old = restore(backup(empty()))
    for (const item of old.lists) expect(listColor(item)).toMatch(/^#[\da-f]{6}$/i)
    const s = restore(backup(example()))
    expect(listColor(s.lists[0])).toBe('#970052')
    expect(initialFields(s.tasks[0]).color).toBe('#FF9625')
    expect(s.blocks[0].color).toBe('#7A79F0')
  })
  it('rejects invalid stored colors outside the explicit reset on an occurrence', () => {
    for (const bad of ['', '#fff', 'ABC123', '#AABBCCFF', 'rgba(0,0,0,1)', 'var(--accent)']) {
      for (const field of ['lists', 'blocks', 'tasks'] as const) {
        const s = example()
        s[field][0].color = bad
        expect(() => restore(backup(s))).toThrow()
      }
      if (bad) {
        const s = example()
        s.tasks[0].skip[tuesday] = { color: bad }
        expect(() => restore(backup(s))).toThrow()
      }
    }
  })
  it('resets one date to inherit from the list, retaining its other edits and the series color', () => {
    const s = example()
    s.tasks[0].skip[tuesday] = { title: 'Study' }
    const [task] = recolor(s, tuesday).tasks
    expect(task.skip[tuesday]).toEqual({ title: 'Study', color: '' })
    expect(occurrence(task, tuesday).color).toBeFalsy()
    expect(occurrence(task, wednesday).color).toBe('#FF9625')
    expect(occurrence(task, tuesday).title).toBe('Study')
  })
  it('keeps completed dates using their original list color when the rest of the series is recolored', () => {
    const s = example()
    s.tasks[0].skip[monday] = { color: '', done: true, completedOn: monday }
    const [task] = recolor(s, tuesday, '#ED635F', 'all').tasks
    expect(occurrence(task, monday).color).toBeFalsy()
    expect(occurrence(task, tuesday).color).toBe('#ED635F')
  })
  it('starts a new color from a chosen date and resets the entire series without changing the list', () => {
    const s = example()
    const after = recolor(s, tuesday, '#ED635F', 'following')
    expect(after.tasks.map((t) => t.color)).toEqual(['#FF9625', '#ED635F'])
    const reset = recolor(s, wednesday, undefined, 'all')
    expect(reset.tasks[0].color).toBeUndefined()
    expect(reset.lists[0].color).toBe('#970052')
  })
  it('preserves explicit color in drafts, duplicates and templates without baking in a list default', () => {
    const s = example()
    const source = initialFields(s.tasks[0])
    const baseline = initialFields(newTask('work'))
    expect(emptyContent({ ...baseline, color: '#343536' })).toBe(false)
    expect(duplicateTask(source).color).toBe(source.color)
    s.templates.push(createTemplate('Outline', source))
    const [template] = restore(backup(s)).templates
    expect(template.color).toBe(source.color)
    expect(applyTemplate(baseline, template)).toMatchObject({ list: 'work', color: source.color })
    expect(applyTemplate(source, { ...template, color: undefined }).color).toBe(source.color)
  })
})
