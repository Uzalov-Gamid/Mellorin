import { invoke } from '@tauri-apps/api/core'
import type { Snapshot } from './model'
import { native } from './storage'

export const backup = (data: Snapshot) =>
  JSON.stringify({
    version: 3,
    savedAt: new Date().toISOString(),
    data: { ...data, sources: data.sources.map(({ url, ...s }) => s) },
  })

// Keep the full backup reachable even if loading an optional view failed.
export async function download(kind: 'ics' | 'json', text: string) {
  if (native) return invoke<boolean>('export_file', { kind, text })
  const url = URL.createObjectURL(
    new Blob([text], { type: kind === 'ics' ? 'text/calendar' : 'application/json' }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = 'Mellorin.' + kind
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  return true
}
