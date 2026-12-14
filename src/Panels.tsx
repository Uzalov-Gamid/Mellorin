import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  ArrowDownToLine,
  ArrowRight,
  CalendarCheck2,
  Check,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  GripVertical,
  Inbox,
  Link2,
  Plus,
  Search,
  Settings2,
  X,
} from 'lucide-react'
import {
  type Snapshot,
  type Day,
  type List,
  type Prefs,
  type Occurrence,
  today,
  monthAt,
  monday,
  range,
  occurrence,
} from './model'
import { native } from './storage'
import { IconButton, Sheet, Row, MarkSample, useText, capital } from './ui'

type Shared = { data: Snapshot; close: () => void }
export function Sidebar({
  data,
  anchor,
  days,
  choose,
  editList,
  showList,
  settings,
  connections,
  close,
  taskCount,
  showTasks,
  drawer,
}: Shared & {
  anchor: Day
  days: Day[]
  choose: (d: Day) => void
  editList: (l?: List) => void
  showList: (l: List) => void
  settings: () => void
  connections: () => void
  taskCount: number
  showTasks: () => void
  drawer: boolean
}) {
  const { t, format } = useText()
  const [month, setMonth] = useState(monthAt(anchor, 0))
  useEffect(() => setMonth(monthAt(anchor, 0)), [anchor])
  const mini = range(monday(month), 42)
  return (
    <aside className="sidebar">
      <div className="brand">
        <img src={new URL('../docs/mark.svg', import.meta.url).href} alt="" draggable={false} />
        Mellorin
        <span className="spacer" />
        <IconButton className="mobile-close" label={t('Hide sidebar', 'Скрыть панель')} onClick={close}>
          <X />
        </IconButton>
      </div>
      <div className="side-scroll">
        <div className="mini-calendar">
          <div className="mini-caption">
            <b>{capital(format(month, { month: 'long', year: 'numeric' }).replace(' г.', ''))}</b>
            <span className="spacer" />
            <IconButton
              label={t('Previous month', 'Предыдущий месяц')}
              onClick={() => setMonth(monthAt(month, -1))}
            >
              <ChevronLeft />
            </IconButton>
            <IconButton
              label={t('Next month', 'Следующий месяц')}
              onClick={() => setMonth(monthAt(month, 1))}
            >
              <ChevronRight />
            </IconButton>
          </div>
          <div className="mini-days">
            {mini.slice(0, 7).map((d) => (
              <span key={d}>{format(d, { weekday: 'short' }).slice(0, 2)}</span>
            ))}
            {mini.map((d) => (
              <button
                key={d}
                title={format(d, { dateStyle: 'long' })}
                aria-label={format(d, { dateStyle: 'long' })}
                aria-current={d === today() ? 'date' : undefined}
                className={
                  (days.length < 15 && days.includes(d) ? 'inrange ' : '') +
                  (d === anchor ? 'selected ' : '') +
                  (d.slice(0, 7) !== month.slice(0, 7) ? 'outside ' : '') +
                  (d === today() ? 'today' : '')
                }
                onClick={() => choose(d)}
              >
                <span>{Number(d.slice(8))}</span>
              </button>
            ))}
          </div>
        </div>
        <button className={'side-btn ' + (drawer ? 'selected' : '')} onClick={showTasks}>
          <Inbox />
          {t('Tasks', 'Задачи')}
          <span className="spacer" />
          <span className="count">{taskCount}</span>
        </button>
        <div className="section-title">
          {t('My calendars', 'Мои календари')}
          <span className="spacer" />
          <IconButton label={t('Add calendar', 'Добавить календарь')} onClick={() => editList()}>
            <Plus />
          </IconButton>
        </div>
        {data.lists
          .filter((l) => !l.archived)
          .map((l) => (
            <div key={l.id} className="cal-list">
              <button className="list-toggle" aria-pressed={!l.hidden} onClick={() => showList(l)}>
                <span className={'list-check ' + (l.hidden ? 'hidden' : '')} data-mark={l.mark}>
                  {!l.hidden && <Check size={11} strokeWidth={3} />}
                </span>
                <span className="ellipsis">{l.title}</span>
                <MarkSample mark={l.mark} />
              </button>
              <IconButton label={t('Edit ', 'Изменить ') + l.title} onClick={() => editList(l)}>
                <Ellipsis />
              </IconButton>
            </div>
          ))}
        <button className="connect-link" onClick={connections}>
          <Link2 />
          {t('Connect a source', 'Подключить источник')}
        </button>
      </div>
      <div className="side-footer">
        <button className="side-btn" onClick={settings}>
          <Settings2 />
          {t('Settings', 'Настройки')}
        </button>
      </div>
    </aside>
  )
}

export function TaskPanel({
  data,
  open,
  complete,
  close,
  add,
  all = false,
  scheduled,
}: Shared & {
  open: (o: Occurrence) => void
  complete: (o: Occurrence) => void
  add: (title: string) => void
  all?: boolean
  scheduled?: (o: Occurrence) => void
}) {
  const { t } = useText()
  const [q, setQ] = useState('')
  const [title, setTitle] = useState('')
  const [view, setView] = useState(all ? 'all' : 'inbox')
  const [list, setList] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (all) input.current?.focus()
  }, [all])
  const rows = useMemo(() => {
    const visible = new Set(data.lists.filter((l) => !l.archived).map((l) => l.id))
    return data.tasks
      .filter(
        (v) =>
          visible.has(v.list) &&
          (!list || v.list === list) &&
          (view === 'done'
            ? v.done
            : view === 'inbox'
              ? !v.date && !v.done
              : view === 'open'
                ? !v.done
                : true) &&
          (
            v.title +
            ' ' +
            v.notes +
            ' ' +
            v.tags.join(' ') +
            ' ' +
            v.checks.map((c) => c.title).join(' ')
          )
            .toLowerCase()
            .includes(q.trim().toLowerCase()),
      )
      .sort((a, b) => +a.done - +b.done || b.priority - a.priority || b.created - a.created)
  }, [data, q, view, list])
  const first = rows.slice(0, 200)
  return (
    <div className="task-panel">
      {!all && (
        <header>
          <h2>{t('Tasks', 'Задачи')}</h2>
          <IconButton label={t('Close tasks', 'Закрыть задачи')} onClick={close}>
            <X />
          </IconButton>
        </header>
      )}
      <div className="field-search">
        <Search />
        <input
          aria-label={t('Search tasks', 'Найти задачу')}
          data-focus={all ? 'true' : undefined}
          ref={input}
          value={q}
          placeholder={t('Search tasks and events', 'Поиск задач и событий')}
          onChange={(e) => {
            setQ(e.target.value)
            if (e.target.value) setView('all')
          }}
        />
      </div>
      <div className="filters">
        <select
          aria-label={t('Task filter', 'Фильтр задач')}
          value={view}
          onChange={(e) => setView(e.target.value)}
        >
          <option value="inbox">{t('Unscheduled', 'Без даты')}</option>
          <option value="all">{t('All entries', 'Все записи')}</option>
          <option value="open">{t('Open', 'Открытые')}</option>
          <option value="done">{t('Completed', 'Выполненные')}</option>
        </select>
        <select
          aria-label={t('Choose calendar', 'Выбрать календарь')}
          value={list}
          onChange={(e) => setList(e.target.value)}
        >
          <option value="">{t('All calendars', 'Все календари')}</option>
          {data.lists
            .filter((l) => !l.archived)
            .map((l) => (
              <option key={l.id} value={l.id}>
                {l.title}
              </option>
            ))}
        </select>
      </div>
      {!all && (
        <form
          className="capture"
          onSubmit={(e) => {
            e.preventDefault()
            if (!title.trim()) return
            add(title.trim())
            setTitle('')
            setQ('')
            setList('')
            setView('inbox')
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
          <button
            disabled={!title.trim()}
            className="icon"
            aria-label={t('Add task', 'Добавить задачу')}
          >
            <ArrowRight />
          </button>
        </form>
      )}
      <div className="task-results">
        {!rows.length ? (
          <div className="empty-panel">
            <Inbox />
            <b>
              {q ? t('No matches', 'Ничего не найдено') : t('No tasks here yet', 'Здесь пока пусто')}
            </b>
            <p>
              {q
                ? t('Try a different search.', 'Измените запрос.')
                : t(
                    'Capture a task above. You can schedule it later.',
                    'Добавьте задачу выше. Назначить ей время можно позже.',
                  )}
            </p>
          </div>
        ) : (
          first.map((v) => {
            const o = occurrence(v)
            return (
              <div className="panel-line" key={v.id}>
                <Row
                  item={o}
                  list={data.lists.find((l) => l.id === v.list)}
                  open={() => open(o)}
                  check={() => complete(o)}
                  drag={!all && !v.date && !v.done}
                />
                {v.date && scheduled && (
                  <IconButton label={t('Jump to date', 'Показать дату')} onClick={() => scheduled(o)}>
                    <ArrowRight />
                  </IconButton>
                )}
              </div>
            )
          })
        )}
        {rows.length > first.length && (
          <p className="hint">
            {t('Showing 200. Narrow your search.', 'Показаны 200 записей. Уточните поиск.')}
          </p>
        )}
      </div>
      {!all && (
        <p className="drop-tip">
          <GripVertical size={17} />
          {t(
            'Drag a task onto the calendar or open it to pick a time.',
            'Перетащите задачу на календарь или откройте её и выберите время.',
          )}
        </p>
      )}
    </div>
  )
}

export function Preferences({
  data,
  close,
  change,
  editList,
  sources,
  example,
}: Shared & {
  change: (p: Partial<Prefs>) => void
  editList: (v: List) => void
  sources: () => void
  example: () => void
}) {
  const { t } = useText()
  const prefs = data.settings[0]
  const [names, setNames] = useState(prefs.names)
  return (
    <Sheet title={t('Settings', 'Настройки')} close={close}>
      <div className="dialog-content">
        <label className="field-pair">
          <span>{t('Language', 'Язык')}</span>
          <select
            aria-label={t('Language', 'Язык')}
            value={prefs.language}
            onChange={(e) => change({ language: e.target.value as 'en' | 'ru' })}
          >
            <option value="en">English</option>
            <option value="ru">Русский</option>
          </select>
        </label>
        <label className="toggle">
          <input
            type="checkbox"
            checked={prefs.showDone}
            onChange={(e) => change({ showDone: e.target.checked })}
          />
          {t('Show completed tasks', 'Показывать выполненные задачи')}
        </label>
        <label className="toggle">
          <input
            type="checkbox"
            checked={prefs.onscreen}
            onChange={(e) => change({ onscreen: e.target.checked })}
          />
          {t('Show hints on an empty calendar', 'Подсказки в пустом календаре')}
        </label>
        <details>
          <summary>{t('Layer names', 'Названия слоёв')}</summary>
          <p className="hint">
            {t(
              'Choose a layer to bring its tasks forward. The other layers stay visible in the background.',
              'Выберите слой, чтобы вывести его задачи на первый план. Остальные останутся на фоне.',
            )}
          </p>
          {names.map((n, i) => (
            <input
              key={i}
              aria-label={t('Layer ', 'Слой ') + (i + 1)}
              value={n}
              maxLength={24}
              onChange={(e) => {
                const next = [...names] as Prefs['names']
                next[i] = e.target.value
                setNames(next)
              }}
            />
          ))}
          <button
            className="secondary"
            disabled={names.some((n) => !n.trim())}
            onClick={() => change({ names })}
          >
            {t('Apply names', 'Сохранить названия')}
          </button>
        </details>
        <details>
          <summary>{t('Keyboard shortcuts', 'Горячие клавиши')}</summary>
          <div className="shortcuts">
            {[
              ['N', t('New task', 'Новая задача')],
              ['T', t('Today', 'Сегодня')],
              ['F', t('Find', 'Поиск')],
              ['← →', t('Previous / next day', 'Вчера / завтра')],
              ['1 2 3 4', t('Day / Week / Multi-Day / Month', 'День / Неделя / Дни / Месяц')],
              ['⌘ / Ctrl Z', t('Undo', 'Отмена действия')],
              ['Esc', t('Cancel or close', 'Отменить или закрыть')],
            ].map(([key, title]) => (
              <div key={key}>
                <kbd>{key}</kbd>
                {title}
              </div>
            ))}
          </div>
        </details>
        {data.lists.some((l) => l.archived) && (
          <details>
            <summary>{t('Archived calendars', 'Календари в архиве')}</summary>
            {data.lists
              .filter((l) => l.archived)
              .map((l) => (
                <button className="side-btn" key={l.id} onClick={() => editList(l)}>
                  <Archive />
                  {l.title}
                </button>
              ))}
          </details>
        )}
        <button className="secondary" onClick={sources}>
          <ArrowDownToLine />
          {t('Import, export and backups', 'Импорт, экспорт и резервные копии')}
        </button>
        <button className="secondary" onClick={example}>
          <CalendarCheck2 />
          {t('Explore an example week', 'Открыть пример недели')}
        </button>
        <p className="hint">
          {native
            ? t(
                'All calendar data stays in SQLite on this device.',
                'Данные календаря хранятся в SQLite на устройстве.',
              )
            : t(
                'Browser preview. Data is isolated from the installed app.',
                'Предпросмотр. Данные браузера хранятся отдельно от приложения.',
              )}
        </p>
      </div>
      <footer>
        <button className="primary" onClick={close}>
          {t('Done', 'Готово')}
        </button>
      </footer>
    </Sheet>
  )
}
