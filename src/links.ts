import { invoke } from '@tauri-apps/api/core'
import { validDay } from './model'
import { native } from './storage'

// Accept only the format created by taskRef. Leave IDs escaped so resolveRef
// decodes them exactly once when looking up an existing local task.
function isTaskLink(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 1568) return false
  const match = /^mellorin:\/\/task\/([A-Za-z0-9_.!~*'()%-]+)(?:\?date=(\d{4}-\d{2}-\d{2}))?$/.exec(
    value,
  )
  if (!match || (match[2] && !validDay(match[2]))) return false
  try {
    const key = decodeURIComponent(match[1])
    return (
      !['.', '..', '__proto__', 'constructor', 'prototype'].includes(key) &&
      !/\p{Cc}/u.test(key) &&
      new TextEncoder().encode(key).length <= 512
    )
  } catch {
    return false
  }
}

export async function observeTaskLinks(receive: (link: string) => void): Promise<() => void> {
  if (!native) return () => {}
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  const main = getCurrentWindow()
  if (main.label !== 'main') return () => {}

  let active = true
  let reading = false
  let again = false
  const drain = async () => {
    if (!active) return
    if (reading) {
      again = true
      return
    }
    reading = true
    try {
      do {
        again = false
        const batch = await invoke<unknown>('take_task_links')
        if (active && Array.isArray(batch)) {
          for (const link of batch) if (active && isTaskLink(link)) receive(link)
        }
      } while (active && again)
    } finally {
      reading = false
    }
  }

  // Subscribe first so a new link arriving during startup cannot be lost.
  // Events are only wake-ups. Their payload never determines what opens.
  const unlisten = await main.listen('task-links-ready', () => {
    void drain().catch(() => {})
  })
  const stop = () => {
    if (!active) return
    active = false
    unlisten()
  }
  try {
    await drain()
    return stop
  } catch (error) {
    stop()
    throw error
  }
}
