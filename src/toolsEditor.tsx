import { TimeInput } from './TimeInput'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Copy,
  ClipboardCopy,
  Eraser,
  Flag,
  Hash,
  ListTree,
  List as ListIcon,
  Minus,
  Plus,
  RotateCcw,
  SquareDashed,
  Trash2,
} from 'lucide-react'
import {
  type Snapshot,
  type Day,
  type Scope,
  type Occurrence,
  sumDays,
  today,
  monthAt,
  monday,
  range,
  mins,
  clock,
} from './model'
import { taskRef, branchIds, closed, parentsFor, priorityLabels, searchKey, groupedLists } from './lists'
import { Sheet, MarkSample, IconButton, useText, capital } from './ui'
import {
  type BulkAction,
  type BulkSchedule,
  type SeriesScopes,
  type BulkDrag,
  applyBulk,
  permittedScopes,
  selectionGroups,
  principal,
  scheduleValues,
  BulkError,
} from './toolsBulk'
import type { TaskActions } from './taskActions'

export async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    return true
  } catch {
    // Some webviews only offer the document-level clipboard for trusted gestures.
    const host = document.querySelector('dialog[open]') || document.body
    const box = document.createElement('textarea')
    const focused = document.activeElement
    try {
      box.value = value
      box.className = 'tools-clipboard'
      box.readOnly = true
      host.appendChild(box)
      box.select()
      return document.execCommand('copy')
    } catch {
      return false
    } finally {
      box.remove()
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
    }
  }
}

type DateAction = Extract<BulkAction, { kind: 'date' }>
type EditProps = {
  data: Snapshot
  actions: TaskActions
  items: Occurrence[]
  close: () => void
  initial?: BulkAction
  drag?: BulkDrag
}
const todayDate = (date: Day): DateAction => ({ kind: 'date', date })
function DateGrid({
  action,
  change,
  many,
}: {
  action: DateAction
  change: (v: DateAction) => void
  many: boolean
}) {
  const { t, format, time } = useText()
  const evening = time(20 * 60)
  const [month, setMonth] = useState(monthAt(action.date, 0))
  const grid = useRef<HTMLDivElement>(null)
  const days = range(monday(month), 42)
  function pick(date: Day, evening = false) {
    change({ ...action, date, evening, keepGaps: !evening && action.keepGaps })
    setMonth(monthAt(date, 0))
  }
  function navigate(e: KeyboardEvent, date: Day) {
    const shift =
      e.key === 'ArrowRight'
        ? 1
        : e.key === 'ArrowLeft'
          ? -1
          : e.key === 'ArrowDown'
            ? 7
            : e.key === 'ArrowUp'
              ? -7
              : 0
    if (!shift) return
    e.preventDefault()
    e.stopPropagation()
    pick(sumDays(date, shift))
    requestAnimationFrame(() =>
      grid.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus(),
    )
  }
  return (
    <>
      <div className="tools-pills">
        {[
          [0, t('Today', 'Сегодня')],
          [1, t('Tomorrow', 'Завтра')],
          [7, t('In one week', 'Через неделю')],
        ].map(([n, name]) => (
          <button type="button" className="secondary" key={n} onClick={() => pick(sumDays(today(), +n))}>
            {name}
          </button>
        ))}
        <button type="button" className="secondary" onClick={() => pick(today(), true)}>
          {t('Tonight at ', 'Сегодня в ') + evening}
        </button>
      </div>
      <div className="tools-calendar">
        <div className="tools-date-title">
          <b>{capital(format(month, { year: 'numeric', month: 'long' }))}</b>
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
        <div
          className="tools-day-grid"
          role="group"
          aria-label={t('Calendar dates', 'Выбор даты')}
          ref={grid}
        >
          {days.slice(0, 7).map((d) => (
            <span key={d}>{format(d, { weekday: 'short' })}</span>
          ))}
          {days.map((date) => (
            <button
              type="button"
              aria-label={date}
              key={date}
              aria-pressed={date === action.date}
              tabIndex={date === action.date || (date === month && !days.includes(action.date)) ? 0 : -1}
              aria-current={date === today() ? 'date' : undefined}
              className={date.slice(0, 7) !== month.slice(0, 7) ? 'outside' : ''}
              onKeyDown={(e) => navigate(e, date)}
              onClick={() => pick(date)}
            >
              {+date.slice(8)}
            </button>
          ))}
        </div>
      </div>
      <label className="field-pair">
        <span>{t('Date', 'Дата')}</span>
        <input
          type="date"
          min="1900-01-01"
          max="2200-12-31"
          required
          aria-label={t('Date', 'Дата')}
          value={action.date}
          onChange={(e) => {
            if (e.target.value) pick(e.target.value, !!action.evening)
          }}
        />
      </label>
      {action.evening && (
        <p className="hint">
          {t(
            `Set start to ${evening} and keep duration.`,
            `Начало в ${evening}. Длительность сохранится.`,
          )}
        </p>
      )}
      {many && (
        <label className="toggle">
          <input
            type="checkbox"
            checked={!!action.keepGaps}
            onChange={(e) => change({ ...action, keepGaps: e.target.checked, evening: false })}
          />
          {t(
            'Move the earliest entry to this day and keep the gaps',
            'Перенести первое дело на эту дату и сохранить интервалы',
          )}
        </label>
      )}
    </>
  )
}

function TimingFields({
  items,
  changes,
  change,
}: {
  items: Occurrence[]
  changes: BulkSchedule
  change: (next: BulkSchedule) => void
}) {
  const { t } = useText()
  function update(patch: BulkSchedule) {
    change({ ...changes, ...patch })
  }
  const zones = useMemo(() => {
    const list = Intl.supportedValuesOf('timeZone')
    return [...new Set([Intl.DateTimeFormat().resolvedOptions().timeZone, 'UTC', ...list])]
  }, [])
  const keep = t('Keep current', 'Без изменений')
  const labels = [
    ['', t('Does not repeat', 'Не повторять')],
    ['FREQ=DAILY', t('Daily', 'Ежедневно')],
    ['FREQ=WEEKLY', t('Weekly', 'Еженедельно')],
    ['FREQ=MONTHLY', t('Monthly', 'Ежемесячно')],
    ['FREQ=YEARLY', t('Yearly', 'Ежегодно')],
    ['FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', t('Weekdays', 'По будням')],
  ]
  const reminderLabels: [number, string][] = [
    [-1, t('No reminder', 'Не напоминать')],
    [0, t('At the start', 'В начале')],
    [5, t('5 minutes before', 'За 5 минут')],
    [10, t('10 minutes before', 'За 10 минут')],
    [15, t('15 minutes before', 'За 15 минут')],
    [30, t('30 minutes before', 'За 30 минут')],
    [60, t('1 hour before', 'За час')],
    [1440, t('1 day before', 'За день')],
  ]
  const checked =
    changes.allDay ??
    (changes.start === undefined && changes.end === undefined && items.every((o) => o.start === null))
  const projected = items.map((o) => scheduleValues(o, changes))
  const noEnd = !checked && projected.every((v) => v.start !== null && v.end === null)
  function shared<K extends keyof (typeof projected)[number]>(key: K) {
    const value = projected[0][key]
    return projected.every((o) => o[key] === value) ? value : null
  }
  function timeFields(start: boolean) {
    const dateKey = start ? 'from' : 'to',
      timeKey = start ? 'start' : 'end'
    const label = start ? t('Start', 'Начало') : t('End', 'Конец')
    const date = shared(start ? 'date' : 'to') || ''
    const time = shared(timeKey)
    const value = time == null ? '' : clock(time)
    return (
      <div className="tools-schedule-line">
        <span>{label}</span>
        <input
          aria-label={label + t(' date', ' · дата')}
          type="date"
          min="1900-01-01"
          max="2200-12-31"
          value={date}
          onChange={(e) => update({ [dateKey]: e.target.value || undefined })}
        />
        <TimeInput
          aria-label={label + t(' time', ' · время')}
          value={checked ? '' : value}
          disabled={checked}
          onTimeChange={(v) => update({ [timeKey]: v ? mins(v) : undefined })}
        />
      </div>
    )
  }
  return (
    <>
      <p className="hint">
        {t(
          'Only edited fields will change. Set the end day for a multi-day entry.',
          'Изменятся только заполненные поля. Для нескольких дней укажите дату окончания.',
        )}
      </p>
      {timeFields(true)}
      {!noEnd && timeFields(false)}
      {!checked && (
        <button
          type="button"
          className="secondary"
          onClick={() =>
            update({
              noEnd: !noEnd,
              to: undefined,
              end: undefined,
              allDay: false,
            })
          }
        >
          {noEnd ? t('Add end time', 'Указать окончание') : t('No end time', 'Без времени окончания')}
        </button>
      )}
      <label className="toggle">
        <input
          type="checkbox"
          checked={checked}
          ref={(el) => {
            if (el)
              el.indeterminate =
                changes.allDay === undefined &&
                items.some((o) => o.start === null) &&
                items.some((o) => o.start !== null)
          }}
          onChange={(e) => update({ allDay: e.target.checked, noEnd: undefined })}
        />
        {t('All day', 'Весь день')}
      </label>
      <label className="field-pair">
        <span>{t('Time zone', 'Часовой пояс')}</span>
        <input
          aria-label={t('Time zone', 'Часовой пояс')}
          list="tools-zones"
          placeholder={keep}
          value={changes.zone || ''}
          onChange={(e) => update({ zone: e.target.value || undefined })}
        />
        <datalist id="tools-zones">
          {zones.map((z) => (
            <option key={z} value={z} />
          ))}
        </datalist>
      </label>
      <label className="field-pair">
        <span>{t('Reminder', 'Напоминание')}</span>
        <select
          aria-label={t('Reminder', 'Напоминание')}
          value={changes.reminder ?? 'keep'}
          onChange={(e) => update({ reminder: e.target.value === 'keep' ? undefined : +e.target.value })}
        >
          <option value="keep">{keep}</option>
          {reminderLabels.map(([n, label]) => (
            <option key={n} value={n}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {changes.reminder !== undefined && changes.reminder >= 0 && (
        <p className="hint">
          {t(
            'Requires notification permission and the desktop app to stay open.',
            'Нужно разрешение на уведомления и открытое приложение.',
          )}
        </p>
      )}
      <label className="field-pair">
        <span>{t('Repeat', 'Повтор')}</span>
        <select
          aria-label={t('Repeat', 'Повтор')}
          value={changes.repeat ?? 'keep'}
          onChange={(e) => update({ repeat: e.target.value === 'keep' ? undefined : e.target.value })}
        >
          <option value="keep">{keep}</option>
          {labels.map(([rule, name]) => (
            <option key={rule} value={rule} disabled={!!rule && items.some(closed)}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <button className="plain" type="button" onClick={() => change({})}>
        {t('Reset fields', 'Сбросить поля')}
      </button>
    </>
  )
}

function ShiftFields({ minutes, change }: { minutes: number; change: (n: number) => void }) {
  const { t } = useText()
  const options: [number, string][] = [
    [1, t('minutes', 'минут')],
    [60, t('hours', 'часов')],
    [1440, t('days', 'дней')],
    [10080, t('weeks', 'недель')],
  ]
  const [unit, setUnit] = useState(1)
  const presets: [number, string][] = [
    [15, t('15 min', '15 мин')],
    [30, t('30 min', '30 мин')],
    [60, t('1 hour', '1 час')],
    [120, t('2 hours', '2 часа')],
    [1440, t('1 day', '1 день')],
    [10080, t('1 week', '1 неделя')],
  ]
  return (
    <>
      <div className="tools-pills">
        {presets.map(([n, label]) => (
          <button
            key={n}
            type="button"
            className="secondary"
            aria-pressed={minutes === n}
            onClick={() => {
              change(n)
              setUnit(1)
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="control-row">
        <input
          type="number"
          step={1}
          required
          min={-36500}
          max={36500}
          value={minutes ? minutes / unit : ''}
          aria-label={t('Amount', 'Число')}
          onChange={(e) => change(+e.target.value * unit)}
        />
        <select
          aria-label={t('Time unit', 'Единица времени')}
          value={unit}
          onChange={(e) => {
            change((minutes / unit) * +e.target.value)
            setUnit(+e.target.value)
          }}
        >
          {options.map(([n, label]) => (
            <option key={n} value={n}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <p className="hint">
        {t(
          'Negative numbers move entries earlier. Durations stay the same.',
          'Отрицательное значение сдвинет дела раньше. Длительность сохранится.',
        )}
      </p>
    </>
  )
}

type TagAction = Extract<BulkAction, { kind: 'tags' }>
function Tags({
  data,
  items,
  action,
  change,
}: {
  data: Snapshot
  items: Occurrence[]
  action: TagAction
  change: (next: TagAction) => void
}) {
  const { t } = useText()
  const [query, setQuery] = useState('')
  const existing = new Set(items.flatMap((o) => o.tags))
  const names = new Set([
    ...existing,
    ...action.add,
    ...(data.settings[0].savedTags ?? []),
    ...data.tasks.flatMap((o) => o.tags),
  ])
  const word = query.trim().replace(/^#/, '')
  const filtered = [...names].filter((tag) => searchKey(tag).includes(searchKey(word)))
  if (word && !names.has(word)) filtered.unshift(word)
  function toggle(tag: string) {
    const add = new Set(action.add),
      remove = new Set(action.remove)
    if (add.has(tag)) add.delete(tag)
    else if (remove.has(tag)) remove.delete(tag)
    else if (items.every((o) => o.tags.includes(tag))) remove.add(tag)
    else add.add(tag)
    change({ kind: 'tags', add: [...add], remove: [...remove] })
  }
  return (
    <>
      <input
        type="search"
        data-focus
        maxLength={100}
        value={query}
        aria-label={t('Find or add a tag', 'Найти или создать тег')}
        placeholder={t('Find or add a tag', 'Найти или создать тег')}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && word) {
            e.preventDefault()
            toggle(word)
            setQuery('')
          }
        }}
      />
      <div className="tools-choices">
        {filtered.map((tag) => {
          const added = action.add.includes(tag),
            removed = action.remove.includes(tag)
          const current = items.filter((o) => o.tags.includes(tag)).length
          return (
            <div key={tag} className="tools-tag">
              <button
                type="button"
                aria-pressed={
                  added || (!removed && (current === items.length ? true : current ? 'mixed' : false))
                }
                onClick={() => toggle(tag)}
              >
                {added ? (
                  <Plus />
                ) : removed ? (
                  <Minus />
                ) : current === items.length ? (
                  <Check />
                ) : (
                  <Hash />
                )}
                <span className="ellipsis">{tag}</span>
                <small>
                  {added
                    ? t('Add', 'Добавить')
                    : removed
                      ? t('Remove', 'Убрать')
                      : current + '/' + items.length}
                </small>
              </button>
              {current > 0 && current !== items.length && (
                <IconButton
                  label={t('Remove tag ', 'Убрать тег ') + tag}
                  aria-pressed={removed}
                  onClick={() =>
                    change({
                      ...action,
                      add: action.add.filter((v) => v !== tag),
                      remove: removed ? action.remove.filter((v) => v !== tag) : [...action.remove, tag],
                    })
                  }
                >
                  <Minus />
                </IconButton>
              )}
            </div>
          )
        })}
      </div>
      <p className="hint">
        {t('Add', 'Добавить')} {action.add.map((t) => '#' + t).join(', ') || '—'} ·{' '}
        {t('Remove', 'Убрать')} {action.remove.map((t) => '#' + t).join(', ') || '—'}
      </p>
    </>
  )
}
function ListPicker({
  data,
  action,
  change,
}: {
  data: Snapshot
  action: Extract<BulkAction, { kind: 'list' }>
  change: (op: BulkAction) => void
}) {
  const [query, setQuery] = useState('')
  const { t } = useText()
  const grouped = groupedLists(
    data.lists.filter((l) => searchKey([l.folder, l.title].join(' ')).includes(searchKey(query))),
  )
  const list = data.lists.find((l) => l.id === action.list)
  return (
    <>
      <input
        type="search"
        data-focus
        aria-label={t('Find a list', 'Найти список')}
        placeholder={t('Find a list', 'Найти список')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="tools-choices">
        {grouped.map(([folder, lists]) => (
          <section key={folder}>
            {folder && <h4>{folder}</h4>}
            {lists.map((l) => (
              <button
                type="button"
                aria-pressed={l.id === action.list}
                key={l.id}
                onClick={() => change({ kind: 'list', list: l.id })}
              >
                <MarkSample mark={l.mark} />
                {l.title}
                {l.id === action.list && <Check />}
              </button>
            ))}
          </section>
        ))}
      </div>
      {!grouped.length && <p className="hint">{t('No matching lists', 'Списки не найдены')}</p>}
      {!!list?.sections?.length && (
        <label className="field-pair">
          <span>{t('Section', 'Секция')}</span>
          <select
            aria-label={t('Section', 'Секция')}
            value={action.section || ''}
            onChange={(e) => change({ ...action, section: e.target.value || undefined })}
          >
            <option value="">{t('Unsectioned', 'Без секции')}</option>
            {list.sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  )
}
function ParentPicker({
  items,
  data,
  selected,
  change,
}: {
  items: Occurrence[]
  data: Snapshot
  selected?: string
  change: (op: BulkAction) => void
}) {
  const [query, setQuery] = useState('')
  const { t } = useText()
  const same = items.every((o) => o.list === items[0].list)
  const parents = parentsFor(
    data.tasks,
    items.map((o) => o.id),
    items[0].list,
  ).filter((t) => searchKey(t.title).includes(searchKey(query)))
  if (!same)
    return (
      <p>
        {t(
          'Choose tasks in one list to link a parent.',
          'Выберите задачи из одного списка, чтобы назначить родителя.',
        )}
      </p>
    )
  return (
    <>
      <input
        type="search"
        data-focus
        aria-label={t('Find parent', 'Найти родителя')}
        placeholder={t('Find parent', 'Найти родителя')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="tools-choices">
        <button type="button" aria-pressed={!selected} onClick={() => change({ kind: 'parent' })}>
          {t('Unlink parent', 'Убрать связь')}
          {!selected && <Check />}
        </button>
        {parents.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={selected === p.id}
            onClick={() => change({ kind: 'parent', parent: p.id })}
          >
            {p.title}
            {selected === p.id && <Check />}
          </button>
        ))}
      </div>
      {!parents.length && (
        <p className="hint">
          {t('No matching tasks outside the selection.', 'Нет подходящих задач вне выбранной ветки.')}
        </p>
      )}
    </>
  )
}

export function BulkEditor({ data, items, actions: a, close, initial, drag }: EditProps) {
  const { t, ru, when, time } = useText()
  const [op, setOp] = useState<BulkAction | null>(() =>
    drag ? { kind: 'drag', ...drag } : initial || null,
  )
  const [scopes, setScopes] = useState<SeriesScopes>({})
  const [failure, setFailure] = useState('')
  const [copied, setCopied] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const groups = useMemo(() => selectionGroups(items), [items])
  const rows = useMemo(() => groups.flat(), [groups])
  const dates = rows.flatMap((o) => (o.date ? [o.date] : [])).sort()
  const start = dates[0] || today()
  const first = rows[0]
  const series = groups
    .filter((g) => g[0].recurring)
    .map((g) => {
      if (op?.kind !== 'status') return g
      const row = principal(
        g,
        op,
        op.value === 'open' ? data.tasks.find((t) => t.id === g[0].id) : undefined,
      )
      return row !== g[0] ? [row, ...g.filter((o) => o !== row)] : g
    })
  const ids = useMemo(() => groups.map((g) => g[0].id), [groups])
  const branches = useMemo(() => branchIds(data.tasks, ids), [data.tasks, ids])
  const children = branches.size - groups.length
  const active = useRef('')
  const actionKey = (action: BulkAction) => (action.kind === 'status' ? action.value : action.kind)
  const body = useRef<HTMLDivElement>(null)
  const saved = useRef(data.tasks)
  const stale = useMemo(() => {
    if (saved.current === data.tasks) return false
    const old = branchIds(saved.current, ids)
    if (branches.size !== old.size) return true
    const current = new Map(data.tasks.map((t) => [t.id, t]))
    return saved.current.some(
      (t) =>
        old.has(t.id) &&
        (!branches.has(t.id) || JSON.stringify(current.get(t.id)) !== JSON.stringify(t)),
    )
  }, [branches, data.tasks, ids])
  const allTasks = rows.every((o) => o.kind === 'task')
  const labels: Record<BulkAction['kind'], string> = {
    date: t('Change date', 'Изменить дату'),
    schedule: t('Time and duration', 'Время и длительность'),
    clear: t('Clear date', 'Убрать дату'),
    drag: t('Move selection', 'Перенести выбранные'),
    shift: t('Postpone', 'Сдвинуть'),
    priority: t('Priority', 'Приоритет'),
    list: t('Move to list', 'Перенести в список'),
    tags: t('Tags', 'Теги'),
    parent: t('Link to parent task', 'Связать с родителем'),
    duplicate: t('Duplicate', 'Дублировать'),
    remove: t('Delete selected', 'Удалить выбранные'),
    status: t('Change status', 'Изменить статус'),
  }
  const statusLabels = {
    done: t('Complete', 'Завершить'),
    open: t('Reopen', 'Вернуть'),
    abandoned: t('Won’t do', 'Не буду делать'),
  }
  const title =
    op?.kind === 'status'
      ? statusLabels[op.value]
      : op
        ? labels[op.kind]
        : t('Edit selected', 'Изменить выбранные')
  const scopeNames: Record<Scope, string> = {
    one: t('Selected only', 'Только выбранные'),
    following: t('This and following', 'Этот и следующие'),
    all: t('Entire series', 'Вся серия'),
  }
  function choices(row: Occurrence) {
    if (!op) return []
    return permittedScopes(data, row, op)
  }
  function scope(row: Occurrence) {
    const value = scopes[row.id]
    const available = choices(row)
    return value && available.includes(value) ? value : available[0]
  }
  const broadClear = op?.kind === 'clear' && series.some((g) => scope(g[0]) !== 'one')
  const broadStatus = op?.kind === 'status' && series.some(([o]) => scope(o) === 'all')
  const stopSeries = broadStatus && op.value === 'abandoned'
  const showSeries =
    op && series.length > 0 && (op.kind !== 'status' || series.some(([o]) => choices(o).includes('all')))
  const needsConfirmation = op?.kind === 'remove' || broadClear || stopSeries
  const blocked =
    !op ||
    stale ||
    !rows.length ||
    (needsConfirmation && !confirmed) ||
    (op.kind === 'tags' && !op.add.length && !op.remove.length) ||
    (op.kind === 'list' && !op.list) ||
    (op.kind === 'parent' && !rows.every((o) => o.list === first.list)) ||
    (op.kind === 'schedule' && Object.values(op.changes).every((v) => v === undefined)) ||
    (op.kind === 'shift' && !op.minutes)
  function change(action: BulkAction) {
    setFailure('')
    setConfirmed(false)
    if (!op) active.current = actionKey(action)
    if (op?.kind !== action.kind) setScopes({})
    setOp(action)
  }
  function back() {
    if (drag || initial || !op) {
      close()
      return
    }
    setOp(null)
    setFailure('')
    setConfirmed(false)
    requestAnimationFrame(() =>
      body.current?.querySelector<HTMLButtonElement>('[data-action="' + active.current + '"]')?.focus(),
    )
  }
  useEffect(() => {
    const current = body.current
    if (current) current.scrollTop = 0
    if (op)
      current
        ?.querySelector<HTMLElement>('[data-focus],button:not(:disabled),input,select')
        ?.focus({ preventScroll: true })
  }, [op?.kind])
  const scopeKey = op?.kind
  useEffect(() => {
    if (!scopeKey || initial || drag) return
    function escape(e: globalThis.KeyboardEvent) {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
      try {
        if (body.current?.querySelector('select:open')) return
      } catch {
        /* Older webviews may lack :open. */
      }
      e.preventDefault()
      e.stopPropagation()
      back()
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [scopeKey, initial, drag])
  async function copy(value: string) {
    const done = await copyText(value)
    setCopied(done)
    setFailure(done ? '' : t('Clipboard unavailable.', 'Буфер обмена недоступен.'))
  }
  function submit() {
    if (!op || blocked) return
    try {
      const selected = Object.fromEntries(series.map(([row]) => [row.id, scope(row)]))
      const next = applyBulk(data, rows, op, selected)
      if (next !== data) a.commit(next, t('Selection updated', 'Изменения сохранены'))
      if (op.kind === 'schedule' && op.changes.reminder !== undefined && op.changes.reminder >= 0)
        a.notifyPermission?.()
      close()
    } catch (error) {
      setFailure(
        error instanceof BulkError
          ? ru
            ? error.ru
            : error.en
          : t(
              'Could not apply this change. Check the selection.',
              'Проверьте выбранные записи. Изменения не сохранены.',
            ),
      )
    }
  }
  const button = (action: BulkAction, Icon: typeof Check, disabled = false) => (
    <button
      type="button"
      data-action={actionKey(action)}
      onClick={() => change(action)}
      disabled={disabled}
    >
      <Icon />
      {action.kind === 'status' ? statusLabels[action.value] : labels[action.kind]}
    </button>
  )
  if (!rows.length)
    return (
      <Sheet title={title} close={close}>
        <p className="hint">{t('Select a task first.', 'Сначала выберите задачу.')}</p>
      </Sheet>
    )
  return (
    <Sheet title={title} close={close}>
      <form
        className="tools-bulk"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="dialog-content" ref={body}>
          <details className="tools-summary">
            <summary>
              {rows.length === 1 ? first.title : t('Selected', 'Выбрано') + ' · ' + rows.length}
            </summary>
            {rows.map((o) => (
              <div key={o.key}>
                {o.title} · {when(o.date)} {o.start !== null ? time(o.start) : ''}
              </div>
            ))}
          </details>
          {!op && (
            <div className="tools-actions">
              {button(todayDate(start), CalendarDays)}
              {button({ kind: 'shift', minutes: 15 }, Clock3, dates.length !== rows.length)}
              {button({ kind: 'priority', value: first.priority }, Flag)}
              {button({ kind: 'list', list: '' }, ListIcon)}
              {button({ kind: 'tags', add: [], remove: [] }, Hash)}
              {button({ kind: 'parent', parent: first.parent }, ListTree)}
              {allTasks &&
                rows.some((o) => !closed(o)) &&
                button({ kind: 'status', value: 'done' }, Check)}
              {allTasks &&
                rows.some((o) => !closed(o)) &&
                button({ kind: 'status', value: 'abandoned' }, SquareDashed)}
              {allTasks && rows.some(closed) && button({ kind: 'status', value: 'open' }, RotateCcw)}
              {button({ kind: 'duplicate' }, Copy)}
              <button type="button" onClick={() => void copy(rows.map((o) => o.title).join('\n'))}>
                <ClipboardCopy />
                {t('Copy text', 'Копировать текст')}
              </button>
              {rows.length === 1 && (
                <button type="button" onClick={() => void copy(taskRef(first))}>
                  <ClipboardCopy />
                  {t('Copy link', 'Копировать ссылку')}
                </button>
              )}
              {button({ kind: 'clear' }, Eraser, !dates.length)}
              {button({ kind: 'remove' }, Trash2)}
            </div>
          )}
          {copied && !op && <p role="status">{t('Copied', 'Скопировано')}</p>}
          {(op?.kind === 'date' || op?.kind === 'schedule' || op?.kind === 'clear') && (
            <>
              <div className="segmented tools-schedule-tabs">
                <button
                  type="button"
                  className={op.kind === 'date' ? 'on' : ''}
                  onClick={() => change(todayDate(start))}
                >
                  {t('Date', 'Дата')}
                </button>
                <button
                  type="button"
                  className={op.kind === 'schedule' ? 'on' : ''}
                  onClick={() => change({ kind: 'schedule', changes: {} })}
                >
                  {t('Duration', 'Длительность')}
                </button>
                <button
                  type="button"
                  className={op.kind === 'clear' ? 'on' : ''}
                  onClick={() => change({ kind: 'clear' })}
                >
                  {t('Clear date', 'Убрать дату')}
                </button>
              </div>
              {op.kind === 'date' && (
                <DateGrid
                  action={op}
                  change={change}
                  many={rows.length > 1 && dates.length === rows.length}
                />
              )}
              {op.kind === 'schedule' && (
                <TimingFields
                  items={rows}
                  changes={op.changes}
                  change={(changes) => change({ kind: 'schedule', changes })}
                />
              )}
              {op.kind === 'clear' && (
                <p>
                  {t(
                    'Entries will stay in their lists without a date or reminders.',
                    'Записи останутся в своих списках без даты и напоминаний.',
                  )}
                </p>
              )}
            </>
          )}
          {op?.kind === 'shift' && (
            <ShiftFields minutes={op.minutes} change={(minutes) => change({ kind: 'shift', minutes })} />
          )}
          {op?.kind === 'priority' && (
            <div className="tools-choices">
              {[3, 2, 1, 0].map((value) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={op.value === value}
                  onClick={() => change({ kind: 'priority', value })}
                >
                  <Flag />
                  {t(...priorityLabels[value])}
                  {value === op.value && <Check />}
                </button>
              ))}
            </div>
          )}
          {op?.kind === 'list' && <ListPicker data={data} action={op} change={change} />}
          {op?.kind === 'tags' && <Tags data={data} action={op} items={rows} change={change} />}
          {op?.kind === 'parent' && (
            <ParentPicker data={data} items={rows} selected={op.parent} change={change} />
          )}
          {op?.kind === 'duplicate' && (
            <p>
              {t(
                'Create independent copies, including subtasks. Copied tasks start open.',
                'Создадутся отдельные копии вместе с подзадачами. Скопированные задачи станут открытыми.',
              )}
            </p>
          )}
          {op?.kind === 'status' && !broadStatus && (
            <p>
              {t(
                'Only the selected tasks and occurrences will change.',
                'Изменятся только выбранные задачи и повторы.',
              )}
            </p>
          )}
          {broadStatus && (
            <p>
              {stopSeries
                ? t(
                    'Stopped series keep their completed entries. You can reopen them later.',
                    'Выполненные записи сохранятся. Остановленные серии можно будет вернуть.',
                  )
                : t(
                    'The stopped series will resume with its saved schedule.',
                    'Серия возобновится по сохранённому расписанию.',
                  )}
            </p>
          )}
          {op?.kind === 'drag' && (
            <p>
              {t('Move timed entries by', 'Сдвиг записей со временем')} {op.minutes} {t('min', 'мин')} ·{' '}
              {t('All day', 'Весь день')} {op.days} {t('days', 'дн.')}
            </p>
          )}
          {showSeries && (
            <section className="tools-series">
              <h4>
                {op.kind === 'duplicate'
                  ? t('Which occurrences should be copied?', 'Какие повторы скопировать?')
                  : t('Which occurrences should change?', 'Какие повторы изменить?')}
              </h4>
              {series.map(([o, ...rest]) => (
                <label key={o.id}>
                  <span>
                    {o.title} · {when(o.original)}
                    {rest.length ? ' +' + rest.length : ''}
                  </span>
                  <select
                    aria-label={t('Scope for ', 'Повторы · ') + o.title}
                    value={scope(o)}
                    onChange={(e) => {
                      setConfirmed(false)
                      setScopes({ ...scopes, [o.id]: e.target.value as Scope })
                    }}
                  >
                    {choices(o).map((s) => (
                      <option key={s} value={s}>
                        {scopeNames[s]}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              {op?.kind === 'parent' && (
                <p className="hint">
                  {t(
                    'Parent links apply to entire tasks.',
                    'Связь с родителем относится ко всей задаче.',
                  )}
                </p>
              )}
              {op.kind === 'duplicate' && (
                <p className="hint">
                  {t(
                    'Selected dates become individual copies. An entire series is copied once, with its repeat rule and exceptions.',
                    'Выбранные даты станут отдельными копиями. Серия копируется один раз с правилом повтора и исключениями.',
                  )}
                </p>
              )}
            </section>
          )}
          {op?.kind === 'remove' && children > 0 && (
            <label className="toggle">
              <input
                type="checkbox"
                checked={!!op.children}
                onChange={(e) => change({ ...op, children: e.target.checked })}
              />
              {t('Include subtasks of removed parents', 'Включая подзадачи удалённых родителей')} ·{' '}
              {children}
            </label>
          )}
          {needsConfirmation && (
            <label className="toggle tools-warning">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              {stopSeries
                ? t(
                    'Stop all future occurrences of the chosen series.',
                    'Остановить все будущие повторы выбранных серий.',
                  )
                : broadClear
                  ? t(
                      'Clear the date, reminders and repeat rule for the chosen series.',
                      'Убрать дату, напоминания и правило повтора для выбранных серий.',
                    )
                  : t(
                      'I confirm removal of the selected entries.',
                      'Подтверждаю удаление выбранных записей.',
                    )}
            </label>
          )}
          {(failure || stale) && (
            <p role="alert" className="error">
              {stale
                ? t(
                    'Your selection changed in another window. Select again.',
                    'Данные изменились в другом окне. Выберите заново.',
                  )
                : failure}
            </p>
          )}
        </div>
        <footer>
          {op && !drag && !initial && (
            <button type="button" className="plain" onClick={back}>
              <ArrowLeft />
              {t('Back', 'Назад')}
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="plain" onClick={close}>
            {t('Cancel', 'Отмена')}
          </button>
          {op && (
            <button
              type="submit"
              className={op.kind === 'remove' ? 'danger' : 'primary'}
              disabled={blocked}
            >
              {op.kind === 'remove' ? t('Delete', 'Удалить') : t('Apply', 'Применить')}
            </button>
          )}
        </footer>
      </form>
    </Sheet>
  )
}
