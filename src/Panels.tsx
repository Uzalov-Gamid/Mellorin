import { useEffect, useMemo, useState } from 'react'
import {
  Archive,
  ArrowDownToLine,
  CalendarCheck2,
  CalendarDays,
  Eye,
  EyeOff,
  ListTodo,
  ChevronDown,
  PanelRight,
  Timer,
  CalendarHeart,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Link2,
  Plus,
  Settings2,
  X,
} from 'lucide-react'
import {
  type Snapshot,
  type Day,
  type List,
  type Smart,
  type Area,
  type Prefs,
  today,
  monthAt,
  monday,
  range,
} from './model'
import { closed, groupedLists, smartLabels, smartViews } from './lists'
import { native } from './storage'
import { IconButton, Sheet, MarkSample, useText, capital } from './ui'
import { useDateNavigation } from './dateNavigation'

type Shared = { data: Snapshot; close: () => void }
export function Sidebar({
  data,
  anchor,
  days,
  choose,
  editList,
  showList,
  navigate,
  arrange,
  change,
  moveList,
  running,
  onTaskDrag,
  settings,
  connections,
  close,
}: Shared & {
  anchor: Day
  days: Day[]
  choose: (d: Day) => void
  editList: (l?: List) => void
  showList: (l: List) => void
  navigate: (area: Area, list?: string, smart?: Smart, folder?: string) => void
  arrange: (l?: List) => void
  change: (p: Partial<Prefs>) => void
  moveList: (id: string, before: string) => void
  running: React.ReactNode
  onTaskDrag: () => void
  settings: () => void
  connections: () => void
}) {
  const { t, format } = useText()
  const [month, setMonth] = useState(monthAt(anchor, 0))
  const firstDay = monday(month)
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
  const current = prefs.area || 'calendar'
  const inLists = current === 'lists'
  const activeList = inLists ? prefs.selectedList : ''
  const activeFolder = inLists ? prefs.selectedFolder : ''
  const folders = groupedLists(data.lists)
  const folded = new Set(prefs.collapsed || [])
  const counts = useMemo(() => {
    const tally = new Map<string, number>()
    for (const o of data.tasks)
      if (!closed(o) && o.kind === 'task') tally.set(o.list, (tally.get(o.list) || 0) + 1)
    return tally
  }, [data.tasks])
  function drawList(l: List) {
    const show = l.hidden
      ? t('Show in calendar', 'Показать в календаре')
      : t('Hide from calendar', 'Скрыть в календаре')
    return (
      <div
        key={l.id}
        className={
          'cal-list' + (activeList === l.id ? ' selected' : '') + (l.hidden ? ' muted-list' : '')
        }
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
          onClick={() => navigate('lists', l.id)}
        >
          <MarkSample mark={l.mark} />
          <span className="ellipsis">{l.title}</span>
          {!!counts.get(l.id) && (
            <small className="list-count" aria-hidden>
              {counts.get(l.id)}
            </small>
          )}
        </button>
        <IconButton
          tabIndex={0}
          className="list-eye"
          label={show + ' · ' + l.title}
          onClick={() => showList(l)}
        >
          {l.hidden ? <EyeOff /> : <Eye />}
        </IconButton>
        <IconButton tabIndex={0} label={t('Edit ', 'Изменить ') + l.title} onClick={() => editList(l)}>
          <Ellipsis />
        </IconButton>
      </div>
    )
  }
  return (
    <aside className="sidebar">
      <div className="brand">
        <img src={new URL('../docs/mark.svg', import.meta.url).href} alt="" draggable={false} />
        Mellorin
        <span className="spacer" />
        <IconButton
          tabIndex={0}
          className="mobile-close"
          label={t('Hide sidebar', 'Скрыть панель')}
          onClick={close}
        >
          <X />
        </IconButton>
      </div>
      <div className="side-scroll">
        {current === 'calendar' && (
          <div className="mini-calendar">
            <div className="mini-caption">
              <b>{capital(format(month, { month: 'long', year: 'numeric' }).replace(' г.', ''))}</b>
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
              className="mini-days"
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
        )}
        <nav className="main-nav" aria-label={t('Workspace', 'Разделы')}>
          <button
            tabIndex={0}
            className={'side-btn ' + (current === 'calendar' ? 'selected' : '')}
            onClick={() => navigate('calendar')}
            onDragEnter={(e) => {
              if (e.dataTransfer.types.includes('application/x-mellorin')) {
                e.preventDefault()
                onTaskDrag()
              }
            }}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('application/x-mellorin')) e.preventDefault()
            }}
          >
            <CalendarDays />
            {t('Calendar', 'Календарь')}
          </button>
          <button
            tabIndex={0}
            className={
              'side-btn ' +
              (inLists && !activeList && !activeFolder && (!prefs.smart || prefs.smart === 'all')
                ? 'selected'
                : '')
            }
            onClick={() => navigate('lists', '', 'all')}
          >
            <ListTodo />
            {t('All tasks', 'Все задачи')}
          </button>
          {inLists &&
            smartViews.slice(1).map((smart) => (
              <button
                tabIndex={0}
                key={smart}
                className={
                  'side-btn smart-link ' +
                  (!activeList && !activeFolder && prefs.smart === smart ? 'selected' : '')
                }
                onClick={() => navigate('lists', '', smart)}
              >
                {t(...smartLabels[smart])}
              </button>
            ))}
          {!inLists && (
            <button
              tabIndex={0}
              className={'side-btn ' + (current === 'calendar' && prefs.drawer ? 'selected' : '')}
              onClick={() => arrange()}
            >
              <PanelRight />
              {t('Arrange tasks', 'Разобрать задачи')}
            </button>
          )}
        </nav>
        <div className="section-title">
          {t('Lists', 'Списки')}
          <span className="spacer" />
          <IconButton tabIndex={0} label={t('Add list', 'Добавить список')} onClick={() => editList()}>
            <Plus />
          </IconButton>
        </div>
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
                    change({ collapsed: [...folded] })
                  }}
                >
                  {folded.has(folder) ? <ChevronRight /> : <ChevronDown />}
                </button>
                <button
                  tabIndex={0}
                  className="side-btn"
                  onClick={() => navigate('lists', '', 'all', folder)}
                >
                  <span className="ellipsis">{folder}</span>
                </button>
              </div>
              {!folded.has(folder) && lists.map(drawList)}
            </section>
          ),
        )}
        <div className="section-title">{t('Tools', 'Инструменты')}</div>
        <button
          tabIndex={0}
          className={'side-btn ' + (current === 'planner' ? 'selected' : '')}
          onClick={() => navigate('planner')}
        >
          <CalendarRange />
          {t('Day planner', 'План дня')}
        </button>
        <button
          tabIndex={0}
          className={'side-btn ' + (current === 'countdowns' ? 'selected' : '')}
          onClick={() => navigate('countdowns')}
        >
          <CalendarHeart />
          {t('Countdown', 'Отсчёты')}
        </button>
        <button
          tabIndex={0}
          className={'side-btn ' + (current === 'focus' ? 'selected' : '')}
          onClick={() => navigate('focus')}
        >
          <Timer />
          {t('Focus', 'Фокус')}
        </button>
        <button tabIndex={0} className="connect-link" onClick={connections}>
          <Link2 />
          {t('Connect a source', 'Подключить источник')}
        </button>
      </div>
      <div className="side-footer">
        {running}
        <button tabIndex={0} className="side-btn" onClick={settings}>
          <Settings2 />
          {t('Settings', 'Настройки')}
        </button>
      </div>
    </aside>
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
              ['⌘ / Ctrl + / −', t('Zoom in / out', 'Изменить масштаб')],
              ['⌘ / Ctrl 0', t('Reset zoom', 'Сбросить масштаб')],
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
            <summary>{t('Archived lists', 'Списки в архиве')}</summary>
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
