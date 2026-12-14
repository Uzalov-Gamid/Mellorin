import { useState, useRef, type FormEvent } from 'react'
import {
  Bell,
  CalendarDays,
  Check,
  CheckSquare2,
  ChevronDown,
  ChevronUp,
  Clock3,
  Copy,
  Layers3,
  Plus,
  Repeat2,
  Trash2,
  X,
} from 'lucide-react'
import {
  type Block,
  type Occurrence,
  type Task,
  type Snapshot,
  type List,
  type Layer,
  type Fields,
  type Edit,
  type Scope,
  type Mark,
  MARKS,
  clock,
  mins,
  duration,
  nextHour,
  id,
  difference,
  occurrence,
  today,
  sumDays,
  validDay,
  parseRule,
} from './model'
import { type Zone } from './layout'
import { useText, IconButton, Sheet, MarkSample, TaskTime } from './ui'

type Basic = { data: Snapshot; close: () => void }
export type EditorState = { task: Task; instance?: Occurrence; expanded?: boolean }
export function TaskEditor({
  data,
  state,
  close,
  add,
  change,
  clone,
  canNotify,
}: Basic & {
  state: EditorState
  add: (t: Task) => void
  change: (edit: Edit) => void
  clone: (t: Task) => void
  canNotify: boolean
}) {
  const { t, when } = useText()
  const { task, instance } = state
  const prefs = data.settings[0]
  const [fields, set] = useState<Fields>(() => {
    const v = instance || occurrence(task)
    const { id: _, key, original, recurring, source, ...base } = v
    return base
  })
  const patch = (p: Partial<Fields>) => set((old) => ({ ...old, ...p }))
  const [more, setMore] = useState(!!state.expanded || !!fields.notes || fields.checks.length > 0)
  const [repeat, setRepeat] = useState(task.rule)
  const [isRemoving, setRemoving] = useState(false)
  const [step, setStep] = useState('')
  const [tagString, setTags] = useState(fields.tags.join(', '))
  const [error, setError] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  const list = data.lists.find((l) => l.id === fields.list)
  const timed = fields.date != null && fields.start != null
  const selected = fields.date === null ? 'none' : fields.start === null ? 'day' : 'time'
  function setMode(mode: string) {
    patch(
      mode === 'none'
        ? { date: null, start: null, kind: 'task', reminder: false }
        : {
            date: fields.date || today(),
            start: mode === 'day' ? null : (fields.start ?? nextHour()),
            reminder: mode === 'day' ? false : fields.reminder,
          },
    )
    if (mode === 'none') setRepeat('')
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    if (!fields.title.trim()) {
      ref.current?.focus()
      return
    }
    const result = {
      ...fields,
      title: fields.title.trim(),
      tags: [
        ...new Set(
          tagString
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ],
    }
    if (step.trim()) result.checks = [...result.checks, { id: id(), title: step.trim(), done: false }]
    if (result.date && !validDay(result.date)) {
      setError(t('Choose a valid date.', 'Выберите корректную дату.'))
      return
    }
    if (result.date && repeat)
      try {
        parseRule(result.date, repeat)
      } catch {
        setError(t('Choose a valid repeat rule.', 'Проверьте повторение.'))
        return
      }
    if (instance) {
      const diff = difference(instance, result)
      if (repeat !== task.rule) diff.rule = repeat
      if (!Object.keys(diff).length) {
        close()
        return
      }
      change({ occ: instance, patch: diff })
    } else add({ ...task, ...result, rule: repeat })
  }
  const freq =
    repeat
      .split(';')
      .find((v) => v.startsWith('FREQ='))
      ?.split('=')[1] || ''
  const weekdays = repeat.includes('BYDAY=MO,TU,WE,TH,FR')
  const known = [
    '',
    'FREQ=DAILY',
    'FREQ=WEEKLY',
    'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
    'FREQ=MONTHLY',
    'FREQ=YEARLY',
  ]
  const simple = repeat
    .split(';')
    .filter((c) => !/^(INTERVAL|UNTIL)=/.test(c))
    .join(';')
  const until = repeat.match(/UNTIL=(\d{4})(\d\d)(\d\d)/)
  const interval = Number(repeat.match(/INTERVAL=(\d+)/)?.[1] || 1)
  const setPart = (key: string, value: string) => {
    const parts = repeat.split(';').filter((v) => !v.startsWith(key + '='))
    if (value) parts.push(key + '=' + value)
    setRepeat(parts.join(';'))
  }
  const saveItem = () => {
    if (!step.trim()) return
    patch({ checks: [...fields.checks, { id: id(), title: step.trim(), done: false }] })
    setStep('')
  }
  const label = instance ? t('Edit', 'Изменить') : t('New', 'Добавить')
  return (
    <Sheet
      title={label + ' ' + (fields.kind === 'task' ? t('task', 'задачу') : t('event', 'событие'))}
      close={close}
    >
      <form onSubmit={submit}>
        <div className="dialog-content">
          <div className="segmented kinds">
            {(['task', 'event'] as const).map((v) => (
              <button
                key={v}
                type="button"
                className={fields.kind === v ? 'on' : ''}
                onClick={() => {
                  if (v === 'event' && !fields.date) setMode('time')
                  patch({ kind: v, done: v === 'event' ? false : fields.done })
                }}
              >
                {v === 'task' ? <CheckSquare2 /> : <CalendarDays />}
                {v === 'task' ? t('Task', 'Задача') : t('Event', 'Событие')}
              </button>
            ))}
          </div>
          <input
            data-focus
            ref={ref}
            aria-label={t('Title', 'Название')}
            className="title-input"
            maxLength={500}
            placeholder={
              fields.kind === 'task'
                ? t('What needs doing?', 'Что нужно сделать?')
                : t('Event name', 'Название события')
            }
            value={fields.title}
            onChange={(e) => patch({ title: e.target.value })}
            required
          />
          <div className="field-pair">
            <label>
              <CalendarDays />
              {t('Date', 'Дата')}
            </label>
            <div className="control-row">
              {fields.date && (
                <input
                  type="date"
                  aria-label={t('Date', 'Дата')}
                  min="1900-01-01"
                  max="2200-12-31"
                  required
                  value={fields.date}
                  onChange={(e) => {
                    if (e.target.value) patch({ date: e.target.value })
                  }}
                />
              )}
              {fields.date !== today() && (
                <button type="button" className="text-button" onClick={() => patch({ date: today() })}>
                  {when(today())}
                </button>
              )}
              {fields.date !== sumDays(today(), 1) && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => patch({ date: sumDays(today(), 1) })}
                >
                  {when(sumDays(today(), 1))}
                </button>
              )}
            </div>
          </div>
          <div className="field-pair">
            <label>
              <Clock3 />
              {t('Time', 'Время')}
            </label>
            <div className="segmented">
              {fields.kind === 'task' && (
                <button
                  type="button"
                  className={selected === 'none' ? 'on' : ''}
                  onClick={() => setMode('none')}
                >
                  {t('No date', 'Без даты')}
                </button>
              )}
              <button
                type="button"
                className={selected === 'day' ? 'on' : ''}
                onClick={() => setMode('day')}
              >
                {t('All day', 'Весь день')}
              </button>
              <button
                type="button"
                className={selected === 'time' ? 'on' : ''}
                onClick={() => setMode('time')}
              >
                {t('Set time', 'Ко времени')}
              </button>
            </div>
          </div>
          {timed && (
            <div className="field-pair">
              <label />
              <div className="control-row">
                <input
                  aria-label={t('Start', 'Начало')}
                  type="time"
                  required
                  value={clock(fields.start!)}
                  onChange={(e) => {
                    if (e.target.value) patch({ start: mins(e.target.value) })
                  }}
                />
                <span>–</span>
                <input
                  aria-label={t('End', 'Конец')}
                  type="time"
                  required
                  value={clock(fields.start! + fields.duration)}
                  onChange={(e) => {
                    if (e.target.value)
                      patch({ duration: duration(fields.start!, mins(e.target.value)) })
                  }}
                />
                <small>
                  {fields.start! + fields.duration >= 1440
                    ? t('Next day', 'След. день')
                    : fields.duration + t(' min', ' мин')}
                </small>
              </div>
            </div>
          )}
          {!fields.date && (
            <p className="hint">
              {t(
                'Find it in Tasks and drag it to the calendar later.',
                'Задача останется в списке. Перетащите её на календарь позже.',
              )}
            </p>
          )}
          <div className="field-pair">
            <label htmlFor="task-list">
              <MarkSample mark={list?.mark || MARKS[0]} />
              {t('Calendar', 'Календарь')}
            </label>
            <select id="task-list" value={fields.list} onChange={(e) => patch({ list: e.target.value })}>
              {data.lists
                .filter((l) => !l.archived || l.id === fields.list)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.title}
                  </option>
                ))}
            </select>
          </div>
          {fields.date && (
            <div className="field-pair">
              <label htmlFor="repeat">
                <Repeat2 />
                {t('Repeat', 'Повтор')}
              </label>
              <select id="repeat" value={simple} onChange={(e) => setRepeat(e.target.value)}>
                {known.map((v, i) => (
                  <option key={v} value={v}>
                    {
                      [
                        t('Does not repeat', 'Не повторять'),
                        t('Daily', 'Ежедневно'),
                        t('Weekly', 'Еженедельно'),
                        t('Weekdays', 'По будням'),
                        t('Monthly', 'Ежемесячно'),
                        t('Yearly', 'Ежегодно'),
                      ][i]
                    }
                  </option>
                ))}
                {!known.includes(simple) && (
                  <option value={simple}>{t('Custom rule', 'Свой повтор')}</option>
                )}
              </select>
            </div>
          )}
          {repeat && fields.date && known.includes(simple) && (
            <div className="field-pair">
              <label />
              <div className="control-row">
                {!weekdays && (
                  <>
                    <span>{t('Every', 'Через')}</span>
                    <input
                      aria-label={t('Interval', 'Интервал')}
                      className="number"
                      type="number"
                      min={1}
                      max={999}
                      value={interval}
                      onChange={(e) => setPart('INTERVAL', e.target.value === '1' ? '' : e.target.value)}
                    />
                    <span>
                      {
                        (
                          {
                            DAILY: t('day(s)', 'дн.'),
                            WEEKLY: t('week(s)', 'нед.'),
                            MONTHLY: t('month(s)', 'мес.'),
                            YEARLY: t('year(s)', 'г.'),
                          } as Record<string, string>
                        )[freq]
                      }
                    </span>
                  </>
                )}
                <span>{t('Until', 'До')}</span>
                <input
                  type="date"
                  min={fields.date}
                  max="2200-12-31"
                  aria-label={t('Repeat until', 'Повторять до')}
                  value={until ? until.slice(1).join('-') : ''}
                  onChange={(e) => setPart('UNTIL', e.target.value.replaceAll('-', ''))}
                />
              </div>
            </div>
          )}
          <button
            type="button"
            className="text-button disclosure"
            aria-expanded={more}
            onClick={() => setMore(!more)}
          >
            {more ? <ChevronUp /> : <ChevronDown />}
            {more
              ? t('Fewer details', 'Свернуть подробности')
              : t('Notes, checklist and more', 'Заметки, чек-лист и другое')}
          </button>
          {more && (
            <>
              <textarea
                maxLength={100000}
                aria-label={t('Notes', 'Заметки')}
                rows={3}
                value={fields.notes}
                placeholder={t('Add notes', 'Добавьте заметку')}
                onChange={(e) => patch({ notes: e.target.value })}
              />
              {fields.checks.map((c) => (
                <div className="check-input" key={c.id}>
                  <input
                    type="checkbox"
                    checked={c.done}
                    aria-label={c.title}
                    onChange={() =>
                      patch({
                        checks: fields.checks.map((v) => (v.id === c.id ? { ...v, done: !v.done } : v)),
                      })
                    }
                  />
                  <input
                    type="text"
                    required
                    value={c.title}
                    aria-label={t('Checklist item', 'Пункт списка')}
                    onChange={(e) =>
                      patch({
                        checks: fields.checks.map((v) =>
                          v.id === c.id ? { ...v, title: e.target.value } : v,
                        ),
                      })
                    }
                  />
                  <IconButton
                    label={t('Remove item', 'Убрать пункт')}
                    onClick={() => patch({ checks: fields.checks.filter((v) => v.id !== c.id) })}
                  >
                    <X />
                  </IconButton>
                </div>
              ))}
              <div className="check-input">
                <input
                  placeholder={t('Add a checklist item', 'Добавить пункт в список')}
                  value={step}
                  onChange={(e) => setStep(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      saveItem()
                    }
                  }}
                />
                <IconButton label={t('Add item', 'Добавить пункт')} onClick={saveItem}>
                  <Plus />
                </IconButton>
              </div>
              <label className="field-pair">
                <span>
                  <Layers3 />
                  {t('Layer', 'Слой')}
                </span>
                <select
                  value={fields.layer}
                  onChange={(e) => patch({ layer: Number(e.target.value) as Layer })}
                >
                  {prefs.names.map((n, i) => (
                    <option key={i} value={i + 1}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field-pair">
                <span>{t('Priority', 'Приоритет')}</span>
                <select
                  value={fields.priority}
                  onChange={(e) => patch({ priority: Number(e.target.value) })}
                >
                  {[
                    t('None', 'Нет'),
                    t('Low', 'Низкий'),
                    t('Medium', 'Средний'),
                    t('High', 'Высокий'),
                  ].map((n, i) => (
                    <option key={i} value={i}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field-pair">
                <span>{t('Tags', 'Теги')}</span>
                <input
                  value={tagString}
                  onChange={(e) => setTags(e.target.value)}
                  placeholder={t('Use commas', 'Через запятую')}
                />
              </label>
              {timed && canNotify && (
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={fields.reminder}
                    onChange={(e) => patch({ reminder: e.target.checked })}
                  />
                  <Bell />
                  {t('At start, while the app is open', 'В начале, пока приложение открыто')}
                </label>
              )}
            </>
          )}
          {error && <p className="error">{error}</p>}
          {isRemoving && (
            <div className="danger-box">
              <p>
                {t(
                  'Remove this entry? You can undo the change.',
                  'Удалить запись? Действие можно отменить.',
                )}
              </p>
              <button type="button" className="plain" onClick={() => setRemoving(false)}>
                {t('Keep', 'Оставить')}
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => instance && change({ occ: instance, patch: null })}
              >
                {t('Delete entry', 'Удалить запись')}
              </button>
            </div>
          )}
        </div>
        <footer>
          {instance && (
            <>
              <IconButton
                className="remove"
                label={t('Delete', 'Удалить')}
                onClick={() => setRemoving(true)}
              >
                <Trash2 />
              </IconButton>
              <IconButton
                label={t('Duplicate', 'Дублировать')}
                onClick={() =>
                  clone({
                    ...task,
                    ...fields,
                    id: id(),
                    done: false,
                    rule: '',
                    skip: {},
                    uid: undefined,
                    source: undefined,
                    created: Date.now(),
                    timeZone: undefined,
                  })
                }
              >
                <Copy />
              </IconButton>
              {fields.kind === 'task' && (
                <button
                  type="button"
                  className="plain"
                  onClick={() => change({ occ: instance, patch: { done: !fields.done } })}
                >
                  <Check />
                  {fields.done ? t('Reopen', 'Вернуть') : t('Complete', 'Завершить')}
                </button>
              )}
            </>
          )}
          <span className="spacer" />
          <button type="button" className="plain" onClick={close}>
            {t('Cancel', 'Отмена')}
          </button>
          <button type="submit" className="primary" disabled={!fields.title.trim()}>
            {instance ? t('Save', 'Сохранить') : t('Create', 'Создать')}
          </button>
        </footer>
      </form>
    </Sheet>
  )
}

export function ScopeEditor({
  edit,
  apply,
  close,
}: {
  edit: Edit
  apply: (scope: Scope) => void
  close: () => void
}) {
  const { t } = useText()
  const canOne = edit.patch?.rule === undefined || edit.patch?.date === null
  return (
    <Sheet title={t('Change repeating entry', 'Изменение серии')} close={close} small>
      <div className="dialog-content">
        <b>{edit.occ.title}</b>
        <TaskTime item={edit.occ} />
        {canOne && (
          <button className="secondary" onClick={() => apply('one')}>
            {t('Only this occurrence', 'Только этот повтор')}
          </button>
        )}
        <button className="secondary" onClick={() => apply('following')}>
          {t('This and following', 'Этот и следующие')}
        </button>
        <button className="secondary" onClick={() => apply('all')}>
          {t('Entire series', 'Вся серия')}
        </button>
      </div>
      <footer>
        <button className="plain" onClick={close}>
          {t('Cancel', 'Отмена')}
        </button>
      </footer>
    </Sheet>
  )
}
function MarkPicker({ value, choose }: { value: Mark; choose: (m: Mark) => void }) {
  const { t } = useText()
  const labels = [
    t('Solid', 'Сплошная'),
    t('Double', 'Двойная'),
    t('Dashes', 'Штрихи'),
    t('Dots', 'Точки'),
    t('Hatching', 'Штриховка'),
  ]
  return (
    <div className="marks" role="group" aria-label={t('Calendar marker', 'Метка календаря')}>
      {MARKS.map((m, i) => (
        <button
          type="button"
          key={m}
          aria-label={labels[i]}
          title={labels[i]}
          aria-pressed={value === m}
          onClick={() => choose(m)}
        >
          <MarkSample mark={m} />
        </button>
      ))}
    </div>
  )
}
export function ListEditor({
  data,
  list,
  close,
  save,
}: Basic & { list: List; save: (item: List) => void }) {
  const { t } = useText()
  const [item, setItem] = useState(list)
  const editing = data.lists.some((l) => l.id === item.id)
  return (
    <Sheet
      title={
        editing ? t('Calendar settings', 'Настройки календаря') : t('New calendar', 'Новый календарь')
      }
      close={close}
      small
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (item.title.trim()) save({ ...item, title: item.title.trim() })
        }}
      >
        <div className="dialog-content">
          <label>
            {t('Name', 'Название')}
            <input
              data-focus
              required
              maxLength={160}
              placeholder={t('e.g. Team', 'Например, Команда')}
              value={item.title}
              onChange={(e) => setItem({ ...item, title: e.target.value })}
            />
          </label>
          <MarkPicker value={item.mark} choose={(mark) => setItem({ ...item, mark })} />
          <details>
            <summary>{t('Automatic blocks', 'Автоматические блоки')}</summary>
            <p className="hint">
              {t(
                'Group adjacent entries using a preset. Individual times stay unchanged.',
                'Группировка по правилу сохраняет время отдельных записей.',
              )}
            </p>
            <select
              value={item.role}
              onChange={(e) => setItem({ ...item, role: e.target.value as List['role'] })}
            >
              <option value="regular">{t('No automatic blocks', 'Без группировки')}</option>
              <option value="english">
                {t('English · adjacent lessons', 'English · соседние уроки')}
              </option>
              <option value="college">
                {t('College · classes and breaks', 'College · занятия и перемены')}
              </option>
              <option value="sport">{t('Gym · workouts', 'Gym · тренировки')}</option>
              <option value="routine">
                {t('Gym · travel and preparation', 'Gym · дорога и сборы')}
              </option>
            </select>
          </details>
          {editing && (item.archived || data.lists.some((l) => !l.archived && l.id !== item.id)) && (
            <label className="toggle">
              <input
                type="checkbox"
                checked={!!item.archived}
                onChange={(e) => setItem({ ...item, archived: e.target.checked, hidden: false })}
              />
              {t('Archive this calendar', 'Отправить календарь в архив')}
            </label>
          )}
        </div>
        <footer>
          <button className="plain" type="button" onClick={close}>
            {t('Cancel', 'Отмена')}
          </button>
          <button className="primary" disabled={!item.title.trim()}>
            {t('Save', 'Сохранить')}
          </button>
        </footer>
      </form>
    </Sheet>
  )
}

export function BlockEditor({
  data,
  zone,
  initial,
  items,
  close,
  save,
  remove,
}: Basic & {
  zone: Zone | null
  initial: Block
  items: Occurrence[]
  save: (v: Block, move: boolean) => void
  remove: () => void
}) {
  const { t } = useText()
  const [block, set] = useState(initial)
  const [move, setMove] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const selected = block.members ?? zone?.members ?? []
  const all = items.filter((o) => o.start != null && (o.date === block.date || selected.includes(o.key)))
  const changed = !!zone && (zone.start !== block.start || zone.date !== block.date)
  const diff = zone ? block.start - zone.start : 0
  const outside = all.filter(
    (o) =>
      selected.includes(o.key) &&
      (o.start! + (move ? diff : 0) < block.start ||
        o.start! + (move ? diff : 0) + o.duration > block.end ||
        (!move && o.date !== block.date)),
  )
  const patch = (p: Partial<Block>) => set((old) => ({ ...old, ...p }))
  const isValid = block.title.trim() && validDay(block.date) && block.end > block.start
  return (
    <Sheet
      title={zone ? t('Edit time block', 'Изменить блок') : t('New time block', 'Новый блок')}
      close={close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (isValid) save({ ...block, title: block.title.trim() }, move && changed)
        }}
      >
        <div className="dialog-content">
          <input
            className="title-input"
            required
            data-focus
            placeholder={t('Block name', 'Название блока')}
            maxLength={160}
            value={block.title}
            onChange={(e) => patch({ title: e.target.value })}
          />
          <div className="control-row">
            <input
              type="date"
              aria-label={t('Block date', 'Дата блока')}
              value={block.date}
              min="1900-01-01"
              max="2200-12-31"
              required
              onChange={(e) => {
                if (e.target.value) patch({ date: e.target.value })
              }}
            />
            <input
              type="time"
              aria-label={t('Block start', 'Начало блока')}
              required
              value={clock(block.start)}
              onChange={(e) => {
                if (e.target.value) patch({ start: mins(e.target.value) })
              }}
            />
            <span>–</span>
            <input
              type="time"
              aria-label={t('Block end', 'Конец блока')}
              required
              value={clock(block.end)}
              onChange={(e) => {
                if (e.target.value) patch({ end: mins(e.target.value) || 1440 })
              }}
            />
          </div>
          {block.end <= block.start && (
            <p className="error">
              {t(
                'Choose an end later on the same day.',
                'Конец должен быть позже начала в тот же день.',
              )}
            </p>
          )}
          <div className="control-row">
            <select
              aria-label={t('Calendar', 'Календарь')}
              value={block.list}
              onChange={(e) => patch({ list: e.target.value })}
            >
              {data.lists
                .filter((l) => !l.archived)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.title}
                  </option>
                ))}
            </select>
            <select
              aria-label={t('Layer', 'Слой')}
              value={block.layer}
              onChange={(e) => patch({ layer: Number(e.target.value) as Layer })}
            >
              {data.settings[0].names.map((l, i) => (
                <option key={i} value={i + 1}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <details>
            <summary>
              <MarkSample mark={block.mark || data.lists.find((l) => l.id === block.list)!.mark} />{' '}
              {t('Block marker', 'Метка блока')}
            </summary>
            <MarkPicker
              value={block.mark || data.lists.find((l) => l.id === block.list)!.mark}
              choose={(mark) => patch({ mark })}
            />
            <button type="button" className="text-button" onClick={() => patch({ mark: undefined })}>
              {t('Use calendar marker', 'Использовать метку календаря')}
            </button>
          </details>
          <strong>{t('Included tasks', 'Задачи в блоке')}</strong>
          <label className="toggle">
            <input
              type="checkbox"
              checked={block.members === null}
              onChange={(e) => patch({ members: e.target.checked ? null : zone?.members || [] })}
            />
            {t(
              'Automatically include matching tasks inside the block',
              'Автоматически включать задачи этого календаря в границах блока',
            )}
          </label>
          {block.members !== null && (
            <div className="members">
              {all.map((o) => (
                <label className="toggle" key={o.key}>
                  <input
                    type="checkbox"
                    checked={selected.includes(o.key)}
                    onChange={(e) =>
                      patch({
                        members: e.target.checked
                          ? [...selected, o.key]
                          : selected.filter((k) => k !== o.key),
                      })
                    }
                  />
                  <span>
                    {clock(o.start!)} · {o.title}
                  </span>
                </label>
              ))}
              {!all.length && (
                <p className="hint">
                  {t('No timed entries on this day yet.', 'Пока нет записей со временем.')}
                </p>
              )}
            </div>
          )}
          {zone && changed && (
            <label className="toggle">
              <input type="checkbox" checked={move} onChange={(e) => setMove(e.target.checked)} />
              {t('Move the included entries with the block', 'Перенести содержимое вместе с блоком')}
            </label>
          )}
          <p className="hint">
            {move && changed
              ? t(
                  'Moves the selected entries by the same amount. Durations stay unchanged.',
                  'Время сдвинется у выбранных записей. Длительность сохранится.',
                )
              : t(
                  'Only the block changes. Entry times will stay the same.',
                  'Изменится только блок. Время записей останется прежним.',
                )}
          </p>
          {outside.length > 0 && (
            <p className="warning">
              {t('Outside these hours — ', 'За границами блока — ')}
              {outside.map((o) => o.title).join(', ')}
            </p>
          )}
          {confirm && (
            <div className="danger-box">
              {t('Keep the tasks and remove the block?', 'Убрать блок и оставить все задачи?')}{' '}
              <button type="button" className="danger" onClick={remove}>
                {t('Remove block', 'Убрать блок')}
              </button>
            </div>
          )}
        </div>
        <footer>
          {zone && (
            <IconButton
              label={t('Remove block', 'Убрать блок')}
              className="remove"
              onClick={() => setConfirm(true)}
            >
              <Trash2 />
            </IconButton>
          )}
          <span className="spacer" />
          <button type="button" className="plain" onClick={close}>
            {t('Cancel', 'Отмена')}
          </button>
          <button className="primary" disabled={!isValid}>
            {t('Save block', 'Сохранить блок')}
          </button>
        </footer>
      </form>
    </Sheet>
  )
}
