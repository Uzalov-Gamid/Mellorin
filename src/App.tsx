import { cardsFor, changeCards } from './cardAppearance'
import { useLocalProfile } from './Profile'
import { useMail } from './useMail'
import type { MailFocus, MailThread } from './mail'
import { latestIncoming } from './mailData'
import { draftKey, sourceFor } from './mailTaskLinks'
import { Communication } from './Communication'
import { restoreTrashed } from './trashModel'
import { DateField, MonthPicker } from './DateField'
import './calendarMenus.css'
import { AppSelect, choiceOpen } from './AppSelect'
import { TIME_BLOCKS_ENABLED } from './features'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, lazy, Suspense } from 'react'
import {
  SquareDashedMousePointer,
  Calendar as CalendarIcon,
  CalendarDays,
  CalendarRange,
  Columns3,
  CircleCheck,
  PanelTop,
  CalendarPlus,
  Ellipsis,
  ListChecks,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Layers3,
  Link2,
  Minus,
  Palette,
  ListTodo,
  Mail,
  Sparkles,
  Trash2,
  Plus,
  Redo2,
  Search,
  Settings2,
  SquaresSubtract,
  Undo2,
  X,
  ZoomIn,
  ArrowRight,
} from 'lucide-react'
import {
  type Day,
  type Area,
  type Smart,
  type Edit,
  type List,
  type Block,
  type Snapshot,
  type Prefs,
  type Layer,
  type LayerView,
  type Task,
  type Occurrence,
  type Scope,
  type Mode,
  frame,
  shiftWeekColumn,
  firstOpen,
  isSingle,
  UnsupportedShift,
  newTask,
  newTaskMinutes,
  today,
  sumDays,
  monthAt,
  nextHour,
  newReminder,
  validDay,
  displayTime,
  MARKS,
  HOUR_LEVELS,
  clamp,
  id,
} from './model'
import {
  native,
  load,
  save,
  saveReviewed,
  mergeLocalChange,
  sameRecord,
  windowView,
  type Store,
} from './storage'
import { type Zone, updateZone } from './layout'
import { example } from './example'
import { restorePosition, useViewState } from './viewState'
import { recordChanges, replay, type Change } from './history'
import { Language, IconButton, useText, capital, Sheet } from './ui'
import { TimerStatus } from './deskFocus'
import './desk.css'
import './layerPicker.css'
import { applyBulk, BulkError } from './toolsBulk'
import {
  type CardChanges,
  withCardChanges,
  cardConflict,
  applyCardEdit,
  cardReminder,
  needsScope,
} from './editorChanges'
import { Sidebar } from './Panels'
import { sidebarTools } from './sidebar'
import { ArrangeTasksIcon } from './ArrangeTasksIcon'
import { RightPanelDivider } from './RightPanelDivider'
import { Preferences, type PreferenceSection } from './Preferences'
import { UiPreferences, PopupOrigin, type PopupPoint } from './ui'
import { macWindow, windowDragRegion } from './windowChrome'
import { plannerDefaults, plannerPreview, moveProposal, skipProposal } from './plannerPreview'
import { PlannerPanel } from './PlannerPanel'

import {
  position,
  viewport,
  openWorkspace,
  observeRevisions,
  shareRevision,
  dismissWindow,
  changeFullscreen,
} from './windows'
import { occurrence } from './model'
import { dueAlerts, findInCalendar } from './projections'
import { displayTitle } from './meeting'
import { usePeriodItems } from './usePeriodItems'
import { observeTaskLinks } from './links'
import { closed, completion, normaliseTree, reorder, resolveRef } from './lists'
import type { TaskActions } from './taskActions'
import {
  TaskEditor,
  ScopeEditor,
  ListEditor,
  BlockEditor,
  type EditorState,
  type DraftSlot,
} from './Editors'
import { removeList } from './listRemoval'
import { backup, download } from './backup'
import Grid from './Grid'

// Load optional workspaces on demand. Keep creation and recovery ready at startup.
// Tauri embeds these chunks locally, so opening a view never needs a network.
const Trash = lazy(() => import('./Trash').then((m) => ({ default: m.Trash })))
const Sources = lazy(() => import('./Sources'))
const ListWorkspace = lazy(() => import('./ListWorkspace'))
const Desk = lazy(() => import('./Desk').then((m) => ({ default: m.Desk })))
const Arrange = lazy(() => import('./TaskTools').then((m) => ({ default: m.Arrange })))
const SearchTasks = lazy(() => import('./TaskTools').then((m) => ({ default: m.SearchTasks })))
const TaskMenu = lazy(() => import('./TaskTools').then((m) => ({ default: m.TaskMenu })))
const BulkEditor = lazy(() => import('./TaskTools').then((m) => ({ default: m.BulkEditor })))
type Dialog =
  | 'date'
  | 'settings'
  | 'search'
  | 'sources'
  | 'trash'
  | { type: 'bulk'; items: Occurrence[]; drag?: { minutes: number; days: number } }
  | { type: 'actions'; item: Occurrence; x: number; y: number; original: Task }
  | { type: 'list'; item: List }
  | { type: 'task'; item: EditorState; slot?: DraftSlot }
  | { type: 'scope'; edit: Edit; original: Task; related?: CardChanges }
  | { type: 'block'; zone: Zone | null; initial: Block }
  | null

const viewIcons = { day: CalendarIcon, week: CalendarDays, multi: Columns3, month: CalendarRange }

function DateJump({ anchor, go, close }: { anchor: Day; go: (day: Day) => void; close: () => void }) {
  const { t } = useText()
  const [date, setDate] = useState(anchor)
  const form = useRef<HTMLFormElement>(null)
  // Remounting the month for a typed date must not move focus out of the input.
  useLayoutEffect(() => {
    form.current?.querySelector<HTMLInputElement>('#jump-day')?.focus({ preventScroll: true })
  }, [date])
  function jump(day: Day) {
    go(day)
    close()
  }
  return (
    <Sheet small title={t('Go to date', 'Перейти к дате')} close={close}>
      <form
        ref={form}
        className="calendar-jump"
        onSubmit={(e) => {
          e.preventDefault()
          const day = new FormData(e.currentTarget).get('date')
          if (validDay(day)) jump(day)
        }}
      >
        <div className="dialog-content">
          <div className="date-label">
            <label htmlFor="jump-day">{t('Date', 'Дата')}</label>
            <DateField
              id="jump-day"
              aria-label={t('Date', 'Дата')}
              name="date"
              data-focus
              required
              min="1900-01-01"
              max="2200-12-31"
              defaultValue={anchor}
              onDateChange={setDate}
            />
          </div>
          <MonthPicker key={date} value={date} choose={jump} close={close} />
        </div>
        <footer>
          <button type="button" className="plain jump-today" onClick={() => jump(today())}>
            {t('Today', 'Сегодня')}
          </button>
          <button type="button" className="plain" onClick={close}>
            {t('Cancel', 'Отмена')}
          </button>
          <button className="primary">{t('Go', 'Перейти')}</button>
        </footer>
      </form>
    </Sheet>
  )
}
export default function App({ initial }: { initial: Store }) {
  const [data, setData] = useState(() =>
    position
      ? {
          ...initial.data,
          settings: [{ ...initial.data.settings[0], area: 'calendar' as const, drawer: false }],
        }
      : initial.data,
  )
  const [refresh, setRefresh] = useState(0)
  const [demo, setDemo] = useState<Snapshot | null>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(0)
  const flushView = useRef(() => {})
  const saved = useRef(initial)
  const queue = useRef(Promise.resolve())
  const failed = useRef(false)
  const shown = useRef(demo || data)
  useLayoutEffect(() => {
    shown.current = demo || data
  }, [demo, data])
  useEffect(() => {
    if (!native) return
    // Let the last SQLite transaction finish before closing the native window.
    const handle = import('@tauri-apps/api/window').then(({ getCurrentWindow }) =>
      getCurrentWindow().onCloseRequested(async (e) => {
        flushView.current()
        let current
        do {
          current = queue.current
          await current
        } while (current !== queue.current)
        if (
          failed.current &&
          !window.confirm(
            document.documentElement.lang === 'ru'
              ? 'Изменения не сохранены. Всё равно закрыть окно?'
              : 'Changes are unsaved. Close the window anyway?',
          )
        )
          e.preventDefault()
      }),
    )
    return () => {
      void handle.then((stop) => stop())
    }
  }, [])
  useEffect(() => {
    let active = true
    const listen = observeRevisions((revision) => {
      queue.current = queue.current.then(async () => {
        if (!active || failed.current || saved.current.revision >= revision) return
        try {
          const current = await load(initial.data.settings[0].language === 'ru')
          if (!active || current.revision <= saved.current.revision) return
          saved.current = current
          if (!native) shareRevision(current.revision)
          setRefresh((n) => n + 1)
          setData((previous) => ({
            ...current.data,
            settings: [
              { ...current.data.settings[0], ...windowView(previous.settings[0], current.data.lists) },
            ],
          }))
        } catch {
          setError('failed')
          failed.current = true
        }
      })
    })
    return () => {
      active = false
      void listen.then((stop) => stop())
    }
  }, [])
  const [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    if (!native || position) return
    let active = true
    const listening = observeTaskLinks((link) => {
      void queue.current
        .then(async () => {
          if (!active) return
          const o = resolveRef(saved.current.data, link)
          if (!o) {
            setUnavailable(true)
            return
          }
          setUnavailable(false)
          await openWorkspace(viewport(o.date || today(), o, o.key))
        })
        .catch(() => {
          if (active) setUnavailable(true)
        })
    }).catch(() => () => {})
    return () => {
      active = false
      void listening.then((stop) => stop())
    }
  }, [])
  const { language: lang, reduceMotion, dimCompleted, theme } = (demo || data).settings[0]
  useLayoutEffect(() => {
    document.documentElement.lang = lang
    document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark'
    document.documentElement.dataset.reduceMotion = String(!!reduceMotion)
    document.documentElement.dataset.dimCompleted = String(dimCompleted !== false)
  }, [lang, reduceMotion, dimCompleted, theme])
  // Reviewed actions share the ordinary save queue and close barrier. Keep
  // the old calendar visible until the safety copy and the transaction finish.
  const strictWrite: ReviewedWrite = async (base, next, protect) => {
    if (shown.current !== base) throw Error('stale')
    if (demo) {
      setDemo(next)
      return
    }
    const reviewedRevision = saved.current.revision
    setPending((n) => n + 1)
    const result = queue.current
      .then(async () => {
        if (failed.current) throw Error('storage-failed')
        const prior = saved.current
        if (shown.current !== base || prior.revision !== reviewedRevision) throw Error('stale')
        try {
          const updated = await saveReviewed(prior, base, next, !!position, protect)
          saved.current = updated
          setData((active) => (active === base ? (position ? next : updated.data) : active))
          if (updated.revision !== prior.revision) shareRevision(updated.revision)
        } catch (reason) {
          if (String(reason).includes('stale')) {
            // A different process may have committed without a window event.
            const latest = await load(base.settings[0].language === 'ru')
            if (latest.revision > prior.revision) {
              saved.current = latest
              setRefresh((n) => n + 1)
              setData((active) =>
                active === base
                  ? {
                      ...latest.data,
                      settings: [
                        {
                          ...latest.data.settings[0],
                          ...windowView(base.settings[0], latest.data.lists),
                        },
                      ],
                    }
                  : active,
              )
            }
          }
          throw reason
        }
      })
      .finally(() => setPending((n) => n - 1))
    // The calling dialog owns the error. A rejected review must never poison
    // the queue or turn subsequent calendar edits into unsaved changes.
    queue.current = result.catch(() => {})
    await result
  }
  function persist(next: Snapshot) {
    if (demo) {
      setDemo(next)
      return
    }
    if (failed.current) return
    const before = data
    setData(next)
    setPending((n) => n + 1)
    queue.current = queue.current.then(async () => {
      try {
        if (!failed.current) {
          const prior = saved.current
          // The chosen date, sidebar and workspace in a popout cannot redirect its owner.
          const payload = position
            ? {
                ...next,
                settings: [{ ...next.settings[0], ...windowView(prior.data.settings[0], next.lists) }],
              }
            : next
          const updated = await save(prior, mergeLocalChange(before, payload, prior.data))
          saved.current = updated
          if (updated.refreshed) setRefresh((n) => n + 1)
          if (updated.data !== next)
            setData((active) =>
              active === next
                ? {
                    ...updated.data,
                    settings: [
                      {
                        ...updated.data.settings[0],
                        ...windowView(next.settings[0], updated.data.lists),
                      },
                    ],
                  }
                : active,
            )
          if (prior.revision !== updated.revision) shareRevision(updated.revision)
        }
      } catch (e) {
        failed.current = true
        setError(String(e).includes('stale') ? 'stale' : 'failed')
      } finally {
        setPending((n) => n - 1)
      }
    })
  }
  useEffect(() => {
    const wait = (e: BeforeUnloadEvent) => {
      if (pending || error) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', wait)
    return () => window.removeEventListener('beforeunload', wait)
  }, [pending, error])
  return (
    <Language.Provider value={lang === 'ru'}>
      <UiPreferences.Provider value={(demo || data).settings[0]}>
        {unavailable && (
          <div className="task-link-message" role="status">
            {lang === 'ru'
              ? 'Не удалось открыть задачу по этой ссылке на устройстве.'
              : 'Could not open this task on this device.'}
            <button className="plain" onClick={() => setUnavailable(false)}>
              {lang === 'ru' ? 'Закрыть' : 'Dismiss'}
            </button>
          </div>
        )}
        <Calendar
          key={demo ? 'demo' : 'saved'}
          data={demo || data}
          write={persist}
          strictWrite={strictWrite}
          flushView={flushView}
          demo={!!demo}
          exampleMode={() => {
            if (demo) return setDemo(null)
            const sample = example(today(), lang === 'ru')
            sample.settings[0].theme = theme
            const { sidebar, listSidebar, sidebarWidth, softCards, cardAppearance } = data.settings[0]
            Object.assign(sample.settings[0], {
              softCards,
              cardAppearance,
              ...(native ? { sidebar, listSidebar, sidebarWidth } : {}),
            })
            setDemo(sample)
          }}
          refresh={refresh}
          pending={pending}
          error={error}
        />
      </UiPreferences.Provider>
    </Language.Provider>
  )
}
type ReviewedWrite = (
  base: Snapshot,
  next: Snapshot,
  protect?: (current: Snapshot) => Promise<void>,
) => Promise<void>
function Calendar({
  data,
  write,
  strictWrite,
  demo,
  exampleMode,
  flushView,
  pending,
  refresh,
  error,
}: {
  data: Snapshot
  write: (s: Snapshot) => void
  strictWrite: ReviewedWrite
  flushView: React.RefObject<() => void>
  demo: boolean
  exampleMode: () => void
  pending: number
  refresh: number
  error: string
}) {
  const { t, format } = useText()
  const prefs = data.settings[0]
  const [calendarPosition, moveAnchor] = useState(() => {
    const saved = restorePosition(data)
    return {
      day: saved?.day || today(),
      rollingWeek: prefs.mode === 'week' && !!saved?.rollingWeek,
      swiped: false,
    }
  })
  const { day: anchor, rollingWeek, swiped } = calendarPosition
  // Direct date choices (including Today) reset even when the chosen date
  // happens to be the first column of a manually scrolled week.
  function setAnchor(day: Day) {
    moveAnchor((previous) =>
      day === previous.day && !previous.rollingWeek
        ? previous
        : { day, rollingWeek: false, swiped: false },
    )
  }
  const [expanded, setExpanded] = useState(false)
  const openedTask = useRef(false)
  useEffect(() => {
    if (openedTask.current || !position?.task || demo) return
    openedTask.current = true
    const task = data.tasks.find((v) => v.id === position?.task)
    if (task)
      open(
        findInCalendar(data, task.id, position.original) ||
          occurrence(task, position.original || task.date),
      )
  }, [])
  useEffect(() => {
    if (!demo) {
      setHistory([])
      setFuture([])
    }
  }, [refresh])
  useEffect(() => {
    const sync = () => setExpanded(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  const [visibleSheet, setSheet] = useState<Dialog>(null)
  // A menu describes an occurrence at the instant it was opened. Dismiss
  // stale actions before any click can target a rescheduled or removed task.
  const staleMenu =
    !!visibleSheet &&
    typeof visibleSheet === 'object' &&
    visibleSheet.type === 'actions' &&
    !sameRecord(
      visibleSheet.original,
      data.tasks.find((v) => v.id === visibleSheet.item.id),
    )
  const sheet = staleMenu ? null : visibleSheet
  const missingScopeList =
    sheet &&
    typeof sheet === 'object' &&
    sheet.type === 'scope' &&
    sheet.edit.patch?.list &&
    !data.lists.some(
      (l) => l.id === sheet.edit.patch?.list && (!l.archived || l.id === sheet.edit.occ.list),
    )
  useEffect(() => {
    if (staleMenu) {
      setSheet(null)
      notify(t('The task changed. Open its menu again.', 'Задача изменилась. Откройте её меню заново.'))
    }
  }, [staleMenu])
  const [menu, setMenu] = useState('')
  const [scopeWarning, warnScope] = useState('')
  const [draft, keepDraft] = useState<EditorState | null>(null)
  // Keep the original record alongside the unsaved fields. Reopening must
  // still run the editor's stale check if another window has changed it.
  const drafts = useRef(new Map<string, EditorState>())
  const [finder, setFinder] = useState({ query: '', reset: 0 })
  const [plannerSlot, setPlannerSlot] = useState<number>()
  const [editing, setEditing] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // Mail and the brief borrow the workspace without modifying a calendar
  // preference or introducing account information into a calendar backup.
  const [extra, setExtra] = useState<'mail' | 'brief'>()
  const [conversation, setConversation] = useState<string>()
  const area = extra ?? prefs.area ?? 'calendar'
  const mail = useMail(demo, area === 'mail')
  const profile = useLocalProfile(demo)
  const mailDrafts = useRef(new Map<string, EditorState>())
  const pendingMail = useRef(new Map<string, { threadId: string; requestId?: string; key: string }>())
  function visit(section: 'mail' | 'brief', focus?: MailFocus, chat?: string) {
    close()
    dismissPanels()
    endSelection()
    if (focus) mail.setFocus(focus)
    setConversation(section === 'mail' ? chat : undefined)
    setExtra(section)
  }
  function mailSource(id: string) {
    const pending = pendingMail.current.get(id)
    const thread = pending
      ? mail.threads.find((item) => item.id === pending.threadId)
      : sourceFor(mail.threads, id)
    if (thread)
      return {
        title: thread.subject,
        open: () => visit('mail', { threadId: thread.id, mode: 'message' }),
      }
  }
  function openAssociated(taskId: string) {
    const source = data.tasks.find((task) => task.id === taskId)
    if (source) open(occurrence(source, source.date))
    else
      notify(
        t(
          'The linked task is unavailable. Check Trash.',
          'Связанная задача недоступна. Проверьте корзину.',
        ),
      )
  }
  function fromMail(thread: MailThread, requestId?: string, title?: string) {
    const linked = requestId ? thread.requestTasks?.[requestId] : thread.taskId
    if (linked) return openAssociated(linked)
    const last = latestIncoming(thread) ?? thread.messages.at(-1)
    if (!last || thread.originalThreadId) return
    const key = draftKey(thread.id, requestId)
    const existing = mailDrafts.current.get(key)
    const task = newTask(
      defaultList.id,
      null,
      null,
      (title?.trim() || thread.subject).slice(0, 500),
      prefs.layer || 1,
    )
    task.notes = [last.fromName + ' <' + last.from + '>', last.body].join('\n\n').slice(0, 5000)
    const item = existing ?? { task }
    pendingMail.current.set(item.task.id, { threadId: thread.id, requestId, key })
    dialog({ type: 'task', item })
  }
  const [carrying, carry] = useState(false)
  const focused = useRef<string | undefined>(restorePosition(data)?.selected || undefined)
  useViewState(data, write, calendarPosition, demo, focused, flushView, native && swiped)
  useEffect(() => {
    const finish = () => carry(false)
    const track = (e: Event) => {
      if (!(e.target instanceof Element)) return
      const slot = e.target.closest<HTMLElement>('.calendar-main [data-key]')
      if (slot?.dataset.key) focused.current = slot.dataset.key
      else if (e.target.closest('.day-cell,.all-cell,.month-cell')) focused.current = undefined
    }
    window.addEventListener('dragend', finish)
    window.addEventListener('drop', finish)
    window.addEventListener('pointerdown', track, true)
    window.addEventListener('focusin', track, true)
    return () => {
      window.removeEventListener('dragend', finish)
      window.removeEventListener('drop', finish)
      window.removeEventListener('pointerdown', track, true)
      window.removeEventListener('focusin', track, true)
    }
  }, [])
  const [message, setMessage] = useState<{ text: string } | null>(null)
  const [exportMessage, setExportMessage] = useState('')
  const [windowWidth, setWindowWidth] = useState(window.innerWidth)
  const small = windowWidth < 980
  // Leave the calendar enough room for its toolbar even with the navigation rail.
  const calendarSpace = windowWidth - (small ? 0 : 64)
  const focusTaskPanel = useRef(false)
  const [sideOpen, setSideOpen] = useState(false)
  const sidebarTrigger = useRef<HTMLButtonElement | null>(null)
  const focusFirstTask = useRef(false)
  const toolbar = useRef<HTMLDivElement>(null)
  const taskPanelButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!small || area !== 'lists') setSideOpen(false)
    else if (sideOpen)
      document.querySelector<HTMLElement>('.sidebar .mobile-close')?.focus({ preventScroll: true })
  }, [area, small, sideOpen])
  const [nowCount, goNow] = useState(0)
  const [reveal, setReveal] = useState<{ date: Day; start: number | null } | null>(null)
  const [history, setHistory] = useState<Change[]>([]),
    [future, setFuture] = useState<Change[]>([])
  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(null), 8000)
    return () => window.clearTimeout(timer)
  }, [message])
  const [plannerOpen, setPlannerOpen] = useState(false)
  const [suggestions, setSuggestions] = useState(plannerDefaults)
  const [minute, setMinute] = useState(0)
  const [settingsSection, setSettingsSection] = useState<PreferenceSection>('general')
  const origin = useRef<PopupPoint | null>(null)
  useEffect(() => {
    if (!plannerOpen) return
    const handle = setInterval(() => setMinute((n) => n + 1), 60000)
    return () => clearInterval(handle)
  }, [plannerOpen])
  useEffect(() => {
    if (area !== 'calendar') setPlannerOpen(false)
  }, [area])
  const plan = useMemo(
    () => (plannerOpen && area === 'calendar' ? plannerPreview(data, anchor, suggestions) : null),
    [data, anchor, plannerOpen, area, suggestions, minute],
  )
  const mode = plan ? 'multi' : prefs.mode
  const days = useMemo(
    () => frame(anchor, mode, plannerOpen ? 4 : prefs.count, prefs, rollingWeek),
    [anchor, mode, prefs.count, prefs.weekStartsOn, prefs.showWeekends, plannerOpen, rollingWeek],
  )
  function openSettings(section: PreferenceSection) {
    setSettingsSection(section)
    dismissPanels()
    setSheet('settings')
  }
  function togglePlanner() {
    dismissPanels()
    if (!plannerOpen) {
      setSuggestions(plannerDefaults())
    }
    setPlannerOpen(!plannerOpen)
  }
  const { shown, trackItems, trackDays } = usePeriodItems(data, days, mode, area === 'calendar')
  const selectable = useMemo(
    () => shown.filter((o) => !prefs.layer || o.layer === prefs.layer),
    [shown, prefs.layer],
  )
  const picked = useMemo(() => selectable.filter((o) => selected.has(o.key)), [selectable, selected])
  useEffect(() => {
    setSelected((prev) => {
      const active = new Set(selectable.map((o) => o.key))
      return [...prev].some((key) => !active.has(key))
        ? new Set([...prev].filter((key) => active.has(key)))
        : prev
    })
  }, [selectable])
  function endSelection() {
    setEditing(false)
    setSelected(new Set())
  }
  function groupMove(minutes: number, days: number) {
    if (!picked.length) return
    if (picked.some((o) => o.recurring && !isSingle(data, o))) {
      dialog({ type: 'bulk', items: picked, drag: { minutes, days } })
      return
    }
    try {
      commit(
        applyBulk(data, picked, { kind: 'drag', minutes, days }),
        t('Tasks moved', 'Задачи перенесены'),
      )
      endSelection()
    } catch (error) {
      notify(
        error instanceof BulkError
          ? t(error.en, error.ru)
          : t('Cannot move selection', 'Не удалось перенести выбранные записи'),
      )
    }
  }
  function planner(day: Day, start: number) {
    close()
    setAnchor(day)
    setPlannerSlot(start)
    setPrefs({ area: 'planner' })
  }
  const targetList =
    area === 'lists'
      ? prefs.selectedList ||
        (prefs.selectedFolder
          ? data.lists.find((l) => l.folder === prefs.selectedFolder && !l.archived)?.id
          : undefined)
      : area === 'calendar' && prefs.drawer && prefs.arrange?.by === 'list'
        ? prefs.arrange.list
        : undefined
  const defaultList =
    data.lists.find((l) => l.id === targetList && !l.archived) ||
    data.lists.find((l) => l.id === prefs.defaultListId && !l.archived) ||
    data.lists.find((l) => !l.archived && !l.hidden) ||
    data.lists.find((l) => !l.archived) ||
    data.lists[0]
  const [first, last] = [days[0], days[days.length - 1]]
  const fmtMonth = (d: Day) => capital(format(d, { month: 'long' }))
  const title =
    mode === 'month' || first.slice(0, 7) === last.slice(0, 7)
      ? fmtMonth(anchor) + ' ' + anchor.slice(0, 4)
      : first.slice(0, 4) === last.slice(0, 4)
        ? fmtMonth(first) + ' – ' + fmtMonth(last) + ' ' + last.slice(0, 4)
        : fmtMonth(first) + ' ' + first.slice(0, 4) + ' – ' + fmtMonth(last) + ' ' + last.slice(0, 4)
  const modes: [Mode, string][] = [
    ['day', t('Day', 'День')],
    ['week', t('Week', 'Неделя')],
    ['multi', t('Multi-day', 'Несколько дней')],
    ['month', t('Month', 'Месяц')],
  ]
  function notify(s: string) {
    setMessage({ text: s })
  }
  function setPrefs(p: Partial<Prefs>) {
    if (
      rollingWeek &&
      ((p.mode && p.mode !== prefs.mode) ||
        ('weekStartsOn' in p && p.weekStartsOn !== prefs.weekStartsOn) ||
        ('showWeekends' in p && p.showWeekends !== prefs.showWeekends))
    ) {
      moveAnchor((previous) =>
        previous.rollingWeek ? { ...previous, rollingWeek: false, swiped: false } : previous,
      )
    }
    if (p.area) setExtra(undefined)
    if ('mode' in p || 'count' in p || p.drawer) setPlannerOpen(false)
    if ('defaultDuration' in p) setSuggestions((d) => ({ ...d, defaultMinutes: undefined }))
    write({ ...data, settings: [{ ...prefs, ...p }] })
  }
  function commit(next: Snapshot, info: string, source?: 'import', listDestination?: string) {
    if (error) return
    if (sheet && typeof sheet === 'object' && sheet.type === 'bulk') endSelection()
    if (sheet && typeof sheet === 'object' && sheet.type === 'task' && sheet.item.instance) {
      const loaded = sheet.item.task
      const current = data.tasks.find((t) => t.id === loaded.id)
      if (!current || !sameRecord(loaded, current)) {
        notify(
          t(
            'Another window changed this entry. Reopen it before saving.',
            'В другом окне запись изменилась. Откройте её заново перед сохранением.',
          ),
        )
        return
      }
    }
    const normal = normaliseTree(next)
    const result = source ? normal : recordChanges(data, normal)
    setHistory((h) => [...h.slice(-39), { before: data, after: result, listDestination }])
    setFuture([])
    write(result)
    if (info) notify(info)
  }
  function undo() {
    if (!history.length) return
    const prev = history.at(-1)!
    setFuture((f) => [...f, prev])
    setHistory((h) => h.slice(0, -1))
    write(replay(data, prev))
    notify(t('Change undone', 'Изменение отменено'))
  }
  function redo() {
    if (!future.length) return
    const next = future.at(-1)!
    setHistory((h) => [...h, next])
    setFuture((f) => f.slice(0, -1))
    write(replay(data, next, true))
    notify(t('Change restored', 'Изменение возвращено'))
  }
  // Focus the persistent control before its menu disappears. A dialog can
  // then restore that control even when its content is loaded lazily.
  function dismissPanels() {
    if (sideOpen && small) sidebarTrigger.current?.focus({ preventScroll: true })
    else if (menu)
      toolbar.current
        ?.querySelector<HTMLElement>('.popup-root > button[aria-expanded="true"]')
        ?.focus({ preventScroll: true })
    setMenu('')
    setSideOpen(false)
  }
  function close() {
    if (position?.task && sheet && typeof sheet === 'object' && ['task', 'scope'].includes(sheet.type)) {
      window.setTimeout(() => void dismissWindow(), 120)
    }
    setSheet(null)
    if (menu) dismissPanels()
  }
  function dialog(d: Dialog) {
    if (d === 'settings') setSettingsSection('general')
    dismissPanels()
    setSheet(d)
  }
  async function separate(o: Occurrence) {
    if (demo) {
      open(o)
      return
    }
    try {
      await openWorkspace(viewport(anchor, o, focused.current, rollingWeek))
      setMenu('')
    } catch {
      notify(t('Could not open a window', 'Не удалось открыть окно'))
    }
  }
  async function fullscreen() {
    setMenu('')
    try {
      await changeFullscreen(!expanded)
      setExpanded(!expanded)
    } catch {
      notify(t('Full screen is unavailable', 'Полноэкранный режим недоступен'))
    }
  }
  function toggle(which: string) {
    setMenu((old) => (old === which ? '' : which))
  }
  function reset() {
    setAnchor(today())
    goNow((n) => n + 1)
    setMenu('')
  }
  function select(d: Day) {
    setAnchor(d)
    if (prefs.mode !== 'day' || area !== 'calendar') setPrefs({ mode: 'day', area: 'calendar' })
    setSideOpen(false)
  }
  function choose(d: Day) {
    setAnchor(d)
    setSideOpen(false)
  }
  function step(n: number, source: 'period' | 'column' | 'swipe' = 'period') {
    moveAnchor((previous) => {
      const swiped = source === 'swipe'
      const old = previous.day
      if (mode === 'week' && source !== 'period') {
        const first = frame(old, 'week', 7, prefs, previous.rollingWeek)[0]
        return { day: shiftWeekColumn(first, n, prefs.showWeekends), rollingWeek: true, swiped }
      }
      return {
        day: mode === 'month' ? monthAt(old, n) : sumDays(old, mode === 'week' ? 7 * n : n),
        rollingWeek: mode === 'week' && previous.rollingWeek,
        swiped,
      }
    })
  }
  function scale(dir: number) {
    const index = HOUR_LEVELS.indexOf(prefs.zoom)
    setPrefs({ zoom: HOUR_LEVELS[clamp(index + dir, 0, HOUR_LEVELS.length - 1)] })
  }
  function editList(list?: List) {
    dialog({
      type: 'list',
      item: list || {
        id: id(),
        title: '',
        role: 'regular',
        mark: MARKS[data.lists.length % MARKS.length],
        folder: area === 'lists' ? prefs.selectedFolder || undefined : undefined,
      },
    })
  }
  function browse(list = '', smart: Smart = 'all', query = '', folder = '') {
    close()
    setSideOpen(false)
    const selectedTag = !list && query.startsWith('#') ? query.slice(1) : ''
    const selectedFolder = !list && query.startsWith('folder:') ? query.slice(7) : folder
    const filter = selectedTag || query.startsWith('folder:') ? '' : query
    setFinder((f) => ({ query: filter, reset: f.reset + 1 }))
    setPrefs({ area: 'lists', selectedList: list, smart, selectedFolder, selectedTag })
  }
  function navigate(where: Area, list?: string, smart?: Smart, folder?: string, tag?: string) {
    if (where === 'lists') {
      browse(list, smart, tag ? '#' + tag : '', folder)
      return
    }
    close()
    setSideOpen(false)
    setPlannerSlot(undefined)
    setExtra(undefined)
    if (where !== (prefs.area ?? 'calendar')) setPrefs({ area: where })
  }
  function arrange(list?: List) {
    close()
    setSideOpen(false)
    const opening = !!list || area !== 'calendar' || plannerOpen || !prefs.drawer
    focusTaskPanel.current = opening
    setPrefs({
      area: 'calendar',
      drawer: opening,
      ...(list ? { arrange: { ...prefs.arrange, by: 'list' as const, list: list.id } } : {}),
    })
  }
  function showTasks() {
    const opening = plannerOpen || !prefs.drawer
    focusTaskPanel.current = opening
    if (
      !opening &&
      (document.activeElement?.closest('.drawer') || document.activeElement === document.body)
    ) {
      requestAnimationFrame(() => {
        const trigger = taskPanelButton.current
        const fallback = toolbar.current?.querySelector<HTMLButtonElement>('.more-control > button')
        ;(trigger?.offsetWidth ? trigger : fallback)?.focus({ preventScroll: true })
      })
    }
    setSideOpen(false)
    setMenu('')
    setPrefs({ drawer: opening })
  }
  function compose(patch: Partial<Task> = {}) {
    const task = {
      ...newTask(defaultList.id, null, null, '', prefs.layer || 1),
      duration: patch.start == null ? 60 : newTaskMinutes(prefs),
      ...(patch.date && patch.start != null ? newReminder(prefs) : {}),
      ...patch,
    }
    dialog({ type: 'task', item: { task } })
  }
  function quickCreate(initial?: Partial<Task>) {
    if (error) return
    if (area === 'lists' && prefs.selectedFolder && !targetList) return editList()
    if (draft && data.lists.some((l) => l.id === draft.task.list && !l.archived)) {
      dialog({ type: 'task', item: draft })
      return
    }
    const d =
      area === 'lists' && !targetList
        ? prefs.smart === 'today'
          ? today()
          : prefs.smart === 'tomorrow'
            ? sumDays(today(), 1)
            : null
        : null
    compose({
      ...(area === 'lists' && prefs.selectedTag ? { tags: [prefs.selectedTag] } : {}),
      ...(initial || (d ? { date: d } : {})),
    })
  }
  function create(
    date: Day | null = anchor,
    start: number | null = nextHour(),
    minutes = newTaskMinutes(prefs),
  ) {
    const task = newTask(defaultList.id, date, start, '', prefs.layer || 1)
    task.duration = start === null ? 60 : minutes
    if (date && start !== null) Object.assign(task, newReminder(prefs))
    dialog({ type: 'task', item: { task }, slot: task })
  }
  function previewSlot(slot: DraftSlot) {
    if (!sheet || typeof sheet !== 'object' || sheet.type !== 'task' || !sheet.slot) return
    if (origin.current && slot.date && slot.date !== sheet.slot.date) {
      const column = document.querySelector(
        '.grid-wrap .day-cell[data-day="' + CSS.escape(slot.date) + '"]',
      )
      if (column) origin.current = { ...origin.current, column }
    }
    setSheet({ ...sheet, slot })
  }
  function open(o: Occurrence) {
    const task = data.tasks.find((v) => v.id === o.id)
    if (task) dialog({ type: 'task', item: drafts.current.get(o.key) ?? { task, instance: o } })
  }
  function block(zone: Zone | null = null) {
    if (!TIME_BLOCKS_ENABLED) return
    const start = Math.min(nextHour(), 1380)
    const initial: Block = zone
      ? {
          id: zone.auto ? id() : zone.id,
          title: zone.title,
          layer: zone.layer,
          date: zone.date,
          start: zone.start,
          end: zone.end,
          members: zone.auto
            ? zone.members
            : (data.blocks.find((b) => b.id === zone.id)?.members ?? null),
          list: zone.list,
          mark: zone.mark,
          color: zone.color,
          allLists: zone.allLists,
          replaces: zone.auto ? zone.id : zone.replaces,
        }
      : {
          id: id(),
          title: '',
          date: anchor,
          start,
          end: start + 60,
          list: defaultList.id,
          layer: prefs.layer || 1,
          members: null,
        }
    dialog({ type: 'block', zone, initial })
  }
  function moveBlock(zone: Zone, date: Day, start: number) {
    if (!TIME_BLOCKS_ENABLED) return
    const { auto, depth, ...stored } = zone
    const item: Block = {
      ...stored,
      id: auto ? id() : zone.id,
      start,
      end: start + zone.end - zone.start,
      date,
      members: zone.members,
      replaces: zone.auto ? zone.id : zone.replaces,
    }
    const moved = updateZone(data, zone, item, shown, true, 'drag')
    if (moved === data) {
      notify(t('This block changed. Select it again.', 'Блок изменился. Выберите его заново.'))
      return
    }
    commit(moved, t('Block moved', 'Блок перенесён'))
  }
  function showTarget(date: Day | null, list: string, layer: Layer, source: Snapshot) {
    const hidden = source.lists.some((l) => l.id === list && l.hidden)
    if (date && (date < first || date > last)) setAnchor(date)
    const settings = {
      ...prefs,
      ...(date || area !== 'calendar' ? {} : { drawer: true }),
      ...(prefs.layer && prefs.layer !== layer ? { layer } : {}),
    }
    return {
      ...source,
      lists:
        hidden && date && area === 'calendar'
          ? source.lists.map((l) => (l.id === list ? { ...l, hidden: false } : l))
          : source.lists,
      settings: [settings],
    }
  }
  function consumeDrafts(related?: CardChanges) {
    related?.usedDrafts?.forEach((value, key) => {
      if (drafts.current.get(key) === value) drafts.current.delete(key)
    })
  }
  function add(task: Task, related?: CardChanges) {
    if (error || cardConflict(data, related)) return
    const originThread = pendingMail.current.get(task.id)
    if (originThread) {
      mail.linkTask(originThread.threadId, task.id, originThread.requestId)
      pendingMail.current.delete(task.id)
      mailDrafts.current.delete(originThread.key)
    }
    const source = withCardChanges({ ...data, tasks: [...data.tasks, task] }, related)
    const v = extra ? source : showTarget(task.date, task.list, task.layer, source)
    if (draft?.task.id === task.id) keepDraft(null)
    if (sheet && typeof sheet === 'object' && sheet.type === 'task' && sheet.item.sourceDraft)
      drafts.current.delete(sheet.item.sourceDraft)
    if (task.date) setReveal({ date: task.date, start: task.start })
    else if (area === 'calendar' && isEmpty && prefs.onscreen && !demo) focusFirstTask.current = true
    commit(
      v,
      task.date
        ? t('Added to calendar', 'Добавлено в календарь')
        : t('Added to Tasks', 'Добавлено в задачи'),
    )
    consumeDrafts(related)
    if (task.reminder || cardReminder(related)) void permission()
    close()
  }
  function apply(edit: Edit, scope: Scope = 'one', related?: CardChanges) {
    if (error || cardConflict(data, related)) return
    const { occ, patch } = edit
    let result: Snapshot
    try {
      result = applyCardEdit(withCardChanges(data, related), edit, scope)
    } catch (e) {
      if (e instanceof BulkError) {
        warnScope(t(e.en, e.ru))
        return
      }
      if (!(e instanceof UnsupportedShift)) throw e
      warnScope(
        t(
          'This rule cannot include that date. Move this occurrence only or change the repeat pattern.',
          'Правило не включает эту дату. Перенесите один повтор или измените правило серии.',
        ),
      )
      return
    }
    if (
      patch &&
      !('done' in patch && patch.completedUndated !== undefined) &&
      ('date' in patch || 'list' in patch || 'layer' in patch)
    ) {
      result = showTarget(
        patch.date !== undefined ? patch.date : occ.date,
        patch.list || occ.list,
        patch.layer ?? occ.layer,
        result,
      )
    }
    if (patch && ('date' in patch || 'start' in patch)) {
      const date = patch.date === undefined ? occ.date : patch.date
      if (date) setReveal({ date, start: patch.start === undefined ? occ.start : patch.start })
    }
    const confirmation =
      patch === null
        ? t('Moved to Trash', 'Перемещено в корзину')
        : patch.done !== undefined
          ? patch.done
            ? t('Task completed', 'Задача выполнена')
            : t('Task reopened', 'Задача открыта')
          : t('Changes saved', 'Изменения сохранены')
    if (sheet && typeof sheet === 'object' && (sheet.type === 'task' || sheet.type === 'scope'))
      drafts.current.delete(occ.key)
    commit(result, confirmation)
    consumeDrafts(related)
    if (patch?.reminder || cardReminder(related)) void permission()
    close()
  }
  function edit(e: Edit, related?: CardChanges) {
    warnScope('')
    if (needsScope(data, e)) {
      const original = data.tasks.find((t) => t.id === e.occ.id)
      if (original) dialog({ type: 'scope', edit: e, original, related })
    } else apply(e, 'one', related)
  }
  function complete(occ: Occurrence) {
    edit({ occ, patch: completion(occ, closed(occ) ? 'open' : 'done') })
  }
  async function permission() {
    if (!native || demo || prefs.remindersEnabled === false) return
    const { isPermissionGranted, requestPermission } = await import('@tauri-apps/plugin-notification')
    try {
      if (!(await isPermissionGranted()) && (await requestPermission()) !== 'granted')
        notify(t('Notifications are off in system settings', 'Уведомления отключены в системе'))
    } catch {
      notify(t('Allow notifications in settings', 'Разрешите уведомления в настройках'))
    }
  }
  const notified = useRef(new Set<string>())
  useEffect(() => {
    const reminds = (t: Task) =>
      t.reminder || (!!t.rule && Object.values(t.skip).some((p) => p?.reminder))
    if (!native || demo || position || prefs.remindersEnabled === false || !data.tasks.some(reminds))
      return
    const check = async () => {
      const rows = dueAlerts(data)
      if (!rows.length) return
      const { isPermissionGranted, sendNotification } = await import('@tauri-apps/plugin-notification')
      if (!(await isPermissionGranted())) return
      for (const row of rows) {
        const key = row.key + '/' + row.date + '/' + row.start
        if (!notified.current.has(key)) {
          notified.current.add(key)
          sendNotification({
            title: displayTitle(row),
            body:
              'Mellorin · ' +
              (row.date !== today() ? row.date + ' · ' : '') +
              displayTime(row.start ?? 0, prefs.hourFormat),
          })
        }
      }
    }
    void check().catch(() => {})
    const n = setInterval(() => void check().catch(() => {}), 15000)
    return () => clearInterval(n)
  }, [data.tasks, data.lists, demo, prefs.remindersEnabled, prefs.hourFormat])
  useEffect(() => {
    const resize = () => setWindowWidth(window.innerWidth)
    const clicked = (e: PointerEvent) => {
      if (!(e.target as Element).closest('.popup-root,.choice-popup')) setMenu('')
    }
    window.addEventListener('resize', resize)
    document.addEventListener('pointerdown', clicked)
    return () => {
      window.removeEventListener('resize', resize)
      document.removeEventListener('pointerdown', clicked)
    }
  }, [])
  function chooseLayer(layer: LayerView) {
    if (prefs.layer !== layer) setPrefs({ layer })
    if (menu === 'layers') close()
  }
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (
        error ||
        sheet ||
        e.defaultPrevented ||
        e.isComposing ||
        e.altKey ||
        document.querySelector('dialog[open]') ||
        choiceOpen()
      )
        return
      // A narrow sidebar covers the workspace. Return to its visible toggle
      // when tabbing past either end instead of focusing a covered control.
      if (
        e.key === 'Tab' &&
        sideOpen &&
        small &&
        e.target instanceof Element &&
        e.target.matches(
          e.shiftKey ? '.sidebar .mobile-close' : '.sidebar .side-footer > button:last-child',
        )
      ) {
        e.preventDefault()
        dismissPanels()
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.code === 'Comma') {
        e.preventDefault()
        dialog('settings')
        return
      }
      const input =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>('input,textarea,.app-select,.choice-popup,[contenteditable]')
          : null
      if (input && !(e.key === 'Escape' && input.matches('.app-select'))) {
        if (e.key === 'Escape') {
          e.preventDefault()
          input.blur()
        }
        return
      }
      if (area === 'lists' && !e.shiftKey && (e.metaKey || e.ctrlKey) && e.code === 'KeyB') {
        e.preventDefault()
        if (!e.repeat) toggleListSidebar()
        return
      }
      if (extra && !sideOpen && !menu) {
        if (e.key === 'Escape') {
          if (extra === 'mail' && !conversation && mail.focus.mode && mail.focus.mode !== 'inbox') return
          if (conversation) setConversation(undefined)
          else setExtra(undefined)
          e.preventDefault()
        }
        return
      }
      if (
        e.key === 'Escape' &&
        area === 'calendar' &&
        !menu &&
        !sideOpen &&
        (selected.size || editing)
      ) {
        endSelection()
        return
      }
      if (e.key === 'Escape') {
        if (e.repeat) return
        dismissPanels()
        if (!menu && !sideOpen && plannerOpen) setPlannerOpen(false)
        else if (!menu && !sideOpen && area === 'calendar' && prefs.drawer) showTasks()
        else if (!menu && !sideOpen && area !== 'calendar') navigate('calendar')
        else if (!menu && !sideOpen && expanded) void fullscreen()
        return
      }
      if (e.metaKey || e.ctrlKey) {
        if (area === 'calendar' && mode !== 'month' && ['+', '=', '-', '0'].includes(e.key)) {
          e.preventDefault()
          if (e.key === '0') setPrefs({ zoom: 64 })
          else scale(e.key === '-' ? -1 : 1)
          return
        }
        if (area === 'calendar' && e.code === 'KeyA') {
          e.preventDefault()
          setSelected(new Set(selectable.map((o) => o.key)))
          setEditing(true)
          return
        }
        if (e.code === 'KeyZ') {
          e.preventDefault()
          e.shiftKey ? redo() : undo()
        }
        if (e.code === 'KeyF' && !e.shiftKey) {
          e.preventDefault()
          dialog('search')
        }
        return
      }
      if (e.shiftKey) {
        // Shift changes the character (e.g. № on a Russian keyboard), not the digit key.
        if (
          area === 'calendar' &&
          (!menu || menu === 'layers') &&
          !(small && sideOpen) &&
          /^Digit[0-3]$/.test(e.code)
        ) {
          e.preventDefault()
          if (!e.repeat) chooseLayer(Number(e.code.slice(-1)) as LayerView)
        }
        return
      }
      if (area !== 'calendar' && !['KeyF', 'KeyN'].includes(e.code)) return
      switch (e.code) {
        case 'KeyN':
          quickCreate()
          break
        case 'KeyG':
          dialog('date')
          break
        case 'KeyT':
          reset()
          break
        case 'KeyF':
          dialog('search')
          break
        case 'ArrowLeft':
        case 'ArrowRight':
          if (mode === 'week') step(e.key === 'ArrowRight' ? 1 : -1, 'column')
          else setAnchor(sumDays(anchor, e.key === 'ArrowRight' ? 1 : -1))
          break
        case 'Digit1':
        case 'Digit2':
        case 'Digit3':
        case 'Digit4':
          setPrefs({ mode: modes[Number(e.code.slice(-1)) - 1][0] })
          break
        default:
          return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  const arranging = area === 'calendar' && !!prefs.drawer && !plan
  // Only Lists owns the sidebar. Older profiles also store a calendar sidebar
  // preference, which is deliberately ignored outside of the Lists fallback.
  const showSide = area === 'lists' && (small ? sideOpen : (prefs.listSidebar ?? prefs.sidebar))
  function toggleListSidebar() {
    if (area !== 'lists') return
    if (small && sideOpen) return dismissPanels()
    if (small) setSideOpen(true)
    else {
      if (showSide && document.activeElement?.closest('.task-sidebar')) {
        sidebarTrigger.current?.focus({ preventScroll: true })
      }
      setPrefs({ listSidebar: !showSide })
    }
  }
  const taskActions: TaskActions = {
    open,
    complete,
    compose,
    quickCreate,
    arrange,
    editList,
    browse,
    commit,
    update: write,
    undo,
    redo,
    toggleSide: toggleListSidebar,
    find: () => dialog('search'),
    selectDate: select,
    notifyPermission: () => void permission(),
    bulk: (items) => dialog({ type: 'bulk', items }),
    menu: (item, x, y) => {
      const original = data.tasks.find((v) => v.id === item.id)
      if (original) dialog({ type: 'actions', item, x, y, original })
    },
    inspect: (o) => void separate(o),
    capture: (task) => {
      commit({ ...data, tasks: [...data.tasks, task] }, t('Added to list', 'Добавлено в список'))
      close()
    },
    jump: (o) => {
      if (!o.date) {
        browse(o.list)
        return
      }
      setAnchor(o.date)
      setReveal({ date: o.date, start: o.start })
      const v = showTarget(o.date, o.list, o.layer, data)
      write({
        ...v,
        lists: v.lists.map((l) => (l.hidden && l.id === o.list ? { ...l, hidden: false } : l)),
        settings: [{ ...v.settings[0], area: 'calendar', mode: 'day', drawer: false }],
      })
      close()
      setSideOpen(false)
    },
  }
  const common = { data, close }
  const running =
    !position && prefs.timer?.active ? (
      <TimerStatus data={data} actions={taskActions} show={() => navigate('focus')} />
    ) : null
  const isEmpty = !data.tasks.length && (!TIME_BLOCKS_ENABLED || !data.blocks.length)
  const focusMode = prefs.layer !== 0
  const currentCards = prefs.mode === 'month' ? 'month' : 'calendar'
  const softCards = cardsFor(prefs, currentCards).fill === 'muted'
  return (
    <div
      className={'app-shell' + (macWindow ? ' mac-window' : '') + (plan ? ' planning' : '')}
      data-demo={demo}
      data-soft-cards={softCards}
      onPointerDownCapture={(e) => {
        const target = e.target as Element
        if (!target.closest('dialog'))
          origin.current = target.closest('.grid-wrap,.month,.sidebar,.drawer,.list-workspace')
            ? {
                x: e.clientX,
                y: e.clientY,
                column: target.matches('.day-cell,.all-cell') ? target : undefined,
              }
            : null
      }}
      onKeyDownCapture={(e) => {
        if (!sheet && e.key !== 'Tab') origin.current = null
      }}
    >
      {demo && (
        <div className="demo-strip">
          {t('Example week · changes here are temporary', 'Пример недели · изменения здесь временные')}
          <button onClick={exampleMode}>
            {t('Exit example', 'Выйти из примера')} <ArrowRight size={14} />
          </button>
        </div>
      )}
      {error && (
        <div className="error-strip" role="alert">
          {error === 'stale'
            ? t('A newer copy is available.', 'Есть более новая версия данных.')
            : t('Saving failed.', 'Сохранить не удалось.')}{' '}
          {t('Export your changes before reloading.', 'Сохраните копию перед перезагрузкой.')}
          <button
            onClick={async () => {
              setExportMessage('')
              try {
                if (await download('json', backup(data)))
                  setExportMessage(t('Backup saved.', 'Копия сохранена.'))
              } catch {
                setExportMessage(
                  t(
                    'Could not export. Choose a different location.',
                    'Не удалось сохранить копию. Выберите другую папку.',
                  ),
                )
              }
            }}
          >
            {t('Export', 'Экспорт')}
          </button>
          {exportMessage && <span role="status">{exportMessage}</span>}
          <button onClick={() => location.reload()}>{t('Reload', 'Обновить')}</button>
        </div>
      )}
      <div className="workspace" inert={!!error}>
        {macWindow && small && !demo && (
          <div className="mac-drag-cap" data-tauri-drag-region={windowDragRegion} />
        )}
        {small && showSide && (
          <button className="scrim" aria-label={t('Dismiss', 'Скрыть')} onClick={dismissPanels} />
        )}
        {(!small || showSide) && (
          <Sidebar
            section={extra}
            visit={visit}
            railOnly={!showSide}
            actions={taskActions}
            data={data}
            days={days}
            anchor={anchor}
            choose={(date) => {
              choose(date)
              navigate('calendar')
            }}
            editList={editList}
            showList={(item) =>
              write({
                ...data,
                lists: data.lists.map((l) => (l.id === item.id ? { ...l, hidden: !l.hidden } : l)),
              })
            }
            close={dismissPanels}
            settings={() => dialog('settings')}
            openTrash={() => dialog('trash')}
            connections={() => dialog('sources')}
            navigate={navigate}
            change={setPrefs}
            running={running}
            onTaskDrag={() => {
              if (area === 'lists') {
                carry(true)
                navigate('calendar')
              }
            }}
            moveList={(id, before) => {
              const moving = data.lists.find((l) => l.id === id),
                target = data.lists.find((l) => l.id === before)
              if (!moving || !target || id === before) return
              const lists = reorder(data.lists, { ...moving, folder: target.folder }, before).map(
                (l, order) => ({ ...l, order }),
              )
              commit({ ...data, lists }, t('Lists reordered', 'Порядок списков изменён'))
            }}
          />
        )}
        {!showSide && running && <div hidden>{running}</div>}
        <Suspense
          fallback={
            <div className="sr" role="status">
              {t('Opening', 'Открытие')}
            </div>
          }
        >
          {extra && (
            <Communication
              section={extra}
              mail={mail}
              data={data}
              visit={visit}
              createTask={fromMail}
              canSave={!error && !pending}
              saveRequest={async (base, next) => {
                if (error || pending || demo || base !== data) throw Error('stale')
                const result = recordChanges(base, next)
                await strictWrite(base, result)
                setHistory((h) => [...h.slice(-39), { before: base, after: result }])
                setFuture([])
              }}
              showDay={(date, layer) => {
                setAnchor(date)
                setExtra(undefined)
                setPrefs({ area: 'calendar', ...(prefs.layer ? { layer } : {}) })
              }}
              openTask={openAssociated}
              open={open}
              chatId={conversation}
              setChat={setConversation}
              manageAgents={() => openSettings('agents')}
              narrow={small}
              backToCalendar={() => navigate('calendar')}
              editorOpen={!!sheet && typeof sheet === 'object' && sheet.type === 'task'}
            />
          )}
          {area !== 'calendar' && area !== 'lists' && area !== 'mail' && area !== 'brief' && (
            <Desk
              data={data}
              area={area}
              actions={taskActions}
              anchor={anchor}
              slot={plannerSlot}
              expanded={expanded}
              fullscreen={() => void fullscreen()}
              canUndo={history.length > 0}
              canRedo={future.length > 0}
              close={() => navigate('calendar')}
            />
          )}
          {(area === 'lists' || carrying) && (
            <div className={carrying ? 'carrying-list' : 'active-lists'}>
              <ListWorkspace
                data={data}
                actions={taskActions}
                sidebarOpen={showSide}
                sidebarTrigger={sidebarTrigger}
                initialQuery={finder.query}
                reset={finder.reset}
              />
            </div>
          )}
        </Suspense>
        <main className="calendar-main" hidden={area !== 'calendar'}>
          {/* Explicit tab stops keep the toolbar and its menus reachable in WebKit. */}
          <div className="toolbar" data-tauri-drag-region={windowDragRegion} ref={toolbar}>
            <h1 title={title}>
              <button
                className="jump-date"
                tabIndex={0}
                aria-haspopup="dialog"
                aria-keyshortcuts="G"
                title={t('Go to date', 'Перейти к дате') + ' (G)'}
                aria-label={t('Go to date', 'Перейти к дате')}
                onClick={() => dialog('date')}
              >
                <span>
                  {title.slice(0, -4)}
                  <em>{title.slice(-4)}</em>
                </span>
              </button>
            </h1>
            <span className="spacer" />
            <div className="date-nav">
              <IconButton tabIndex={0} label={t('Previous period', 'Назад')} onClick={() => step(-1)}>
                <ChevronLeft />
              </IconButton>
              <IconButton tabIndex={0} label={t('Next period', 'Вперёд')} onClick={() => step(1)}>
                <ChevronRight />
              </IconButton>
              <IconButton
                tabIndex={0}
                onClick={reset}
                className="today-btn"
                aria-keyshortcuts="T"
                label={t('Today', 'Сегодня')}
              >
                <i aria-hidden />
                {t('Today', 'Сегодня')}
              </IconButton>
            </div>
            {(history.length > 0 || future.length > 0) && (
              <div className="extras">
                <IconButton
                  tabIndex={0}
                  label={t('Undo', 'Отменить действие')}
                  disabled={!history.length}
                  onClick={undo}
                >
                  <Undo2 />
                </IconButton>
                <IconButton
                  tabIndex={0}
                  label={t('Redo', 'Повторить действие')}
                  disabled={!future.length}
                  onClick={redo}
                >
                  <Redo2 />
                </IconButton>
              </div>
            )}
            <IconButton
              tabIndex={0}
              className="selection-toggle"
              label={t('Select tasks', 'Выделение задач')}
              aria-pressed={editing || !!picked.length}
              onClick={() => {
                dismissPanels()
                if (editing || picked.length) endSelection()
                else setEditing(true)
              }}
            >
              <SquareDashedMousePointer />
            </IconButton>
            <div className="popup-root view-control">
              <button
                tabIndex={0}
                className="view-button"
                aria-expanded={menu === 'views'}
                onClick={() => toggle('views')}
              >
                {plan ? t('4 days', '4 дня') : modes.find(([k]) => k === mode)![1]}
                <ChevronDown />
              </button>
              {menu === 'views' && (
                <div
                  className="pop calendar-menu"
                  role="group"
                  aria-label={t('Calendar view', 'Вид календаря')}
                >
                  {modes.map(([k, label], i) => {
                    const View = viewIcons[k]
                    return (
                      <button
                        tabIndex={0}
                        key={k}
                        aria-pressed={k === mode}
                        aria-keyshortcuts={String(i + 1)}
                        className={k === mode ? 'picked' : ''}
                        onClick={() => {
                          setPrefs({ mode: k })
                          if (k !== 'multi') close()
                        }}
                      >
                        <View aria-hidden />
                        <span className="ellipsis">{label}</span>
                        <kbd aria-hidden>{i + 1}</kbd>
                        {k === mode && <Check className="calendar-check" aria-hidden />}
                      </button>
                    )
                  })}
                  {mode === 'multi' && (
                    <div className="step-count">
                      <IconButton
                        tabIndex={0}
                        label={t('Fewer days', 'Меньше дней')}
                        disabled={prefs.count === 1}
                        onClick={() => setPrefs({ count: prefs.count - 1 })}
                      >
                        <Minus />
                      </IconButton>
                      {prefs.count} {t('days', 'дн.')}
                      <IconButton
                        tabIndex={0}
                        label={t('More days', 'Больше дней')}
                        disabled={prefs.count === 14}
                        onClick={() => setPrefs({ count: prefs.count + 1 })}
                      >
                        <Plus />
                      </IconButton>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="popup-root layer-picker">
              <IconButton
                tabIndex={0}
                label={t('Calendar layers', 'Слои календаря')}
                className={focusMode ? 'accent' : ''}
                aria-expanded={menu === 'layers'}
                onClick={() => toggle('layers')}
              >
                <Layers3 />
                {focusMode && <small>{prefs.layer}</small>}
              </IconButton>
              {menu === 'layers' && (
                <div
                  className="pop calendar-menu"
                  role="group"
                  aria-label={t('Focus layer', 'Активный слой')}
                >
                  {[t('All layers', 'Все слои'), ...prefs.names].map((n, i) => (
                    <button
                      tabIndex={0}
                      key={i}
                      className={prefs.layer === i ? 'picked' : ''}
                      title={n}
                      aria-pressed={prefs.layer === i}
                      aria-keyshortcuts={`Shift+${i}`}
                      onClick={() => chooseLayer(i as LayerView)}
                    >
                      <Layers3 aria-hidden />
                      <span className="ellipsis">{n}</span>
                      <kbd aria-hidden="true">Shift+{i}</kbd>
                      {prefs.layer === i && <Check className="calendar-check" aria-hidden />}
                    </button>
                  ))}
                  <p>
                    {t(
                      'Other layers stay visible in the background.',
                      'Другие слои остаются видны на фоне.',
                    )}
                  </p>
                </div>
              )}
            </div>
            <div className="popup-root more-control">
              <IconButton
                tabIndex={0}
                label={t('More options', 'Ещё')}
                onClick={() => toggle('more')}
                aria-expanded={menu === 'more'}
              >
                <Ellipsis />
              </IconButton>
              {menu === 'more' && (
                <div className="pop options calendar-menu">
                  {small && (
                    <>
                      <button tabIndex={0} onClick={() => navigate('lists')}>
                        <ListTodo />
                        {prefs.hiddenSidebarItems?.includes('all')
                          ? t('Open lists', 'Открыть списки')
                          : t('Open all tasks', 'Открыть все задачи')}
                      </button>
                      <button tabIndex={0} onClick={() => visit('mail')}>
                        <Mail />
                        {t('Open mail', 'Открыть почту')}
                      </button>
                      <button tabIndex={0} onClick={() => visit('brief')}>
                        <Sparkles />
                        {t('Open daily brief', 'Открыть обзор дня')}
                      </button>
                      {sidebarTools
                        .filter(({ id }) => !prefs.hiddenSidebarItems?.includes(id))
                        .map(({ id, open, icon: Icon }) => (
                          <button key={id} tabIndex={0} onClick={() => navigate(id)}>
                            <Icon />
                            {t(...open)}
                          </button>
                        ))}
                      <hr />
                    </>
                  )}
                  <button
                    tabIndex={0}
                    aria-pressed={editing}
                    onClick={() => {
                      if (editing) endSelection()
                      else setEditing(true)
                      close()
                    }}
                  >
                    <SquareDashedMousePointer aria-hidden />
                    {editing
                      ? t('Finish selection', 'Закончить выделение')
                      : t('Select multiple', 'Выбрать несколько')}
                  </button>
                  <hr />
                  <button
                    tabIndex={0}
                    aria-pressed={!prefs.compactAllDay}
                    onClick={() => setPrefs({ compactAllDay: !prefs.compactAllDay })}
                  >
                    <PanelTop aria-hidden />
                    {t('All-day row', 'Строка «Весь день»')}
                    {!prefs.compactAllDay && <Check className="calendar-check" aria-hidden />}
                  </button>
                  <button
                    tabIndex={0}
                    aria-pressed={prefs.showDone}
                    onClick={() => setPrefs({ showDone: !prefs.showDone })}
                  >
                    <CircleCheck aria-hidden />
                    {t('Completed tasks', 'Выполненные задачи')}
                    {prefs.showDone && <Check className="calendar-check" aria-hidden />}
                  </button>
                  <button
                    tabIndex={0}
                    aria-pressed={softCards}
                    onClick={() =>
                      setPrefs({
                        softCards: !softCards,
                        ...changeCards(prefs, currentCards, { fill: softCards ? 'solid' : 'muted' }),
                      })
                    }
                  >
                    <Palette aria-hidden />
                    {t('Subtle card colors', 'Приглушить цвета карточек')}
                    {softCards && <Check className="calendar-check" aria-hidden />}
                  </button>
                  <hr />
                  <button tabIndex={0} onClick={() => openSettings('calendar')}>
                    <Settings2 aria-hidden />
                    {t('Calendar settings', 'Настройки календаря')}
                  </button>
                  <hr />
                  <label className="gap-control">
                    {t('Free time', 'Свободно')}
                    <AppSelect
                      aria-label={t('Show free time', 'Свободное время')}
                      value={prefs.minGap ?? 0}
                      onValueChange={(next) => {
                        setPrefs({ minGap: +next })
                        close()
                      }}
                    >
                      {[...new Set([0, 15, 30, 45, 60, 90, 120, prefs.minGap ?? 0])].map((minutes) => (
                        <option key={minutes} value={minutes}>
                          {minutes ? minutes + t(' min or more', ' мин и более') : t('Off', 'Скрыть')}
                        </option>
                      ))}
                    </AppSelect>
                  </label>
                  <button
                    tabIndex={0}
                    aria-pressed={!!prefs.showCountdowns}
                    onClick={() => {
                      setPrefs({ showCountdowns: !prefs.showCountdowns })
                      close()
                    }}
                  >
                    <CalendarPlus />
                    {t('Show countdowns in calendar', 'Отсчёты в календаре')}
                    {prefs.showCountdowns && <Check className="calendar-check" aria-hidden />}
                  </button>
                  <button tabIndex={0} aria-pressed={!plan && !!prefs.drawer} onClick={() => arrange()}>
                    <ArrangeTasksIcon />
                    {t('Arrange tasks', 'Разобрать задачи')}
                    {!plan && prefs.drawer && <Check className="calendar-check" aria-hidden />}
                  </button>
                  {TIME_BLOCKS_ENABLED && (
                    <button tabIndex={0} onClick={() => block()}>
                      <SquaresSubtract />
                      {t('New time block', 'Новый блок')}
                    </button>
                  )}
                  <button
                    aria-keyshortcuts="F Meta+F Control+F"
                    tabIndex={0}
                    onClick={() => dialog('search')}
                  >
                    <Search />
                    {t('Search', 'Поиск')}
                    <kbd aria-hidden="true">F</kbd>
                  </button>
                  <div className="step-count">
                    <ZoomIn />
                    {t('Zoom', 'Масштаб')}
                    <span className="spacer" />
                    <IconButton
                      tabIndex={0}
                      label={t('Zoom out', 'Уменьшить')}
                      disabled={prefs.zoom <= 36}
                      onClick={() => scale(-1)}
                    >
                      <Minus />
                    </IconButton>
                    <span>{Math.round((prefs.zoom / 64) * 100)}%</span>
                    <IconButton
                      tabIndex={0}
                      label={t('Zoom in', 'Увеличить')}
                      disabled={prefs.zoom >= 152}
                      onClick={() => scale(1)}
                    >
                      <Plus />
                    </IconButton>
                  </div>
                  {(history.length > 0 || future.length > 0) && (
                    <div className="mobile-options compact-history">
                      <button
                        tabIndex={0}
                        disabled={!history.length}
                        onClick={() => {
                          undo()
                          close()
                        }}
                      >
                        <Undo2 />
                        {t('Undo', 'Отменить действие')}
                      </button>
                      <button
                        tabIndex={0}
                        disabled={!future.length}
                        onClick={() => {
                          redo()
                          close()
                        }}
                      >
                        <Redo2 />
                        {t('Redo', 'Повторить действие')}
                      </button>
                    </div>
                  )}
                  <div className="mobile-options compact-layers">
                    <button tabIndex={0} onClick={() => toggle('layers')}>
                      <Layers3 />
                      {t('Layers', 'Слои')}
                    </button>
                  </div>
                  <hr />
                  <button tabIndex={0} onClick={() => dialog('sources')}>
                    <Link2 />
                    {t('Sources and backups', 'Источники и копии')}
                  </button>
                  {small && (
                    <>
                      <button tabIndex={0} onClick={() => dialog('trash')}>
                        <Trash2 />
                        {t('Trash', 'Корзина')}
                      </button>
                      <button tabIndex={0} onClick={() => dialog('settings')}>
                        <Settings2 />
                        {t('Settings', 'Настройки')}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
            <button
              ref={taskPanelButton}
              type="button"
              className="arrange-trigger"
              title={t('Arrange tasks on the calendar', 'Разобрать задачи в календаре')}
              aria-label={t('Task panel', 'Панель задач')}
              aria-expanded={arranging}
              aria-controls={arranging ? 'arrange-tasks' : undefined}
              onClick={(event) => {
                event.currentTarget.focus()
                dismissPanels()
                showTasks()
              }}
            >
              <ArrangeTasksIcon />
              <span>{t('Tasks', 'Задачи')}</span>
            </button>
            <button
              type="button"
              className="planner-trigger"
              aria-pressed={plannerOpen}
              title={t('Planner', 'Планировщик')}
              aria-label={t('Planner', 'Планировщик')}
              onClick={(e) => {
                e.currentTarget.focus()
                togglePlanner()
              }}
            >
              <ListChecks aria-hidden />
              <span>{t('Planner', 'Планировщик')}</span>
            </button>
            <IconButton
              className="calendar-add"
              label={t('Add calendar task', 'Добавить задачу в календарь')}
              aria-keyshortcuts="N"
              tabIndex={0}
              onClick={() => quickCreate()}
            >
              <Plus />
            </IconButton>
          </div>
          {(editing || picked.length > 0) && (
            <div className="selection-strip grid-tools">
              <IconButton label={t('Clear selection', 'Снять выделение')} onClick={endSelection}>
                <X />
              </IconButton>
              <b>
                {picked.length} / {selectable.length}
              </b>
              <button
                className="plain"
                onClick={() => setSelected(new Set(selectable.map((o) => o.key)))}
              >
                {t('Select all', 'Выбрать всё')}
              </button>
              <span className="selection-note">
                {t(
                  'Click cards or drag a rectangle. Esc to finish.',
                  'Нажимайте на дела или обведите их рамкой. Esc — закончить.',
                )}
              </span>
              <span className="spacer" />
              <button
                className="primary"
                disabled={!picked.length}
                onClick={() => taskActions.bulk(picked)}
              >
                {t('Edit selected', 'Изменить выбранные')}
              </button>
            </div>
          )}
          <div className="calendar-pane">
            <Grid
              data={data}
              actions={taskActions}
              planner={planner}
              selection={selected}
              chooseMany={setSelected}
              editMode={editing}
              groupMove={groupMove}
              creationList={defaultList}
              pendingCreation={
                sheet && typeof sheet === 'object' && sheet.type === 'task' ? sheet.slot : undefined
              }
              pendingEdit={
                sheet && typeof sheet === 'object' && sheet.type === 'scope' ? sheet.edit : undefined
              }
              pendingDrag={
                sheet && typeof sheet === 'object' && sheet.type === 'bulk' && sheet.drag
                  ? { ...sheet.drag, items: sheet.items }
                  : undefined
              }
              days={days}
              mode={mode}
              layer={prefs.layer}
              zoom={prefs.zoom}
              items={shown}
              trackItems={trackItems}
              trackDays={trackDays}
              suggestions={plan?.slots}
              shiftSuggestion={(key, day, start) =>
                setSuggestions((d) => moveProposal(d, key, day, start))
              }
              skipSuggestion={(key) => setSuggestions((d) => skipProposal(d, key))}
              reveal={reveal}
              anchor={anchor}
              select={select}
              create={create}
              open={open}
              complete={complete}
              edit={edit}
              editBlock={block}
              moveBlock={moveBlock}
              navigate={(n) => step(n, 'swipe')}
              changeZoom={(zoom) => setPrefs({ zoom })}
              resizeAllDay={(allDayHeight) => setPrefs({ allDayHeight })}
              collapseAllDay={(compactAllDay) => setPrefs({ compactAllDay })}
              goNow={nowCount}
            />
            {isEmpty && prefs.onscreen && !demo && (
              <div className="welcome">
                <div className="welcome-icon">
                  <CalendarPlus size={23} />
                </div>
                <div>
                  <h2>{t('Plan your first day', 'Запланируйте первое дело')}</h2>
                  <p>
                    {t(
                      'Click a time on the calendar or add a task to plan later.',
                      'Нажмите на время в календаре или запишите задачу без даты.',
                    )}
                  </p>
                  <div>
                    <button tabIndex={0} className="primary" onClick={() => quickCreate()}>
                      <Plus />
                      {t('Create task', 'Создать задачу')}
                    </button>
                    <button tabIndex={0} className="text-button" onClick={exampleMode}>
                      {t('Try an example week', 'Пример недели')}
                      <ArrowRight size={14} />
                    </button>
                  </div>
                </div>
                <IconButton
                  tabIndex={0}
                  label={t('Hide hint', 'Скрыть подсказку')}
                  onClick={() => setPrefs({ onscreen: false })}
                >
                  <X size={15} />
                </IconButton>
              </div>
            )}
            {!isEmpty && data.lists.every((l) => l.archived || l.hidden) && (
              <div className="empty-status">
                {t('All lists are hidden from the calendar.', 'Все списки скрыты в календаре.')}{' '}
                <button
                  className="text-button"
                  onClick={() =>
                    write({ ...data, lists: data.lists.map((l) => ({ ...l, hidden: false })) })
                  }
                >
                  {t('Show', 'Показать')}
                </button>
              </div>
            )}
          </div>
        </main>
        {plan && (
          <PlannerPanel
            data={data}
            actions={taskActions}
            anchor={anchor}
            draft={suggestions}
            preview={plan}
            change={setSuggestions}
            close={() => setPlannerOpen(false)}
            openDay={() => {
              setPlannerOpen(false)
              navigate('planner')
            }}
            openSettings={() => openSettings('planning')}
          />
        )}
        {area === 'calendar' && prefs.drawer && (
          <aside id="arrange-tasks" className="drawer" hidden={!!plan}>
            {windowWidth >= 820 && (
              <RightPanelDivider
                host="#arrange-tasks"
                controls="arrange-tasks"
                label={t('Arrange tasks width', 'Ширина панели «Разобрать задачи»')}
                initial={340}
                minimum={264}
                maximum={Math.min(640, calendarSpace - 552, Math.floor(calendarSpace * 0.45))}
                value={prefs.arrangeWidth}
                save={(arrangeWidth) => setPrefs({ arrangeWidth })}
              />
            )}
            <Suspense fallback={null}>
              <Arrange
                data={data}
                actions={taskActions}
                focusFirst={focusFirstTask}
                focusPanel={focusTaskPanel}
                active={arranging}
                close={showTasks}
              />
            </Suspense>
          </aside>
        )}
      </div>
      {!!message && !error && (
        <div className="toast" role="status">
          {message.text}
          {!!history.length && <button onClick={undo}>{t('Undo', 'Отменить')}</button>}
        </div>
      )}
      <span className="sr" aria-live="polite">
        {pending ? t('Saving', 'Сохранение') : ''}
      </span>
      <Suspense fallback={null}>
        {sheet === 'date' && <DateJump anchor={anchor} go={choose} close={close} />}
        {sheet === 'search' && <SearchTasks {...common} actions={taskActions} />}
        {sheet && typeof sheet === 'object' && sheet.type === 'bulk' && (
          <BulkEditor
            {...common}
            actions={taskActions}
            items={sheet.items}
            drag={sheet.drag}
            onSelectionChange={(items) => {
              if (editing || picked.length) setSelected(new Set(items.map((item) => item.key)))
              if (sheet.drag && items.length) setSheet({ ...sheet, items })
            }}
          />
        )}
        {sheet && typeof sheet === 'object' && sheet.type === 'actions' && (
          <TaskMenu {...common} actions={taskActions} item={sheet.item} x={sheet.x} y={sheet.y} />
        )}
        {sheet === 'trash' && (
          <Trash
            data={data}
            mail={mail}
            openMessage={(threadId) => visit('mail', { threadId, mode: 'message' })}
            reconnect={(reconnectId) => visit('mail', { reconnectId, mode: 'setup' })}
            openTask={openAssociated}
            close={close}
            restore={(entryId) => {
              const next = restoreTrashed(data, entryId)
              if (next !== data) commit(next, t('Restored from Trash', 'Запись восстановлена'))
            }}
          />
        )}
        {sheet === 'settings' && (
          <Preferences
            demo={demo}
            saving={!!pending || mail.busy}
            profile={profile}
            accounts={mail.accounts}
            manageMail={() => visit('mail', { mode: 'accounts' })}
            initialSection={settingsSection}
            {...common}
            change={setPrefs}
            editList={editList}
            sources={() => dialog('sources')}
            example={exampleMode}
          />
        )}
        {sheet === 'sources' && (
          <Suspense fallback={<div className="toast">…</div>}>
            <Sources
              {...common}
              demo={demo}
              saving={!!pending}
              save={(v) => {
                commit(v, t('Imported', 'Данные добавлены'), 'import')
                close()
              }}
              replace={async (v, protect) => {
                const next = normaliseTree(v)
                await strictWrite(data, next, protect)
                drafts.current.clear()
                keepDraft(null)
                setHistory((h) => [...h.slice(-39), { before: data, after: next, restore: true }])
                setFuture([])
                notify(t('Backup restored', 'Копия восстановлена'))
                close()
              }}
            />
          </Suspense>
        )}
        {sheet && typeof sheet === 'object' && sheet.type === 'task' && (
          <PopupOrigin.Provider value={origin.current}>
            <TaskEditor
              key={sheet.item.instance?.key ?? sheet.item.task.id}
              initialPanel={!!extra || area === 'lists'}
              sourceMail={mailSource(sheet.item.task.id)}
              {...common}
              state={sheet.item}
              previewSlot={sheet.slot ? previewSlot : undefined}
              change={edit}
              add={add}
              clone={(v, sourceDraft, changes) =>
                dialog({
                  type: 'task',
                  item: {
                    task: v,
                    sourceDraft,
                    draft: changes ? { step: '', tags: v.tags.join(', '), changes } : undefined,
                  },
                })
              }
              canNotify={native && !demo}
              update={write}
              open={open}
              recalled={(key) => drafts.current.get(key)}
              remember={(value, key) => {
                const mailKey = pendingMail.current.get(sheet.item.task.id)?.key
                if (!key && mailKey) {
                  if (value) mailDrafts.current.set(mailKey, value)
                  else {
                    mailDrafts.current.delete(mailKey)
                    pendingMail.current.delete(sheet.item.task.id)
                  }
                } else if (!key) keepDraft(value)
                else if (value) drafts.current.set(key, value)
                else drafts.current.delete(key)
              }}
            />
          </PopupOrigin.Provider>
        )}
        {sheet &&
          typeof sheet === 'object' &&
          sheet.type === 'scope' &&
          (!missingScopeList &&
          !cardConflict(data, sheet.related) &&
          sameRecord(
            sheet.original,
            data.tasks.find((t) => t.id === sheet.original.id),
          ) ? (
            <ScopeEditor
              warning={scopeWarning}
              first={firstOpen(sheet.original, sheet.edit.occ.original)}
              close={close}
              edit={sheet.edit}
              apply={(scope) => apply({ ...sheet.edit, single: scope === 'one' }, scope, sheet.related)}
            />
          ) : (
            <Sheet
              small
              title={
                missingScopeList
                  ? t('List unavailable', 'Список недоступен')
                  : t('Series changed', 'Серия изменилась')
              }
              close={close}
            >
              <div className="dialog-content" role="alert">
                {missingScopeList
                  ? t(
                      'The destination list was deleted or archived. You can save a copy in another list.',
                      'Выбранный список удалили или перенесли в архив. Можно сохранить копию в другом списке.',
                    )
                  : t(
                      'Another window changed this series. Your changes can be saved as a separate entry.',
                      'В другом окне изменили серию. Можно сохранить правки отдельной записью.',
                    )}
              </div>
              <footer>
                <button className="plain" onClick={close}>
                  {t('Cancel', 'Отмена')}
                </button>
                {sheet.edit.patch && (
                  <button
                    className="primary"
                    onClick={() => {
                      const { key, original, recurring, showRepeatIcon, source, ...fields } =
                        sheet.edit.occ
                      const task = {
                        ...newTask(fields.list),
                        ...fields,
                        ...sheet.edit.patch,
                        rule: '',
                        parent: undefined,
                      }
                      dialog({
                        type: 'task',
                        item: {
                          task: {
                            ...task,
                            id: id(),
                            section: missingScopeList ? undefined : task.section,
                            list: data.lists.some((l) => l.id === task.list && !l.archived)
                              ? task.list
                              : defaultList.id,
                          },
                        },
                      })
                    }}
                  >
                    {t('Save as a copy', 'Сохранить как копию')}
                  </button>
                )}
              </footer>
            </Sheet>
          ))}
        {sheet && typeof sheet === 'object' && sheet.type === 'list' && (
          <ListEditor
            {...common}
            list={sheet.item}
            remove={(destination) => {
              const next = removeList(data, sheet.item.id, destination)
              if (next === data) return
              commit(
                next,
                t('List deleted. Entries kept.', 'Список удалён. Записи сохранены.'),
                undefined,
                destination,
              )
              close()
            }}
            save={(list) => {
              commit(
                {
                  ...data,
                  settings: [
                    {
                      ...prefs,
                      ...(!data.lists.some((l) => l.id === list.id)
                        ? {
                            area: 'lists' as const,
                            selectedList: list.id,
                            selectedTag: '',
                            selectedFolder: '',
                            smart: 'all' as const,
                          }
                        : {}),
                      ...(list.archived && prefs.selectedList === list.id
                        ? { selectedList: '', selectedFolder: '', smart: 'all' as const }
                        : {}),
                      ...(list.archived && prefs.arrange?.list === list.id
                        ? { arrange: { ...prefs.arrange, list: '' } }
                        : {}),
                    },
                  ],
                  lists: data.lists.some((l) => l.id === list.id)
                    ? data.lists.map((l) => (l.id === list.id ? list : l))
                    : [...data.lists, { ...list, order: data.lists.length }],
                },
                t('List saved', 'Список сохранён'),
              )
              close()
            }}
          />
        )}
        {TIME_BLOCKS_ENABLED && sheet && typeof sheet === 'object' && sheet.type === 'block' && (
          <BlockEditor
            {...common}
            zone={sheet.zone}
            key={sheet.initial.id}
            edit={block}
            initial={sheet.initial}
            items={shown}
            save={(b, move, visible) => {
              commit(updateZone(data, sheet.zone, b, visible, move), t('Block saved', 'Блок сохранён'))
              setAnchor(b.date)
              close()
            }}
            remove={() => {
              const b = sheet.initial
              commit(
                {
                  ...data,
                  blocks: [
                    ...data.blocks.filter((x) => x.id !== b.id),
                    ...(b.replaces ? [{ ...b, hidden: true }] : []),
                  ],
                },
                t('Block removed. Tasks kept.', 'Блок убран. Задачи сохранены.'),
              )
              close()
            }}
          />
        )}
      </Suspense>
    </div>
  )
}
