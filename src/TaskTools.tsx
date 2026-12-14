import { AppSelect } from './AppSelect'
import { listColor } from './colors'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Ellipsis,
  ExternalLink,
  FilePlus2,
  FileText,
  Flag,
  Folder,
  GripVertical,
  Hash,
  Inbox,
  Link2,
  ListFilter,
  ListTodo,
  ListTree,
  List as ListIcon,
  Plus,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import { type Snapshot, type Occurrence, type Arrangement, today } from './model'
import { closed, priorityLabels, smartLabels, smartViews, taskRef } from './lists'
import { type TaskActions } from './taskActions'
import { IconButton, Row, Sheet, useText, MarkSample } from './ui'
import {
  arrangeGroups,
  arrangementTask,
  findEntries,
  foldedRows,
  groupLabels,
  type SearchGroup,
  type SearchHit,
} from './toolsFind'
import { applyBulk, BulkError, type BulkAction } from './toolsBulk'
import { BulkEditor, copyText } from './toolsEditor'
import './tools.css'
export { BulkEditor }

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

export function Arrange({
  data,
  actions: a,
  close,
  focusFirst,
}: Shared & { focusFirst: React.RefObject<boolean> }) {
  const { t, ru } = useText()
  const day = today()
  const ui = data.settings[0]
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
  const picker = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const lastFocus = useRef('')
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
    return { ...group, token, first, parents }
  })
  const fieldValue = value === undefined ? '*' : 'g:' + value
  return (
    <section className="task-panel tools-arrange" aria-label={label}>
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
        <IconButton label={t('Close tasks', 'Закрыть задачи')} onClick={close}>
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
        {visible.map(({ token, label, rows, first, parents }) => (
          <section key={token}>
            <button
              className="tools-group"
              aria-expanded={!collapsed.has(token)}
              data-arrange={JSON.stringify([token])}
              onClick={() => setCollapsed(toggle(collapsed, token))}
            >
              {collapsed.has(token) ? <ChevronRight /> : <ChevronDown />}
              <b className="ellipsis">{label}</b>
              <span>{rows.length}</span>
            </button>
            {first.map(({ o, depth }) => {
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
                  style={{ paddingInlineStart: Math.min(depth, 5) * 11 }}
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
                  {selected && (
                    <input
                      type="checkbox"
                      aria-label={t('Select ', 'Выбрать ') + o.title}
                      checked={checked}
                      onChange={() => setSelected(toggle(selected, o.key))}
                    />
                  )}
                  <div className="tools-arrange-row" data-arrange={taskKey}>
                    <Row
                      item={o}
                      list={lookup.get(o.list)}
                      open={() => (selected ? setSelected(toggle(selected, o.key)) : a.open(o))}
                      check={() => a.complete(o)}
                      drag={!selected && !o.date}
                      info={o.kind === 'note' ? t(' · Note', ' · Заметка') : undefined}
                    />
                  </div>
                  {hasChildren && (
                    <IconButton
                      label={
                        (folded.has(taskKey)
                          ? t('Expand ', 'Развернуть ')
                          : t('Collapse ', 'Свернуть ')) + o.title
                      }
                      aria-expanded={!folded.has(taskKey)}
                      onClick={() => setFolded(toggle(folded, taskKey))}
                    >
                      {folded.has(taskKey) ? <ChevronRight /> : <ChevronDown />}
                    </IconButton>
                  )}
                  <IconButton
                    label={t('Actions for ', 'Действия · ') + o.title}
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
            'Drag a task onto the calendar or open it to pick a time.',
            'Перетащите задачу на календарь или откройте её и выберите время.',
          )}
        </p>
      )}
    </section>
  )
}

const searchIcons = { tasks: Square, notes: FileText, lists: ListIcon, tags: Hash, filters: ListFilter }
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
                      ? Check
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
type MenuPage = 'main' | 'priority' | 'move'
export function TaskMenu({
  item,
  x,
  y,
  data,
  actions: a,
  close,
}: Shared & { item: Occurrence; x: number; y: number }) {
  const { t, ru } = useText()
  const ref = useRef<HTMLDivElement>(null)
  const [page, setPage] = useState<MenuPage>('main')
  const [failed, setFailed] = useState('')
  const [bulk, setBulk] = useState<BulkAction | null>(null)
  const focus = useRef(document.activeElement)
  const names: Record<MenuPage, string> = {
    main:
      item.kind === 'note'
        ? t('Note actions', 'Действия с заметкой')
        : t('Task actions', 'Действия с задачей'),
    priority: t('Priority', 'Приоритет'),
    move: t('Move to list', 'Перенести в список'),
  }
  function restore() {
    const prev = focus.current
    if (prev instanceof HTMLElement && prev.isConnected) prev.focus({ preventScroll: true })
  }
  function leave() {
    close()
    restore()
  }
  function go(fn: () => void) {
    leave()
    fn()
  }
  function back() {
    if (page === 'main') {
      leave()
      return
    }
    const locator = page
    setPage('main')
    setFailed('')
    requestAnimationFrame(() =>
      ref.current?.querySelector<HTMLButtonElement>('[data-branch="' + locator + '"]')?.focus(),
    )
  }
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    function position() {
      const box = el!.getBoundingClientRect()
      el!.style.left = Math.max(6, Math.min(x, window.innerWidth - box.width - 6)) + 'px'
      el!.style.top = Math.max(6, Math.min(y, window.innerHeight - box.height - 6)) + 'px'
    }
    position()
    if (!failed)
      (
        el.querySelector<HTMLButtonElement>('[aria-checked="true"]') || el.querySelector('button')
      )?.focus({ preventScroll: true })
    window.addEventListener('resize', position)
    return () => window.removeEventListener('resize', position)
  }, [page, bulk, x, y, failed])
  useEffect(() => {
    if (bulk) return
    const dismiss = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close()
    }
    window.addEventListener('pointerdown', dismiss, true)
    return () => window.removeEventListener('pointerdown', dismiss, true)
  }, [bulk, close])
  function keys(e: KeyboardEvent<HTMLDivElement>) {
    const choices = Array.from(
      ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || [],
    )
    const current = choices.indexOf(document.activeElement as HTMLButtonElement)
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape' || e.key === 'ArrowLeft') {
      e.preventDefault()
      e.stopPropagation()
      back()
      return
    }
    if (e.key === 'ArrowRight' && choices[current]?.dataset.branch) {
      e.preventDefault()
      choices[current].click()
      return
    }
    if (e.key === 'Tab') {
      close()
      return
    }
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? choices.length - 1
          : e.key === 'ArrowDown'
            ? current + 1
            : e.key === 'ArrowUp'
              ? current - 1
              : null
    if (next !== null) {
      e.preventDefault()
      e.stopPropagation()
      choices[(next + choices.length) % choices.length]?.focus()
    }
  }
  async function copy(value: string) {
    if (await copyText(value)) leave()
    else
      setFailed(
        t(
          'Copy unavailable. Select text in the editor.',
          'Не удалось скопировать. Выделите текст в редакторе.',
        ),
      )
  }
  function commit(op: BulkAction) {
    if (op.kind === 'remove' || item.recurring) {
      setBulk(op)
      return
    }
    try {
      const next = applyBulk(data, [item], op)
      a.commit(
        next,
        op.kind === 'duplicate'
          ? t('Duplicated', 'Копия создана')
          : t('Changes saved', 'Изменения сохранены'),
      )
      leave()
    } catch (error) {
      setFailed(
        error instanceof BulkError
          ? ru
            ? error.ru
            : error.en
          : t('Could not save.', 'Не удалось сохранить.'),
      )
    }
  }
  if (bulk) return <BulkEditor data={data} actions={a} items={[item]} close={leave} initial={bulk} />
  return (
    <div
      className="tools-menu"
      role="menu"
      aria-label={names[page]}
      ref={ref}
      onKeyDown={keys}
      onContextMenu={(e) => e.preventDefault()}
    >
      {page !== 'main' && (
        <button role="menuitem" onClick={back}>
          <ArrowLeft />
          {t('Back', 'Назад')}
        </button>
      )}
      {page === 'priority' ? (
        [3, 2, 1, 0].map((value) => (
          <button
            key={value}
            role="menuitemradio"
            aria-checked={item.priority === value}
            onClick={() => commit({ kind: 'priority', value })}
          >
            <Flag aria-hidden="true" data-priority={value} fill={value ? 'currentColor' : 'none'} />
            <span>{t(...priorityLabels[value])}</span>
            {value === item.priority && <Check aria-hidden="true" className="priority-check" />}
          </button>
        ))
      ) : page === 'move' ? (
        data.lists
          .filter((l) => !l.archived && l.id !== item.list)
          .map((l) => (
            <button key={l.id} role="menuitem" onClick={() => commit({ kind: 'list', list: l.id })}>
              <MarkSample mark={l.mark} />
              {l.folder ? l.folder + ' / ' : ''}
              {l.title}
            </button>
          ))
      ) : (
        <>
          <button role="menuitem" onClick={() => go(() => a.open(item))}>
            <FileText />
            {t('Open', 'Открыть')}
          </button>
          <button role="menuitem" onClick={() => go(() => a.inspect(item))}>
            <ExternalLink />
            {t('Open in new window', 'Открыть в новом окне')}
          </button>
          <button role="menuitem" onClick={() => setBulk({ kind: 'date', date: item.date || today() })}>
            <CalendarDays />
            {t('Date and time', 'Дата и время')}
          </button>
          {item.date && (
            <button role="menuitem" onClick={() => go(() => a.jump(item))}>
              <CalendarDays />
              {t('Show on calendar', 'Показать в календаре')}
            </button>
          )}
          <hr />
          {item.kind === 'task' && (
            <button role="menuitem" onClick={() => go(() => a.complete(item))}>
              <Check />
              {closed(item) ? t('Reopen', 'Вернуть') : t('Complete', 'Завершить')}
            </button>
          )}
          <button
            role="menuitem"
            data-branch="priority"
            aria-haspopup="menu"
            onClick={() => setPage('priority')}
          >
            <Flag />
            {names.priority}
            <ChevronRight />
          </button>
          {data.lists.some((l) => l.id !== item.list && !l.archived) && (
            <button
              role="menuitem"
              data-branch="move"
              aria-haspopup="menu"
              onClick={() => setPage('move')}
            >
              <ListIcon />
              {names.move}
              <ChevronRight />
            </button>
          )}
          {item.kind === 'task' && (
            <button
              role="menuitem"
              onClick={() =>
                go(() =>
                  a.compose({
                    list: item.list,
                    section: item.section,
                    parent: item.id,
                    kind: 'task',
                    date: null,
                    start: null,
                  }),
                )
              }
            >
              <ListTree />
              {t('Add subtask', 'Добавить подзадачу')}
            </button>
          )}
          <button role="menuitem" onClick={() => go(() => a.bulk([item]))}>
            <ListTodo />
            {t('More actions', 'Другие действия')}
          </button>
          <hr />
          <button role="menuitem" onClick={() => commit({ kind: 'duplicate' })}>
            <Copy />
            {t('Duplicate', 'Дублировать')}
          </button>
          <button role="menuitem" onClick={() => void copy(item.title)}>
            <Copy />
            {t('Copy title', 'Копировать название')}
          </button>
          <button role="menuitem" onClick={() => void copy(taskRef(item))}>
            <Link2 />
            {t('Copy link', 'Копировать ссылку')}
          </button>
          <button role="menuitem" onClick={() => setBulk({ kind: 'remove' })}>
            <Trash2 />
            {t('Delete', 'Удалить')}
          </button>
        </>
      )}
      {failed && <p role="alert">{failed}</p>}
    </div>
  )
}
