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
// Verify the visible card itself. A title attribute would also bring back
// the system tooltip over the card on hover.
const showsTask = (card, title) => card && card.textContent === title && !card.hasAttribute('title')
const storedTask = async () => {
  const { rows } = await invoke('read_calendar')
  return rows.find((row) => row.bucket === 'tasks' && row.data.date)?.data
}
function input(field, value) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

async function checkEditor(field, saved) {
  const target = saved ? field.closest('.dialog-content') : field
  await waitFor(() => document.activeElement === target, 'editor focus')
  if (saved && field.selectionStart !== field.selectionEnd)
    throw new Error('Saved title selected on open')
  const notes = await select('dialog[open] .editor-description')
  const text = 'First line\nSecond line\nThird line'
  if (getComputedStyle(notes).resize !== 'none' || notes.value !== (saved ? text : ''))
    throw new Error('Unexpected description on open')
  const fits = () => (notes.value ? notes.clientHeight > 50 : notes.clientHeight < 42)
  await waitFor(fits, 'initial description height')
  input(notes, saved ? '' : text)
  await waitFor(fits, 'description height after typing')
  const priority = await select('dialog[open] .editor-priority')
  const selected = await select('dialog[open] .editor-layers :checked')
  if (priority.value !== (saved ? '3' : '0') || selected.value !== (saved ? '2' : '1'))
    throw new Error('Unexpected priority or layer on open')
  const level = saved ? '1' : '3'
  priority.click()
  const option = await select(`.choice-popup [role=option][data-value="${level}"]`)
  option.click()
  await waitFor(() => priority.value === level, 'selected priority')
  const next = await select(`.editor-layers input[value="${saved ? 3 : 2}"]`)
  next.click()
  await waitFor(() => next.checked, 'selected layer')
}

async function checkSubtasks(saved, relinking) {
  const child = 'Select cover'
  if (!saved) {
    const add = await select('dialog[open] .editor-add-child')
    add.click()
    const title = await select('.editor-subtasks input[type=text]')
    await waitFor(() => document.activeElement === title, 'inline input focus')
    input(title, child)
    const accept = await select('.editor-subtasks .check-input input + button:not(:disabled)')
    accept.click()
    await waitFor(() => title.value === '', 'next subtask line')
  }
  if (relinking) {
    if (document.querySelector('.editor-subtasks .editor-child'))
      throw new Error('Detach did not persist')
    const from = await select('dialog[open] .editor-attach')
    from.click()
    const option = await select('.choice-popup [role=option]')
    if (!option.textContent.includes(child)) throw new Error('Wrong link target')
    option.click()
  }
  const row = await select('dialog[open] .editor-subtasks .editor-child')
  if (row.getAttribute('aria-label') !== child) throw new Error('Wrong subtask on the parent card')
  const dialog = row.closest('dialog')
  const parent = dialog.querySelector('.title-input').value
  const parentNotes = dialog.querySelector('.editor-description').value
  row.click()
  await waitFor(() => dialog.querySelector('.title-input')?.value === child, 'child in same dialog')
  if (!dialog.open || document.activeElement !== dialog.querySelector('.dialog-content'))
    throw new Error('Opening child moved keyboard focus into a field')
  const description = dialog.querySelector('.editor-description')
  const content = 'Choose a cover for the printed copy'
  if (description.value !== (saved ? content : '')) throw new Error('Subtask notes lost')
  const level = dialog.querySelector('.editor-layers :checked')
  if (level.value !== (saved ? '3' : '2')) throw new Error('Unexpected subtask layer')
  if (!saved) {
    input(description, content)
    const next = dialog.querySelector('.editor-layers input[value="3"]')
    next.click()
    await waitFor(() => next.checked, 'selected subtask layer')
  } else if (!relinking) {
    dialog.querySelector('.editor-detach').click()
    await waitFor(() => !dialog.querySelector('.editor-detach .lucide-unlink'), 'staged detach')
  }
  dialog.querySelector(saved ? '.editor-back' : 'button[type=submit].primary').click()
  await waitFor(() => dialog.querySelector('.title-input')?.value === parent, 'return to parent draft')
  if (!dialog.open || dialog.querySelector('.editor-description')?.value !== parentNotes)
    throw new Error('Parent draft lost')
  if (saved && !relinking && dialog.querySelector('.editor-child'))
    throw new Error('Child did not detach')
}

// Exercise the actual embedded WebView with deterministic two-finger wheel
// samples. Return to the test task before the ordinary restart check.
async function swipeCalendar(title) {
  const grid = await select('.grid-wrap')
  const date = () => grid.querySelector('.day-cell')?.dataset.day
  const start = date()
  const step = grid.querySelectorAll('.day-cell').length
  const target = new Date(start + 'T00:00:00Z')
  target.setUTCDate(target.getUTCDate() + 3 * step)
  function flick(deltaX) {
    for (const timeStamp of [0, 95, 190]) {
      const wheel = new WheelEvent('wheel', { deltaX, bubbles: true, cancelable: true })
      Object.defineProperty(wheel, 'timeStamp', { value: timeStamp })
      grid.dispatchEvent(wheel)
      if (!wheel.defaultPrevented) throw new Error('Unconsumed calendar gesture')
    }
  }
  flick(90)
  await waitFor(() => date() === target.toISOString().slice(0, 10), 'three forward swipes')
  flick(-90)
  await waitFor(
    () => date() === start && showsTask(grid.querySelector('.all-item'), title),
    'three backward swipes',
  )
}

async function run() {
  // Refuse to touch a normal profile, even if this script were copied to one.
  if ((await getIdentifier()) !== __CHECK_ID__ || !__CHECK_ID__.startsWith('dev.mellorin.check-')) {
    throw new Error('Missing isolated test profile')
  }
  const task = await storedTask()
  const relinking = task?.title === 'Reopened in Mellorin'
  const title = relinking ? 'Linked in Mellorin' : task ? 'Reopened in Mellorin' : 'Created in Mellorin'
  const first = await select(task ? '.all-item' : '.all-cell')
  if (!first.getBoundingClientRect().width || (task && !showsTask(first, task.title)))
    throw new Error('Unexpected initial calendar')
  first.click()
  const field = await select('dialog[open] .title-input')
  if (field.value !== (task?.title ?? '')) throw new Error('Task title did not survive restart')
  if (!relinking) await checkEditor(field, !!task)
  // Use the input, submit button and native storage used by a regular user.
  input(field, title)
  await checkSubtasks(!!task, relinking)
  const submit = await select('dialog[open] button[type=submit].primary:not(:disabled)')
  submit.click()
  await waitFor(() => showsTask(document.querySelector('.all-item'), title), 'calendar update')
  await waitFor(async () => (await storedTask())?.title === title, 'SQLite commit')
  await swipeCalendar(title)
  await getCurrentWindow().destroy()
}
run().catch((error) => console.error(error))
