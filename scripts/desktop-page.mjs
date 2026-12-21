// This entry is bundled only into the isolated desktop test. The normal
// index.html and production build never import it.
import { getIdentifier } from '@tauri-apps/api/app'
import { invoke } from '@tauri-apps/api/core'
import { LogicalSize } from '@tauri-apps/api/dpi'
import { emit } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'

async function waitFor(get, name) {
  const started = performance.now()
  let reported = false
  while (performance.now() - started < 15000) {
    const value = await get()
    if (value) return value
    if (!reported && performance.now() - started > 2500) {
      reported = true
      await emit('desktop-check-step', 'Waiting for ' + name)
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('Desktop check timed out at ' + name + ' (' + innerWidth + '×' + innerHeight + ')')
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

// Exercise the same offline detection path as tasks created in alpha.22.
// Never press Join on a real provider or open a network request.
async function checkRooms(saved) {
  const host = () => document.querySelector('dialog[open] .meeting-provider small')?.textContent
  if (!saved) {
    const notes = await select('dialog[open] .editor-description')
    const content = notes.value
    for (const address of [
      'https://my.mts-link.ru/j/123456789/12345678901',
      'https://telemost.yandex.ru/j/12345678901234',
      'https://edu.livedigital.space/room/FakeDemo12',
      'https://salutejazz.ru/calls/r0om42?psw=FakeExample',
    ]) {
      input(notes, content + '\n' + address)
      await waitFor(() => host() === new URL(address).hostname, 'native invitation preview')
    }
    input(notes, content)
    const add = await select('dialog[open] .editor-add-meeting')
    add.click()
    const field = await select('dialog[open] .meeting-address input')
    input(field, 'https://calls.example.org/room/design')
    const apply = await select('dialog[open] .meeting-apply:not(:disabled)')
    apply.click()
  }
  await waitFor(() => host() === 'calls.example.org', 'explicit room on the parent task')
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
  const date = () => grid.querySelector('.period-strip > .day-cell')?.dataset.day
  const start = date()
  const target = new Date(start + 'T00:00:00Z')
  async function flick(days) {
    const cells = [...grid.querySelectorAll('.period-strip > .day-cell')]
    if (cells.length !== 7) throw new Error('Expected a seven-day week')
    const crossed = days > 0 ? cells.slice(0, days) : cells.slice(days)
    const total = crossed.reduce((sum, cell) => sum + cell.getBoundingClientRect().width, 0)
    for (const fraction of [0.2, 0.5, 0.3]) {
      const wheel = new WheelEvent('wheel', {
        deltaX: Math.sign(days) * total * fraction,
        bubbles: true,
        cancelable: true,
      })
      grid.dispatchEvent(wheel)
      if (!wheel.defaultPrevented) throw new Error('Unconsumed calendar gesture')
    }
    target.setUTCDate(target.getUTCDate() + days)
    await waitFor(
      () => date() === target.toISOString().slice(0, 10),
      'move week by ' + days + ' columns',
    )
  }
  try {
    await flick(1)
    await flick(2)
    await flick(-3)
    document.querySelector('.calendar-main .today-btn').click()
    await waitFor(() => date() === start, 'Today restores the calendar week')
  } catch (error) {
    throw new Error(
      String(error) +
        ' expected ' +
        start +
        ', found ' +
        date() +
        ', mounted ' +
        grid.isConnected +
        ', visible ' +
        document.visibilityState,
    )
  }
  await waitFor(
    () =>
      Array.from(grid.querySelectorAll('.period-strip > .all-cell .all-item')).some((el) =>
        showsTask(el, title),
      ),
    'return to the scheduled task',
  )
}

async function resize(width) {
  const win = getCurrentWindow()
  // macOS may tile a new window back to a compact width after opening it.
  await win.setMaxSize(null)
  await win.setMinSize(new LogicalSize(width >= 980 ? 1024 : width >= 820 ? 820 : 360, 500))
  if (width < 980) await win.setMaxSize(new LogicalSize(width >= 820 ? 975 : 800, 1600))
  const fits = () =>
    width >= 980
      ? innerWidth >= 980
      : width >= 820
        ? innerWidth >= 820 && innerWidth < 980
        : innerWidth < 820
  // A window manager can undo a resize on the next frame. Confirm both the
  // viewport and the media query are stable before inspecting the editor.
  for (let attempt = 0; attempt < 5; attempt++) {
    await win.setSize(new LogicalSize(width, 720))
    await new Promise((resolve) => setTimeout(resolve, 220))
    if (fits() && matchMedia('(min-width: 820px)').matches === width >= 820) return
  }
  throw new Error('Unstable desktop width ' + width + ', actual ' + innerWidth)
}

// Inspect the same UI as the shipping WebView without leaving the synthetic
// week. The demo meeting is blocked by both the UI and the native command.
async function checkWorkspace() {
  const sample = await select('.welcome .text-button')
  await resize(1180)
  await emit('desktop-check-step', 'Calendar and daily brief')
  sample.click()
  await select('.app-shell[data-demo="true"][data-soft-cards="false"]')
  const calendarDays = () =>
    Array.from(document.querySelectorAll('.grid-wrap .day-cell'), (el) => el.dataset.day).join(',')
  await select('.event[data-meeting="Google Meet"] .meeting-icon')
  if (document.querySelector('.workspace [title], .event[data-preview], [role="tooltip"]'))
    throw new Error('Unexpected hover hint in the calendar')
  const days = calendarDays()
  // Only the disposable example may be used for native mail and agent tests.
  const brief = await select('.workspace-rail button[data-workspace="brief"]')
  brief.click()
  const request = await select('.brief-letter .brief-ops button:last-child')
  request.click()
  await select('.mail-reader')
  const ask = await select('.agent-chat.in-mail textarea')
  input(ask, 'Draft a reply')
  const send = await select('.agent-chat.in-mail .agent-input > button:last-child:not(:disabled)')
  send.click()
  await select('.agent-chat.in-mail .exchange')
  const calendar = await select('.workspace-rail button[data-workspace="calendar"]')
  calendar.click()
  await select('.event[data-meeting="Google Meet"] .meeting-icon')
  if (days !== calendarDays()) throw new Error('Mail changed the calendar range')
  await emit('desktop-check-step', 'Planner')
  const arrange = await select('.arrange-trigger')
  arrange.click()
  const pending = await select('.drawer .capture input')
  if (!days || calendarDays() !== days) throw new Error('Manual panel changed calendar range')
  input(pending, 'Example draft')
  const planner = await select('.planner-trigger')
  planner.click()
  await select('.planner-panel')
  arrange.click()
  await select('.drawer:not([hidden])')
  if (pending.value !== 'Example draft' || !pending.isConnected || days !== calendarDays())
    throw new Error('Switching planners lost the draft or week')
  arrange.click()
  await waitFor(() => !document.querySelector('.drawer'), 'original calendar size')
  await emit('desktop-check-step', 'Meeting editor')
  const meeting = await select('.event[data-meeting="Google Meet"] .event-body')
  meeting.click()
  const form = await select('dialog[open] .meeting-entry .meeting-join')
  form.click()
  await select('dialog[open] .meeting-message')
  const position = await waitFor(
    () => document.querySelector('dialog[open] .editor-position'),
    'dock button',
  )
  const title = await select('dialog[open] .title-input')
  const original = title.value
  position.click()
  await select('dialog[data-editor-position="panel"][open]')
  await resize(840)
  await select('dialog[data-editor-position="panel"][open]')
  await resize(760)
  await select('dialog[data-editor-position="popover"][open]')
  if (document.querySelector('dialog[open] .editor-position'))
    throw new Error('Narrow editor offered a docked position')
  await resize(1180)
  await select('dialog[data-editor-position="panel"][open]')
  if (!title.isConnected || !original || title.value !== original || !form.isConnected)
    throw new Error('Docked meeting editor lost the form')
  const undock = await waitFor(
    () => document.querySelector('dialog[open] .editor-position'),
    'undock button',
  )
  undock.click()
  await select('dialog[data-editor-position="popover"][open]')
  const close = await select('dialog[open] .dialog-head button:last-child')
  close.click()
  await waitFor(() => !document.querySelector('dialog[open]'), 'closed editor')
  await emit('desktop-check-step', 'Settings')
  await resize(1180)
  if (document.querySelector('.task-sidebar,.workspace-rail [aria-expanded]'))
    throw new Error('The calendar exposed a list sidebar')
  const settings = await select('.workspace-rail [data-action="preferences"]')
  settings.click()
  const theme = await select('#setting-theme')
  theme.click()
  const light = await select('.choice-popup [role=option][data-value="light"]')
  light.click()
  await select('html[data-theme="light"]')
  const done = await select('.pref-primary')
  done.click()
  await waitFor(() => !document.querySelector('dialog[open]'), 'closed settings')
  const exit = await select('.demo-strip button')
  exit.click()
  await select('html[data-theme="dark"] .welcome')
  if (await storedTask()) throw new Error('Example tasks reached the SQLite profile')
}

// Use the original detached task, then verify both SQLite writes before the next launch.
async function checkTrash(task) {
  const item = await select('.all-item')
  item.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))
  const remove = await select('.tools-menu .menu-delete')
  remove.click()
  await waitFor(async () => {
    if (document.querySelector('dialog[open]')) throw new Error('Unexpected delete confirmation')
    return !(await storedTask())
  }, 'direct delete')
  // On relaunch macOS can tile this window below the rail's 980px breakpoint.
  await resize(1180)
  const trash = await select('.workspace-rail .lucide-trash-2')
  trash.closest('button').click()
  const restore = await select('dialog[open] .trash-restore')
  restore.click()
  await waitFor(async () => (await storedTask())?.id === task.id, 'restored original task')
  document.querySelector('dialog[open] .dialog-head button').click()
  await waitFor(() => showsTask(document.querySelector('.all-item'), task.title), 'restored card')
}

async function run() {
  // Refuse to touch a normal profile, even if this script were copied to one.
  if ((await getIdentifier()) !== __CHECK_ID__ || !__CHECK_ID__.startsWith('dev.mellorin.check-')) {
    throw new Error('Missing isolated test profile')
  }
  await emit('desktop-check-step', 'WebView ready')
  const session = await invoke('account_status')
  if (session.phase === 'signup') {
    await invoke('read_calendar').then(
      () => {
        throw new Error('Unlocked before signup')
      },
      (error) => {
        if (error !== 'account-locked') throw error
      },
    )
    ;(await select('[data-account-create]')).click()
    input(await select('#account-email'), 'test@example.org')
    input(await select('#account-password'), 'test-profile-only')
    input(await select('#account-confirm'), 'test-profile-only')
    ;(await select('.account-form button[type=submit]')).click()
    await select('.welcome')
  } else if (session.phase !== 'active') throw new Error('Missing local session')
  const task = await storedTask()
  if (!task) await checkWorkspace()
  const relinking = task?.title === 'Reopened in Mellorin'
  const title = relinking ? 'Linked in Mellorin' : task ? 'Reopened in Mellorin' : 'Created in Mellorin'
  await emit('desktop-check-step', 'Ordinary task')
  const first = await select(task ? '.all-item' : '.all-cell')
  if (!first.getBoundingClientRect().width || (task && !showsTask(first, task.title)))
    throw new Error('Unexpected initial calendar')
  first.click()
  const field = await select('dialog[open] .title-input')
  if (field.value !== (task?.title ?? '')) throw new Error('Task title did not survive restart')
  await emit('desktop-check-step', 'Editor focus and labels')
  if (!relinking) await checkEditor(field, !!task)
  await emit('desktop-check-step', 'Room links')
  await checkRooms(!!task)
  // Use the input, submit button and native storage used by a regular user.
  input(field, title)
  await emit('desktop-check-step', 'Subtasks')
  await checkSubtasks(!!task, relinking)
  const submit = await select('dialog[open] button[type=submit].primary:not(:disabled)')
  await emit('desktop-check-step', 'Save parent')
  submit.click()
  await waitFor(() => showsTask(document.querySelector('.all-item'), title), 'calendar update')
  await waitFor(async () => (await storedTask())?.title === title, 'SQLite commit')
  if (task && !relinking) {
    await emit('desktop-check-step', 'Direct deletion and restore')
    await checkTrash(await storedTask())
  }
  await emit('desktop-check-step', 'Gesture navigation')
  await swipeCalendar(title)
  // A locked Mac suspends the display link even with background throttling
  // disabled. Only during teardown, settle finite transitions in a hidden
  // WebView. Visible windows still exercise the actual animation and paint.
  const grid = document.querySelector('.grid-wrap')
  await waitFor(() => {
    const running = grid
      .getAnimations({ subtree: true })
      .filter(
        (animation) =>
          animation.playState === 'running' &&
          animation.effect?.getComputedTiming().endTime !== Infinity,
      )
    if (document.hidden) {
      for (const animation of running) animation.finish()
    }
    return running.length === 0
  }, 'calendar animations to settle')
  if (!document.hidden) {
    await new Promise((resolve) => {
      function settled() {
        document.removeEventListener('visibilitychange', settled)
        resolve()
      }
      document.addEventListener('visibilitychange', settled)
      requestAnimationFrame(() => requestAnimationFrame(settled))
    })
  }
  await getCurrentWindow().close()
}
run().catch((error) => emit('desktop-check-failure', String(error)))
