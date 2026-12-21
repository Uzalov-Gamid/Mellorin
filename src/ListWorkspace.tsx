import { ArrangeTasksIcon } from './ArrangeTasksIcon'
import { ListDay } from './ListDay'
import { ListTime, ScheduleButton, type Schedule, type TimeTarget } from './ListTime'
import './listViews.css'
import { AppSelect, choiceOpen } from './AppSelect'
import { windowDragRegion } from './windowChrome'
import {
  useState,
  type ReactNode,
  useRef,
  useMemo,
  useEffect,
  useLayoutEffect,
  type DragEvent,
  type RefObject,
} from 'react'
import {
  AlarmClock,
  CheckSquare,
  Clock3,
  Flag,
  ListChecks,
  ListPlus,
  Repeat2,
  SlidersHorizontal,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Ellipsis,
  FileText,
  GanttChart,
  GripVertical,
  List as ListIcon,
  PanelLeft,
  Plus,
  Search,
  X,
  Redo2,
  Undo2,
} from 'lucide-react'
import {
  type Snapshot,
  type Day,
  type Occurrence,
  type ListOptions,
  type Section,
  type ListMode,
  type List,
  type Task,
  range,
  distance,
  today,
  sumDays,
  id,
  newTask,
  occurrence,
} from './model'
import { type TaskActions } from './taskActions'
import {
  branchIds,
  catalogue,
  closed,
  columnsFor,
  hierarchy,
  removeSection,
  reorder,
  replaceList,
  saveSection,
  sectionsForList,
  setSections,
  searchKey,
  searchable,
  smartLabels,
  priorityLabels,
  transfer,
  type Column,
} from './lists'
import { Sheet, IconButton, useText } from './ui'
import { listColor } from './colors'
import { meetingFor } from './meeting'
import { MeetingIcon } from './meetingUI'

function listTone(list?: List, task?: Occurrence) {
  const color = task?.color || listColor(list)
  return { '--list-color': color } as React.CSSProperties
}

function ListDot({ list }: { list?: List }) {
  return list ? <span aria-hidden="true" className="list-dot" style={listTone(list)} /> : null
}

function shortDuration(minutes: number, ru: boolean) {
  const h = Math.floor(minutes / 60),
    m = minutes % 60
  return [h && h + (ru ? ' ч' : 'h'), m && m + (ru ? ' мин' : 'm')].filter(Boolean).join(' ')
}

// Only limit the rows mounted in the DOM. Search, counts, selection and
// reordering always operate on the complete list.
const pageSize = 200
const defaultView: ListOptions = {}

function useBatches(scope: string) {
  const [state, setState] = useState({ scope, extra: new Map<string, number>() })
  const extra = (id: string) => (state.scope === scope ? state.extra.get(id) || 0 : 0)
  function more(id: string) {
    setState((previous) => {
      const next = new Map(previous.scope === scope ? previous.extra : undefined)
      next.set(id, (next.get(id) || 0) + pageSize)
      return { scope, extra: next }
    })
  }
  return { extra, more }
}
function ShowMore({
  count,
  total,
  onClick,
  groups = false,
}: {
  count: number
  total: number
  onClick: () => void
  groups?: boolean
}) {
  const { t } = useText()
  if (count >= total) return null
  return (
    <div className="list-more">
      <button className="secondary" type="button" onClick={onClick}>
        {groups ? t('Show more groups', 'Показать ещё группы') : t('Show more', 'Показать ещё')}
      </button>
      <span>
        {count} / {total}
      </span>
    </div>
  )
}

type Props = {
  data: Snapshot
  actions: TaskActions
  initialQuery: string
  reset: number
  sidebarOpen: boolean
  sidebarTrigger: React.RefObject<HTMLButtonElement | null>
}
const modes: ListMode[] = ['list', 'board', 'timeline']
const columnsMime = 'application/x-mellorin-section',
  cardsMime = 'application/x-mellorin-card'

function ViewSettings({
  view,
  change,
  close,
  editing,
  edit,
  chronological,
  anchor,
}: {
  anchor: RefObject<HTMLButtonElement | null>
  view: ListOptions
  change: (v: ListOptions) => void
  close: () => void
  editing: boolean
  edit: () => void
  chronological: boolean
}) {
  const { t } = useText()
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const trigger = anchor.current
    const sheet = body.current?.closest('dialog')
    if (!trigger || !sheet) return
    const align = () => {
      const rect = trigger.getBoundingClientRect()
      const left = Math.max(
        12,
        Math.min(rect.right - sheet.offsetWidth, window.innerWidth - sheet.offsetWidth - 12),
      )
      const top = Math.max(12, Math.min(rect.bottom + 5, window.innerHeight - sheet.offsetHeight - 12))
      sheet.style.setProperty('--view-left', left + 'px')
      sheet.style.setProperty('--view-top', top + 'px')
    }
    const observer = new ResizeObserver(align)
    observer.observe(sheet)
    window.addEventListener('resize', align)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', align)
    }
  }, [anchor])
  return (
    <Sheet title={t('View options', 'Вид списка')} close={close} small>
      <div ref={body} className="dialog-content editor-controls list-view-options">
        <label>
          {t('Group by', 'Группировка')}
          <AppSelect
            data-focus
            aria-label={t('Group by', 'Группировка')}
            value={view.group || 'section'}
            onValueChange={(next) => change({ group: next as ListOptions['group'] })}
          >
            <option value="section">
              {editing ? t('Sections', 'Секции') : t('Lists and sections', 'Списки и секции')}
            </option>
            <option value="none">{t('None', 'Без группировки')}</option>
            <option value="date">{t('Date', 'Дата')}</option>
            <option value="created">{t('Created', 'Создание')}</option>
            <option value="priority">{t('Priority', 'Приоритет')}</option>
            <option value="tag">{t('Tag', 'Тег')}</option>
          </AppSelect>
        </label>
        <label>
          {t('Sort by', 'Сортировка')}
          <AppSelect
            aria-label={t('Sort by', 'Сортировка')}
            value={view.sort || (chronological ? '' : 'manual')}
            onValueChange={(next) =>
              change({
                sort: (next || undefined) as ListOptions['sort'],
                descending: ['priority', 'created', 'modified'].includes(next),
              })
            }
          >
            {chronological && <option value="">{t('Start time', 'Время начала')}</option>}
            <option value="manual">{t('Custom', 'Вручную')}</option>
            <option value="date">{t('Date', 'Дата')}</option>
            <option value="priority">{t('Priority', 'Приоритет')}</option>
            <option value="title">{t('Title', 'Название')}</option>
            <option value="created">{t('Created', 'Создание')}</option>
            <option value="modified">{t('Modified', 'Изменение')}</option>
          </AppSelect>
        </label>
        {view.sort && view.sort !== 'manual' && (
          <label className="toggle">
            <input
              type="checkbox"
              checked={view.descending ?? ['created', 'priority', 'modified'].includes(view.sort)}
              onChange={(e) => change({ descending: e.target.checked })}
            />
            {t('Descending', 'По убыванию')}
          </label>
        )}
        <label className="toggle">
          <input
            type="checkbox"
            checked={!!view.completed}
            onChange={(e) => change({ completed: e.target.checked })}
          />
          {t('Show completed', 'Показать выполненные')}
        </label>
        <label className="toggle">
          <input
            type="checkbox"
            checked={view.details !== false}
            onChange={(e) => change({ details: e.target.checked })}
          />
          {t('Show details', 'Показать подробности')}
        </label>
        <label className="toggle">
          <input
            type="checkbox"
            checked={view.input !== false}
            onChange={(e) => change({ input: e.target.checked })}
          />
          {t('Show input box', 'Быстрый ввод')}
        </label>
        {view.mode === 'board' && (
          <label>
            {t('Column width', 'Ширина колонок')}
            <AppSelect
              aria-label={t('Column width', 'Ширина колонок')}
              value={view.width || 272}
              onValueChange={(next) => change({ width: +next })}
            >
              <option value={216}>{t('Narrow', 'Узкие')}</option>
              <option value={272}>{t('Standard', 'Обычные')}</option>
              <option value={352}>{t('Wide', 'Широкие')}</option>
            </AppSelect>
          </label>
        )}
        {editing && (
          <button className="secondary" onClick={edit}>
            {t('List settings', 'Настройки списка')}
          </button>
        )}
      </div>
      <footer>
        <button className="primary" onClick={close}>
          {t('Done', 'Готово')}
        </button>
      </footer>
    </Sheet>
  )
}

const firstTimelineDay = '1900-01-01',
  lastTimelineDay = '2200-12-18'
function timelineDay(value: Day) {
  return value < firstTimelineDay ? firstTimelineDay : value > lastTimelineDay ? lastTimelineDay : value
}
function isWeekend(d: Day) {
  const day = new Date(d).getUTCDay()
  return day === 0 || day === 6
}
function occupiedDays(o: Occurrence) {
  return Math.max(1, Math.ceil(((o.start ?? 0) + o.duration) / 1440))
}
function timelineOrigin(items: Occurrence[], selected: Set<string>) {
  const day = today()
  let next: Day | undefined, previous: Day | undefined
  for (const item of items) {
    if (!item.date) continue
    if (selected.has(item.key)) return timelineDay(sumDays(item.date, -2))
    const end = sumDays(item.date, occupiedDays(item) - 1)
    if (end < day) {
      if (!previous || end > previous) previous = end
    } else {
      const from = item.date < day ? day : item.date
      if (!next || from < next) next = from
    }
  }
  return timelineDay(sumDays(next || previous || day, -2))
}
function Timeline({
  columns,
  wide,
  schedule,
  add,
  items,
  query,
  open,
  choose,
  selected,
  view,
  change,
  scroll,
  owners,
}: {
  owners: Map<string, List>
  wide: boolean
  schedule?: Schedule
  columns: Column[]
  add?: (col: Column) => void
  items: Occurrence[]
  query: string
  open: (o: Occurrence) => void
  choose: (d: Day) => void
  selected: Set<string>
  view: ListOptions
  change: (patch: ListOptions) => void
  scroll: RefObject<HTMLDivElement | null>
}) {
  const { t, format, time, ru } = useText()
  const [origin] = useState(() => timelineOrigin(items, selected))
  const start = timelineDay(view.timelineStart || origin)
  const length = view.timelineDays ?? (wide && !view.timelineStart && !view.timelineLeft ? 7 : 14)
  const days = range(start, length)
  const [collapsed, toggleCollapsed] = useState<Set<string>>(() => new Set())
  const weekends = new Set(days.filter(isWeekend))
  const now = today()
  const { extra, more } = useBatches(JSON.stringify([start, query, length]))
  const scheduledLimit = pageSize + extra('scheduled')
  const undatedLimit = pageSize + extra('undated')
  const scheduled = useMemo(
    () =>
      items
        .flatMap((o) => {
          if (!o.date) return []
          const offset = distance(start, o.date)
          const end = offset + occupiedDays(o)
          return end > 0 && offset < length
            ? [
                {
                  o,
                  from: Math.max(0, offset),
                  to: Math.min(length, end),
                  first: o.date,
                  last: sumDays(o.date, occupiedDays(o) - 1),
                },
              ]
            : []
        })
        .sort((a, b) => a.first.localeCompare(b.first) || (a.o.start ?? -1) - (b.o.start ?? -1)),
    [items, start, length],
  )
  const unscheduled = useMemo(() => items.filter((o) => !o.date), [items])
  const persist = useRef(change)
  const timer = useRef(0)
  useLayoutEffect(() => {
    persist.current = change
  })
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollLeft = view.timelineLeft || 0
    return () => clearTimeout(timer.current)
  }, [scroll])
  function move(day: Day) {
    clearTimeout(timer.current)
    change({
      timelineStart: timelineDay(day),
      timelineDays: length,
      timelineLeft: scroll.current?.scrollLeft || 0,
    })
  }
  function resize(value: 7 | 14) {
    if (value === length) return
    clearTimeout(timer.current)
    if (scroll.current) scroll.current.scrollLeft = 0
    change({ timelineStart: start, timelineLeft: 0, timelineDays: value })
  }
  // Section order follows the list and the board. A task may have several
  // tags, so the timeline still plots each occurrence only once.
  const owner = useMemo(() => {
    const map = new Map<string, Column>()
    for (const c of columns) for (const entry of c.items) if (!map.has(entry.key)) map.set(entry.key, c)
    return map
  }, [columns])
  function rowsBySection<T>(
    part: 'timed' | 'undated',
    rows: T[],
    occ: (v: T) => Occurrence,
    render: (v: T) => ReactNode,
  ) {
    if (view.group === 'none') return rows.map(render)
    const groups = new Map<Column, T[]>()
    const other: T[] = []
    for (const item of rows) {
      const col = owner.get(occ(item).key)
      if (!col) {
        other.push(item)
        continue
      }
      const existing = groups.get(col)
      if (existing) existing.push(item)
      else groups.set(col, [item])
    }
    const result: ReactNode[] = []
    for (const c of columns) {
      const values = groups.get(c)
      if (!values) continue
      const token = JSON.stringify([part, view.group, c.id])
      const folded = collapsed.has(token)
      result.push(
        <div className="time-heading" key={'heading:' + token}>
          <button
            type="button"
            aria-expanded={!folded}
            aria-label={
              t('Collapse or expand ', 'Свернуть или раскрыть ') +
              c.title +
              ' · ' +
              (part === 'timed' ? t('Scheduled', 'В плане') : t('No date', 'Без даты'))
            }
            onClick={() => {
              const next = new Set(collapsed)
              if (folded) next.delete(token)
              else next.add(token)
              toggleCollapsed(next)
            }}
          >
            {folded ? <ChevronRight /> : <ChevronDown />}
            <strong className="ellipsis">{c.title}</strong>
            <small>{values.length}</small>
          </button>
          {add && part === 'timed' && (
            <IconButton label={t('New task in ', 'Новая задача · ') + c.title} onClick={() => add(c)}>
              <Plus />
            </IconButton>
          )}
        </div>,
      )
      if (!folded) result.push(...values.map(render))
    }
    return [...result, ...other.map(render)]
  }
  const dates = new Map<Day, string>()
  function short(d: Day) {
    if (!dates.has(d)) dates.set(d, format(d, { month: 'short', day: 'numeric' }))
    return dates.get(d)
  }
  return (
    <div
      className="timeline"
      data-range={length}
      style={{ '--timeline-days': length } as React.CSSProperties}
    >
      <div className="timeline-controls">
        <IconButton
          label={
            length === 7
              ? t('Previous week', 'Предыдущая неделя')
              : t('Previous two weeks', 'Предыдущие две недели')
          }
          disabled={start <= firstTimelineDay}
          onClick={() => move(sumDays(start, -length))}
        >
          <ChevronLeft />
        </IconButton>
        <button className="secondary" onClick={() => move(sumDays(today(), -2))}>
          {t('Today', 'Сегодня')}
        </button>
        <IconButton
          label={
            length === 7
              ? t('Next week', 'Следующая неделя')
              : t('Next two weeks', 'Следующие две недели')
          }
          disabled={start >= lastTimelineDay}
          onClick={() => move(sumDays(start, length))}
        >
          <ChevronRight />
        </IconButton>
        <b aria-live="polite">
          {short(start)} –{' '}
          {format(days[length - 1], { month: 'short', day: 'numeric', year: 'numeric' })}
        </b>
        <div className="timeline-range" role="group" aria-label={t('Timeline range', 'Диапазон шкалы')}>
          {([7, 14] as const).map((days) => (
            <button type="button" key={days} aria-pressed={days === length} onClick={() => resize(days)}>
              {days} {t('days', 'дней')}
            </button>
          ))}
        </div>
      </div>
      <div
        className={time(1439).length > 5 ? 'time-scroll long-hours' : 'time-scroll'}
        ref={scroll}
        onScroll={(e) => {
          const left = Math.round(Math.max(0, e.currentTarget.scrollLeft))
          clearTimeout(timer.current)
          if (left !== (view.timelineLeft || 0))
            timer.current = window.setTimeout(
              () => persist.current({ timelineLeft: left, timelineStart: start, timelineDays: length }),
              180,
            )
        }}
      >
        <div className="time-axis">
          <strong>{t('Task', 'Задача')}</strong>
          {days.map((d) => (
            <button
              key={d}
              title={short(d)}
              className={weekends.has(d) ? 'rest-day' : ''}
              aria-label={format(d, { dateStyle: 'full' })}
              aria-current={d === now ? 'date' : undefined}
              onClick={() => choose(d)}
            >
              {format(d, { weekday: 'short' })}
              <b>{+d.slice(8)}</b>
            </button>
          ))}
        </div>
        {rowsBySection(
          'timed',
          scheduled.slice(0, scheduledLimit),
          (r) => r.o,
          ({ o, from, to, first, last }) => {
            const meeting = meetingFor(o, false, ru)
            const title = meeting?.title ?? o.title
            const provider = meeting?.links[0].provider
            return (
              <div
                key={o.key}
                data-meeting={provider}
                style={listTone(owners.get(o.list), o)}
                className={
                  'time-row' + (selected.has(o.key) ? ' marked' : '') + (closed(o) ? ' finished' : '')
                }
              >
                <div className="time-caption">
                  <button
                    className="time-name"
                    title={title}
                    aria-label={title}
                    aria-description={provider}
                    aria-pressed={selected.has(o.key)}
                    onClick={() => open(o)}
                  >
                    <ListDot list={owners.get(o.list)} />
                    {provider && <MeetingIcon provider={provider} />}
                    <span className="ellipsis">{title}</span>
                  </button>
                  {!!o.duration && <small>{shortDuration(o.duration, ru)}</small>}
                  {schedule && <ScheduleButton item={o} title={title} schedule={schedule} />}
                </div>
                {days.map((d, i) => (
                  <i
                    key={d}
                    style={{ gridColumn: i + 2 }}
                    className={d === now ? 'now' : weekends.has(d) ? 'rest-day' : ''}
                  />
                ))}
                <button
                  className="time-bar"
                  aria-description={
                    short(first) +
                    (last === first ? '' : ' – ' + short(last)) +
                    (o.start !== null ? ' · ' + time(o.start) : '')
                  }
                  aria-label={title}
                  aria-pressed={selected.has(o.key)}
                  style={{ gridColumn: from + 2 + ' / ' + (to + 2) }}
                  onClick={() => open(o)}
                >
                  <span className="ellipsis">
                    {o.start == null ? t('All day', 'Весь день') : time(o.start)}
                  </span>
                </button>
              </div>
            )
          },
        )}
        <ShowMore count={scheduledLimit} total={scheduled.length} onClick={() => more('scheduled')} />
        {!scheduled.length && (
          <p className="hint">
            {length === 7
              ? t('No entries this week.', 'На эту неделю пока ничего не запланировано.')
              : t('No entries in these two weeks.', 'На эти две недели пока ничего не запланировано.')}
          </p>
        )}
      </div>
      {unscheduled.length > 0 && (
        <div className="time-unscheduled">
          <strong>
            {t('No date', 'Без даты')}
            <small>{unscheduled.length}</small>
          </strong>
          {rowsBySection(
            'undated',
            unscheduled.slice(0, undatedLimit),
            (o) => o,
            (o) => {
              const meeting = meetingFor(o, view.details !== false, ru)
              const provider = meeting?.links[0].provider
              const title = meeting?.title ?? o.title
              const note = meeting?.preview ?? o.notes
              return (
                <div key={o.key} className="time-floating">
                  <button
                    aria-label={title}
                    className={'side-btn' + (closed(o) ? ' finished' : '')}
                    data-meeting={provider}
                    aria-description={provider}
                    aria-pressed={selected.has(o.key)}
                    onClick={() => open(o)}
                  >
                    <ListDot list={owners.get(o.list)} />
                    {provider && <MeetingIcon provider={provider} />}
                    <span className="time-copy">
                      <span>{title}</span>
                      {view.details !== false && note && <small className="ellipsis">{note}</small>}
                      {view.details !== false && !!o.tags.length && (
                        <small className="ellipsis">{o.tags.map((tag) => '#' + tag).join(' ')}</small>
                      )}
                    </span>
                  </button>
                  {!!o.duration && (
                    <small>
                      <Clock3 />
                      {shortDuration(o.duration, ru)}
                    </small>
                  )}
                  {schedule && <ScheduleButton item={o} title={title} schedule={schedule} />}
                </div>
              )
            },
          )}
          <ShowMore count={undatedLimit} total={unscheduled.length} onClick={() => more('undated')} />
        </div>
      )}
    </div>
  )
}

// Browsers that turn Shift + wheel into a horizontal gesture already handle it.
// Only translate the remaining vertical form, while the board can still move.
function boardScroll(this: HTMLDivElement, e: WheelEvent) {
  if (
    e.defaultPrevented ||
    !e.cancelable ||
    !e.shiftKey ||
    e.altKey ||
    e.metaKey ||
    e.ctrlKey ||
    e.deltaX ||
    !e.deltaY
  )
    return
  if (
    e.target instanceof HTMLElement &&
    (e.target.isContentEditable ||
      e.target.closest(
        'input,textarea,.app-select,.choice-popup,[popover],[role="dialog"],[role="menu"]',
      ))
  )
    return
  if (this.scrollWidth <= this.clientWidth) return
  const style = getComputedStyle(this)
  const unit =
    e.deltaMode === 1
      ? parseFloat(style.lineHeight) || parseFloat(style.fontSize) || 16
      : e.deltaMode === 2
        ? this.clientWidth
        : 1
  const left = this.scrollLeft
  this.scrollLeft += e.deltaY * unit
  if (this.scrollLeft !== left) e.preventDefault()
}
type DragSource =
  | { type: 'section'; id: string }
  | { type: 'card'; id: string; nested: boolean; list: string; section?: string }
type DropTarget = { mark: string; before?: string }
type Draft = { title: string; notes: string }
type SectionDialog = { before?: string; edit?: Section; position?: number; choosePosition?: boolean }
export default function Lists({
  data,
  actions: a,
  initialQuery,
  reset,
  sidebarOpen,
  sidebarTrigger,
}: Props) {
  const { t, ru, when, time } = useText()
  const prefs = data.settings[0]
  const list = data.lists.find((l) => l.id === prefs.selectedList && !l.archived)
  const folder =
    !list &&
    prefs.selectedFolder &&
    (data.lists.some((l) => !l.archived && l.folder === prefs.selectedFolder) ||
      prefs.savedFolders?.includes(prefs.selectedFolder))
      ? prefs.selectedFolder
      : undefined
  const tag = !list && !folder ? prefs.selectedTag : undefined
  const tagKey = searchKey(tag || '')
  const smart = list || folder || tag ? 'all' : prefs.smart || 'all'
  const key = list
    ? 'list:' + list.id
    : folder
      ? 'folder:' + folder
      : tag
        ? 'tag:' + tagKey
        : 'smart:' + smart
  const view =
    (list
      ? list.view
      : (prefs.listViews?.[key] ?? (smart === 'all' && !folder && !tag ? prefs.listView : undefined))) ||
    defaultView
  const mode = view.mode || 'list',
    board = mode === 'board'
  const custom = view.sort === 'manual' || (!view.sort && smart !== 'today')
  const sections = !view.group || view.group === 'section'
  const heading = list?.title || folder || (tag ? '#' + tag : t(...smartLabels[smart]))
  const [settings, setSettings] = useState(false)
  const [section, setSection] = useState<SectionDialog | null>(null)
  const [name, setName] = useState('')
  const [query, setQuery] = useState(initialQuery)
  const fold = useMemo(() => new Set(view.folded || []), [view.folded])
  const [picked, pick] = useState(new Set<string>())
  const [day, chooseDay] = useState<Day>()
  const [targetTime, schedule] = useState<TimeTarget>()
  const [recent, setRecent] = useState(new Map<string, Occurrence>())
  const [editing, setEditing] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [input, setInput] = useState<string | null>(null)
  const [drop, setDrop] = useState('')
  const [move, setMove] = useState<{
    tasks: Task[]
    lists: Snapshot['lists']
    next: Task[]
    count: number
    destination: string
  } | null>(null)
  const staleMove = move && (data.tasks !== move.tasks || data.lists !== move.lists)
  const drag = useRef<DragSource | null>(null)
  const timelineScroll = useRef<HTMLDivElement>(null)
  const vertical = useRef(new Map<string, number>())
  const scroller = useRef<HTMLDivElement>(null)
  const scroll = useRef(new Map<string, [number, number]>())
  const single = useRef(0)
  const filter = useRef<HTMLInputElement>(null)
  const optionsButton = useRef<HTMLButtonElement>(null)
  const activeLists = useMemo(
    () => data.lists.filter((l) => !l.archived && (!folder || l.folder === folder)),
    [data.lists, folder],
  )
  const emptyFolder = !!folder && !activeLists.length
  const titleIndex = useMemo(() => new Map(activeLists.map((l) => [l.id, l])), [activeLists])
  const generated = useMemo(() => {
    const items = catalogue(data, smart)
    if (!recent.size) return items
    const tasks = new Map(data.tasks.map((task) => [task.id, task]))
    const held = new Map<string, Occurrence>()
    // A just-completed entry can be reopened until the user leaves this scope.
    // Reload its status from the current snapshot so undo, other windows and
    // removed occurrences all take precedence over this local display state.
    for (const entry of recent.values()) {
      const task = tasks.get(entry.id)
      if (!task || task.list !== entry.list || (entry.original && task.skip[entry.original] === null))
        continue
      const current = occurrence(task, task.rule ? entry.original : task.date)
      if (current.done) held.set(current.key, current)
    }
    const ids = new Set([...held.values()].map((item) => item.id))
    return [
      ...items.filter((item) => !held.has(item.key) && !(smart === 'all' && ids.has(item.id))),
      ...held.values(),
    ]
  }, [data.tasks, data.lists, smart, recent])
  const needle = searchKey(query.startsWith('#') ? query.slice(1) : query)
  const rows = useMemo(
    () =>
      generated.filter(
        (o) =>
          (!list || o.list === list.id) &&
          titleIndex.has(o.list) &&
          (!tagKey || o.tags.some((value) => searchKey(value) === tagKey)) &&
          (view.completed ||
            smart === 'completed' ||
            smart === 'abandoned' ||
            !closed(o) ||
            recent.has(o.key)) &&
          (!query ||
            (query.startsWith('#')
              ? o.tags.some((tag) => searchKey(tag) === needle)
              : query.startsWith('folder:')
                ? titleIndex.get(o.list)?.folder === query.slice(7)
                : searchable(o).includes(needle))),
      ),
    [generated, list, view.completed, smart, query, needle, tagKey, titleIndex, recent],
  )
  const columns = useMemo(
    () => columnsFor(data, rows, list, view, ru, today(), folder),
    [data.tasks, data.lists, rows, list, view, mode, ru, folder],
  )
  const selected = useMemo(
    () => (picked.size ? rows.filter((o) => picked.has(o.key)) : []),
    [rows, picked],
  )
  const shown = useMemo(() => {
    if (mode === 'timeline') return []
    if (query && columns.length > pageSize) return columns.filter((c) => c.items.length)
    return board ? columns : columns.filter((c) => c.items.length || (!!list && sections))
  }, [board, mode, columns, list, sections, query])
  const lineKey = JSON.stringify([key, mode, view.group || 'section'])
  const { extra, more } = useBatches(
    JSON.stringify([lineKey, query, view.sort, view.descending, view.completed]),
  )
  const groupLimit = pageSize + extra('groups')
  const listLimit = pageSize + extra('list')
  const orderedSections = useMemo(() => (list ? sectionsForList(list, ru) : []), [list, ru])
  const sectionIndex = useMemo(
    () => new Map(orderedSections.map((section) => [section.id, section])),
    [orderedSections],
  )
  const { groups, total, boardLimit } = useMemo(() => {
    let total = 0
    const groups = shown.slice(0, groupLimit).map((c) => {
      const token = foldKey(c)
      const collapsed = fold.has(token)
      const tree = collapsed ? [] : hierarchy(c.items, !c.items.some((item) => item.parent))
      const visible: Array<{ o: Occurrence; depth: number; hasChildren: boolean }> = []
      let hiddenDepth = Infinity
      for (let index = 0; index < tree.length; index++) {
        const { o, depth } = tree[index]
        if (depth > hiddenDepth) continue
        const hasChildren = (tree[index + 1]?.depth ?? -1) > depth
        hiddenDepth = hasChildren && fold.size && fold.has(foldKey(c, o.key)) ? depth : Infinity
        visible.push({ o, depth, hasChildren })
      }
      const count =
        view.completed || smart === 'completed' || smart === 'abandoned'
          ? c.items.length
          : c.items.reduce((n, o) => (closed(o) ? n : n + 1), 0)
      const offset = total
      total += visible.length
      return { c, token, collapsed, count, visible, offset }
    })
    // Cap a wide board as well. Loading extra groups should never take
    // previously mounted cards away from the earlier columns.
    const occupied = shown.reduce((n, c) => (c.items.length ? n + 1 : n), 0)
    const boardLimit =
      rows.length <= pageSize || occupied <= 3
        ? pageSize
        : Math.max(1, Math.floor((3 * pageSize) / occupied))
    return { groups, total, boardLimit }
  }, [shown, fold, view.group, view.completed, smart, groupLimit, rows.length])
  function saveView(patch: ListOptions) {
    const changed = {
      ...view,
      ...(timelineScroll.current && patch.mode
        ? { timelineLeft: Math.max(0, Math.round(timelineScroll.current.scrollLeft)) }
        : {}),
      ...patch,
    }
    a.update(
      list
        ? replaceList(data, { ...list, view: changed })
        : { ...data, settings: [{ ...prefs, listViews: { ...prefs.listViews, [key]: changed } }] },
    )
  }
  function toggleFold(token: string) {
    const next = new Set(fold)
    if (next.has(token)) next.delete(token)
    else next.add(token)
    saveView({ folded: [...next] })
  }
  function foldKey(c: Column, task?: string) {
    return JSON.stringify([view.group || 'section', c.id, task])
  }
  function draftKey(c?: Pick<Column, 'id'>) {
    return JSON.stringify([key, view.group || 'section', c?.id])
  }
  useEffect(() => {
    pick((previous) => (previous.size ? new Set() : previous))
    setRecent((previous) => (previous.size ? new Map() : previous))
    setEditing(false)
    setInput(null)
    setQuery(initialQuery)
    setSection(null)
    setMove(null)
    setSettings(false)
    schedule(undefined)
  }, [key, reset])
  useLayoutEffect(() => {
    const target = scroller.current
    if (!target) return
    const saved = scroll.current.get(lineKey) || [0, 0]
    target.scrollTop = saved[0]
    target.scrollLeft = saved[1]
    if (board) target.addEventListener('wheel', boardScroll, { passive: false })
    return () => {
      scroll.current.set(lineKey, [target.scrollTop, target.scrollLeft])
      target.removeEventListener('wheel', boardScroll)
      clearTimeout(single.current)
    }
  }, [lineKey, board])
  useLayoutEffect(() => {
    if (!board) return
    for (const element of scroller.current?.querySelectorAll<HTMLElement>('.card-stream[data-column]') ||
      []) {
      const value = vertical.current.get(lineKey + element.dataset.column)
      if (value !== undefined) element.scrollTop = value
    }
  }, [lineKey, board, fold])
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector('dialog[open]') ||
        choiceOpen() ||
        (e.target instanceof Element &&
          e.target.closest('.sidebar-grip,.day-grip,.app-select,.choice-popup'))
      )
        return
      if (e.key === 'Escape' && e.target instanceof HTMLElement && e.target.closest('.list-capture'))
        return
      if (e.key === 'Escape') {
        if (editing || picked.size) {
          setEditing(false)
          pick(new Set())
        } else if (query) setQuery('')
        else return
        e.preventDefault()
      }
      if (e.target instanceof HTMLElement && e.target.closest('input,textarea')) return
      if (e.code === 'KeyA' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        setEditing(true)
        pick(new Set(rows.map((o) => o.key)))
      }
    }
    window.addEventListener('keydown', handle, true)
    return () => window.removeEventListener('keydown', handle, true)
  })
  function complete(item: Occurrence) {
    const held = new Map(recent)
    if (closed(item)) held.delete(item.key)
    else held.set(item.key, item)
    setRecent(held)
    a.complete(item)
  }
  function toggle(key: string) {
    const next = new Set(picked)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    pick(next)
  }
  function showSection(opts: SectionDialog) {
    setName(opts.edit?.title || '')
    setSection(opts)
  }
  const staleSection = section?.edit
    ? sectionIndex.get(section.edit.id)?.title !== section.edit.title
    : section?.before !== undefined && !sectionIndex.has(section.before)
  const remaining = section?.edit && orderedSections.find((s) => s.id !== section.edit?.id)
  const validSectionName =
    board && !section?.edit ? /[^\s\p{Default_Ignorable_Code_Point}]/u.test(name) : !!name.trim()
  function save() {
    if (!validSectionName || !section || !list || staleSection) return
    const changed = saveSection(
      { ...list, sections: orderedSections },
      { id: section.edit?.id ?? id(), title: name.trim() },
      section.before,
    )
    if (section.edit && section.position !== undefined) {
      const sections = changed.sections.slice()
      const current = sections.findIndex((item) => item.id === section.edit?.id)
      const item = sections.splice(current, 1)[0]
      sections.splice(section.position, 0, item)
      changed.sections = sections
    }
    const updated = setSections(data, list, changed.sections)
    const implicit = changed.sections.findIndex((s) => !s.id)
    if (implicit >= 0) {
      // The first edit gave the temporary column a persistent ID.
      const saved = updated.lists.find((l) => l.id === list.id)!.sections![implicit]
      const oldKey = draftKey({ id: '' })
      const newKey = draftKey(saved)
      if (drafts[oldKey]) setDrafts({ ...drafts, [newKey]: drafts[oldKey] })
      if (input === oldKey) setInput(newKey)
    }
    a.commit(updated, t('Section saved', 'Секция сохранена'))
    setSection(null)
  }
  const editingSections = list && sections
  function initial(c?: Column): Partial<Task> {
    const listId =
      list?.id ||
      c?.list ||
      activeLists.find((l) => l.id === prefs.defaultListId)?.id ||
      activeLists[0].id
    const patch: Partial<Task> = { list: listId }
    if (tag) patch.tags = [tag]
    else if (!c && query.startsWith('#') && query.slice(1).trim()) patch.tags = [query.slice(1).trim()]
    if (c) {
      if (sections && c.section) patch.section = c.section
      if (view.group === 'priority') patch.priority = +c.id
      if (view.group === 'tag' && c.id)
        patch.tags = tag && searchKey(c.id) !== tagKey ? [tag, c.id] : [c.id]
      if (view.group === 'date' && ['1', '2', '3', '4'].includes(c.id))
        patch.date = sumDays(today(), c.id === '4' ? 8 : +c.id - 1)
    }
    if (!list && ['today', 'tomorrow', 'week'].includes(smart))
      patch.date = sumDays(today(), smart === 'tomorrow' ? 1 : 0)
    return patch
  }
  function capture(c?: Column) {
    const which = draftKey(c)
    if (view.input === false && input !== which) return null
    const draft = drafts[which] || { title: '', notes: '' }
    const set = (v: Partial<Draft>) => setDrafts((d) => ({ ...d, [which]: { ...draft, ...v } }))
    const expanded = board && (input === which || !!draft.notes)
    function cancel() {
      set({ title: '', notes: '' })
      setInput(null)
    }
    return (
      <form
        data-draft={which}
        className={'capture list-capture' + (expanded ? ' expanded' : '')}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            ;(e.target as HTMLElement).blur()
            cancel()
          }
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            e.stopPropagation()
            if (!e.repeat) e.currentTarget.requestSubmit()
          }
        }}
        onSubmit={(e) => {
          e.preventDefault()
          if (!draft.title.trim()) return
          const init = initial(c)
          a.capture({
            ...newTask(init.list!, null, null, draft.title.trim(), prefs.layer || 1),
            ...init,
            notes: draft.notes,
          })
          set({ title: '', notes: '' })
          setQuery('')
          if (board || view.input === false) {
            if (
              document.activeElement instanceof HTMLElement &&
              e.currentTarget.contains(document.activeElement)
            )
              document.activeElement.blur()
            setInput(null)
          } else e.currentTarget.querySelector('input')?.focus()
        }}
      >
        <span aria-hidden="true" className="capture-indicator" />
        <input
          maxLength={500}
          aria-label={c ? t('Add to ', 'Добавить в ') + c.title : t('Quick add', 'Быстрая задача')}
          placeholder={t('Add a task', 'Добавить задачу')}
          value={draft.title}
          onFocus={() => setInput(which)}
          onChange={(e) => set({ title: e.target.value })}
        />
        {!expanded && (
          <button
            className="icon"
            aria-label={t('Save task', 'Сохранить задачу')}
            disabled={!draft.title.trim()}
          >
            <Check />
          </button>
        )}
        {expanded && (
          <>
            <textarea
              rows={2}
              maxLength={100000}
              aria-label={t('Description', 'Описание')}
              placeholder={t('Description', 'Описание')}
              value={draft.notes}
              onFocus={() => setInput(which)}
              onChange={(e) => set({ notes: e.target.value })}
            />
            <div className="draft-actions">
              <button type="button" className="plain" onClick={cancel}>
                {t('Cancel task', 'Отменить ввод')}
              </button>
              <button
                type="submit"
                className="primary"
                aria-label={t('Save task', 'Сохранить задачу')}
                disabled={!draft.title.trim()}
              >
                {t('Add', 'Добавить')}
              </button>
            </div>
          </>
        )}
      </form>
    )
  }
  function makeInput(c: Column) {
    const which = draftKey(c)
    setInput(which)
    requestAnimationFrame(() => {
      for (const form of scroller.current?.querySelectorAll<HTMLFormElement>('.list-capture') || []) {
        if (form.dataset.draft === which) {
          form.querySelector('input')?.focus()
          break
        }
      }
    })
  }
  function stopDrag() {
    drag.current = null
    setDrop('')
  }
  function destination(e: DragEvent<HTMLElement>, c: Column): DropTarget | undefined {
    const source = drag.current
    if (!source || e.altKey || !sections) return
    if (source.type === 'section') {
      if (!editingSections || !c.section || source.id === c.section) return
      const rect = e.currentTarget.getBoundingClientRect()
      const after = board
        ? e.clientX >= rect.left + rect.width / 2
        : e.clientY >= rect.top + rect.height / 2
      const all = list.sections || []
      const anchor = all.findIndex((section) => section.id === c.section)
      return {
        mark: (after ? 'right:' : 'left:') + c.id,
        before: after ? all[anchor + 1]?.id : c.section,
      }
    }
    if (!c.list) return
    const same = source.list === c.list && source.section === c.section
    if (same && (source.nested || !custom)) return
    const target = e.target instanceof Element ? e.target.closest<HTMLElement>('.list-card') : null
    if (!custom || !target) return { mark: 'col:' + c.id }
    // Children travel with their parent. Never leave a root drop point between them.
    let top = target
    while (top.dataset.depth !== '0' && top.previousElementSibling instanceof HTMLElement)
      top = top.previousElementSibling
    if (top.dataset.id === source.id) return
    const rect = top.getBoundingClientRect()
    if (e.clientY < rect.top + rect.height / 2)
      return { mark: 'before:' + top.dataset.key, before: top.dataset.id }
    let end = top
    while (
      end.nextElementSibling instanceof HTMLElement &&
      end.nextElementSibling.classList.contains('list-card') &&
      end.nextElementSibling.dataset.depth !== '0'
    )
      end = end.nextElementSibling
    const next = end.nextElementSibling as HTMLElement | null
    return {
      mark: 'after:' + end.dataset.key,
      before: next?.dataset.id ?? end.parentElement?.dataset.nextId,
    }
  }
  function dropAt(e: DragEvent<HTMLElement>, c: Column) {
    const source = drag.current
    const target = destination(e, c)
    stopDrag()
    if (!target || !source) return
    e.preventDefault()
    e.stopPropagation()
    if (source.type === 'section') {
      const section = sectionIndex.get(source.id)
      if (
        !section ||
        !list ||
        target.before === section.id ||
        e.dataTransfer.getData(columnsMime) !== source.id
      )
        return
      const sections = reorder(list.sections || [], section, target.before)
      a.commit(setSections(data, list, sections), t('Sections reordered', 'Порядок секций изменён'))
      return
    }
    if (!c.list || e.dataTransfer.getData(cardsMime) !== source.id) return
    const entries = selected.some((x) => x.id === source.id) ? selected : [source]
    const items = [...new Set(entries.map((o) => o.id))]
    const owner = titleIndex.get(c.list)
    if (!owner) return
    const moving = branchIds(data.tasks, items, owner)
    // An individually moved occurrence may be returning to its master's
    // column. Compare the visible source as well as the stored master.
    const relocated = new Set(
      entries
        .filter((o) => o.list !== c.list || (o.section || owner.sections?.[0]?.id) !== c.section)
        .map((o) => o.id),
    )
    const next = transfer(data, items, c.list, c.section, target.before, !custom, { moving, relocated })
    if (next === data) return
    const series = data.tasks.filter((task) => task.rule && moving.has(task.id))
    if (series.length) {
      // The order and section belong to a whole series, never to its date.
      setMove({
        tasks: data.tasks,
        lists: data.lists,
        next: next.tasks,
        count: series.length,
        destination: c.title,
      })
      return
    }
    a.commit(next, t('Task moved', 'Задача перенесена'))
    pick(new Set())
  }
  function allow(e: DragEvent<HTMLElement>, column: Column) {
    const target = destination(e, column)
    if (!target) {
      setDrop('')
      return
    }
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    setDrop(target.mark)
  }
  const dates = new Map<Day, string>()
  function dayLabel(day: Day) {
    if (!dates.has(day)) dates.set(day, when(day))
    return dates.get(day)
  }
  function card(o: Occurrence, depth: number, hasChildren: boolean, token: string, owner?: string) {
    const l = titleIndex.get(o.list)
    const details = view.details !== false
    const checked = picked.has(o.key)
    // Resolve only the mounted batch. Search and sorting use the original fields.
    const meeting = meetingFor(o, details, ru)
    const title = meeting?.title ?? o.title
    const notes = meeting?.preview ?? o.notes
    const provider = meeting?.links[0].provider
    const listMeta = !list && l && owner !== o.list
    const hasMeta =
      listMeta || o.showRepeatIcon || o.checks.length || o.tags.length || o.priority || o.reminder
    const late = !closed(o) && !!o.date && o.date < today()
    const absoluteTime = o.start === null ? '' : time(o.start)
    const range =
      absoluteTime && !board && o.duration && o.duration < 1440
        ? absoluteTime + ' – ' + time((o.start! + o.duration) % 1440)
        : absoluteTime
    return (
      <article
        key={o.key}
        data-key={o.key}
        data-id={o.id}
        data-meeting={provider}
        data-depth={depth}
        className={
          'list-card' +
          (closed(o) ? ' finished' : '') +
          (checked ? ' marked' : '') +
          (drop === 'before:' + o.key ? ' insert' : drop === 'after:' + o.key ? ' insert-after' : '')
        }
        style={{ ...listTone(l, o), marginInlineStart: Math.min(depth, 5) * 14 }}
        draggable
        onDragStart={(e) => {
          if (e.altKey || (e.target as HTMLElement).closest('.tick,.icon,input,textarea')) {
            e.preventDefault()
            return
          }
          drag.current = null
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('application/x-mellorin', o.id)
          e.dataTransfer.setData('application/x-mellorin-key', o.key)
          if (sections) {
            drag.current = {
              type: 'card',
              id: o.id,
              nested: depth > 0,
              list: o.list,
              section: o.section || l?.sections?.[0]?.id,
            }
            e.dataTransfer.setData(cardsMime, o.id)
          }
        }}
        onDragEnd={stopDrag}
        onContextMenu={(e) => {
          e.preventDefault()
          a.menu(o, e.clientX, e.clientY)
        }}
      >
        {editing ? (
          <input
            type="checkbox"
            checked={checked}
            aria-label={t('Select ', 'Выбрать ') + title}
            onChange={() => toggle(o.key)}
          />
        ) : o.kind === 'task' ? (
          <button
            className={'tick' + (closed(o) ? ' done' : '')}
            style={listTone(l)}
            aria-label={
              (closed(o) ? t('Reopen ', 'Открыть снова ') : t('Complete ', 'Завершить ')) + title
            }
            aria-pressed={closed(o)}
            onClick={() => complete(o)}
          >
            {o.done ? <Check /> : o.abandoned ? <X /> : null}
          </button>
        ) : o.kind === 'note' ? (
          <span className="card-kind" title={t('Note', 'Заметка')}>
            <FileText size={15} />
          </span>
        ) : (
          <span className="card-kind" title={t('Event', 'Событие')}>
            <CalendarDays size={15} />
          </span>
        )}
        <button
          className="card-title"
          aria-label={title}
          aria-description={provider}
          onKeyDown={(e) => {
            if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
            e.preventDefault()
            const box = e.currentTarget.getBoundingClientRect()
            a.menu(o, box.left, box.bottom)
          }}
          onClick={(e) => {
            if (editing || e.ctrlKey || e.metaKey || e.shiftKey) {
              setEditing(true)
              toggle(o.key)
              return
            }
            clearTimeout(single.current)
            if (e.detail === 0) a.open(o)
            else if (e.detail === 1) single.current = window.setTimeout(() => a.open(o), 235)
          }}
          onDoubleClick={() => {
            clearTimeout(single.current)
            if (!editing) a.inspect(o)
          }}
        >
          <span className="card-copy">
            <span className="card-line">
              {provider && <MeetingIcon provider={provider} />}
              {title}
            </span>
            {details && notes && <span className="card-notes">{notes}</span>}
            {details && !!hasMeta && (
              <span className="card-attributes">
                {listMeta && (
                  <span className="card-owner">
                    <ListDot list={l} /> {l.title}
                  </span>
                )}
                {o.showRepeatIcon && (
                  <span title={t('Repeating task', 'Повторяющаяся задача')}>
                    <Repeat2 aria-hidden="true" />
                  </span>
                )}
                {o.reminder && (
                  <span title={t('Reminder', 'Напоминание')}>
                    <AlarmClock aria-hidden="true" />
                  </span>
                )}
                {o.checks.length > 0 && (
                  <span title={t('Checklist', 'Чек-лист')}>
                    <ListChecks aria-hidden="true" />
                    {o.checks.filter((c) => c.done).length}/{o.checks.length}
                    {board && (
                      <progress
                        aria-label={t('Checklist', 'Чек-лист')}
                        max={o.checks.length}
                        value={o.checks.filter((c) => c.done).length}
                      />
                    )}
                  </span>
                )}
                {o.tags.map((tag) => (
                  <span className="card-tag" key={tag}>
                    #{tag}
                  </span>
                ))}
                {!!o.priority && (
                  <span className={'card-priority p' + o.priority} title={t('Priority', 'Приоритет')}>
                    <Flag aria-hidden="true" />
                    {t(...priorityLabels[o.priority])}
                  </span>
                )}
              </span>
            )}
          </span>
          {details && (
            <span className="card-planning card-meta">
              <span className="card-date" data-late={late || undefined}>
                <CalendarDays aria-hidden="true" />
                {o.date ? dayLabel(o.date) : t('No date', 'Без даты')}
                {range ? ' · ' + range : ''}
              </span>
              <span className="card-length" title={t('Duration', 'Длительность')}>
                {o.duration > 0 && (
                  <>
                    <Clock3 aria-hidden="true" />
                    {shortDuration(o.duration, ru)}
                  </>
                )}
              </span>
            </span>
          )}
        </button>
        {hasChildren && (
          <IconButton
            className="fold-children"
            label={
              (fold.has(token)
                ? t('Expand subtasks of ', 'Раскрыть подзадачи · ')
                : t('Collapse subtasks of ', 'Свернуть подзадачи · ')) + title
            }
            aria-expanded={!fold.has(token)}
            onClick={() => toggleFold(token)}
          >
            {fold.has(token) ? <ChevronRight /> : <ChevronDown />}
          </IconButton>
        )}
        <IconButton
          className="card-more"
          aria-haspopup="menu"
          label={t('Actions for ', 'Действия · ') + title}
          onClick={(e) => {
            e.currentTarget.focus({ preventScroll: true })
            const b = e.currentTarget.getBoundingClientRect()
            a.menu(o, b.left, b.bottom)
          }}
        >
          <Ellipsis />
        </IconButton>
        {!editing && <ScheduleButton item={o} title={title} schedule={schedule} />}
      </article>
    )
  }
  function column({ c, token, collapsed, count, visible, offset }: (typeof groups)[number], n: number) {
    const limit = board ? boardLimit + extra('column:' + c.id) : Math.max(0, listLimit - offset)
    if (!limit && visible.length) return null
    const section = editingSections ? sectionIndex.get(c.id) : undefined
    const cards = visible
      .slice(0, limit)
      .map(({ o, depth, hasChildren }) => card(o, depth, hasChildren, foldKey(c, o.key), c.list))
    // Dropping below the last mounted card must insert before the next
    // unmounted root, even if the page boundary splits a subtree.
    let next = limit
    while (next < visible.length && visible[next].depth > 0) next++
    const acceptsInput =
      sections ||
      view.group === 'none' ||
      view.group === 'tag' ||
      view.group === 'priority' ||
      (view.group === 'date' && ['1', '2', '3', '4', '9'].includes(c.id)) ||
      (view.group === 'created' && c.id === '0')
    return (
      <section
        className={
          'list-group' +
          (drop === 'col:' + c.id
            ? ' dropping'
            : drop === 'left:' + c.id
              ? ' drop-left'
              : drop === 'right:' + c.id
                ? ' drop-right'
                : '')
        }
        key={c.id}
        aria-label={c.title}
        onDragOver={(e) => allow(e, c)}
        onDrop={(e) => dropAt(e, c)}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
            setDrop('')
        }}
      >
        <header
          className="column-heading"
          onContextMenu={(e) => {
            if (!editingSections || !section) return
            e.preventDefault()
            e.stopPropagation()
            showSection({ edit: section })
          }}
          onKeyDown={(e) => {
            if (
              !editingSections ||
              !section ||
              (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10'))
            )
              return
            e.preventDefault()
            showSection({ edit: section })
          }}
          draggable={!!section && orderedSections.length > 1}
          onDragStart={(e) => {
            if (!section || e.altKey || (e.target as HTMLElement).closest('button,input,textarea')) {
              e.preventDefault()
              return
            }
            drag.current = { type: 'section', id: section.id }
            e.dataTransfer.setData(columnsMime, section.id)
            e.dataTransfer.effectAllowed = 'move'
          }}
          onDragEnd={stopDrag}
        >
          {section && orderedSections.length > 1 ? (
            <GripVertical aria-hidden="true" className="section-grip" size={13} />
          ) : !section && c.list ? (
            <ListDot list={titleIndex.get(c.list)} />
          ) : null}
          <strong
            className="ellipsis"
            title={c.title}
            onDoubleClick={() => {
              if (section) showSection({ edit: section })
            }}
          >
            {c.title}
          </strong>
          <small>{count}</small>
          <span className="spacer" />
          {acceptsInput && (
            <IconButton
              className="section-action add-to-section"
              label={t('New task in ', 'Новая задача · ') + c.title}
              onClick={() => {
                if (collapsed) toggleFold(token)
                makeInput(c)
              }}
            >
              <Plus />
            </IconButton>
          )}
          {editingSections && section && (
            <IconButton
              className="section-action"
              aria-haspopup="dialog"
              label={t('Edit section ', 'Изменить секцию ') + c.title}
              onClick={() => showSection({ edit: section })}
            >
              <Ellipsis />
            </IconButton>
          )}
          <IconButton
            className="collapse-section"
            label={t('Collapse or expand ', 'Свернуть или раскрыть ') + c.title}
            aria-expanded={!collapsed}
            onClick={() => toggleFold(token)}
          >
            {collapsed ? <ChevronRight /> : <ChevronDown />}
          </IconButton>
        </header>
        {board && editingSections && n > 0 && (
          <IconButton
            className="insert-section"
            label={t('Insert before ', 'Вставить перед ') + c.title}
            onClick={(e) => {
              e.currentTarget.focus({ preventScroll: true })
              showSection({ before: c.id })
            }}
          >
            <Plus />
          </IconButton>
        )}
        {!collapsed && (
          <>
            {acceptsInput && (board || input === draftKey(c)) && capture(c)}
            <div
              className="card-stream"
              data-column={c.id}
              data-next-id={visible[next]?.o.id}
              onScroll={(e) => {
                if (board) vertical.current.set(lineKey + c.id, e.currentTarget.scrollTop)
              }}
            >
              {cards}
              {board && (
                <ShowMore count={limit} total={visible.length} onClick={() => more('column:' + c.id)} />
              )}
              {!visible.length && <p className="hint">{t('No entries', 'Нет записей')}</p>}
            </div>
          </>
        )}
      </section>
    )
  }
  return (
    <main className="list-workspace">
      <header className="toolbar ws-toolbar" data-tauri-drag-region={windowDragRegion}>
        <IconButton
          ref={sidebarTrigger}
          label={t('Toggle sidebar', 'Боковая панель')}
          title={
            t('Toggle sidebar', 'Боковая панель') +
            (/Mac|iPad|iPhone/.test(navigator.platform) ? ' (⌘B)' : ' (Ctrl+B)')
          }
          aria-keyshortcuts="Meta+B Control+B"
          aria-expanded={sidebarOpen}
          aria-controls={sidebarOpen ? 'list-sidebar' : undefined}
          onClick={a.toggleSide}
        >
          <PanelLeft />
        </IconButton>
        <ListDot list={list} />
        <h1 className="ellipsis" title={heading}>
          {heading}
        </h1>
        <span className="spacer" />
        <div className="extras">
          <IconButton label={t('Undo', 'Отменить действие')} onClick={a.undo}>
            <Undo2 />
          </IconButton>
          <IconButton label={t('Redo', 'Повторить действие')} onClick={a.redo}>
            <Redo2 />
          </IconButton>
        </div>
        <IconButton label={t('Search', 'Поиск')} onClick={a.find}>
          <Search />
        </IconButton>
        {list && (
          <IconButton label={t('Arrange this list', 'Разобрать список')} onClick={() => a.arrange(list)}>
            <ArrangeTasksIcon />
          </IconButton>
        )}
      </header>
      <ListDay data={data} actions={a} expanded={mode === 'list'} onDayChange={chooseDay} />
      {targetTime && (
        <ListTime {...targetTime} data={data} actions={a} day={day} close={() => schedule(undefined)} />
      )}
      <div className="list-tools">
        <div className="list-modes" role="group" aria-label={t('View', 'Представление')}>
          {modes.map((m, i) => {
            const label = [t('List', 'Список'), t('Board', 'Доска'), t('Timeline', 'Шкала времени')][i]
            const Icon = [ListIcon, Columns3, GanttChart][i]
            return (
              <button
                key={m}
                title={label}
                aria-label={label}
                aria-pressed={mode === m}
                className={mode === m ? 'on' : ''}
                onClick={() => saveView({ mode: m })}
              >
                <Icon />
                <span>{label}</span>
              </button>
            )
          })}
        </div>
        <span className="spacer" />
        <div className={'field-search list-find' + (query ? ' filtering' : '')}>
          <Search aria-hidden="true" />
          <input
            ref={filter}
            value={query}
            aria-label={t('Filter tasks', 'Фильтр по тексту')}
            placeholder={t('Filter tasks', 'Найти в списке')}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <IconButton
              label={t('Clear filter', 'Снять фильтр')}
              onClick={() => {
                setQuery('')
                filter.current?.focus()
              }}
            >
              <X />
            </IconButton>
          )}
        </div>
        <button
          type="button"
          className="plain view-trigger"
          ref={optionsButton}
          aria-label={t('Group and sort', 'Группировка и сортировка')}
          title={t('Group and sort', 'Группировка и сортировка')}
          aria-haspopup="dialog"
          aria-expanded={settings}
          onClick={(e) => {
            e.currentTarget.focus({ preventScroll: true })
            setSettings(true)
          }}
        >
          <SlidersHorizontal aria-hidden="true" />
          <span>{t('View', 'Вид')}</span>
        </button>
        {editingSections && mode !== 'timeline' && (
          <IconButton
            label={t('Add section', 'Добавить секцию')}
            aria-haspopup="dialog"
            onClick={(e) => {
              // WebKit does not focus a clicked button. Sheet restores the focused trigger on close.
              if (board) e.currentTarget.focus({ preventScroll: true })
              showSection(board ? { choosePosition: true } : { before: orderedSections[0].id })
            }}
          >
            <ListPlus />
          </IconButton>
        )}
        <button
          className={'select-trigger ' + (editing ? 'primary' : 'plain')}
          aria-pressed={editing}
          aria-label={editing ? t('Done', 'Готово') : t('Select', 'Выбрать')}
          title={editing ? t('Done', 'Готово') : t('Select', 'Выбрать')}
          onClick={() => {
            setEditing(!editing)
            pick(new Set())
          }}
        >
          <CheckSquare aria-hidden="true" />
          <span>{editing ? t('Done', 'Готово') : t('Select', 'Выбрать')}</span>
        </button>
      </div>
      {editing && (
        <div className="selection-strip">
          <button
            className="plain"
            onClick={() => pick(new Set(selected.length === rows.length ? [] : rows.map((o) => o.key)))}
          >
            {t('Select all', 'Выбрать всё')}
          </button>
          <span>
            {selected.length} / {rows.length}
          </span>
          <button className="primary" disabled={!selected.length} onClick={() => a.bulk(selected)}>
            {t('Edit selected', 'Изменить выбранные')}
          </button>
        </div>
      )}
      {!emptyFolder && !board && mode !== 'timeline' && capture()}
      <div
        className={'list-scroll ' + mode}
        ref={scroller}
        data-fit={(board && !view.width) || undefined}
        style={{ '--column-size': (view.width || 272) + 'px' } as React.CSSProperties}
      >
        {emptyFolder ? (
          <div className="list-empty">
            <p className="hint">
              {t(
                'Create a list in this folder to start adding tasks.',
                'Создайте список в этой папке, чтобы добавлять задачи.',
              )}
            </p>
            <button
              className="secondary"
              aria-label={t('Create a list in this folder', 'Создать список в этой папке')}
              onClick={() => a.editList()}
            >
              <Plus />
              {t('Create list', 'Создать список')}
            </button>
          </div>
        ) : mode === 'timeline' ? (
          <Timeline
            key={key}
            items={rows}
            columns={columns}
            wide={!!day}
            schedule={editing ? undefined : schedule}
            add={sections ? (c) => a.quickCreate(initial(c)) : undefined}
            owners={titleIndex}
            query={query}
            open={(o) => (editing ? toggle(o.key) : a.open(o))}
            choose={a.selectDate}
            selected={picked}
            view={view}
            change={saveView}
            scroll={timelineScroll}
          />
        ) : (
          <>
            {groups.map(column)}
            {!board && <ShowMore count={listLimit} total={total} onClick={() => more('list')} />}
            <ShowMore groups count={groupLimit} total={shown.length} onClick={() => more('groups')} />
            {editingSections && !board && (
              <button className="plain new-section" onClick={() => showSection({})}>
                <Plus />
                {t('Add section at end', 'Добавить секцию в конце')}
              </button>
            )}
            {!shown.length && (
              <p className="hint list-empty">
                {query
                  ? t('No matches', 'Ничего не найдено')
                  : t('This list is empty.', 'Пока нет задач.')}
              </p>
            )}
          </>
        )}
      </div>
      {settings && (
        <ViewSettings
          anchor={optionsButton}
          view={view}
          chronological={smart === 'today'}
          editing={!!list}
          edit={() => {
            setSettings(false)
            a.editList(list)
          }}
          change={saveView}
          close={() => setSettings(false)}
        />
      )}
      {move && (
        <Sheet
          small
          title={t('Move recurring tasks', 'Перенос повторяющихся задач')}
          close={() => setMove(null)}
        >
          <div className="dialog-content">
            <p>
              {t('Destination', 'Куда')} · <strong>{move.destination}</strong>
            </p>
            <p>
              {t(
                'This changes the list position for every repeat. Dates and times stay the same.',
                'Положение в списке изменится для всех повторов. Даты и время останутся прежними.',
              )}
            </p>
            {staleMove && (
              <p role="alert" className="warning">
                {t(
                  'Tasks or lists have changed. Close this window and try the move again.',
                  'Задачи или списки изменились. Закройте это окно и повторите перенос.',
                )}
              </p>
            )}
          </div>
          <footer>
            <button type="button" className="plain" data-focus onClick={() => setMove(null)}>
              {t('Cancel', 'Отмена')}
            </button>
            <button
              type="button"
              className="primary"
              disabled={!!staleMove}
              onClick={() => {
                if (staleMove) return
                a.commit({ ...data, tasks: move.next }, t('Tasks moved', 'Задачи перенесены'))
                pick(new Set())
                setMove(null)
              }}
            >
              {move.count === 1
                ? t('Move entire series', 'Переместить всю серию')
                : t('Move all series', 'Переместить все серии')}
            </button>
          </footer>
        </Sheet>
      )}
      {section && list && (
        <Sheet
          key={section.edit?.id ?? 'new'}
          title={section.edit ? t('Edit section', 'Изменить секцию') : t('New section', 'Новая секция')}
          close={() => setSection(null)}
          small
        >
          <form
            className="editor-controls"
            onSubmit={(e) => {
              e.preventDefault()
              save()
            }}
          >
            <div className="dialog-content">
              <label>
                {t('Section name', 'Название секции')}
                <input
                  data-focus
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={160}
                />
              </label>
              {staleSection && (
                <p role="alert" className="warning">
                  {t(
                    'This section changed in another window. Reopen it before saving.',
                    'Секция изменилась в другом окне. Откройте её заново перед сохранением.',
                  )}
                </p>
              )}
              {section.choosePosition && !staleSection && (
                <label>
                  {t('Position', 'Позиция')}
                  <AppSelect
                    aria-label={t('Position', 'Позиция')}
                    value={orderedSections.findIndex((s) => s.id === section.before)}
                    onValueChange={(next) =>
                      setSection({ ...section, before: orderedSections[+next]?.id })
                    }
                  >
                    <option value={-1}>{t('At end', 'В конец')}</option>
                    {orderedSections.map((s, i) => (
                      <option key={s.id} value={i}>
                        {i === 0
                          ? t('At start', 'В начало')
                          : t('Before ' + s.title, 'Перед «' + s.title + '»')}
                      </option>
                    ))}
                  </AppSelect>
                </label>
              )}
              {section.edit && !staleSection && orderedSections.length > 1 && (
                <label>
                  {t('Position', 'Позиция')}
                  <AppSelect
                    aria-label={t('Position', 'Позиция')}
                    value={
                      section.position ?? list.sections?.findIndex((c) => c.id === section.edit?.id) ?? 0
                    }
                    onValueChange={(next) => setSection({ ...section, position: +next })}
                  >
                    {list.sections?.map((s, i) => (
                      <option key={s.id} value={i}>
                        {i + 1}
                      </option>
                    ))}
                  </AppSelect>
                </label>
              )}
              {section.edit &&
                !staleSection &&
                section.position === undefined &&
                name === section.edit.title && (
                  <div className="section-insert-actions">
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => showSection({ before: section.edit!.id })}
                    >
                      {board
                        ? t('Add section to the left', 'Добавить секцию слева')
                        : t('Add section above', 'Добавить секцию выше')}
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        const index =
                          list.sections?.findIndex((item) => item.id === section.edit?.id) ?? -1
                        showSection({ before: list.sections?.[index + 1]?.id })
                      }}
                    >
                      {board
                        ? t('Add section to the right', 'Добавить секцию справа')
                        : t('Add section below', 'Добавить секцию ниже')}
                    </button>
                  </div>
                )}
              {!!section.edit?.id && !staleSection && (
                <details>
                  <summary>{t('Remove section', 'Убрать секцию')}</summary>
                  <p className="hint">
                    {remaining
                      ? t(
                          'Tasks will move to “' + remaining.title + '”.',
                          'Задачи перейдут в «' + remaining.title + '».',
                        )
                      : t(
                          'Tasks will stay in this list under “Tasks”.',
                          'Задачи останутся в этом списке в разделе «Задачи».',
                        )}
                  </p>
                  <button
                    type="button"
                    className="danger"
                    onClick={() => {
                      a.commit(
                        removeSection(data, list, section.edit!.id),
                        t('Section removed', 'Секция убрана'),
                      )
                      setSection(null)
                    }}
                  >
                    {t('Remove and keep tasks', 'Убрать, сохранив задачи')}
                  </button>
                </details>
              )}
            </div>
            <footer>
              <button type="button" className="plain" onClick={() => setSection(null)}>
                {t('Cancel', 'Отмена')}
              </button>
              <button className="primary" disabled={!!staleSection || !validSectionName}>
                {t('Save', 'Сохранить')}
              </button>
            </footer>
          </form>
        </Sheet>
      )}
    </main>
  )
}
