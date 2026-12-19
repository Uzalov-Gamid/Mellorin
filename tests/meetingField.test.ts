import { describe, expect, it } from 'vitest'
import { applyCardEdit, cardChanges, withCardChanges } from '../src/editorChanges'
import {
  applyTemplate,
  childTasks,
  cleanFields,
  createTemplate,
  duplicateTask,
  emptyContent,
  initialFields,
  timedFields,
} from '../src/editorModel'
import { backup, exportIcs, importSource, readSource, restore } from '../src/imports'
import { duplicate } from '../src/lists'
import { meetingFor } from '../src/meeting'
import {
  difference,
  editTasks,
  empty,
  newTask,
  occurrence,
  type Scope,
  type Snapshot,
} from '../src/model'
import { applyScopedEdit } from '../src/toolsBulk'
import { restoreTrashed } from '../src/trashModel'

const monday = '2030-04-15'
const tuesday = '2030-04-16'
const wednesday = '2030-04-17'
const thursday = '2030-04-18'
const custom = 'https://meet.example.org/room/alpha'
const meet = 'https://meet.google.com/abc-defg-hij'
const telemost = 'https://telemost.yandex.ru/j/12345678901234'
const property = 'X-MELLORIN-MEETING-URL;VALUE=TEXT:'

function series() {
  const state = empty()
  state.tasks.push({
    ...newTask(state.lists[0].id, monday, 540, 'Review'),
    rule: 'FREQ=DAILY;COUNT=4',
    notes: 'Compare covers',
    meetingUrl: custom,
  })
  return state
}
function change(state: Snapshot, day: string, meetingUrl?: string, scope: Scope = 'one') {
  const task = state.tasks[0]
  const occ = occurrence(task, day)
  const patch = difference(occ, cleanFields({ ...initialFields(task, occ), meetingUrl }))
  return restore(backup(editTasks(state, [{ occ, patch }], scope)))
}

describe('explicit meeting field', () => {
  it('keeps URL-only drafts, duplicates and templates and hides the room on notes', () => {
    const state = empty()
    const blank = initialFields(newTask(state.lists[0].id))
    expect(emptyContent({ ...blank, meetingUrl: '  ' })).toBe(true)
    const draft = { ...blank, meetingUrl: '  ' + custom + '  ' }
    expect(emptyContent(draft)).toBe(false)
    const task = duplicateTask({ ...draft, title: 'Review' })
    expect(task.meetingUrl).toBe(custom)
    const note = cleanFields({ ...initialFields(task), kind: 'note' })
    expect(note.meetingUrl).toBe(custom)
    expect(meetingFor(note)).toBeUndefined()
    state.templates.push(createTemplate('Daily', task))
    state.trash.push({ id: 'deleted', task, deletedAt: 1, scope: 'all' })
    const saved = restore(backup(state))
    expect(saved.trash[0].task.meetingUrl).toBe(custom)
    expect(applyTemplate(blank, saved.templates[0]).meetingUrl).toBe(custom)
    expect(applyTemplate(task, createTemplate('Offline', blank)).meetingUrl).toBeUndefined()
  })

  it('clears only the selected date and copies the effective room or the entire series', () => {
    const state = series()
    state.tasks[0].skip[tuesday] = { title: 'Offline' }
    const changed = change(change(state, tuesday, ' '), wednesday, meet)
    const task = changed.tasks[0]
    expect(task.skip[tuesday]).toEqual({ title: 'Offline', meetingUrl: '' })
    expect(occurrence(task, tuesday).meetingUrl).toBeUndefined()
    expect(occurrence(task, thursday).meetingUrl).toBe(custom)
    const item = occurrence(task, wednesday)
    expect(duplicate(changed, [item]).tasks[1].meetingUrl).toBe(meet)
    expect(duplicate(changed, [item], new Set([task.id])).tasks[1].skip).toEqual(task.skip)
  })

  it('switches one occurrence between task, event and note across export and duplication', () => {
    let state = change(series(), tuesday, meet)
    for (const kind of ['event', 'note', 'task'] as const) {
      const task = state.tasks[0]
      const occ = occurrence(task, tuesday)
      const patch = difference(occ, cleanFields({ ...initialFields(task, occ), kind }))
      state = applyCardEdit(state, { occ, patch })
      const [imported] = readSource(exportIcs(state), 'types.ics').items
      const fields = initialFields(imported, occurrence(imported, tuesday))
      const copy = duplicateTask(fields)
      expect(copy).toMatchObject({ kind, meetingUrl: meet, rule: '', notes: task.notes })
      expect(meetingFor(copy)?.links[0].url).toBe(kind === 'note' ? undefined : meet)
      expect(occurrence(imported, monday)).toMatchObject({ kind: 'task', meetingUrl: custom })
    }
  })

  it('replaces the draft room from a template and preserves a hidden room when switching back', () => {
    const source = initialFields(series().tasks[0])
    const template = createTemplate('Briefing', { ...source, kind: 'event' })
    const draft = { ...initialFields(newTask('study')), meetingUrl: meet }
    const event = applyTemplate(draft, template)
    Object.assign(event, timedFields(event, { defaultDuration: 30 }, template))
    expect(event).toMatchObject({ kind: 'event', list: 'study', duration: 30, meetingUrl: custom })
    const note = createTemplate('Notes', { ...event, kind: 'note' })
    const applied = cleanFields(applyTemplate({ ...event, meetingUrl: meet }, note))
    expect(applied).toMatchObject({
      date: event.date,
      start: event.start,
      kind: 'note',
      meetingUrl: custom,
    })
    expect(meetingFor(applied)).toBeUndefined()
    expect(meetingFor(cleanFields({ ...applied, kind: 'task' }))?.links[0].url).toBe(custom)
  })

  it('keeps new children offline and preserves their own rooms through nested edits and copies', () => {
    const parent = { ...newTask('work', monday, 600, 'Project'), meetingUrl: custom }
    const [child] = childTasks(parent, ['Separate discussion'])
    expect(child.meetingUrl).toBeUndefined()
    const state = { ...empty(), tasks: [parent, child] }
    const edited = applyCardEdit(state, { occ: occurrence(child), patch: { meetingUrl: meet } })
    const staged = withCardChanges(state, cardChanges(state, edited, parent.id))
    const copied = restore(backup(duplicate(staged, [occurrence(parent)])))
    const [, original, parentCopy, childCopy] = copied.tasks
    expect(original).toMatchObject({ parent: parent.id, meetingUrl: meet })
    expect(parentCopy.meetingUrl).toBe(custom)
    expect(childCopy).toMatchObject({ parent: parentCopy.id, meetingUrl: meet })
  })

  it('splits a series, leaves completed dates intact and can clear the entire series', () => {
    const state = series()
    const split = change(state, tuesday, meet, 'following')
    expect(split.tasks.map((t) => t.meetingUrl)).toEqual([custom, meet])
    state.tasks[0].skip[monday] = { done: true, completedOn: monday, meetingUrl: '' }
    state.tasks[0].skip[tuesday] = { done: true, completedOn: tuesday }
    const moved = change(state, wednesday, meet, 'all')
    expect(moved.tasks[0].meetingUrl).toBe(meet)
    expect(occurrence(moved.tasks[0], monday).meetingUrl).toBeUndefined()
    expect(occurrence(moved.tasks[0], tuesday).meetingUrl).toBe(custom)
    expect(change(moved, wednesday, undefined, 'all').tasks[0].meetingUrl).toBeUndefined()
  })

  it('keeps a restored offline date detached from the series room after saving again', () => {
    const state = change(series(), tuesday)
    const occ = occurrence(state.tasks[0], tuesday)
    const removed = applyScopedEdit(state, { occ, patch: null }, 'one')
    const reopened = restore(backup(restoreTrashed(removed, removed.trash[0].id)))
    expect(occurrence(reopened.tasks[0], tuesday).meetingUrl).toBeUndefined()
    expect(occurrence(reopened.tasks[0], wednesday).meetingUrl).toBe(custom)
  })

  it('leaves old backups unchanged and rejects invalid stored URLs and misplaced clear markers', () => {
    const state = series()
    delete state.tasks[0].meetingUrl
    expect(restore(backup(state)).tasks[0]).toStrictEqual(state.tasks[0])
    for (const bad of ['', 'http://example.org/call', 'javascript:alert(1)', custom + '\nURL:' + meet]) {
      state.tasks[0].meetingUrl = bad
      expect(() => restore(backup(state))).toThrow()
      delete state.tasks[0].meetingUrl
      if (bad) {
        state.tasks[0].skip[tuesday] = { meetingUrl: bad }
        expect(() => restore(backup(state))).toThrow()
        delete state.tasks[0].skip[tuesday]
      }
    }
  })
})

function invited(...fields: string[]) {
  const text = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:sample',
    'DTSTART:20300415T100000',
    'SUMMARY:Review',
    ...fields,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')
  const preview = readSource(text, 'synthetic.ics')
  expect(preview.skipped).toBe(0)
  return preview.items[0]
}

describe('explicit meeting field in iCalendar', () => {
  it('round-trips escaped, folded rooms and distinguishes an empty date from an inherited one', () => {
    const state = series()
    const room = custom + ',beta;v=1?key=' + 'a'.repeat(90)
    state.tasks[0].meetingUrl = room
    state.tasks[0].skip[tuesday] = { meetingUrl: '' }
    state.tasks[0].skip[wednesday] = { meetingUrl: meet }
    state.tasks[0].skip[thursday] = { title: 'New title' }
    const text = exportIcs(state)
    const unfolded = text.replaceAll('\r\n ', '')
    expect(unfolded).toContain(property + custom + '\\,beta\\;v=1')
    expect(unfolded).toContain(property + '\r\n')
    const preview = readSource(text, 'synthetic.ics')
    expect(preview.skipped).toBe(0)
    const imported = restore(backup(importSource(empty(), preview).data))
    expect(importSource(imported, preview).data).toBe(imported)
    const [task] = imported.tasks
    expect(task.skip[thursday]?.meetingUrl).toBeUndefined()
    expect(task.skip[tuesday]?.meetingUrl).toBe('')
    const dates = [monday, tuesday, wednesday, thursday].map((day) => occurrence(task, day))
    expect(dates.map((item) => item.meetingUrl)).toEqual([room, undefined, meet, room])
    expect(dates.map((item) => meetingFor(item)?.links[0].url)).toEqual([room, undefined, meet, room])
    for (const item of dates) expect(item.notes).toBe('Compare covers')
  })

  it('retains the hidden field on undated notes without creating a join action', () => {
    const state = empty()
    state.tasks.push({
      ...newTask(state.lists[0].id, null, null, 'Draft', 1, 'note'),
      meetingUrl: custom,
    })
    const [note] = readSource(exportIcs(state), 'synthetic.ics').items
    expect(note).toMatchObject({ kind: 'note', meetingUrl: custom, notes: '' })
    expect(meetingFor(note)).toBeUndefined()
  })

  it('never promotes ordinary URLs or invalid extensions to a manual meeting', () => {
    const event = invited(
      'DESCRIPTION:Agenda',
      'URL:' + custom,
      'CONFERENCE:' + custom,
      'X-TELEMOST-CONFERENCE:' + custom,
      property + 'http://example.org/call',
    )
    expect(event.meetingUrl).toBeUndefined()
    expect(event.notes).toBe('Agenda')
    expect(meetingFor(event)).toBeUndefined()
    const explicit = invited('X-MELLORIN-MEETING-URL:' + custom, 'LOCATION:' + custom)
    expect(explicit.meetingUrl).toBe(custom)
    expect(explicit.notes).toBe('')
  })

  it('recognizes Telemost once, preserving descriptions and avoiding duplicates of a manual room', () => {
    const field = 'X-TELEMOST-CONFERENCE:' + telemost
    expect(invited(field).notes).toBe(telemost)
    const notes = 'Agenda ' + telemost
    expect(invited('DESCRIPTION:' + notes, field, 'URL:' + telemost).notes).toBe(notes)
    const manual = invited(property + telemost, field, 'CONFERENCE:' + telemost, 'DESCRIPTION:Agenda')
    expect(manual).toMatchObject({ notes: 'Agenda', meetingUrl: telemost })
    expect(meetingFor(manual)?.links.map((link) => link.url)).toEqual([telemost])
  })
})
