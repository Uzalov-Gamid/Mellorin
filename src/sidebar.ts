import { CalendarHeart, CalendarRange, Timer, type LucideIcon } from 'lucide-react'
import { groupedLists } from './lists'
import type { List, Prefs } from './model'

// Both the icon rail and the text links use the same visibility setting.
export const sidebarTools = [
  {
    id: 'planner',
    title: ['Day planner', 'План дня'],
    open: ['Open day planner', 'Открыть план дня'],
    icon: CalendarRange,
  },
  {
    id: 'countdowns',
    title: ['Countdown', 'Отсчёты'],
    open: ['Open countdowns', 'Открыть отсчёты'],
    icon: CalendarHeart,
  },
  {
    id: 'focus',
    title: ['Focus', 'Фокус'],
    open: ['Open focus timer', 'Открыть таймер фокуса'],
    icon: Timer,
  },
] satisfies {
  id: 'planner' | 'countdowns' | 'focus'
  title: [string, string]
  open: [string, string]
  icon: LucideIcon
}[]

// Hide a folder if all its lists were hidden. Retain intentionally empty saved folders.
export function sidebarFolders(lists: List[], prefs: Prefs, matches?: ReadonlyMap<string, unknown>) {
  const hidden = new Set(prefs.hiddenSidebarLists)
  const groups = groupedLists(lists, matches ? [] : prefs.savedFolders)
  const result: [string, List[]][] = []
  for (const [folder, entries] of groups) {
    const visible = entries.filter((list) => !hidden.has(list.id) && (!matches || matches.has(list.id)))
    if (visible.length || !entries.length) result.push([folder, visible])
  }
  return result
}

export function updateHidden<T extends string>(hidden: T[] | undefined, id: T, show: boolean) {
  const next = new Set(hidden)
  if (show) next.delete(id)
  else next.add(id)
  return next.size ? [...next] : undefined
}
