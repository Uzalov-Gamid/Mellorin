import { invoke } from '@tauri-apps/api/core'
import { type Day, type Occurrence, validDay } from './model'
import { native } from './storage'

export type Position = {
  day: Day
  rollingWeek?: boolean
  scroll: number
  left: number
  task?: string | null
  original?: Day | null
  selected?: string | null
}
declare global {
  interface Window {
    __MELLORIN_POSITION__?: Position
  }
}

function startPosition(): Position | undefined {
  try {
    const raw = window.__MELLORIN_POSITION__ || JSON.parse(decodeURIComponent(location.hash.slice(1)))
    if (
      !raw ||
      !validDay(raw.day) ||
      !Number.isFinite(raw.scroll) ||
      !Number.isFinite(raw.left) ||
      raw.scroll < 0 ||
      raw.left < 0
    )
      return
    if (raw.rollingWeek != null && typeof raw.rollingWeek !== 'boolean') return
    if (raw.task != null && typeof raw.task !== 'string') return
    if (raw.original != null && !validDay(raw.original)) return
    return raw
  } catch {
    return
  }
}
export const position = startPosition()

export const viewport = (
  day: Day,
  task?: Occurrence,
  selected?: string,
  rollingWeek = false,
): Position => {
  const grid = document.querySelector<HTMLElement>('.grid-wrap')
  return {
    day,
    ...(rollingWeek && { rollingWeek }),
    scroll: Math.max(0, grid?.scrollTop ?? 0),
    left: Math.max(0, grid?.scrollLeft ?? 0),
    task: task?.id,
    original: task?.recurring ? task.original : undefined,
    selected,
  }
}
const childWindows = new Map<string, Window>()
export async function openWorkspace(target: Position) {
  if (native) return invoke<void>('open_workspace_window', { target })
  const name = target.task ? JSON.stringify([target.task, target.original]) : crypto.randomUUID()
  const existing = childWindows.get(name)
  if (existing && !existing.closed) {
    existing.focus()
    return
  }
  const link = new URL(location.href)
  link.hash = encodeURIComponent(JSON.stringify(target))
  const child = window.open(
    link.href,
    '_blank',
    target.task ? 'popup,width=600,height=740' : 'popup,width=1300,height=850',
  )
  if (!child) throw Error('window-unavailable')
  childWindows.set(name, child)
  child.focus()
}
export async function changeFullscreen(active: boolean) {
  if (native) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    await getCurrentWindow().setFullscreen(active)
  } else if (active) {
    await document.documentElement.requestFullscreen()
  } else if (document.fullscreenElement) await document.exitFullscreen()
}
export async function dismissWindow() {
  if (!position) return
  if (native) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    await getCurrentWindow().close()
  } else window.close()
}
export async function observeRevisions(receive: (revision: number) => void) {
  if (native) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    return getCurrentWindow().listen<number>('calendar-revision', (e) => receive(e.payload))
  }
  // Development popouts share one window group. A separate tab stays isolated, as
  // a second app instance would, and must still prove its revision before writing.
  const listen = (e: MessageEvent) => {
    if (e.origin !== location.origin || !e.source) return
    if (e.source !== window.opener && ![...childWindows.values()].includes(e.source as Window)) return
    if (e.data?.kind === 'mellorin-revision' && Number.isInteger(e.data.revision))
      receive(e.data.revision)
  }
  window.addEventListener('message', listen)
  return () => window.removeEventListener('message', listen)
}
export function shareRevision(revision: number) {
  if (native) return
  const send = (other: Window | null) => {
    if (other && !other.closed)
      other.postMessage({ kind: 'mellorin-revision', revision }, location.origin)
  }
  send(window.opener)
  for (const [key, child] of childWindows)
    if (!child.closed) send(child)
    else childWindows.delete(key)
}
