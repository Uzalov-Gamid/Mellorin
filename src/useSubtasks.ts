import { useMemo, useState } from 'react'
import { type Check, type Task, type Fields, type Occurrence, type Snapshot } from './model'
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
  const children = useMemo(
    () =>
      view.tasks
        .filter(
          (child) =>
            child.parent === task.id ||
            (child.rule && Object.values(child.skip).some((day) => day?.parent === task.id)),
        )
        .sort((a, b) => (a.rank ?? a.created) - (b.rank ?? b.created)),
    [view.tasks, task.id],
  )
  const items = useMemo(
    () => children.map((child) => representative(child)).filter((item) => item.parent === task.id),
    [children, task.id],
  )
  // Detaching one date does not remove a recurring child's other dates.
  const hasChildren = children.length > 0 || !!pending?.trim()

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
  function stage(next: Snapshot, used?: CardChanges['usedDrafts']) {
    const staged = cardChanges(data, next, task.id, changes)
    if (staged && used?.size) staged.usedDrafts = new Map([...(changes?.usedDrafts ?? []), ...used])
    setChanges(staged)
  }
  function append(title = pending, done = false) {
    if (!title?.trim()) return changes
    // A link to a recurring task belongs to the series, not one moved date.
    const parent = saved && task.rule ? { ...task, layer: fields.layer } : { ...task, ...fields }
    const child = childTasks(parent, [title])[0]
    if (!child) return changes
    if (done) Object.assign(child, completion(representative(child), 'done'))
    const last = items.at(-1)
    if (last) {
      const previous = children.find((t) => t.id === last.id)!
      const lastPosition = previous.rank ?? previous.created
      if (lastPosition >= child.created) child.rank = lastPosition + 1
    }
    const rows = new Map(changes?.rows)
    rows.set(child.id, { after: child })
    return { ...changes, rows, trash: changes?.trash ?? [] }
  }
  // Conversion lives in the same draft as a new subtask. Preserve any
  // unfinished subtask input and never truncate a long checklist title.
  function convert(item: Check) {
    if (conflict || item.title.trim().length > 500) return false
    const next = append(item.title, item.done)
    if (!next || next === changes) return false
    setChanges(next)
    return true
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
    if ((saved && task.rule) || !children.length || (!('list' in patch) && !('section' in patch))) return
    const target = { ...fields, ...patch }
    stage(transfer(workspace(), [task.id], target.list, target.section, undefined, true))
  }
  function link(id: string) {
    const source = workspace()
    // Linking in the card is not a board move. Existing columns stay put.
    const next = linkTasks(source, [id], task.id, 'keep')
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
    convert,
    toggle,
    move,
    link,
    workspace,
    stage,
  }
}
