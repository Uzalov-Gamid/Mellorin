import { id, type Snapshot, type Task } from './model'

// Only the stable built-in key is protected. Imported lists may have the same title.
export function listDestinations(data: Snapshot, from: string) {
  if (from === 'inbox') return []
  const active = data.lists.filter((list) => list.id !== from && !list.archived)
  return active.sort((a, b) => Number(b.id === 'inbox') - Number(a.id === 'inbox'))
}

function references(task: Task, list: string) {
  return task.list === list || Object.values(task.skip).some((patch) => patch?.list === list)
}

export function listContents(data: Snapshot, list: string) {
  const count = data.tasks.filter((task) => references(task, list)).length
  const sources = data.sources.some((source) => source.list === list)
  const linked =
    sources ||
    data.templates.some((task) => references(task, list)) ||
    data.blocks.some((block) => block.list === list)
  return { count, sources, linked }
}

function move<T extends { list?: string }>(item: T, from: string, to: string): T {
  return item.list === from ? { ...item, list: to } : item
}

function moveTask(task: Task, from: string, to: string, remap?: Map<string, string>) {
  let next = move(task, from, to)
  if (task.list === from && task.section && remap?.has(task.section))
    next = { ...next, section: remap.get(task.section) }
  let skip = task.skip
  for (const [day, patch] of Object.entries(task.skip)) {
    if (!patch || (patch.list ?? task.list) !== from) continue
    const section = patch.section && remap?.get(patch.section)
    if (!section && patch.list !== from) continue
    if (skip === task.skip) skip = { ...skip }
    const moved = move(patch, from, to)
    skip[day] = section ? { ...moved, section } : moved
  }
  return skip === task.skip ? next : { ...next, skip }
}

// These records can change without creating a calendar history entry.
// Redirect them both on deletion and when replaying the edit later.
type ListLinks = Pick<Snapshot, 'settings' | 'templates' | 'sessions'>
export function redirectListLinks(
  data: ListLinks,
  from: string,
  to: string,
  remap?: Map<string, string>,
): ListLinks {
  const prefs = { ...data.settings[0] }
  if (prefs.selectedList === from) prefs.selectedList = to
  if (prefs.defaultListId === from) prefs.defaultListId = to
  if (prefs.arrange?.list === from) prefs.arrange = move(prefs.arrange, from, to)
  if (prefs.hiddenSidebarLists?.includes(from))
    prefs.hiddenSidebarLists = prefs.hiddenSidebarLists.filter((l) => l !== from)
  const timer = prefs.timer
  if (timer && (timer.task?.list === from || timer.active?.task?.list === from)) {
    prefs.timer = {
      ...timer,
      task: timer.task && move(timer.task, from, to),
      active: timer.active && {
        ...timer.active,
        task: timer.active.task && move(timer.active.task, from, to),
      },
    }
  }
  return {
    templates: data.templates.map((task) => moveTask(task, from, to, remap)),
    settings: [prefs],
    sessions: data.sessions.map((session) =>
      session.task?.list === from ? { ...session, task: move(session.task, from, to) } : session,
    ),
  }
}

// Change ownership in one transaction. Normal task moves intentionally skip
// completed occurrences, which must also move when a whole list goes away.
export function removeList(data: Snapshot, from: string, to: string): Snapshot {
  const source = data.lists.find((l) => l.id === from)
  const target = listDestinations(data, from).find((l) => l.id === to)
  if (!source || !target) return data
  const used = new Set(target.sections?.map((s) => s.id))
  const remap = new Map<string, string>()
  const sections = (source.sections || []).map((s) => {
    if (!used.has(s.id)) return s
    const next = id()
    remap.set(s.id, next)
    return { ...s, id: next }
  })
  const lists = data.lists
    .filter((l) => l.id !== from)
    .map((l, order) => {
      if (l.id === to && sections.length)
        return { ...l, order, sections: [...(l.sections || []), ...sections] }
      return l.order === order ? l : { ...l, order }
    })
  const links = redirectListLinks(data, from, to, remap)
  const prefs = links.settings[0]
  if (
    source.folder &&
    !prefs.savedFolders?.includes(source.folder) &&
    !lists.some((l) => l.folder === source.folder && !l.archived)
  ) {
    if (prefs.selectedFolder === source.folder) prefs.selectedFolder = ''
    if (prefs.collapsed?.includes(source.folder))
      prefs.collapsed = prefs.collapsed.filter((folder) => folder !== source.folder)
  }
  return {
    ...data,
    ...links,
    lists,
    tasks: data.tasks.map((task) => moveTask(task, from, to, remap)),
    sources: data.sources.map((s) => move(s, from, to)),
    blocks: data.blocks.map((b) => move(b, from, to)),
  }
}
