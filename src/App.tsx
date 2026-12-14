import { useEffect, useMemo, useRef, useState, lazy, Suspense } from 'react'
import {
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Inbox,
  Layers3,
  Link2,
  Minus,
  PanelLeft,
  PanelRight,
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
  activeTasks,
  expand,
  frame,
  newTask,
  today,
  sumDays,
  monthAt,
  nextHour,
  editTasks,
  clock,
  MARKS,
  HOUR_LEVELS,
  clamp,
  id,
  nowMins,
} from './model'
import { native, save, type Store } from './storage'
import { type Zone, updateZone } from './layout'
import { example } from './example'
import { Language, IconButton, useText, Sheet, capital } from './ui'
import { Sidebar, TaskPanel, Preferences } from './Panels'
import { TaskEditor, ScopeEditor, ListEditor, BlockEditor, type EditorState } from './Editors'
import Grid from './Grid'

const Sources = lazy(() => import('./Sources'))
type Dialog =
  | 'settings'
  | 'search'
  | 'sources'
  | { type: 'list'; item: List }
  | { type: 'task'; item: EditorState }
  | { type: 'scope'; edit: Edit }
  | { type: 'block'; zone: Zone | null; initial: Block }
  | null

export default function App({ initial }: { initial: Store }) {
  const [data, setData] = useState(initial.data)
  const [demo, setDemo] = useState<Snapshot | null>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(0)
  const saved = useRef(initial)
  const queue = useRef(Promise.resolve())
  const failed = useRef(false)
  useEffect(() => {
    if (!native) return
    // Let the last SQLite transaction finish before closing the native window.
    const handle = import('@tauri-apps/api/window').then(({ getCurrentWindow }) =>
      getCurrentWindow().onCloseRequested(async (e) => {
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
  const lang = (demo || data).settings[0].language
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  function persist(next: Snapshot) {
    if (demo) {
      setDemo(next)
      return
    }
    if (failed.current) return
    setData(next)
    setPending((n) => n + 1)
    queue.current = queue.current.then(async () => {
      try {
        if (!failed.current) saved.current = await save(saved.current, next)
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
      <Calendar
        key={demo ? 'demo' : 'saved'}
        data={demo || data}
        write={persist}
        demo={!!demo}
        exampleMode={() => setDemo(demo ? null : example(today(), lang === 'ru'))}
        pending={pending}
        error={error}
      />
    </Language.Provider>
  )
}
function Calendar({
  data,
  write,
  demo,
  exampleMode,
  pending,
  error,
}: {
  data: Snapshot
  write: (s: Snapshot) => void
  demo: boolean
  exampleMode: () => void
  pending: number
  error: string
}) {
  const { t, format } = useText()
  const prefs = data.settings[0]
  const [anchor, setAnchor] = useState(today)
  const [sheet, setSheet] = useState<Dialog>(null)
  const [menu, setMenu] = useState('')
  const [message, setMessage] = useState('')
  const [small, setSmall] = useState(window.innerWidth < 980)
  const [sideOpen, setSideOpen] = useState(false)
  const [nowCount, goNow] = useState(0)
  const [reveal, setReveal] = useState<{ date: Day; start: number | null } | null>(null)
  const [history, setHistory] = useState<Snapshot[]>([]),
    [future, setFuture] = useState<Snapshot[]>([])
  const toastTimer = useRef(0)
  const mode = prefs.mode
  const days = useMemo(() => frame(anchor, mode, prefs.count), [anchor, mode, prefs.count])
  const active = useMemo(
    () => activeTasks(data).filter((t) => prefs.showDone || !t.done || t.rule),
    [data.tasks, data.lists, prefs.showDone],
  )
  const shown = useMemo(
    () => expand(active, days[0], days[days.length - 1]).filter((o) => prefs.showDone || !o.done),
    [active, days, prefs.showDone],
  )
  const defaultList =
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
    clearTimeout(toastTimer.current)
    setMessage(s)
    toastTimer.current = window.setTimeout(() => setMessage(''), 3600)
  }
  function setPrefs(p: Partial<Prefs>) {
    write({ ...data, settings: [{ ...prefs, ...p }] })
  }
  function commit(next: Snapshot, info: string) {
    if (error) return
    setHistory((h) => [...h.slice(-39), data])
    setFuture([])
    write(next)
    if (info) notify(info)
  }
  function undo() {
    if (!history.length) return
    const prev = history.at(-1)!
    setFuture((f) => [...f, data])
    setHistory((h) => h.slice(0, -1))
    write({ ...prev, settings: data.settings })
    notify(t('Change undone', 'Изменение отменено'))
  }
  function redo() {
    if (!future.length) return
    const next = future.at(-1)!
    setHistory((h) => [...h, data])
    setFuture((f) => f.slice(0, -1))
    write({ ...next, settings: data.settings })
    notify(t('Change restored', 'Изменение возвращено'))
  }
  function close() {
    setSheet(null)
    setMenu('')
  }
  function dialog(d: Dialog) {
    setMenu('')
    setSideOpen(false)
    setSheet(d)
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
    if (prefs.mode !== 'day') setPrefs({ mode: 'day' })
    setSideOpen(false)
  }
  function choose(d: Day) {
    setAnchor(d)
    setSideOpen(false)
  }
  function step(n: number) {
    setAnchor((old) => (mode === 'month' ? monthAt(old, n) : sumDays(old, days.length * n)))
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
      },
    })
  }
  function showTasks() {
    setSideOpen(false)
    setMenu('')
    setPrefs({ drawer: !prefs.drawer })
  }
  function create(date: Day | null = anchor, start: number | null = nextHour(), minutes = 60) {
    const task = newTask(defaultList.id, date, start, '', prefs.layer || 1)
    task.duration = minutes
    dialog({ type: 'task', item: { task } })
  }
  function open(o: Occurrence) {
    const task = data.tasks.find((v) => v.id === o.id)
    if (task) dialog({ type: 'task', item: { task, instance: o } })
  }
  function block(zone: Zone | null = null) {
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
    commit(updateZone(data, zone, item, shown, true), t('Block moved', 'Блок перенесён'))
  }
  function showTarget(date: Day | null, list: string, layer: Layer, source: Snapshot) {
    const hidden = source.lists.some((l) => l.id === list && l.hidden)
    if (date && (date < first || date > last)) setAnchor(date)
    const settings = {
      ...prefs,
      ...(date ? {} : { drawer: true }),
      ...(prefs.layer && prefs.layer !== layer ? { layer } : {}),
    }
    return {
      ...source,
      lists: hidden
        ? source.lists.map((l) => (l.id === list ? { ...l, hidden: false } : l))
        : source.lists,
      settings: [settings],
    }
  }
  function add(task: Task) {
    const v = showTarget(task.date, task.list, task.layer, { ...data, tasks: [...data.tasks, task] })
    if (task.date) setReveal({ date: task.date, start: task.start })
    commit(
      v,
      task.date
        ? t('Added to calendar', 'Добавлено в календарь')
        : t('Added to Tasks', 'Добавлено в задачи'),
    )
    if (task.reminder) void permission()
    close()
  }
  function apply(edit: Edit, scope: Scope = 'one') {
    const { occ, patch } = edit
    let result = editTasks(data, [edit], scope)
    if (patch && ('date' in patch || 'list' in patch || 'layer' in patch)) {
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
        ? t('Entry removed', 'Запись удалена')
        : patch.done !== undefined
          ? patch.done
            ? t('Task completed', 'Задача выполнена')
            : t('Task reopened', 'Задача открыта')
          : t('Changes saved', 'Изменения сохранены')
    commit(result, confirmation)
    if (patch?.reminder) void permission()
    close()
  }
  function edit(e: Edit) {
    if (
      e.occ.recurring &&
      !(e.patch && Object.keys(e.patch).every((v) => v === 'done' || v === 'checks'))
    )
      dialog({ type: 'scope', edit: e })
    else apply(e)
  }
  function complete(occ: Occurrence) {
    edit({ occ, patch: { done: !occ.done } })
  }
  async function permission() {
    if (!native || demo) return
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
    if (!native || demo || !data.tasks.some(reminds)) return
    const check = async () => {
      const rows = expand(
        data.tasks.filter(reminds).filter((t) => !data.lists.some((l) => l.id === t.list && l.archived)),
        today(),
        today(),
      ).filter((o) => o.date === today() && o.reminder && !o.done && o.start === nowMins())
      if (!rows.length) return
      const { isPermissionGranted, sendNotification } = await import('@tauri-apps/plugin-notification')
      if (!(await isPermissionGranted())) return
      for (const row of rows) {
        const key = row.key + '/' + row.date + '/' + row.start
        if (!notified.current.has(key)) {
          notified.current.add(key)
          sendNotification({ title: row.title, body: 'Mellorin · ' + clock(row.start!) })
        }
      }
    }
    void check().catch(() => {})
    const n = setInterval(() => void check().catch(() => {}), 15000)
    return () => clearInterval(n)
  }, [data.tasks, data.lists, demo])
  useEffect(() => {
    const resize = () => setSmall(window.innerWidth < 980)
    const clicked = (e: PointerEvent) => {
      if (!(e.target as Element).closest('.popup-root')) setMenu('')
    }
    window.addEventListener('resize', resize)
    document.addEventListener('pointerdown', clicked)
    return () => {
      window.removeEventListener('resize', resize)
      document.removeEventListener('pointerdown', clicked)
      clearTimeout(toastTimer.current)
    }
  }, [])
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (sheet || e.defaultPrevented) return
      if (e.key === 'Escape') {
        setMenu('')
        setSideOpen(false)
        if (!menu && !sideOpen && prefs.drawer) showTasks()
        return
      }
      if ((e.target as Element).closest('input,textarea,select,[contenteditable]')) return
      if (e.metaKey || e.ctrlKey) {
        if (e.key.toLowerCase() === 'z') {
          e.preventDefault()
          e.shiftKey ? redo() : undo()
        }
        if (e.key.toLowerCase() === 'f') {
          e.preventDefault()
          dialog('search')
        }
        return
      }
      switch (e.code) {
        case 'KeyN':
          create()
          break
        case 'KeyT':
          reset()
          break
        case 'KeyF':
          dialog('search')
          break
        case 'ArrowLeft':
        case 'ArrowRight':
          setAnchor((a) => sumDays(a, e.key === 'ArrowRight' ? 1 : -1))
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
  const taskProps = {
    data,
    open,
    complete,
    close: () => setPrefs({ drawer: false }),
    add: (title: string) => add(newTask(defaultList.id, null, null, title, prefs.layer || 1)),
    scheduled: (o: Occurrence) => {
      if (o.date) {
        select(o.date)
        close()
      }
    },
  }
  const common = { data, close }
  const showSide = small ? sideOpen : prefs.sidebar
  const isEmpty = !data.tasks.length && !data.blocks.length
  const focusMode = prefs.layer !== 0
  return (
    <div className="app-shell" data-demo={demo}>
      {demo && (
        <div className="demo-strip">
          {t('Example week · changes here are temporary', 'Пример недели · изменения здесь временные')}
          <button onClick={exampleMode}>
            {t('Back to my calendar', 'В мой календарь')} <ArrowRight size={14} />
          </button>
        </div>
      )}
      {error && (
        <div className="error-strip" role="alert">
          {error === 'stale'
            ? t('A newer copy is available.', 'Есть более новая версия данных.')
            : t('Saving failed.', 'Сохранить не удалось.')}{' '}
          {t('Export your changes before reloading.', 'Сохраните копию перед перезагрузкой.')}
          <button onClick={() => dialog('sources')}>{t('Export', 'Экспорт')}</button>
          <button onClick={() => location.reload()}>{t('Reload', 'Обновить')}</button>
        </div>
      )}
      <div className="workspace">
        {small && showSide && (
          <button
            className="scrim"
            aria-label={t('Dismiss', 'Скрыть')}
            onClick={() => setSideOpen(false)}
          />
        )}
        {showSide && (
          <Sidebar
            data={data}
            days={days}
            anchor={anchor}
            choose={choose}
            editList={editList}
            showList={(item) =>
              write({
                ...data,
                lists: data.lists.map((l) => (l.id === item.id ? { ...l, hidden: !l.hidden } : l)),
              })
            }
            close={() => setSideOpen(false)}
            settings={() => dialog('settings')}
            connections={() => dialog('sources')}
            taskCount={active.filter((o) => !o.date && !o.done).length}
            showTasks={showTasks}
            drawer={prefs.drawer}
          />
        )}
        <main>
          <div className="toolbar">
            <IconButton
              label={t('Toggle sidebar', 'Боковая панель')}
              onClick={() => (small ? setSideOpen(!sideOpen) : setPrefs({ sidebar: !prefs.sidebar }))}
            >
              <PanelLeft />
            </IconButton>
            <div className="date-nav">
              <button onClick={reset} className="today-btn">
                {t('Today', 'Сегодня')}
              </button>
              <IconButton label={t('Previous period', 'Назад')} onClick={() => step(-1)}>
                <ChevronLeft />
              </IconButton>
              <IconButton label={t('Next period', 'Вперёд')} onClick={() => step(1)}>
                <ChevronRight />
              </IconButton>
            </div>
            <h1 title={title}>{title}</h1>
            <span className="spacer" />
            <div className="extras">
              <IconButton
                label={t('Undo', 'Отменить действие')}
                disabled={!history.length}
                onClick={undo}
              >
                <Undo2 />
              </IconButton>
              <IconButton
                label={t('Redo', 'Повторить действие')}
                disabled={!future.length}
                onClick={redo}
              >
                <Redo2 />
              </IconButton>
            </div>
            <IconButton
              className="search-top"
              label={t('Search', 'Поиск')}
              onClick={() => dialog('search')}
            >
              <Search />
            </IconButton>
            <div className="popup-root view-control">
              <button
                className="view-button"
                aria-expanded={menu === 'views'}
                onClick={() => toggle('views')}
              >
                {modes.find(([k]) => k === mode)![1]}
                <ChevronDown />
              </button>
              {menu === 'views' && (
                <div className="pop">
                  {modes.map(([k, label], i) => (
                    <button
                      key={k}
                      className={k === mode ? 'picked' : ''}
                      onClick={() => {
                        setPrefs({ mode: k })
                        if (k !== 'multi') close()
                      }}
                    >
                      {label}
                      <kbd>{i + 1}</kbd>
                    </button>
                  ))}
                  {mode === 'multi' && (
                    <div className="step-count">
                      <IconButton
                        label={t('Fewer days', 'Меньше дней')}
                        disabled={prefs.count === 1}
                        onClick={() => setPrefs({ count: prefs.count - 1 })}
                      >
                        <Minus />
                      </IconButton>
                      {prefs.count} {t('days', 'дн.')}
                      <IconButton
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
                label={t('Calendar layers', 'Слои календаря')}
                className={focusMode ? 'accent' : ''}
                aria-expanded={menu === 'layers'}
                onClick={() => toggle('layers')}
              >
                <Layers3 />
                {focusMode && <small>{prefs.layer}</small>}
              </IconButton>
              {menu === 'layers' && (
                <div className="pop">
                  <strong>{t('Focus layer', 'Активный слой')}</strong>
                  {[t('All layers', 'Все слои'), ...prefs.names].map((n, i) => (
                    <button
                      key={i}
                      className={prefs.layer === i ? 'picked' : ''}
                      onClick={() => {
                        setPrefs({ layer: i as LayerView })
                        close()
                      }}
                    >
                      {n}
                      {prefs.layer === i && <Check />}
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
            <div className="popup-root">
              <IconButton
                label={t('More options', 'Ещё')}
                onClick={() => toggle('more')}
                aria-expanded={menu === 'more'}
              >
                <Ellipsis />
              </IconButton>
              {menu === 'more' && (
                <div className="pop options">
                  <button onClick={() => block()}>
                    <SquaresSubtract />
                    {t('New time block', 'Новый блок')}
                  </button>
                  <button onClick={() => create(null, null)}>
                    <Inbox />
                    {t('Task without a date', 'Задача без даты')}
                  </button>
                  <button onClick={() => dialog('search')}>
                    <Search />
                    {t('Search', 'Поиск')}
                    <kbd>F</kbd>
                  </button>
                  <div className="step-count">
                    <ZoomIn />
                    {t('Zoom', 'Масштаб')}
                    <span className="spacer" />
                    <IconButton
                      label={t('Zoom out', 'Уменьшить')}
                      disabled={prefs.zoom <= 36}
                      onClick={() => scale(-1)}
                    >
                      <Minus />
                    </IconButton>
                    <span>{Math.round((prefs.zoom / 64) * 100)}%</span>
                    <IconButton
                      label={t('Zoom in', 'Увеличить')}
                      disabled={prefs.zoom >= 152}
                      onClick={() => scale(1)}
                    >
                      <Plus />
                    </IconButton>
                  </div>
                  <div className="mobile-options">
                    <button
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
                      disabled={!future.length}
                      onClick={() => {
                        redo()
                        close()
                      }}
                    >
                      <Redo2 />
                      {t('Redo', 'Повторить действие')}
                    </button>
                    <button onClick={() => toggle('layers')}>
                      <Layers3 />
                      {t('Layers', 'Слои')}
                    </button>
                  </div>
                  <hr />
                  <button onClick={() => dialog('sources')}>
                    <Link2 />
                    {t('Sources and backups', 'Источники и копии')}
                  </button>
                  <button onClick={() => dialog('settings')}>
                    <Settings2 />
                    {t('Settings', 'Настройки')}
                  </button>
                </div>
              )}
            </div>
            <button
              onClick={() => create()}
              className="primary add-main"
              aria-label={t('Create', 'Создать')}
            >
              <Plus />
              <span>{t('Create', 'Создать')}</span>
            </button>
            <IconButton
              className={'task-toggle ' + (prefs.drawer ? 'accent' : '')}
              label={t('Toggle tasks', 'Панель задач')}
              onClick={showTasks}
            >
              <PanelRight />
            </IconButton>
          </div>
          <div className="calendar-pane">
            <Grid
              data={data}
              days={days}
              mode={mode}
              layer={prefs.layer}
              zoom={prefs.zoom}
              items={shown}
              reveal={reveal}
              anchor={anchor}
              select={select}
              create={create}
              open={open}
              complete={complete}
              edit={edit}
              editBlock={block}
              moveBlock={moveBlock}
              navigate={(n) => setAnchor((d) => (mode === 'week' ? sumDays(d, n * 7) : sumDays(d, n)))}
              scale={scale}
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
                    <button className="primary" onClick={() => create()}>
                      <Plus />
                      {t('Create task', 'Создать задачу')}
                    </button>
                    <button className="text-button" onClick={exampleMode}>
                      {t('Try an example week', 'Пример недели')}
                      <ArrowRight size={14} />
                    </button>
                  </div>
                </div>
                <IconButton
                  label={t('Hide hint', 'Скрыть подсказку')}
                  onClick={() => setPrefs({ onscreen: false })}
                >
                  <X size={15} />
                </IconButton>
              </div>
            )}
            {!isEmpty && data.lists.every((l) => l.archived || l.hidden) && (
              <div className="empty-status">
                {t('Your calendars are hidden.', 'Все календари скрыты.')}{' '}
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
        {prefs.drawer && (
          <aside className="drawer">
            <TaskPanel {...taskProps} />
          </aside>
        )}
      </div>
      {!!message && !error && (
        <div className="toast" role="status">
          {message}
          {!!history.length && <button onClick={undo}>{t('Undo', 'Отменить')}</button>}
        </div>
      )}
      <span className="sr" aria-live="polite">
        {pending ? t('Saving', 'Сохранение') : ''}
      </span>
      {sheet === 'search' && (
        <Sheet title={t('Search', 'Поиск')} close={close}>
          <TaskPanel {...taskProps} all />
        </Sheet>
      )}
      {sheet === 'settings' && (
        <Preferences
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
            save={(v, replacing) => {
              commit(
                v,
                replacing
                  ? t('Backup restored', 'Копия восстановлена')
                  : t('Imported', 'Данные добавлены'),
              )
              close()
            }}
          />
        </Suspense>
      )}
      {sheet && typeof sheet === 'object' && sheet.type === 'task' && (
        <TaskEditor
          key={sheet.item.task.id}
          {...common}
          state={sheet.item}
          change={edit}
          add={add}
          clone={(v) => dialog({ type: 'task', item: { task: v } })}
          canNotify={native && !demo}
        />
      )}
      {sheet && typeof sheet === 'object' && sheet.type === 'scope' && (
        <ScopeEditor close={close} edit={sheet.edit} apply={(scope) => apply(sheet.edit, scope)} />
      )}
      {sheet && typeof sheet === 'object' && sheet.type === 'list' && (
        <ListEditor
          {...common}
          list={sheet.item}
          save={(list) => {
            commit(
              {
                ...data,
                lists: data.lists.some((l) => l.id === list.id)
                  ? data.lists.map((l) => (l.id === list.id ? list : l))
                  : [...data.lists, list],
              },
              t('Calendar saved', 'Календарь сохранён'),
            )
            close()
          }}
        />
      )}
      {sheet && typeof sheet === 'object' && sheet.type === 'block' && (
        <BlockEditor
          {...common}
          zone={sheet.zone}
          initial={sheet.initial}
          items={shown}
          save={(b, move) => {
            commit(updateZone(data, sheet.zone, b, shown, move), t('Block saved', 'Блок сохранён'))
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
    </div>
  )
}
