import { describe, it, expect } from 'vitest'
import { newTask, occurrence, empty } from '../src/model'
import { childTasks } from '../src/editorModel'
import { completion } from '../src/lists'
import { recordChanges, replay } from '../src/history'
import {
  applyCardEdit,
  cardChanges,
  cardConflict,
  copyCardChanges,
  cardReminder,
  needsScope,
  subtaskChoices,
  validCardLinks,
  withCardChanges,
} from '../src/editorChanges'

const day = '2030-04-15'
function setup() {
  const parent = newTask('work', day, 570, 'Presentation')
  const [cover] = childTasks(parent, ['Cover'])
  const other = newTask('inbox', null, null, 'Order prints')
  const data = { ...empty(), tasks: [parent, cover, other] }
  return { data, parent, cover, other }
}

describe('changes within one task card', () => {
  it('excludes the branch and its proposed ancestors and rejects cycles even after a menu closes', () => {
    const { parent, cover, data } = setup()
    const [leaf] = childTasks(cover, ['Scale'])
    const root = newTask('work', null, null, 'Root')
    const [proposed, sibling] = childTasks(root, ['New parent', 'Other'])
    const note = newTask('work', null, null, 'Notes', 1, 'note')
    const all = [...data.tasks, leaf, root, proposed, sibling, note]
    expect(subtaskChoices(all, parent.id, 'work', proposed.id)).toEqual([sibling])
    const view = { ...data, tasks: all }
    expect(validCardLinks(view, parent.id, { ...parent, parent: leaf.id })).toBe(false)
    expect(validCardLinks(view, parent.id, { ...parent, parent: proposed.id })).toBe(true)
    const changed = { ...view, tasks: all.map((t) => (t === sibling ? { ...t, parent: cover.id } : t)) }
    const edits = cardChanges(view, changed, parent.id)
    expect(validCardLinks(changed, parent.id, { ...parent, parent: sibling.id }, edits)).toBe(false)
    expect(validCardLinks(changed, parent.id, parent, edits)).toBe(true)
    expect(validCardLinks({ ...changed, lists: [] }, parent.id, parent, edits)).toBe(false)
  })
  it('only keeps the edited rows and applies them to the latest store without replacing unrelated work', () => {
    const { data, parent, cover, other } = setup()
    const [added] = childTasks(parent, ['Print'])
    const edit = { ...cover, notes: 'Choose blue' }
    const changes = cardChanges(
      data,
      { ...data, tasks: [{ ...parent, title: 'Working draft' }, edit, other, added] },
      parent.id,
    )
    expect(changes?.rows.size).toBe(2)
    const fresh = { ...data, tasks: [parent, cover, { ...other, title: 'Order paper' }] }
    expect(cardConflict(fresh, changes)).toBe(false)
    const result = withCardChanges(fresh, changes)
    expect(result.tasks).toEqual([parent, edit, fresh.tasks[2], added])
    expect(result.tasks[2]).toBe(fresh.tasks[2])
    expect(result.tasks[0]).toBe(parent)
    expect(cardConflict({ ...data, tasks: [parent, { ...cover, priority: 3 }, other] }, changes)).toBe(
      true,
    )
    expect(cardConflict({ ...data, tasks: [parent, other] }, changes)).toBe(true)
    expect(cardConflict({ ...data, tasks: [...data.tasks, added] }, changes)).toBe(true)
    expect(cardChanges(data, data, parent.id)).toBeUndefined()
    expect(withCardChanges(data)).toBe(data)
  })

  it('saves the parent, completion and new child as one reversible edit', () => {
    const { data, parent, cover } = setup()
    const occ = occurrence(cover)
    const checked = applyCardEdit(data, { occ, patch: completion(occ, 'done', day) })
    const [added] = childTasks(parent, ['Share'])
    const changes = cardChanges(data, { ...checked, tasks: [...checked.tasks, added] }, parent.id)
    const result = applyCardEdit(withCardChanges(data, changes), {
      occ: occurrence(parent),
      patch: { title: 'Ready' },
    })
    expect(result.tasks[0]).toMatchObject({ title: 'Ready', done: false })
    expect(result.tasks[1]).toMatchObject({ done: true, completedUndated: true, parent: parent.id })
    expect(result.tasks[3].id).toBe(added.id)
    const after = recordChanges(data, result)
    const undo = replay(after, { before: data, after })
    expect(undo.tasks).toEqual(data.tasks)
    expect(replay(undo, { before: data, after }, true).tasks).toEqual(after.tasks)
  })

  it('recovers a deleted remote draft with new IDs and a path to the parent, without restoring a deletion', () => {
    const { parent, cover, data } = setup()
    const [leaf] = childTasks(cover, ['Scale'])
    const [toDelete] = childTasks(parent, ['Crop'])
    const base = { ...data, tasks: [...data.tasks, leaf, toDelete] }
    const local = applyCardEdit(base, { occ: occurrence(toDelete), patch: null })
    const edit = applyCardEdit(local, { occ: occurrence(leaf), patch: { notes: 'Choose resolution' } })
    const changes = cardChanges(base, edit, parent.id)
    const current = { ...base, tasks: base.tasks.filter((task) => task.id !== leaf.id) }
    expect(cardConflict(current, changes)).toBe(true)
    const view = withCardChanges(current, changes)
    const again = cardChanges(current, view, parent.id, changes)
    expect(cardConflict(current, again)).toBe(true)
    const copy = newTask(parent.list, day, 650, 'Local')
    const copies = copyCardChanges(view, parent.id, copy, again, 'Send')
    expect(copies?.trash).toHaveLength(0)
    expect(copies?.rows.size).toBe(3)
    const recovered = withCardChanges({ ...current, tasks: [...current.tasks, copy] }, copies)
    expect(recovered.tasks).toContain(toDelete)
    const ancestor = recovered.tasks.find((t) => t.title === 'Cover' && t.parent === copy.id)!
    expect(ancestor.id).not.toEqual(cover.id)
    const row = recovered.tasks.find((t) => t.title === 'Scale')!
    expect(row).toMatchObject({ notes: 'Choose resolution', parent: ancestor.id })
    expect(row.id).not.toEqual(leaf.id)
    expect(recovered.tasks.find((t) => t.title === 'Send')?.parent).toBe(copy.id)
  })

  it('keeps new rows out of Trash and stages a saved deletion with its restore data', () => {
    const { data, parent, cover } = setup()
    const [added] = childTasks(parent, ['Draft'])
    const workspace = { ...data, tasks: [...data.tasks, added] }
    const back = applyCardEdit(workspace, { occ: occurrence(added), patch: null })
    expect(cardChanges(data, back, parent.id)).toBeUndefined()
    const removed = applyCardEdit(data, { occ: occurrence(cover), patch: null })
    const changes = cardChanges(data, removed, parent.id)
    expect(withCardChanges(data, changes)).toEqual(removed)
    expect(removed.trash.map((entry) => entry.task.id)).toEqual([cover.id])
    expect(data.trash).toEqual([])
  })

  it('asks for notification access only when a reminder is added or changed', () => {
    const { data, parent, cover } = setup()
    const child = { ...cover, reminder: true, remindBefore: 10 }
    const base = { ...data, tasks: [parent, child] }
    const next = { ...base, tasks: [parent, { ...child, parent: undefined }] }
    expect(cardReminder(cardChanges(base, next, parent.id))).toBe(false)
    expect(cardReminder(cardChanges(data, base, parent.id))).toBe(true)
    next.tasks[1].remindBefore = 15
    expect(cardReminder(cardChanges(base, next, parent.id))).toBe(true)
  })

  it('edits a repeating child with the normal scope and never writes an empty override on its parent', () => {
    const { data, parent, cover } = setup()
    const daily = { ...cover, rule: 'FREQ=DAILY', date: day, start: 600 }
    const source = { ...data, tasks: [parent, daily] }
    const occ = occurrence(daily)
    const edit = { occ, patch: { title: 'Final cover', reminder: true } }
    expect(needsScope(source, edit)).toBe(true)
    expect(needsScope(source, { occ, patch: { done: true } })).toBe(false)
    const next = applyCardEdit(source, { ...edit, single: true })
    expect(needsScope(next, edit)).toBe(false)
    expect(next.tasks[1].title).toBe('Cover')
    expect(next.tasks[1].skip[day]).toMatchObject({ ...edit.patch, single: true })
    expect(cardReminder(cardChanges(source, next, parent.id))).toBe(true)
    expect(applyCardEdit(source, { occ, patch: {} })).toBe(source)
    expect(needsScope(source, { occ, patch: {} })).toBe(false)
  })
})
