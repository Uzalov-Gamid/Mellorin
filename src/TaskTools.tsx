import { cardsFor, cardScope, cardPaint, type CardOptions } from './cardAppearance'
import { AppSelect } from './AppSelect'
import { calendarFill, listColor } from './colors'
import { displayTitle } from './meeting'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleCheck,
  Ellipsis,
  FilePlus2,
  FileText,
  Folder,
  GripVertical,
  Hash,
  Inbox,
  ListFilter,
  List as ListIcon,
  Plus,
  Search,
  X,
} from 'lucide-react'
import { type Snapshot, type Occurrence, type Arrangement, today } from './model'
import { smartLabels, smartViews } from './lists'
import { type TaskActions } from './taskActions'
import { IconButton, Row, Sheet, useText } from './ui'
import {
  arrangeGroups,
  arrangementTask,
  findEntries,
  foldedRows,
  groupLabels,
  type SearchGroup,
  type SearchHit,
} from './toolsFind'
export { TaskMenu } from './TaskMenu'
import './tools.css'
import './arrange.css'
export { BulkEditor } from './toolsEditor'

type Shared = { data: Snapshot; actions: TaskActions; close: () => void }
const byNames: Record<Arrangement['by'], [string, string]> = {
  list: ['List', 'Список'],
  tag: ['Tag', 'Тег'],
  priority: ['Priority', 'Приоритет'],
}
const allNames: Record<Arrangement['by'], [string, string]> = {
  list: ['All lists', 'Все списки'],
  tag: ['All tags', 'Все теги'],
  priority: ['All priorities', 'Все приоритеты'],
}
const chooseNames: Record<Arrangement['by'], [string, string]> = {
  list: ['Choose list', 'Выбрать список'],
  tag: ['Choose tag', 'Выбрать тег'],
  priority: ['Choose priority', 'Выбрать приоритет'],
}

// Opaque variants for the built-in swatches. Custom lists use the calendar's
// contrast floor, including when the original colour is almost black.
const arrangeSwatches: Record<string, [string, string]> = {
  '#70A5EC': ['#92AFCD', '#14243A'],
  '#FA8587': ['#D399AF', '#361520'],
  '#A9A1EF': ['#AEA2D6', '#241939'],
  '#75BE99': ['#86BFA7', '#112E24'],
}
function arrangeStyle(color: string, depth: number, cards: CardOptions) {
  const [background, ink] = arrangeSwatches[color.toUpperCase()] ?? [calendarFill(color), '#12141A']
  return {
    ...cardPaint(cards, background),
    '--tone': color,
    '--list-edge': color,
    '--card-fill': background,
    '--row-fill': background,
    '--row-ink': ink,
    '--depth': depth,
  } as React.CSSProperties
}

// Work backwards over the visible rows so a branch ends at its last child.
// Retain the outer line across grandchildren only if a sibling follows.
function branches(rows: { depth: number }[]) {
  const lines: boolean[][] = []
  const follows: boolean[] = []
  for (let i = rows.length - 1; i >= 0; i--) {
    const depth = Math.min(rows[i].depth, 5)
    lines[i] = Array.from({ length: depth }, (_, level) => !!follows[level])
    follows.length = depth
    if (depth) follows[depth - 1] = true
  }
  return lines
}

export function Arrange({
  data,
  actions: a,
  close,
  focusFirst,
  focusPanel,
  active,
}: Shared & {
  focusFirst: React.RefObject<boolean>
  focusPanel: React.RefObject<boolean>
  active: boolean
}) {
  const { t, ru } = useText()
  const day = today()
  const ui = data.settings[0]
  const cards = cardsFor(ui, 'arrange')
  const prefs = ui.arrange || { by: 'list' }
  const { by } = prefs
  const [q, setQ] = useState('')
  const [title, setTitle] = useState('')
  const [showFilters, setFilters] = useState(false)
  const [collapsed, setCollapsed] = useState(new Set<string>())
  const [limit, setLimit] = useState(200)
  const [selected, setSelected] = useState<Set<string> | null>(null)
  const [folded, setFolded] = useState(new Set<string>())
  const filter = useRef<HTMLInputElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const picker = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const lastFocus = useRef('')
  // On phones this panel covers the toolbar. Move focus only after the
  // requested panel has mounted, never when loading a saved layout.
  useLayoutEffect(() => {
    if (!active || !focusPanel.current) return
    focusPanel.current = false
    closeButton.current?.focus({ preventScroll: true })
  }, [active, focusPanel])
  const lookup = useMemo(() => new Map(data.lists.map((l) => [l.id, l])), [data.lists])
  const { groups, choices, value } = useMemo(
    () => arrangeGroups(data, prefs, q, ru, day),
    [data.tasks, data.lists, ui.arrange, q, ru, day],
  )
  const picked = useMemo(() => {
    const map = new Map<string, Occurrence>()
    if (selected?.size)
      for (const { rows } of groups) for (const { o } of rows) if (selected.has(o.key)) map.set(o.key, o)
    return [...map.values()]
  }, [selected, groups])
  function adjust(change: Partial<Arrangement>) {
    a.update({ ...data, settings: [{ ...ui, arrange: { ...prefs, ...change } }] })
    setLimit(200)
    if (list.current) list.current.scrollTop = 0
  }
  // The welcome button disappears on the first save. Keep keyboard navigation
  // on the new entry once the on-demand drawer has mounted.
  useEffect(() => {
    if (!focusFirst.current) return
    focusFirst.current = false
    if (document.activeElement === document.body)
      list.current?.querySelector<HTMLButtonElement>('.row-body')?.focus()
  }, [focusFirst, groups])
  useLayoutEffect(() => {
    if (document.activeElement !== document.body || !lastFocus.current) return
    const buttons = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[data-arrange]') || [])
    const [group] = JSON.parse(lastFocus.current)
    const target =
      buttons.find((b) => b.dataset.arrange === lastFocus.current) ||
      buttons.find((b) => b.dataset.arrange === JSON.stringify([group])) ||
      picker.current
    ;(target?.querySelector<HTMLButtonElement>('.row-body') ?? target)?.focus({ preventScroll: true })
  }, [groups, collapsed, folded])
  const toggle = (s: Set<string>, key: string) => {
    const next = new Set(s)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  }
  const mode = ['list', 'tag', 'priority'] as const
  const label = t('Arrange tasks', 'Разобрать задачи')
  const compact = prefs.overdue || prefs.hideNotes || prefs.flat
  let left = limit
  const visible = groups.map((group) => {
    const token = by + ':' + group.key
    const rows = foldedRows(group.rows, folded, token)
    const first = collapsed.has(token) ? [] : rows.slice(0, Math.max(left, 0))
    if (!collapsed.has(token)) left -= rows.length
    const parents = new Set(
      group.rows.filter(({ depth }, i) => group.rows[i + 1]?.depth > depth).map(({ o }) => o.key),
    )
    return { ...group, token, first, parents, lines: branches(first) }
  })
  const fieldValue = value === undefined ? '*' : 'g:' + value
  return (
    <section
      className="task-panel tools-arrange"
      {...cardScope(cards)}
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key !== 'Tab' || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
        const drawer = e.currentTarget.parentElement
        if (!drawer || getComputedStyle(drawer).position !== 'absolute') return
        const stops = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>('button:enabled,input:enabled,[tabindex="0"]'),
        ).filter((el) => el.tabIndex >= 0 && el.getClientRects().length)
        if (e.target !== (e.shiftKey ? stops[0] : stops.at(-1))) return
        e.preventDefault()
        ;(e.shiftKey ? stops.at(-1) : stops[0])?.focus()
      }}
    >
      <header>
        <h2>{label}</h2>
        <span className="spacer" />
        <IconButton
          label={t('New note', 'Новая заметка')}
          onClick={() => {
            const task = arrangementTask(data, prefs, '')
            a.compose({
              list: task.list,
              tags: task.tags,
              priority: task.priority,
              kind: 'note',
              date: null,
              start: null,
            })
          }}
        >
          <FilePlus2 />
        </IconButton>
        <IconButton
          label={t('Filter tasks', 'Фильтры задач')}
          className={compact ? 'accent' : ''}
          aria-expanded={showFilters}
          onClick={() => {
            setFilters(!showFilters)
            if (!showFilters) requestAnimationFrame(() => filter.current?.focus())
          }}
        >
          <ListFilter />
        </IconButton>
        <IconButton ref={closeButton} label={t('Close tasks', 'Закрыть задачи')} onClick={close}>
          <X />
        </IconButton>
      </header>
      <div className="segmented" role="group" aria-label={t('Group tasks by', 'Группировка задач')}>
        {mode.map((key) => (
          <button
            key={key}
            aria-pressed={by === key}
            className={by === key ? 'on' : ''}
            onClick={() => adjust({ by: key })}
          >
            {t(...byNames[key])}
          </button>
        ))}
      </div>
      <AppSelect
        value={fieldValue}
        ref={picker}
        aria-label={t(...chooseNames[by])}
        onValueChange={(v) => {
          adjust({ [by]: v === '*' ? undefined : v.slice(2) })
        }}
      >
        <option value="*">{t(...allNames[by])}</option>
        {choices.map((c) => (
          <option
            key={c.key}
            value={'g:' + c.key}
            data-color={by === 'list' ? listColor(lookup.get(c.key)) : undefined}
          >
            {c.label}
          </option>
        ))}
      </AppSelect>
      {showFilters && (
        <div className="tools-filters">
          <div className="field-search">
            <Search />
            <input
              ref={filter}
              aria-label={t('Search tasks', 'Найти задачу')}
              type="search"
              value={q}
              onKeyDown={(e) => {
                if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
                e.preventDefault()
                e.stopPropagation()
                setQ('')
                e.currentTarget.blur()
              }}
              placeholder={t('Search tasks and notes', 'Найти задачу или заметку')}
              onChange={(e) => {
                setQ(e.target.value)
                setLimit(200)
              }}
            />
          </div>
          <label className="toggle">
            <input
              type="checkbox"
              checked={!!prefs.overdue}
              onChange={(e) => adjust({ overdue: e.target.checked })}
            />
            {t('Include overdue', 'Добавить просроченные')}
          </label>
          <label className="toggle">
            <input
              type="checkbox"
              checked={!!prefs.hideNotes}
              onChange={(e) => adjust({ hideNotes: e.target.checked })}
            />
            {t('Hide notes', 'Скрыть заметки')}
          </label>
          <label className="toggle">
            <input
              type="checkbox"
              checked={!!prefs.flat}
              onChange={(e) => adjust({ flat: e.target.checked })}
            />
            {t('Hide hierarchy', 'Скрыть иерархию')}
          </label>
        </div>
      )}
      {!showFilters && (q || compact) && (
        <button
          className="tools-filtered"
          onClick={() => {
            setQ('')
            adjust({ overdue: false, hideNotes: false, flat: false })
          }}
        >
          <span className="ellipsis">
            {t('Clear filters', 'Сбросить фильтры')}
            {q ? ' · ' + q : ''}
          </span>
          <X />
        </button>
      )}
      <form
        className="capture"
        onSubmit={(e) => {
          e.preventDefault()
          if (!title.trim()) return
          a.capture(arrangementTask(data, prefs, title.trim()))
          setTitle('')
          setQ('')
          setCollapsed(new Set())
          if (list.current) list.current.scrollTop = 0
        }}
      >
        <Plus size={16} />
        <input
          aria-label={t('Quick add', 'Быстрая задача')}
          maxLength={500}
          placeholder={t('Add a task', 'Добавить задачу')}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <button disabled={!title.trim()} className="icon" aria-label={t('Add task', 'Добавить задачу')}>
          <ArrowRight />
        </button>
      </form>
      <div className="tools-arrange-status">
        <span>
          {t('Unscheduled', 'Без даты')}
          {prefs.overdue ? ' + ' + t('overdue', 'просроченные') : ''}
        </span>
        <button onClick={() => setSelected(selected ? null : new Set())}>
          {selected ? t('Cancel', 'Отмена') : t('Select', 'Выбрать')}
        </button>
      </div>
      <div
        className="task-results"
        ref={list}
        onFocus={(e) => {
          lastFocus.current =
            (e.target as HTMLElement).closest<HTMLElement>('[data-arrange]')?.dataset.arrange || ''
        }}
      >
        {!visible.length && (
          <div className="empty-panel">
            <Inbox />
            <b>
              {q ? t('No matches', 'Ничего не найдено') : t('No tasks here yet', 'Здесь пока пусто')}
            </b>
            <p>
              {q
                ? t('Try a different search.', 'Измените запрос.')
                : t(
                    'Add a task above. You can schedule it later.',
                    'Запишите задачу выше. Назначить ей время можно позже.',
                  )}
            </p>
          </div>
        )}
        {visible.map(({ key, token, label, rows, first, parents, lines }) => (
          <section key={token}>
            <button
              className="tools-group"
              aria-expanded={!collapsed.has(token)}
              data-arrange={JSON.stringify([token])}
              onClick={() => setCollapsed(toggle(collapsed, token))}
            >
              {collapsed.has(token) ? <ChevronRight /> : <ChevronDown />}
              {by === 'list' && (
                <i className="arrange-dot" style={{ backgroundColor: listColor(lookup.get(key)) }} />
              )}
              <b className="ellipsis">{label}</b>
              <span>{rows.length}</span>
            </button>
            {first.map(({ o }, index) => {
              const name = displayTitle(o)
              const rowList = lookup.get(o.list)
              const path = lines[index]
              const taskKey = JSON.stringify([token, o.key]),
                hasChildren = parents.has(o.key)
              const checked = !!selected?.has(o.key)
              const context = (target: HTMLElement) => {
                const box = target.getBoundingClientRect()
                a.menu(o, box.left, box.bottom)
              }
              return (
                <div
                  key={o.key}
                  className="panel-line"
                  data-card-pattern={cards.planned}
                  style={arrangeStyle(listColor(rowList), path.length, cards)}
                  data-compact={(by === 'list' && !o.date) || undefined}
                  data-checked={checked || undefined}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    e.currentTarget
                      .querySelector<HTMLButtonElement>('.row-body')
                      ?.focus({ preventScroll: true })
                    a.menu(o, e.clientX, e.clientY)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                      e.preventDefault()
                      context(e.target as HTMLElement)
                    }
                  }}
                >
                  {path.length > 0 && (
                    <span className="arrange-path" aria-hidden="true">
                      {path.map((continues, i) => (
                        <i key={i} data-continues={continues || undefined} />
                      ))}
                    </span>
                  )}
                  {selected && (
                    <input
                      type="checkbox"
                      aria-label={t('Select ', 'Выбрать ') + name}
                      checked={checked}
                      onChange={() => setSelected(toggle(selected, o.key))}
                    />
                  )}
                  {hasChildren && (
                    <IconButton
                      className="arrange-fold"
                      label={
                        (folded.has(taskKey)
                          ? t('Expand ', 'Развернуть ')
                          : t('Collapse ', 'Свернуть ')) + name
                      }
                      aria-expanded={!folded.has(taskKey)}
                      onClick={() => setFolded(toggle(folded, taskKey))}
                    >
                      {folded.has(taskKey) ? <ChevronRight /> : <ChevronDown />}
                    </IconButton>
                  )}
                  <div className="tools-arrange-row" data-arrange={taskKey} title={name}>
                    <Row
                      item={o}
                      title={name}
                      list={rowList}
                      open={() => (selected ? setSelected(toggle(selected, o.key)) : a.open(o))}
                      check={() => a.complete(o)}
                      drag={!selected && !o.date}
                      info={o.kind === 'note' ? t(' · Note', ' · Заметка') : undefined}
                    />
                  </div>
                  <IconButton
                    label={t('Actions for ', 'Действия · ') + name}
                    data-arrange={JSON.stringify([token, 'menu', o.key])}
                    className="tools-more"
                    onClick={(e) => context(e.currentTarget)}
                  >
                    <Ellipsis />
                  </IconButton>
                </div>
              )
            })}
          </section>
        ))}
        {left < 0 && (
          <button className="plain" onClick={() => setLimit((n) => n + 200)}>
            {t('View more', 'Показать ещё')}
          </button>
        )}
      </div>
      {selected ? (
        <button
          className="primary tools-picked"
          disabled={!picked.length}
          onClick={() => a.bulk(picked)}
        >
          {t('Edit selected', 'Изменить выбранные')} · {picked.length}
        </button>
      ) : (
        <p className="drop-tip">
          <GripVertical size={17} />
          {t(
            'Drag to the calendar or click to set a time.',
            'Перетащите в календарь или нажмите, чтобы выбрать время.',
          )}
        </p>
      )}
    </section>
  )
}

const searchIcons = { tasks: Circle, notes: FileText, lists: ListIcon, tags: Hash, filters: ListFilter }
export function SearchTasks({ data, actions: a, close }: Shared) {
  const { t, ru, when, time } = useText()
  const [q, setQ] = useState('')
  const [expanded, setExpanded] = useState(new Set<SearchGroup>())
  const [index, setIndex] = useState(0)
  const input = useRef<HTMLInputElement>(null),
    body = useRef<HTMLDivElement>(null)
  const hitGroups = useMemo(() => findEntries(data, q, ru), [data.tasks, data.lists, q, ru])
  const groups = [...hitGroups].map(([key, rows]) => ({
    key,
    rows: expanded.has(key) ? rows : rows.slice(0, 5),
    length: rows.length,
  }))
  const hits = groups.flatMap((g) => g.rows)
  const active = Math.min(index, hits.length - 1)
  function pick(hit: SearchHit) {
    close()
    const target = hit.target
    if ('kind' in target) a.open(target)
    else a.browse(target.list, target.smart, target.query)
  }
  function navigate(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || !hits.length) return
    const destination =
      e.key === 'ArrowDown'
        ? (active + 1) % hits.length
        : e.key === 'ArrowUp'
          ? (active + hits.length - 1) % hits.length
          : e.key === 'Home' && e.altKey
            ? 0
            : e.key === 'End' && e.altKey
              ? hits.length - 1
              : -1
    if (destination >= 0) {
      e.preventDefault()
      setIndex(destination)
      body.current?.querySelector('#tools-hit-' + destination)?.scrollIntoView({ block: 'nearest' })
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      pick(hits[active])
    }
  }
  let position = 0
  return (
    <Sheet title={t('Search', 'Поиск')} close={close} wide>
      <section className="task-panel tools-search">
        <div className="field-search">
          <Search />
          <input
            data-focus
            ref={input}
            aria-label={t('Search tasks', 'Найти задачу')}
            value={q}
            role="combobox"
            aria-controls="tools-matches"
            aria-expanded={!!hits.length}
            aria-activedescendant={hits.length ? 'tools-hit-' + active : undefined}
            placeholder={t('Tasks, notes, lists and tags', 'Задачи, заметки, списки и теги')}
            onKeyDown={navigate}
            onChange={(e) => {
              setQ(e.target.value)
              setIndex(0)
              setExpanded(new Set())
              if (body.current) body.current.scrollTop = 0
            }}
          />
          {q && (
            <IconButton
              label={t('Clear search', 'Очистить поиск')}
              onClick={() => {
                setQ('')
                input.current?.focus()
              }}
            >
              <X />
            </IconButton>
          )}
        </div>
        <div ref={body} className="task-results">
          {!q.trim() ? (
            <div className="tools-favorites">
              <p className="hint">{t('Quick filters', 'Быстрые фильтры')}</p>
              {smartViews.map((smart) => (
                <button
                  key={smart}
                  className="secondary"
                  onClick={() => {
                    close()
                    a.browse('', smart)
                  }}
                >
                  {t(...smartLabels[smart])}
                </button>
              ))}
              <p className="hint">
                {t(
                  'You can paste a Mellorin task link here.',
                  'Сюда можно вставить ссылку на задачу Mellorin.',
                )}
              </p>
            </div>
          ) : !hits.length ? (
            <div className="empty-panel">
              <Search />
              <b>{t('No matches', 'Ничего не найдено')}</b>
              <p>{t('Try a shorter query.', 'Попробуйте сократить запрос.')}</p>
            </div>
          ) : null}
          <div role="listbox" id="tools-matches" aria-label={t('Search results', 'Результаты поиска')}>
            {groups.map(({ key, rows, length }) => {
              const Icon = searchIcons[key]
              return (
                <section key={key} role="group" aria-label={t(...groupLabels[key])}>
                  <header className="tools-results-title">
                    <b>
                      {t(...groupLabels[key])} · {length}
                    </b>
                    {length > 5 && (
                      <button
                        className="text-button"
                        aria-expanded={expanded.has(key)}
                        onClick={() => {
                          const next = new Set(expanded)
                          if (next.has(key)) next.delete(key)
                          else next.add(key)
                          setExpanded(next)
                          setIndex(hits.indexOf(rows[0]))
                          input.current?.focus()
                        }}
                      >
                        {expanded.has(key)
                          ? t('Show fewer', 'Свернуть')
                          : t('View more', 'Показать ещё')}
                      </button>
                    )}
                  </header>
                  {rows.map((hit) => {
                    const i = position++
                    const o = 'kind' in hit.target ? hit.target : null
                    const Glyph = o?.done
                      ? o.kind === 'task'
                        ? CircleCheck
                        : Check
                      : o?.kind === 'event'
                        ? CalendarDays
                        : !o && 'query' in hit.target && hit.target.query?.startsWith('folder:')
                          ? Folder
                          : Icon
                    const label = [
                      hit.hint,
                      o?.date ? when(o.date) + (o.start == null ? '' : ' ' + time(o.start)) : '',
                      o?.done
                        ? t('Completed', 'Выполнено')
                        : o?.abandoned
                          ? t('Won’t do', 'Не буду делать')
                          : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')
                    return (
                      <button
                        role="option"
                        key={hit.id}
                        id={'tools-hit-' + i}
                        aria-selected={active === i}
                        tabIndex={-1}
                        onMouseMove={() => setIndex(i)}
                        onClick={() => pick(hit)}
                        className="tools-hit"
                      >
                        <Glyph />
                        <span className={o ? 'row-body' : 'tools-scope'}>
                          <b>{hit.name}</b>
                          {hit.snippet && <small>{hit.snippet}</small>}
                          {label && <small>{label}</small>}
                        </span>
                        <ArrowRight />
                      </button>
                    )
                  })}
                </section>
              )
            })}
          </div>
        </div>
      </section>
    </Sheet>
  )
}
