import { useMemo, useState } from 'react'
import { type Task, type Fields, type Occurrence, type Snapshot } from './model'
import { completion, closed, representative, transfer, linkTasks } from './lists'
import { childTasks } from './editorModel'
import {
  applyCardEdit,
  cardChanges,
  cardConflict,
  withCardChanges,
  type CardChanges,
} from './editorChanges'

export type SubtaskDraft = { changes?: CardChanges; pending?: string }

export function useSubtasks(
  data: Snapshot,
  task: Task,
  fields: Fields,
  saved: boolean,
  draft?: SubtaskDraft,
) {
  const [changes, setChanges] = useState(draft?.changes)
  const [pending, setPending] = useState(draft?.pending)
  const conflict = useMemo(() => cardConflict(data, changes), [data, changes])
  const view = useMemo(() => withCardChanges(data, changes), [data, changes])
  const items = useMemo(
    () =>
      view.tasks
        .filter(
          (child) =>
            child.parent === task.id ||
            (child.rule && Object.values(child.skip).some((day) => day?.parent === task.id)),
        )
        .sort((a, b) => (a.rank ?? a.created) - (b.rank ?? b.created))
        .map((child) => representative(child))
        .filter((item) => item.parent === task.id),
    [view.tasks, task.id],
  )
  const hasChildren = items.length > 0 || !!pending?.trim()

  // Give an unsaved parent a place in the working tree for the same location,
  // cycle and recurrence rules that apply to an already stored record.
  function workspace() {
    const owner = { ...task, ...fields }
    if (!saved) return { ...view, tasks: [...view.tasks, owner] }
    if (
      task.rule ||
      (fields.list === task.list && fields.section === task.section && fields.parent === task.parent)
    )
      return view
    return { ...view, tasks: view.tasks.map((row) => (row.id === task.id ? owner : row)) }
  }
  function stage(next: Snapshot) {
    setChanges(cardChanges(data, next, task.id, changes))
  }
  function append() {
    if (!pending?.trim()) return changes
    const source = workspace()
    // A link to a recurring task belongs to the series, not one moved date.
    const parent = saved && task.rule ? { ...task, layer: fields.layer } : { ...task, ...fields }
    const child = childTasks(parent, [pending])[0]
    if (!child) return changes
    const last = items.at(-1)
    if (last) {
      const previous = source.tasks.find((t) => t.id === last.id)!
      const lastPosition = previous.rank ?? previous.created
      if (lastPosition >= child.created) child.rank = lastPosition + 1
    }
    return cardChanges(data, { ...source, tasks: [...source.tasks, child] }, task.id)
  }
  function accept() {
    if (conflict) return
    setChanges(append())
    setPending('')
  }
  function toggle(occ: Occurrence) {
    const patch = completion(occ, closed(occ) ? 'open' : 'done')
    stage(applyCardEdit(workspace(), { occ, patch }))
  }
  function move(patch: Partial<Fields>) {
    if ((saved && task.rule) || !items.length || (!('list' in patch) && !('section' in patch))) return
    const target = { ...fields, ...patch }
    stage(transfer(workspace(), [task.id], target.list, target.section, undefined, true))
  }
  function link(id: string) {
    const source = workspace()
    const next = linkTasks(source, [id], task.id)
    if (next !== source && !conflict) stage(next)
  }
  return {
    changes,
    pending,
    setPending,
    conflict,
    view,
    items,
    hasChildren,
    append,
    accept,
    toggle,
    move,
    link,
    workspace,
    stage,
  }
}
