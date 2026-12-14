import { describe, expect, it } from 'vitest'
import { listContents, listDestinations, removeList } from '../src/listRemoval'
import { empty, newTask, occurrence } from '../src/model'
import { applyEdits } from '../src/lists'
import { replay } from '../src/history'
import { backup, restore } from '../src/imports'
import { changes, mergeLocalChange, windowView } from '../src/storage'

describe('removing a list', () => {
  it('protects the built-in id, never an arbitrary name, and requires a different active destination', () => {
    const data = empty()
    data.lists[0].title = 'My plans'
    data.lists[1].title = 'Inbox'
    data.lists[2].archived = true
    expect(listDestinations(data, 'work').map((l) => l.title)).toEqual(['My plans'])
    expect(removeList(data, 'inbox', 'work')).toBe(data)
    expect(removeList(data, 'work', 'work')).toBe(data)
    expect(removeList(data, 'work', 'study')).toBe(data)
    expect(removeList(data, 'removed', 'work')).toBe(data)
    expect(removeList(data, 'work', 'inbox').lists.map((l) => l.id)).toEqual(['inbox', 'study'])
    data.lists.shift()
    expect(listDestinations(data, 'work')).toEqual([])
    expect(removeList(data, 'work', 'inbox')).toBe(data)
    expect(removeList(data, 'study', 'work').lists.map((l) => l.id)).toEqual(['work'])
  })

  it('moves whole families, sections, overrides, templates, sources and blocks with one reversible edit', () => {
    const data = empty()
    data.lists[0].sections = [{ id: 'a', title: 'Keep' }]
    data.lists[1].sections = [
      { id: 'a', title: 'Transfer' },
      { id: 'b', title: 'Empty' },
    ]
    const root = { ...newTask('work', '2030-04-15', 590, 'Family'), section: 'a' }
    const child = { ...newTask('work', null, null, 'Child'), parent: root.id, section: 'a', done: true }
    const other = newTask('study', '2030-04-15', 700, 'Other')
    other.rule = 'FREQ=DAILY'
    other.skip = { '2030-04-16': { list: 'work', section: 'a', done: true }, '2030-04-17': null }
    const series = newTask('work', '2030-04-15', 780, 'Series')
    series.rule = 'FREQ=DAILY'
    series.skip = { '2030-04-16': { section: 'a' }, '2030-04-17': { list: 'study', section: '' } }
    data.tasks = [root, child, other, series]
    data.templates = [{ ...series, id: 'template' }]
    data.sources = [{ id: 'source', title: 'File', kind: 'ics', list: 'work', updated: 0 }]
    data.blocks = [
      {
        id: 'block',
        list: 'work',
        date: '2030-04-15',
        start: 500,
        end: 650,
        title: 'Old frame',
        members: [root.id],
        layer: 1,
      },
    ]
    const original = structuredClone(data)
    expect(listContents(data, 'work').count).toBe(4)
    const result = removeList(data, 'work', 'inbox')
    expect(data).toEqual(original)
    expect(changes(data, result).filter((row) => row.data === null)).toEqual([
      { bucket: 'lists', id: 'work', data: null },
    ])
    const restored = restore(backup(result))
    const [existing, moved, unused] = restored.lists[0].sections!
    expect(existing).toEqual({ id: 'a', title: 'Keep' })
    expect(moved.id).not.toBe('a')
    expect(unused.title).toBe('Empty')
    expect(restored.tasks[0]).toMatchObject({ ...root, list: 'inbox', section: moved.id })
    expect(restored.tasks[1]).toMatchObject({ ...child, list: 'inbox', section: moved.id })
    expect(restored.tasks[2].list).toBe('study')
    expect(restored.tasks[2].skip).toEqual({
      '2030-04-16': { list: 'inbox', section: moved.id, done: true },
      '2030-04-17': null,
    })
    expect(restored.tasks[3].skip).toEqual({
      '2030-04-16': { section: moved.id },
      '2030-04-17': { list: 'study', section: '' },
    })
    expect(restored.templates[0]).toMatchObject({ list: 'inbox', skip: restored.tasks[3].skip })
    expect(restored.sources[0].list).toBe('inbox')
    expect(restored.blocks[0].list).toBe('inbox')
    expect(replay(result, { before: data, after: result })).toEqual(data)
  })

  it('redirects saved list choices and timer references without overwriting later settings on undo', () => {
    const data = empty()
    const task = { id: 'linked', title: 'Focus', list: 'work' }
    data.tasks = [{ ...newTask('work'), ...task }]
    const active = {
      id: 'timer',
      mode: 'stopwatch' as const,
      task,
      startedAt: 0,
      targetMs: null,
      segments: [],
      since: 1,
    }
    data.settings[0] = {
      ...data.settings[0],
      selectedList: 'work',
      defaultListId: 'work',
      arrange: { by: 'list', list: 'work' },
      hiddenSidebarLists: ['work', 'inbox'],
      timer: { mode: 'stopwatch', minutes: 10, task, active },
    }
    data.sessions = [{ ...active, id: 'session', durationMs: 10, endedAt: 10 }]
    const after = removeList(data, 'work', 'study')
    const change = { before: data, after }
    expect(after.settings[0]).toMatchObject({
      selectedList: 'study',
      defaultListId: 'study',
      arrange: { list: 'study' },
      hiddenSidebarLists: ['inbox'],
      timer: { task: { list: 'study' }, active: { task: { list: 'study' } } },
    })
    expect(after.sessions[0].task?.list).toBe('study')
    const undone = replay(after, change)
    expect(undone).toEqual(data)
    expect(replay(undone, change, true)).toEqual(after)
    const later = structuredClone(after)
    later.settings[0].defaultListId = 'inbox'
    expect(replay(later, change).settings[0].defaultListId).toBe('inbox')
  })

  it('refuses to race a newly added entry in another window', () => {
    const data = empty()
    const deleted = removeList(data, 'work', 'inbox')
    const added = { ...data, tasks: [newTask('work', null, null, 'Added elsewhere')] }
    expect(() => mergeLocalChange(data, deleted, added)).toThrow('stale')
    expect(() => mergeLocalChange(data, added, deleted)).toThrow('stale')
    const separate = { ...data, tasks: [newTask('study', null, null, 'Unrelated')] }
    expect(mergeLocalChange(data, deleted, separate).tasks).toEqual(separate.tasks)
    for (const patch of [{ defaultListId: 'work' }, { hiddenSidebarLists: ['work'] }]) {
      const changed = { ...data, settings: [{ ...data.settings[0], ...patch }] }
      expect(() => mergeLocalChange(data, deleted, changed)).toThrow('stale')
      expect(() => mergeLocalChange(data, changed, deleted)).toThrow('stale')
    }
  })

  it('cannot create a dangling series or override even after the sibling revision has arrived', () => {
    const data = empty()
    const series = { ...newTask('study', '2030-04-15', 590, 'Practice'), rule: 'FREQ=DAILY' }
    data.tasks = [series]
    data.settings[0].selectedList = 'work'
    data.settings[0].arrange = { by: 'list', list: 'work' }
    const edit = { occ: occurrence(series, '2030-04-16'), patch: { list: 'work' } }
    const stored = removeList(data, 'work', 'inbox')
    const view = windowView(data.settings[0], stored.lists)
    expect(view).toMatchObject({ selectedList: '', arrange: { list: '' } })
    const refreshed = { ...stored, settings: [{ ...stored.settings[0], ...view }] }
    for (const scope of ['one', 'following', 'all'] as const) {
      const desired = applyEdits(refreshed, [edit], scope)
      expect(() => mergeLocalChange(refreshed, desired, stored)).toThrow('stale')
      expect(() => mergeLocalChange(stored, desired, stored)).toThrow('stale')
    }
    expect(restore(backup(stored))).toEqual(stored)
  })

  it('redirects new preferences, templates and focus history to the chosen destination on redo', () => {
    const before = empty()
    const task = { id: 'later', title: 'Focus', list: 'work' }
    before.tasks = [{ ...newTask('work'), ...task }]
    const after = removeList(before, 'work', 'study')
    const change = { before, after, listDestination: 'study' }
    const later = structuredClone(replay(after, change))
    const active = {
      mode: 'stopwatch' as const,
      id: 'timer',
      task,
      startedAt: 0,
      targetMs: null,
      segments: [],
      since: 1,
    }
    later.settings[0].timer = { mode: 'stopwatch', minutes: 5, active, task }
    later.settings[0].defaultListId = 'work'
    later.settings[0].hiddenSidebarLists = ['work', 'inbox']
    later.templates = [newTask('work', null, null, 'Draft')]
    later.sessions = [{ ...active, id: 'recent', endedAt: 100, durationMs: 100 }]
    const redone = replay(later, change, true)
    expect(redone.settings[0]).toMatchObject({
      defaultListId: 'study',
      hiddenSidebarLists: ['inbox'],
      timer: { task: { list: 'study' }, active: { task: { list: 'study' }, since: 1 } },
    })
    expect(redone.sessions[0]).toMatchObject({ id: 'recent', task: { list: 'study' } })
    expect(redone.templates[0]).toMatchObject({ title: 'Draft', list: 'study' })
    expect(restore(backup(mergeLocalChange(later, redone, later))).templates).toEqual(redone.templates)
    expect(later.templates[0].list).toBe('work')
  })

  it('cleans links to a newly created list when undoing creation', () => {
    const before = empty()
    const after = structuredClone(before)
    after.lists.push({ ...before.lists[1], id: 'new' })
    const current = structuredClone(after)
    current.settings[0].defaultListId = 'new'
    current.settings[0].hiddenSidebarLists = ['study', 'new']
    current.templates = [newTask('new', null, null, 'Notes')]
    const back = replay(current, { before, after })
    expect(back.settings[0]).toMatchObject({ defaultListId: 'inbox', hiddenSidebarLists: ['study'] })
    expect(back.templates[0]).toMatchObject({ list: 'inbox', title: 'Notes' })
    expect(mergeLocalChange(current, back, current)).toEqual(back)
  })

  it('permits unrelated edits and retained legacy links but refuses a new use of the missing id', () => {
    const data = empty()
    const old = newTask('work', '2030-04-15', 590, 'Imported series')
    old.rule = 'FREQ=DAILY'
    old.skip = { '2030-04-16': { list: 'missing' } }
    data.tasks = [old]
    data.templates = [newTask('missing', null, null, 'Legacy template')]
    const renamed = structuredClone(data)
    renamed.templates[0].title = 'New name'
    renamed.tasks[0].title = 'Edited'
    expect(mergeLocalChange(data, renamed, data)).toEqual(renamed)
    const removed = removeList(renamed, 'study', 'inbox')
    expect(mergeLocalChange(renamed, removed, renamed)).toEqual(removed)
    const added = structuredClone(renamed)
    added.tasks[0].skip['2030-04-17'] = { list: 'missing' }
    expect(() => mergeLocalChange(renamed, added, renamed)).toThrow('stale')
    added.tasks = renamed.tasks
    added.templates.push(newTask('missing', null, null, 'New template'))
    expect(() => mergeLocalChange(renamed, added, renamed)).toThrow('stale')
  })

  it('can persist first-alpha backups and older content templates without importing a missing list', () => {
    const source = empty()
    source.tasks = [newTask('work', null, null, 'Already here')]
    const old = JSON.parse(backup(source))
    old.version = 1
    for (const key of ['sessions', 'templates', 'markers', 'journal', 'countdowns']) delete old.data[key]
    for (const list of old.data.lists) delete list.order
    const legacy = restore(JSON.stringify(old))
    const deleted = removeList(legacy, 'work', 'study')
    const saved = mergeLocalChange(legacy, deleted, legacy)
    expect(restore(backup(saved)).tasks[0]).toMatchObject({ title: 'Already here', list: 'study' })
    source.templates = [newTask('removed', null, null, 'Saved content')]
    const recovered = restore(backup(source))
    const fresh = empty()
    expect(mergeLocalChange(fresh, recovered, fresh).templates[0]).toMatchObject({
      list: 'inbox',
      title: 'Saved content',
    })
    source.tasks[0].list = 'removed'
    expect(() => restore(backup(source))).toThrow('unknown list')
  })
})
