import { listColor } from './colors'
import { windowDragRegion, macWindow } from './windowChrome'
import { useEffect, useDeferredValue, useMemo, useRef, useState } from 'react'
import {
  CalendarDays,
  Mail,
  Sparkles,
  Sun,
  Calendar,
  CalendarRange,
  CalendarOff,
  Clock3,
  CircleCheck,
  CircleX,
  PanelLeft,
  Search,
  SlidersHorizontal,
  Eye,
  EyeOff,
  ListTodo,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Link2,
  Plus,
  Settings2,
  Trash2,
  X,
} from 'lucide-react'
import {
  type Snapshot,
  type Day,
  type List,
  type Smart,
  type Area,
  type Prefs,
  type SidebarItem,
  today,
  monthAt,
  weekStart,
  newTask,
  range,
} from './model'
import { navigationCounts, searchKey, smartLabels, smartViews } from './lists'
import { sidebarFolders, sidebarTools } from './sidebar'

import { IconButton, useText, capital } from './ui'
import { useDateNavigation } from './dateNavigation'
import { type TaskActions } from './taskActions'
import { SidebarTasks, previewRows } from './SidebarTasks'
import { sidebarSize, useSizeMenu } from './preferencesSize'
import './sidebar.css'

const { min: minWidth, max: maxWidth } = sidebarSize
const smartIcon: Record<Smart, typeof ListTodo> = {
  all: ListTodo,
  today: Sun,
  tomorrow: Calendar,
  week: CalendarRange,
  undated: CalendarOff,
  overdue: Clock3,
  completed: CircleCheck,
  abandoned: CircleX,
}
function sidebarWidth(width: number) {
  return Math.max(minWidth, Math.min(maxWidth, Math.round(width)))
}

type Shared = { data: Snapshot; close: () => void }
export function Sidebar({
  section,
  visit,
  data,
  anchor,
  days,
  choose,
  editList,
  showList,
  navigate,
  change,
  moveList,
  running,
  onTaskDrag,
  railOnly,
  toggle,
  actions,
  settings,
  connections,
  openTrash,
  close,
}: Shared & {
  section?: 'mail' | 'brief'
  visit: (section: 'mail' | 'brief') => void
  anchor: Day
  days: Day[]
  choose: (d: Day) => void
  editList: (l?: List) => void
  showList: (l: List) => void
  navigate: (area: Area, list?: string, smart?: Smart, folder?: string, tag?: string) => void
  change: (p: Partial<Prefs>) => void
  moveList: (id: string, before: string) => void
  running: React.ReactNode
  onTaskDrag: () => void
  railOnly: boolean
  toggle: () => void
  actions: TaskActions
  settings: () => void
  connections: () => void
  openTrash: () => void
}) {
  const { t, format } = useText()
  const [month, setMonth] = useState(monthAt(anchor, 0))
  const firstDay = weekStart(month, data.settings[0].weekStartsOn)
  const gridDates = range(firstDay, 42)
  const mini = gridDates[35].slice(0, 7) === month.slice(0, 7) ? gridDates : gridDates.slice(0, 35)
  const {
    group,
    button: dateButton,
    setCursor,
  } = useDateNavigation({
    days: mini,
    initial: monthAt(anchor, 0) === month ? anchor : month,
    selected: anchor,
    choose,
    month,
    changeMonth: setMonth,
  })
  useEffect(() => {
    setMonth(monthAt(anchor, 0))
    setCursor(undefined)
  }, [anchor, setCursor])
  function browseMonth(offset: number) {
    setCursor(undefined)
    setMonth(monthAt(month, offset))
  }
  const prefs = data.settings[0]
  const shown = (id: SidebarItem) => !prefs.hiddenSidebarItems?.includes(id)
  const tools = sidebarTools.filter(({ id }) => shown(id))
  const [toolsOpen, setToolsOpen] = useState(false)
  const current = section ?? prefs.area ?? 'calendar'
  const inLists = current === 'lists'
  const activeList = inLists ? prefs.selectedList : ''
  const activeFolder = inLists ? prefs.selectedFolder : ''
  const activeTag = inLists && !activeList && !activeFolder ? prefs.selectedTag : undefined
  // The calendar uses these previews as drag sources. Opening a full list
  // should not mirror all of its rows in the navigation tree. Each workspace
  // remembers its own disclosures, while unfinished titles stay with the list.
  const calendarPreviews = useState(() => new Set<string>())
  const listPreviews = useState(() => new Set<string>())
  const [expanded, setExpanded] = inLists ? listPreviews : calendarPreviews
  const [drafts, setDrafts] = useState(new Map<string, string>())
  const [filtering, setFiltering] = useState(false)
  const [text, setText] = useState('')
  const [undated, setUndated] = useState(false)
  const [miniOpen, setMiniOpen] = useState(true)
  const [filterFolded, setFilterFolded] = useState(new Set<string>())
  const [filterFolders, setFilterFolders] = useState<string[]>([])
  const filterInput = useRef<HTMLInputElement>(null)
  const filterTrigger = useRef<HTMLButtonElement>(null)
  const query = useDeferredValue(searchKey(text.trim()))
  const activeFilter = !!query || undated
  const day = today()
  const rows = useMemo(
    () => (railOnly ? new Map<string, never[]>() : previewRows(data, day, expanded, query, undated)),
    [railOnly, data.tasks, data.lists, day, expanded, query, undated],
  )
  const folders = sidebarFolders(data.lists, prefs, activeFilter ? rows : undefined)
  useEffect(() => {
    if (filtering && !railOnly) filterInput.current?.focus()
  }, [filtering, railOnly])
  function hideFilter() {
    setText('')
    setUndated(false)
    setFiltering(false)
    setFilterFolders([])
    setFilterFolded(new Set())
    filterTrigger.current?.focus({ preventScroll: true })
  }
  function expandList(id: string, next: boolean) {
    const set = activeFilter ? setFilterFolded : setExpanded
    set((old) => {
      const state = new Set(old)
      if (activeFilter ? !next : next) state.add(id)
      else state.delete(id)
      return state
    })
  }
  function typeDraft(id: string, title?: string) {
    setDrafts((previous) => {
      const next = new Map(previous)
      if (title === undefined) next.delete(id)
      else next.set(id, title)
      return next
    })
  }
  // App re-renders Sidebar at the same breakpoint as the overlay.
  const mobile = window.innerWidth < 980
  const headerActions = (
    <div className="sidebar-controls">
      <button
        className="icon"
        tabIndex={0}
        type="button"
        ref={filterTrigger}
        title={t('Filter sidebar tasks', 'Фильтр задач на панели')}
        aria-label={t('Filter sidebar tasks', 'Фильтр задач на панели')}
        aria-expanded={filtering}
        onClick={() => (filtering ? hideFilter() : setFiltering(true))}
      >
        <SlidersHorizontal />
      </button>
      {mobile && (
        <IconButton
          tabIndex={0}
          label={t('Create task from sidebar', 'Создать задачу из панели')}
          onClick={() => actions.quickCreate()}
        >
          <Plus />
        </IconButton>
      )}
    </div>
  )
  const folded = new Set(activeFilter ? filterFolders : prefs.collapsed || [])
  const counts = useMemo(
    () => navigationCounts(railOnly ? [] : data.tasks, data.lists, day),
    [railOnly, data.tasks, data.lists, day],
  )
  const [tagLimit, setTagLimit] = useState(20)
  const tags = useMemo(() => {
    const choices = new Map(counts.tags)
    for (const tag of prefs.savedTags || []) choices.set(searchKey(tag), tag)
    if (activeTag) choices.set(searchKey(activeTag), activeTag)
    return [...choices.entries()].filter(([key]) => key).sort(([a], [b]) => a.localeCompare(b))
  }, [counts.tags, prefs.savedTags, activeTag])
  const selectedTag = searchKey(activeTag || '')
  const visibleTags = tags.slice(0, tagLimit)
  if (activeTag && !visibleTags.some(([key]) => key === selectedTag))
    visibleTags.push([selectedTag, activeTag])
  const resize = useRef<{ id: number; width: number; x: number } | null>(null)
  const [preview, setPreview] = useState<number>()
  // Allow room for the day next to Lists without overriding an explicit width.
  const width = preview ?? prefs.sidebarWidth ?? (inLists && !mobile ? 216 : undefined)
  const currentWidth = width ?? sidebarSize.initial
  const sizeMenu = useSizeMenu('sidebar', prefs.sidebarWidth, (sidebarWidth) => change({ sidebarWidth }))
  function cancelResize() {
    resize.current = null
    setPreview(undefined)
  }
  function count(n?: number) {
    if (!shown('counts')) return null
    return (
      <small className="list-count" aria-hidden>
        {n || 0}
      </small>
    )
  }
  function describe(n?: number) {
    if (!shown('counts')) return undefined
    return t('Entries: ', 'Записей: ') + (n || 0)
  }
  function drawList(l: List) {
    const show = l.hidden
      ? t('Show in calendar', 'Показать в календаре')
      : t('Hide from calendar', 'Скрыть в календаре')
    const open = activeFilter ? !filterFolded.has(l.id) : expanded.has(l.id)
    const entries = rows.get(l.id) || []
    const n = activeFilter ? entries.length : counts.byList.get(l.id)
    const draft = drafts.get(l.id)
    return (
      <div className="sidebar-list" key={l.id}>
        <div
          className={
            'cal-list' + (activeList === l.id ? ' selected' : '') + (l.hidden ? ' muted-list' : '')
          }
          onContextMenu={(e) => {
            e.preventDefault()
            e.currentTarget.querySelector<HTMLButtonElement>('.sidebar-edit-list')?.focus()
            editList(l)
          }}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('application/x-mellorin-list')) e.preventDefault()
          }}
          onDrop={(e) => {
            const key = e.dataTransfer.getData('application/x-mellorin-list')
            if (key) {
              e.preventDefault()
              moveList(key, l.id)
            }
          }}
        >
          <button
            tabIndex={0}
            className="list-toggle"
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData('application/x-mellorin-list', l.id)
              e.dataTransfer.effectAllowed = 'move'
            }}
            aria-current={activeList === l.id ? 'page' : undefined}
            title={l.title}
            aria-label={l.title}
            aria-description={describe(n)}
            onClick={() => navigate('lists', l.id)}
          >
            <span
              aria-hidden="true"
              className="sidebar-dot mark-sample"
              style={{ color: listColor(l) }}
            />
            <span className="ellipsis">{l.title}</span>
            {count(n)}
          </button>
          <IconButton
            className="sidebar-add"
            tabIndex={0}
            label={t('Add task to ', 'Добавить задачу · ') + l.title}
            onClick={(e) => {
              const group = e.currentTarget.closest('.sidebar-list')
              expandList(l.id, true)
              if (draft === undefined) typeDraft(l.id, '')
              requestAnimationFrame(() =>
                group?.querySelector<HTMLInputElement>('.sidebar-new-task input')?.focus(),
              )
            }}
          >
            <Plus />
          </IconButton>
          <IconButton
            tabIndex={0}
            className="list-eye"
            label={show + ' · ' + l.title}
            onClick={() => showList(l)}
          >
            {l.hidden ? <EyeOff /> : <Eye />}
          </IconButton>
          <IconButton
            className="sidebar-edit-list"
            tabIndex={0}
            label={t('Edit ', 'Изменить ') + l.title}
            aria-haspopup="dialog"
            onClick={() => editList(l)}
          >
            <Ellipsis />
          </IconButton>
          <IconButton
            tabIndex={0}
            className="sidebar-fold-list"
            aria-expanded={open}
            label={
              (open
                ? t('Collapse tasks in ', 'Свернуть задачи · ')
                : t('Expand tasks in ', 'Раскрыть задачи · ')) + l.title
            }
            onClick={() => expandList(l.id, !open)}
          >
            {open ? <ChevronDown /> : <ChevronLeft />}
          </IconButton>
        </div>
        {open && (
          <SidebarTasks
            key={query + ':' + undated}
            list={l}
            items={entries}
            actions={actions}
            draft={draft}
            type={(value) => typeDraft(l.id, value)}
            cancel={() => typeDraft(l.id)}
            submit={() => {
              if (!draft?.trim()) return
              actions.capture(newTask(l.id, null, null, draft.trim(), prefs.layer || 1))
              typeDraft(l.id, '')
              if (activeFilter) {
                hideFilter()
                setExpanded((values) => new Set([...values, l.id]))
              }
            }}
          />
        )}
      </div>
    )
  }
  const miniCalendar = shown('miniCalendar') && !activeFilter && current === 'calendar' && (
    <div className="mini-calendar">
      <div className="mini-caption">
        <IconButton
          className="mini-toggle"
          tabIndex={0}
          label={
            miniOpen
              ? t('Collapse mini calendar', 'Свернуть мини-календарь')
              : t('Expand mini calendar', 'Раскрыть мини-календарь')
          }
          aria-expanded={miniOpen}
          onClick={() => setMiniOpen(!miniOpen)}
        >
          {miniOpen ? <ChevronDown /> : <ChevronRight />}
        </IconButton>
        <b className="ellipsis">
          {capital(format(month, { month: 'long', year: 'numeric' }).replace(' г.', ''))}
        </b>
        <span className="spacer" />
        <IconButton
          tabIndex={0}
          label={t('Previous month', 'Предыдущий месяц')}
          onClick={() => browseMonth(-1)}
        >
          <ChevronLeft />
        </IconButton>
        <IconButton
          tabIndex={0}
          label={t('Next month', 'Следующий месяц')}
          onClick={() => browseMonth(1)}
        >
          <ChevronRight />
        </IconButton>
      </div>
      <div
        className={miniOpen ? 'mini-days' : 'mini-days mini-folded'}
        ref={group}
        role="group"
        aria-label={t('Mini calendar', 'Мини-календарь')}
        aria-description={t(
          'Left and right move by day. Up and down move by week. Press Enter or Space to select.',
          'Влево и вправо — по дням, вверх и вниз — по неделям. Для выбора нажмите Enter или пробел.',
        )}
      >
        {mini.slice(0, 7).map((d) => (
          <span key={d}>{format(d, { weekday: 'short' }).slice(0, 2)}</span>
        ))}
        {mini.map((d) => (
          <button
            key={d}
            {...dateButton(d)}
            title={format(d, { dateStyle: 'long' })}
            className={
              (days.length < 15 && days.includes(d) ? 'inrange ' : '') +
              (d === anchor ? 'selected ' : '') +
              (d.slice(0, 7) !== month.slice(0, 7) ? 'outside ' : '') +
              (d === today() ? 'today' : '')
            }
          >
            <span>{Number(d.slice(8))}</span>
          </button>
        ))}
      </div>
    </div>
  )
  const addLabel = t('Add list', 'Добавить список')
  const trashLabel = t('Trash', 'Корзина')
  const taskDrag = {
    onDragEnter: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes('application/x-mellorin')) {
        e.preventDefault()
        onTaskDrag()
      }
    },
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes('application/x-mellorin')) e.preventDefault()
    },
  }
  const mainNavigation = !activeFilter && (
    <nav className="main-nav" aria-label={t('Workspace', 'Разделы')}>
      <button
        tabIndex={0}
        className={'side-btn ' + (current === 'calendar' ? 'selected' : '')}
        onClick={() => navigate('calendar')}
        {...taskDrag}
      >
        <CalendarDays />
        {t('Calendar', 'Календарь')}
      </button>
      {mobile && (
        <>
          <button
            tabIndex={0}
            className={'side-btn' + (section === 'mail' ? ' selected' : '')}
            onClick={() => visit('mail')}
          >
            <Mail />
            {t('Mail', 'Почта')}
          </button>
          <button
            tabIndex={0}
            className={'side-btn' + (section === 'brief' ? ' selected' : '')}
            onClick={() => visit('brief')}
          >
            <Sparkles />
            {t('Daily brief', 'Обзор дня')}
          </button>
        </>
      )}
      {smartViews
        .filter(
          (smart) => shown(smart) && (smart === 'all' || inLists || (!shown('all') && !folders.length)),
        )
        .map((smart) => {
          const SmartIcon = smartIcon[smart]
          const selected =
            inLists && !activeList && !activeFolder && !activeTag && (prefs.smart || 'all') === smart
          return (
            <button
              tabIndex={0}
              key={smart}
              className={
                'side-btn' + (smart === 'all' ? '' : ' smart-link') + (selected ? ' selected' : '')
              }
              aria-current={selected ? 'page' : undefined}
              onClick={() => navigate('lists', '', smart)}
              aria-description={describe(counts.smart[smart])}
              title={t(...smartLabels[smart])}
            >
              <SmartIcon aria-hidden />
              <span className="ellipsis">{t(...smartLabels[smart])}</span>
              {count(counts.smart[smart])}
            </button>
          )
        })}
    </nav>
  )
  const menu = (
    <nav className="workspace-rail" aria-label={t('Quick navigation', 'Быстрая навигация')}>
      <div className="rail-drag" data-tauri-drag-region={windowDragRegion} />
      <div className="rail-buttons">
        {!section && (
          <IconButton
            tabIndex={0}
            label={t('Toggle sidebar', 'Боковая панель')}
            aria-expanded={!railOnly}
            onClick={toggle}
          >
            <PanelLeft />
          </IconButton>
        )}
        <IconButton
          tabIndex={0}
          data-workspace="calendar"
          label={t('Open calendar workspace', 'Открыть календарь')}
          aria-current={current === 'calendar' ? 'page' : undefined}
          onClick={() => navigate('calendar')}
          {...taskDrag}
        >
          <CalendarDays />
        </IconButton>
        {shown('all') && (
          <IconButton
            tabIndex={0}
            label={t('Open all tasks', 'Открыть все задачи')}
            aria-current={inLists ? 'page' : undefined}
            onClick={() => navigate('lists', '', 'all')}
          >
            <ListTodo />
          </IconButton>
        )}
        <IconButton
          tabIndex={0}
          label={t('Open mail', 'Открыть почту')}
          aria-current={section === 'mail' ? 'page' : undefined}
          onClick={() => visit('mail')}
        >
          <Mail />
        </IconButton>
        <IconButton
          tabIndex={0}
          data-workspace="brief"
          label={t('Open daily brief', 'Открыть обзор дня')}
          aria-current={section === 'brief' ? 'page' : undefined}
          onClick={() => visit('brief')}
        >
          <Sparkles />
        </IconButton>
        <span className="rail-divider" />
        {tools.map(({ id, open, icon: Icon }) => (
          <IconButton
            key={id}
            tabIndex={0}
            label={t(...open)}
            aria-current={current === id ? 'page' : undefined}
            onClick={() => navigate(id)}
          >
            <Icon />
          </IconButton>
        ))}
        {shown('search') && (
          <>
            <span className="rail-divider" />
            <IconButton
              tabIndex={0}
              label={t('Search everywhere', 'Поиск по приложению')}
              onClick={actions.find}
            >
              <Search />
            </IconButton>
          </>
        )}
        <span className="spacer" data-tauri-drag-region={windowDragRegion} />
        {railOnly && (
          <IconButton tabIndex={0} label={trashLabel} aria-haspopup="dialog" onClick={openTrash}>
            <Trash2 />
          </IconButton>
        )}
        {railOnly && shown('sources') && (
          <IconButton
            tabIndex={0}
            label={t('Manage data sources', 'Управление источниками')}
            onClick={connections}
          >
            <Link2 />
          </IconButton>
        )}
        {railOnly && (
          <IconButton
            tabIndex={0}
            label={t('Application preferences', 'Настройки приложения')}
            onClick={settings}
          >
            <Settings2 />
          </IconButton>
        )}
      </div>
    </nav>
  )
  return (
    <>
      {menu}
      {!railOnly && (
        <aside
          className={
            'sidebar task-sidebar' +
            (width ? ' sidebar-sized' : '') +
            (macWindow ? ' native-sidebar' : '')
          }
          style={width ? ({ '--sidebar-width': width + 'px' } as React.CSSProperties) : undefined}
        >
          <div className="brand" data-tauri-drag-region={windowDragRegion}>
            <span className="ellipsis">{inLists ? t('Lists', 'Списки') : t('Tasks', 'Задачи')}</span>
            <span className="spacer" />
            {!mobile && headerActions}
            <IconButton
              tabIndex={0}
              className="mobile-close"
              label={t('Hide sidebar', 'Скрыть панель')}
              onClick={close}
            >
              <X />
            </IconButton>
          </div>
          {filtering && (
            <div className="sidebar-filter">
              <div className="sidebar-query">
                <Search aria-hidden="true" />
                <input
                  ref={filterInput}
                  aria-label={t('Find in sidebar', 'Поиск в панели')}
                  placeholder={t('Find a list or task', 'Найти список или задачу')}
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value)
                    setFilterFolded(new Set())
                    setFilterFolders([])
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      e.stopPropagation()
                      hideFilter()
                    }
                  }}
                />
                <IconButton
                  tabIndex={0}
                  label={t('Close sidebar filter', 'Закрыть фильтр панели')}
                  onClick={hideFilter}
                >
                  <X />
                </IconButton>
              </div>
              <label>
                <input
                  type="checkbox"
                  checked={undated}
                  onChange={(e) => {
                    setUndated(e.target.checked)
                    setFilterFolded(new Set())
                    setFilterFolders([])
                  }}
                />
                {t('Only unscheduled', 'Только без даты')}
              </label>
            </div>
          )}
          <div className="side-scroll">
            {mobile && miniCalendar}
            {(mobile || inLists) && mainNavigation}
            <div className="section-title sidebar-lists-heading">
              <span>{inLists ? t('My lists', 'Мои списки') : t('Lists', 'Списки')}</span>
              <button
                type="button"
                tabIndex={0}
                className="add-sidebar-list"
                title={addLabel}
                aria-label={addLabel}
                aria-haspopup="dialog"
                onClick={() => {
                  if (filtering) hideFilter()
                  editList()
                }}
              >
                <Plus aria-hidden />
                <span>{t('Add', 'Добавить')}</span>
              </button>
            </div>
            <div className="sidebar-lists">
              {activeFilter && !folders.length && (
                <p role="status" className="sidebar-empty">
                  {t('No matching lists or tasks', 'Списков и задач не найдено')}
                </p>
              )}
              {folders.map(([folder, lists]) =>
                !folder ? (
                  lists.map(drawList)
                ) : (
                  <section key={folder} className="folder">
                    <div className={'folder-link ' + (activeFolder === folder ? 'selected' : '')}>
                      <button
                        tabIndex={0}
                        className="icon"
                        aria-expanded={!folded.has(folder)}
                        aria-label={
                          (folded.has(folder)
                            ? t('Expand folder', 'Раскрыть папку')
                            : t('Collapse folder', 'Свернуть папку')) +
                          ' ' +
                          folder
                        }
                        onClick={() => {
                          if (folded.has(folder)) folded.delete(folder)
                          else folded.add(folder)
                          if (activeFilter) setFilterFolders([...folded])
                          else change({ collapsed: [...folded] })
                        }}
                      >
                        {folded.has(folder) ? <ChevronRight /> : <ChevronDown />}
                      </button>
                      <button
                        tabIndex={0}
                        className="side-btn"
                        onClick={() => navigate('lists', '', 'all', folder)}
                        aria-description={describe(counts.byFolder.get(folder))}
                        title={folder}
                      >
                        <span className="ellipsis">{folder}</span>
                        {count(counts.byFolder.get(folder))}
                      </button>
                    </div>
                    {!folded.has(folder) && lists.map(drawList)}
                  </section>
                ),
              )}
            </div>
            {!mobile && !inLists && mainNavigation}
            <button
              type="button"
              className="side-btn"
              tabIndex={0}
              aria-haspopup="dialog"
              onClick={openTrash}
            >
              <Trash2 aria-hidden />
              {trashLabel}
            </button>
            {shown('tags') && !activeFilter && inLists && visibleTags.length > 0 && (
              <nav className="tag-nav" aria-label={t('Tags', 'Метки')}>
                <div className="section-title">{t('Tags', 'Метки')}</div>
                {visibleTags.map(([key, tag]) => (
                  <button
                    key={key}
                    className={'side-btn' + (key === selectedTag ? ' selected' : '')}
                    aria-current={key === selectedTag ? 'page' : undefined}
                    aria-description={describe(counts.byTag.get(key))}
                    title={'#' + tag}
                    onClick={() => navigate('lists', '', 'all', '', tag)}
                  >
                    <span className="ellipsis">#{tag}</span>
                    {count(counts.byTag.get(key))}
                  </button>
                ))}
                {visibleTags.length < tags.length && (
                  <button className="plain" onClick={() => setTagLimit((n) => n + 40)}>
                    {t('Show more tags', 'Показать ещё метки')}
                  </button>
                )}
              </nav>
            )}
            {!activeFilter && tools.length > 0 && (
              <div className="sidebar-tools">
                {mobile ? (
                  <div className="section-title">{t('Tools', 'Инструменты')}</div>
                ) : (
                  <button
                    type="button"
                    className="section-title tools-toggle"
                    aria-expanded={toolsOpen}
                    onClick={() => setToolsOpen(!toolsOpen)}
                  >
                    {t('Tools', 'Инструменты')}
                    {toolsOpen ? <ChevronDown /> : <ChevronRight />}
                  </button>
                )}
                {(mobile || toolsOpen) &&
                  tools.map(({ id, title, icon: Icon }) => (
                    <button
                      key={id}
                      tabIndex={0}
                      className={'side-btn ' + (current === id ? 'selected' : '')}
                      aria-current={current === id ? 'page' : undefined}
                      onClick={() => navigate(id)}
                    >
                      <Icon />
                      {t(...title)}
                    </button>
                  ))}
              </div>
            )}
            {!mobile && miniCalendar}
          </div>
          {mobile && <div className="mobile-actions">{headerActions}</div>}
          <div className="side-footer">
            {running}
            {shown('sources') && (
              <button tabIndex={0} className="connect-link" onClick={connections}>
                <Link2 />
                <span className="ellipsis">{t('Connect a source', 'Подключить источник')}</span>
              </button>
            )}
            <button tabIndex={0} className="side-btn" onClick={settings}>
              <Settings2 />
              <span className="ellipsis">{t('Settings', 'Настройки')}</span>
            </button>
          </div>
          <div
            role="separator"
            tabIndex={0}
            className="sidebar-grip"
            {...sizeMenu.trigger}
            aria-orientation="vertical"
            aria-label={t('Sidebar width', 'Ширина боковой панели')}
            aria-valuemin={minWidth}
            aria-valuemax={maxWidth}
            aria-valuenow={currentWidth}
            title={t(
              'Drag to resize. Right-click or press Shift+F10 for sizes. Double-click to reset.',
              'Потяните для изменения ширины. Правый щелчок или Shift+F10 открывает меню, двойной щелчок сбрасывает размер.',
            )}
            onKeyDown={(e) => {
              if (!resize.current) sizeMenu.keyboard(e)
              if (e.key === 'Escape' && resize.current) {
                e.preventDefault()
                e.stopPropagation()
                cancelResize()
                return
              }
              if (resize.current || !['Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return
              e.preventDefault()
              e.stopPropagation()
              const next =
                e.key === 'Home'
                  ? minWidth
                  : e.key === 'End'
                    ? maxWidth
                    : currentWidth +
                      (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : sidebarSize.step)
              change({ sidebarWidth: sidebarWidth(next) })
            }}
            onDoubleClick={() => change({ sidebarWidth: undefined })}
            onPointerDown={(e) => {
              if (e.button !== 0 || !e.isPrimary || resize.current) return
              e.preventDefault()
              e.currentTarget.focus({ preventScroll: true })
              e.currentTarget.setPointerCapture(e.pointerId)
              resize.current = { id: e.pointerId, width: currentWidth, x: e.clientX }
            }}
            onPointerMove={(e) => {
              const start = resize.current
              if (!start || start.id !== e.pointerId) return
              setPreview(sidebarWidth(start.width + e.clientX - start.x))
            }}
            onPointerUp={(e) => {
              const start = resize.current
              if (!start || start.id !== e.pointerId) return
              const next = sidebarWidth(start.width + e.clientX - start.x)
              cancelResize()
              if (next !== start.width) change({ sidebarWidth: next })
            }}
            onPointerCancel={cancelResize}
            onLostPointerCapture={cancelResize}
          />
          {sizeMenu.popup}
        </aside>
      )}
    </>
  )
}
