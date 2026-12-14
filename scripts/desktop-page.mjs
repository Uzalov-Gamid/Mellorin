// This entry is bundled only into the isolated desktop test. The normal
// index.html and production build never import it.
import { getIdentifier } from '@tauri-apps/api/app'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'

async function waitFor(get, name) {
  const started = performance.now()
  while (performance.now() - started < 15000) {
    const value = await get()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('Desktop check timed out at ' + name)
}
const select = (query) => waitFor(() => document.querySelector(query), query)
const storedTask = async () => {
  const { rows } = await invoke('read_calendar')
  return rows.find((row) => row.bucket === 'tasks')?.data
}
async function run() {
  // Refuse to touch a normal profile, even if this script were copied to one.
  if ((await getIdentifier()) !== __CHECK_ID__ || !__CHECK_ID__.startsWith('dev.mellorin.check-')) {
    throw new Error('Missing isolated test profile')
  }
  const task = await storedTask()
  const title = task ? 'Reopened in Mellorin' : 'Created in Mellorin'
  const first = await select(task ? '.all-item' : '.all-cell')
  if (!first.getBoundingClientRect().width || (task && first.title !== 'Created in Mellorin'))
    throw new Error('Unexpected initial calendar')
  first.click()
  const field = await select('dialog[open] .title-input')
  if (field.value !== (task?.title ?? '')) throw new Error('Task title did not survive restart')
  // Use the input, submit button and native storage used by a regular user.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, title)
  field.dispatchEvent(new Event('input', { bubbles: true }))
  const submit = await select('dialog[open] button[type=submit].primary:not(:disabled)')
  submit.click()
  await waitFor(() => document.querySelector('.all-item')?.title === title, 'calendar update')
  await waitFor(async () => (await storedTask())?.title === title, 'SQLite commit')
  await getCurrentWindow().destroy()
}
run().catch((error) => console.error(error))
