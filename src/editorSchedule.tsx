import { TimeInput } from './TimeInput'
import { useState, useRef, useEffect, type KeyboardEvent, type ReactNode } from 'react'
import {
  Bell,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Flag,
  Plus,
  Repeat2,
  Sun,
  X,
} from 'lucide-react'
import {
  type Fields,
  type Day,
  clock,
  weekday,
  validDay,
  today,
  sumDays,
  range,
  mins,
  monthAt,
  weekStart,
  pad,
} from './model'
import { IconButton, capital, useText } from './ui'
import {
  asReminder,
  changeRule,
  daySpan,
  editedEnd,
  endDate,
  presets,
  reminderOffset,
  reminderSteps,
  repeated,
  spanDuration,
  timedFields,
  toggleWeekday,
  units,
  WEEKDAYS,
} from './editorModel'

type Change = (p: Partial<Fields>) => void
type Picker = 'date' | 'endDate' | 'start' | 'end'
type DateInput = { value: Day; min?: Day; max?: Day; choose: (d: Day) => void; close: () => void }
const minDay = '1900-01-01',
  maxDay = '2200-12-31'
function MonthPicker({ value, min = minDay, max = maxDay, choose, close }: DateInput) {
  const { t, format } = useText()
  const [cursor, setCursor] = useState(value)
  const dayRef = useRef<HTMLButtonElement>(null)
  const month = monthAt(cursor, 0)
  const dates = range(weekStart(month, useText().prefs.weekStartsOn), 42)
  function move(delta: number) {
    const target = monthAt(month, delta)
    setCursor(target < min ? min : target > max ? max : target)
  }
  useEffect(() => {
    dayRef.current?.focus()
  }, [cursor])
  function moveByKey(e: KeyboardEvent) {
    const offset = (
      { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<string, number>
    )[e.key]
    if (!offset) return
    e.preventDefault()
    const candidate = sumDays(cursor, offset)
    if (candidate >= min && candidate <= max) setCursor(candidate)
  }
  return (
    <section className="editor-picker" aria-label={t('Choose date', 'Выбор даты')}>
      <div className="editor-month">
        <IconButton
          label={t('Previous month', 'Предыдущий месяц')}
          disabled={month <= min}
          onClick={() => move(-1)}
        >
          <ChevronLeft />
        </IconButton>
        <b>{capital(format(month, { month: 'long', year: 'numeric' }).replace(' г.', ''))}</b>
        <IconButton
          label={t('Next month', 'Следующий месяц')}
          disabled={monthAt(month, 1) > max}
          onClick={() => move(1)}
        >
          <ChevronRight />
        </IconButton>
      </div>
      <div className="editor-days" role="group" aria-label={t('Days', 'Дни')}>
        {dates.slice(0, 7).map((d) => (
          <span key={d}>{format(d, { weekday: 'short' }).slice(0, 2)}</span>
        ))}
        {dates.map((d) => (
          <button
            type="button"
            key={d}
            ref={d === cursor ? dayRef : undefined}
            tabIndex={d === cursor ? 0 : -1}
            aria-pressed={d === value}
            aria-label={d}
            className={d.slice(0, 7) !== month.slice(0, 7) ? 'outside' : ''}
            disabled={d < min || d > max}
            onClick={() => choose(d)}
            onKeyDown={moveByKey}
          >
            {Number(d.slice(8))}
          </button>
        ))}
      </div>
      <button className="text-button" type="button" onClick={close}>
        {t('Cancel', 'Отмена')}
      </button>
    </section>
  )
}

function TimePicker({
  value,
  choose,
  close,
}: {
  value: number
  choose: (v: number) => void
  close: () => void
}) {
  const { t, prefs } = useText()
  const [minute, set] = useState(value % 1440)
  const twelve = prefs.hourFormat === '12'
  const hour = Math.floor(minute / 60)
  const period = hour >= 12 ? 12 : 0
  const field = useRef<HTMLSelectElement>(null)
  useEffect(() => {
    field.current?.focus()
  }, [])
  return (
    <div
      className="control-row editor-picker"
      role="group"
      aria-label={t('Choose time', 'Выбор времени')}
    >
      <select
        ref={field}
        aria-label={t('Hours', 'Часы')}
        value={twelve ? hour % 12 || 12 : hour}
        onChange={(e) => {
          const n = +e.target.value
          set((twelve ? (n % 12) + period : n) * 60 + (minute % 60))
        }}
      >
        {Array.from({ length: twelve ? 12 : 24 }, (_, n) => (
          <option value={twelve ? n || 12 : n} key={n}>
            {twelve ? n || 12 : pad(n)}
          </option>
        ))}
      </select>
      <span>:</span>
      <select
        aria-label={t('Minutes', 'Минуты')}
        value={minute % 60}
        onChange={(e) => set(Math.floor(minute / 60) * 60 + +e.target.value)}
      >
        {Array.from({ length: 60 }, (_, n) => (
          <option value={n} key={n}>
            {pad(n)}
          </option>
        ))}
      </select>
      {twelve && (
        <select
          aria-label={t('AM or PM', 'До или после полудня')}
          value={period}
          onChange={(e) => set((minute % 720) + +e.target.value * 60)}
        >
          <option value={0}>AM</option>
          <option value={12}>PM</option>
        </select>
      )}
      <button type="button" className="primary" onClick={() => choose(minute)}>
        {t('Apply', 'Применить')}
      </button>
      <IconButton label={t('Close time picker', 'Закрыть выбор времени')} onClick={close}>
        <X />
      </IconButton>
    </div>
  )
}

function Recurrence({
  fields,
  patch,
  rule,
  setRule,
  basis,
}: {
  fields: Fields
  patch: Change
  rule: string
  setRule: (s: string) => void
  basis: Fields['repeatFrom']
}) {
  const { t, format } = useText()
  const { choice, days, editable, until, every, freq } = repeated(rule)
  const repeatChoices = [
    t('Does not repeat', 'Не повторять'),
    t('Daily', 'Ежедневно'),
    t('Weekly', 'Еженедельно'),
    t('Weekdays', 'По будням'),
    t('Monthly', 'Ежемесячно'),
    t('Yearly', 'Ежегодно'),
  ]
  const unit = (
    {
      DAILY: t('days', 'дн.'),
      WEEKLY: t('weeks', 'нед.'),
      MONTHLY: t('months', 'мес.'),
      YEARLY: t('years', 'г.'),
    } as Record<string, string>
  )[freq]
  return (
    <>
      <div
        className="field-pair editor-repeat editor-option"
        data-active={!!rule}
        title={
          t('Repeat', 'Повтор') +
          ' · ' +
          (repeatChoices[presets.indexOf(choice)] || t('Imported rule', 'Правило из файла'))
        }
      >
        <label htmlFor="repeat">
          <Repeat2 aria-hidden="true" />
          <span>{t('Repeat', 'Повтор')}</span>
        </label>
        <select
          id="repeat"
          aria-label={t('Repeat', 'Повтор')}
          value={choice}
          onChange={(e) => setRule(e.target.value)}
        >
          {presets.map((v, i) => (
            <option key={v} value={v}>
              {repeatChoices[i]}
            </option>
          ))}
          {choice === 'source' && (
            <option value="source">{t('Imported rule', 'Правило из файла')}</option>
          )}
        </select>
      </div>
      {!!rule && (
        <>
          {editable ? (
            <div className="editor-indent editor-stack">
              <div className="control-row">
                <span>{t('Every', 'Каждые')}</span>
                <input
                  type="number"
                  key={freq}
                  required
                  min={1}
                  max={999}
                  className="number"
                  aria-label={t('Interval', 'Интервал')}
                  value={every || ''}
                  onChange={(e) => setRule(changeRule(rule, 'INTERVAL', e.target.value || '0'))}
                />
                <span>{unit}</span>
              </div>
              {freq === 'WEEKLY' && (
                <div
                  className="editor-weekdays"
                  role="group"
                  aria-label={t('Repeat on weekdays', 'Дни повтора')}
                >
                  {WEEKDAYS.map((code, i) => {
                    const d = sumDays('2030-04-15', i)
                    return (
                      <button
                        type="button"
                        key={code}
                        aria-pressed={days.length ? days.includes(code) : i === weekday(fields.date!)}
                        title={format(d, { weekday: 'long' })}
                        onClick={() => {
                          const base = days.length
                            ? rule
                            : changeRule(rule, 'BYDAY', WEEKDAYS[weekday(fields.date!)])
                          setRule(toggleWeekday(base, code))
                        }}
                      >
                        {format(d, { weekday: 'short' }).slice(0, 2)}
                      </button>
                    )
                  })}
                </div>
              )}
              <label className="control-row">
                {t('Until', 'До')}
                <input
                  type="date"
                  min={minDay}
                  max={maxDay}
                  aria-label={t('Repeat until', 'Повторять до')}
                  value={until}
                  onChange={(e) =>
                    setRule(changeRule(rule, 'UNTIL', e.target.value.replaceAll('-', '')))
                  }
                />
              </label>
            </div>
          ) : (
            <p className="hint editor-indent">{rule}</p>
          )}
          <label className="field-pair">
            <span>{t('Repeat from', 'Отсчёт')}</span>
            <select
              aria-label={t('Repeat from', 'Отсчёт')}
              value={fields.repeatFrom || ''}
              onChange={(e) =>
                patch({ repeatFrom: (e.target.value || undefined) as Fields['repeatFrom'] })
              }
            >
              <option value="">
                {t('Default', 'По умолчанию')} ·{' '}
                {basis === 'completion' ? t('completion', 'выполнение') : t('due date', 'срок')}
              </option>
              <option value="due">{t('Due date', 'По сроку')}</option>
              <option value="completion">{t('Completion date', 'По выполнению')}</option>
            </select>
          </label>
        </>
      )}
    </>
  )
}

function Alert({ fields, patch, canNotify }: { fields: Fields; patch: Change; canNotify: boolean }) {
  const { t } = useText()
  const minutes = fields.remindBefore ?? 0
  const [custom, setCustom] = useState(fields.reminder && !reminderSteps.includes(minutes))
  const parsed = asReminder(minutes || 15)
  const [unit, setUnit] = useState(parsed.size)
  const [value, setValue] = useState(String(parsed.amount))
  const labels = [
    fields.start === null ? t('At midnight', 'В полночь') : t('At start', 'В начале'),
    t('5 minutes before', 'За 5 минут'),
    t('10 minutes before', 'За 10 минут'),
    t('15 minutes before', 'За 15 минут'),
    t('30 minutes before', 'За 30 минут'),
    t('1 hour before', 'За час'),
    t('1 day before', 'За день'),
  ]
  function adjust(v: string, size: number) {
    setValue(v)
    setUnit(size)
    const result = reminderOffset(+v, size)
    if (result !== null) patch({ reminder: true, remindBefore: result })
  }
  return (
    <>
      <label
        className="field-pair editor-reminder editor-option"
        data-active={fields.reminder}
        title={
          t('Reminder', 'Напоминание') +
          (fields.reminder
            ? ' · ' + (labels[reminderSteps.indexOf(minutes)] || minutes + t(' min', ' мин'))
            : '')
        }
      >
        <span aria-hidden="true">
          <Bell />
        </span>
        <select
          aria-label={t('Reminder', 'Напоминание')}
          value={!fields.reminder ? 'none' : custom ? 'custom' : String(minutes)}
          onChange={(e) => {
            const raw = e.target.value
            setCustom(raw === 'custom')
            if (raw === 'custom') adjust(value, unit)
            else patch({ reminder: raw !== 'none', remindBefore: raw === 'none' ? undefined : +raw })
          }}
        >
          <option value="none">{t('No reminder', 'Не напоминать')}</option>
          {reminderSteps.map((v, i) => (
            <option key={v} value={v}>
              {labels[i]}
            </option>
          ))}
          <option value="custom">{t('Custom…', 'Другое время…')}</option>
        </select>
      </label>
      {fields.reminder && (
        <div className="editor-indent editor-stack">
          {custom && (
            <div className="control-row">
              <span>{t('Before', 'За')}</span>
              <input
                aria-label={t('Reminder amount', 'За сколько')}
                type="number"
                className="number"
                min={1}
                max={999}
                value={value}
                onChange={(e) => adjust(e.target.value, unit)}
                required
              />
              <select
                aria-label={t('Reminder unit', 'Единица времени')}
                value={unit}
                onChange={(e) => adjust(value, +e.target.value)}
              >
                {units.map((v, i) => (
                  <option key={v} value={v}>
                    {[t('Minutes', 'мин.'), t('Hours', 'ч.'), t('Days', 'дн.'), t('Weeks', 'нед.')][i]}
                  </option>
                ))}
              </select>
            </div>
          )}
          {fields.start === null && (
            <p className="hint">
              {t(
                'All-day reminders count back from 00:00 on the selected date.',
                'У дел на весь день отсчёт идёт от 00:00 выбранного дня.',
              )}
            </p>
          )}
          <p className="hint">
            {canNotify
              ? t('Allow notifications when asked.', 'Разрешите уведомления при запросе.')
              : t(
                  'This preview saves the setting. Notifications require permission in the desktop app.',
                  'Здесь сохранится настройка. Для уведомлений нужно дать разрешение в настольном приложении.',
                )}{' '}
            {t(
              'No reminders are sent while Mellorin is closed.',
              'Когда Mellorin закрыт, напоминания не приходят.',
            )}
          </p>
        </div>
      )}
    </>
  )
}

export function EditorSchedule({
  fields,
  patch,
  rule,
  setRule,
  basis,
  canNotify,
  leading,
  entry,
  actions,
  children,
}: {
  leading: ReactNode
  entry: ReactNode
  actions: ReactNode
  children: ReactNode
  fields: Fields
  patch: Change
  rule: string
  setRule: (rule: string) => void
  basis: Fields['repeatFrom']
  canNotify: boolean
}) {
  const { t, when, prefs, time } = useText()
  const [expanded, setExpanded] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const [picker, setPicker] = useState<Picker | null>(null)
  const span = daySpan(fields)
  const [rangeEnd, showEnd] = useState(!!span)
  const [invalidEnd, setInvalidEnd] = useState<Day | null>(null)
  const endInput = useRef<HTMLInputElement>(null)
  const problem = invalidEnd
    ? t(
        'The end must be later than the start, within 366 days.',
        'Конец должен быть позже начала, в пределах 366 дней.',
      )
    : ''
  useEffect(() => {
    endInput.current?.setCustomValidity(problem)
  }, [problem])
  const origin = useRef<HTMLElement | null>(null)
  const { date, start } = fields
  const timed = date !== null && start !== null
  const last = endDate(fields)
  const canEnd = !timed || fields.duration > 0
  const hasEndDate = rangeEnd || span > 0
  const selected = !date ? 'none' : timed ? 'time' : 'day'
  function close() {
    setPicker(null)
    if (origin.current?.isConnected) origin.current.focus({ preventScroll: true })
    else toggle.current?.focus()
  }
  function expand(target: 'date' | 'time' | 'pick' | 'end') {
    setExpanded(true)
    if (target === 'pick') {
      origin.current = toggle.current
      setPicker('date')
    } else {
      requestAnimationFrame(() => {
        const selector =
          target === 'date' ? '#task-date' : target === 'end' ? '#task-end-date' : 'input.time-input'
        const field = panel.current?.querySelector<HTMLInputElement>(selector)
        if (field) field.focus()
        else panel.current?.querySelector<HTMLButtonElement>('button.on')?.focus()
      })
    }
  }
  function collapse() {
    const invalid = panel.current?.querySelector<HTMLInputElement>('input:invalid, select:invalid')
    if (invalid) {
      invalid.reportValidity()
      return
    }
    setPicker(null)
    setExpanded(false)
    toggle.current?.focus()
  }
  function trigger(target: Picker, label: string) {
    return (
      <IconButton
        className="editor-picker-toggle"
        label={label}
        aria-expanded={picker === target}
        onClick={(e) => {
          origin.current = e.currentTarget
          setPicker(picker === target ? null : target)
        }}
      >
        {target === 'date' || target === 'endDate' ? <CalendarDays /> : <Clock3 />}
      </IconButton>
    )
  }
  function changeMode(mode: 'day' | 'none' | 'time') {
    if (mode === selected) return
    setPicker(null)
    setInvalidEnd(null)
    showEnd(false)
    if (mode === 'none') {
      patch({
        date: null,
        start: null,
        reminder: false,
        remindBefore: undefined,
        duration: Math.min(fields.duration || 60, 1440),
      })
      setRule('')
    } else if (mode === 'day') {
      patch({ date: date || today(), start: null, duration: Math.min(fields.duration || 60, 1440) })
    } else patch(timedFields(fields, prefs))
  }
  function chooseDay(d: Day, ending = false, fromPicker = false) {
    if (ending) {
      const duration = spanDuration(fields, d)
      if (!duration) {
        setInvalidEnd(d)
        return
      }
      patch({ duration })
    } else if (validDay(d)) patch({ date: d })
    setInvalidEnd(null)
    if (fromPicker || picker) close()
  }
  function setPoint(point: boolean) {
    setInvalidEnd(null)
    setPicker(null)
    showEnd(false)
    patch({ duration: point ? 0 : (prefs.defaultDuration ?? 60) })
  }
  function setTime(v: number, end = false) {
    const change = end ? { duration: editedEnd(fields, v) } : { start: v }
    if (!expanded && !span && daySpan({ ...fields, ...change })) expand('end')
    patch(change)
    setInvalidEnd(null)
    if (picker) close()
  }

  const priorities = [t('None', 'Нет'), t('Low', 'Низкий'), t('Medium', 'Средний'), t('High', 'Высокий')]
  const schedule = t('Schedule', 'Когда')
  const compactToggle = !date && !expanded ? t('Pick date', 'Выбрать дату') : schedule
  const summary = date
    ? when(date) +
      (timed ? ' · ' + time(start) + (fields.duration ? '–' + time(start + fields.duration) : '') : '') +
      (span && last ? ' · ' + when(last) : '')
    : t('No date', 'Без даты')
  const dateField = date && (
    <input
      id="task-date"
      type="date"
      aria-label={t('Date', 'Дата')}
      min={minDay}
      max={maxDay}
      required
      value={date}
      onChange={(e) => {
        if (validDay(e.target.value)) {
          patch({ date: e.target.value })
          setInvalidEnd(null)
        }
      }}
    />
  )
  const startField = timed && (
    <TimeInput
      aria-label={t('Start', 'Начало')}
      required
      value={clock(start)}
      onTimeChange={(v) => {
        if (v) setTime(mins(v))
      }}
    />
  )
  const endField = timed && fields.duration > 0 && (
    <TimeInput
      aria-label={t('End', 'Конец')}
      required
      value={clock(start + fields.duration)}
      onTimeChange={(v) => {
        if (v) setTime(mins(v), true)
        else setPoint(true)
      }}
    />
  )
  return (
    <>
      <div className="editor-task-head">
        {leading}
        <button
          type="button"
          className="editor-open-schedule"
          ref={toggle}
          title={compactToggle + ' · ' + summary}
          aria-label={compactToggle}
          aria-description={summary}
          aria-expanded={expanded}
          aria-controls="entry-schedule"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && expanded && !e.nativeEvent.isComposing) {
              e.preventDefault()
              e.stopPropagation()
              collapse()
            }
          }}
          onClick={() => {
            if (expanded) collapse()
            else expand(date ? 'date' : 'pick')
          }}
        >
          <CalendarDays />
          {expanded && <span className="ellipsis">{summary}</span>}
        </button>
        {!expanded && (
          <div className="editor-quick-date">
            {dateField || (
              <button
                className="editor-unset-date"
                type="button"
                aria-pressed="true"
                onClick={() => expand('pick')}
              >
                {t('No date', 'Без даты')}
              </button>
            )}
            {timed ? (
              <div className="editor-quick-time">
                {startField}
                {endField ? (
                  <>
                    <span>–</span>
                    {endField}
                  </>
                ) : (
                  <IconButton
                    label={t('Add end time', 'Указать окончание')}
                    onClick={() => {
                      setPoint(false)
                      expand('time')
                    }}
                  >
                    <Plus />
                  </IconButton>
                )}
              </div>
            ) : (
              <>
                {!date && (
                  <IconButton
                    label={t('All day', 'Весь день')}
                    onClick={() => {
                      changeMode('day')
                      expand('date')
                    }}
                  >
                    <Sun />
                  </IconButton>
                )}
                <IconButton
                  label={t('Set time', 'Ко времени')}
                  onClick={() => {
                    changeMode('time')
                    expand('time')
                  }}
                >
                  <Clock3 />
                </IconButton>
              </>
            )}
            {span > 0 && (
              <button
                type="button"
                className="editor-span"
                title={last || undefined}
                onClick={() => expand('end')}
              >
                +{span}
              </button>
            )}
          </div>
        )}
        {fields.kind !== 'note' && (
          <label
            className="editor-option editor-priority"
            data-priority={fields.priority}
            title={t('Priority', 'Приоритет') + ' · ' + priorities[fields.priority]}
          >
            <Flag aria-hidden="true" fill={fields.priority ? 'currentColor' : 'none'} />
            <select
              aria-label={t('Priority', 'Приоритет')}
              value={fields.priority}
              onChange={(e) => patch({ priority: Number(e.target.value) })}
            >
              {priorities.map((text, i) => (
                <option key={i} value={i}>
                  {text}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="dialog-content">
        {entry}
        <div
          className={expanded ? 'editor-schedule editor-stack' : 'editor-quick-actions'}
          id="entry-schedule"
          ref={panel}
          onInvalidCapture={() => setExpanded(true)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || !expanded || e.nativeEvent.isComposing) return
            e.preventDefault()
            e.stopPropagation()
            if (picker) close()
            else collapse()
          }}
        >
          {expanded && (
            <>
              <div className="field-pair">
                <span>{t('Schedule', 'Когда')}</span>
                <div className="segmented">
                  {fields.kind !== 'event' && (
                    <button
                      type="button"
                      className={selected === 'none' ? 'on' : ''}
                      aria-pressed={selected === 'none'}
                      onClick={() => changeMode('none')}
                    >
                      {t('No date', 'Без даты')}
                    </button>
                  )}
                  <button
                    type="button"
                    className={selected === 'day' ? 'on' : ''}
                    aria-pressed={selected === 'day'}
                    onClick={() => changeMode('day')}
                  >
                    {t('All day', 'Весь день')}
                  </button>
                  <button
                    type="button"
                    className={selected === 'time' ? 'on' : ''}
                    aria-pressed={selected === 'time'}
                    onClick={() => changeMode('time')}
                  >
                    {t('Set time', 'Ко времени')}
                  </button>
                </div>
              </div>
              <div className="field-pair">
                {date ? (
                  <label htmlFor="task-date">{t('Date', 'Дата')}</label>
                ) : (
                  <span>{t('Date', 'Дата')}</span>
                )}
                <div className="control-row">
                  {date && (
                    <div className="editor-field">
                      {dateField}
                      {trigger('date', t('Choose date', 'Выбрать дату'))}
                    </div>
                  )}
                  {!date && (
                    <button
                      type="button"
                      className="text-button editor-pick-day"
                      aria-expanded={picker === 'date'}
                      onClick={(e) => {
                        origin.current = e.currentTarget
                        setPicker(picker === 'date' ? null : 'date')
                      }}
                    >
                      {t('Pick date', 'Выбрать дату')}
                    </button>
                  )}
                  {date !== today() && (
                    <button type="button" className="text-button" onClick={() => chooseDay(today())}>
                      {when(today())}
                    </button>
                  )}
                  {date !== sumDays(today(), 1) && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => chooseDay(sumDays(today(), 1))}
                    >
                      {when(sumDays(today(), 1))}
                    </button>
                  )}
                </div>
              </div>
              {picker === 'date' && (
                <MonthPicker
                  value={date || today()}
                  choose={(d) => chooseDay(d, false, true)}
                  close={close}
                />
              )}
              {timed && (
                <div className="field-pair">
                  <span>{t('Time', 'Время')}</span>
                  <div className="control-row">
                    <div className="editor-field">
                      {startField}
                      {trigger('start', t('Choose start time', 'Выбрать начало'))}
                    </div>
                    {fields.duration > 0 && (
                      <>
                        <span>–</span>
                        <div className="editor-field">
                          {endField}
                          {trigger('end', t('Choose end time', 'Выбрать конец'))}
                        </div>
                        <small>
                          {span === 1
                            ? t('Next day', 'След. день')
                            : span > 1
                              ? '+' + span + t(' d', ' дн.')
                              : fields.duration + t(' min', ' мин')}
                        </small>
                      </>
                    )}
                  </div>
                </div>
              )}
              {timed && (picker === 'start' || picker === 'end') && (
                <TimePicker
                  key={picker}
                  value={start + (picker === 'end' ? fields.duration : 0)}
                  choose={(v) => setTime(v, picker === 'end')}
                  close={close}
                />
              )}
              {date && last && (timed || !hasEndDate) && (
                <div className="editor-indent editor-time-actions">
                  {timed && (
                    <button
                      type="button"
                      className="text-button point-toggle"
                      onClick={() => setPoint(fields.duration !== 0)}
                    >
                      {fields.duration
                        ? t('No end time', 'Без времени окончания')
                        : t('Add end time', 'Указать окончание')}
                    </button>
                  )}
                  {canEnd && !hasEndDate && (
                    <button
                      type="button"
                      className="text-button editor-add-end"
                      onClick={() => showEnd(true)}
                    >
                      {t('Add end date', 'Добавить дату окончания')}
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          {date && last && canEnd && (
            <>
              {hasEndDate && (
                <div className="field-pair">
                  <label htmlFor="task-end-date">{t('End date', 'Дата окончания')}</label>
                  <div className="control-row">
                    <div className="editor-field">
                      <input
                        id="task-end-date"
                        type="date"
                        required
                        min={date}
                        max={maxDay}
                        value={invalidEnd ?? last}
                        ref={endInput}
                        aria-invalid={invalidEnd !== null}
                        aria-describedby={invalidEnd !== null ? 'end-date-problem' : undefined}
                        onChange={(e) => chooseDay(e.target.value, true)}
                      />
                      {trigger('endDate', t('Choose end date', 'Выбрать дату окончания'))}
                    </div>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        showEnd(false)
                        setPicker(null)
                        setInvalidEnd(null)
                        patch({
                          duration: timed ? Math.min(fields.duration, Math.max(1, 1439 - start)) : 60,
                        })
                      }}
                    >
                      {timed && start === 1439
                        ? t('End at midnight', 'До полуночи')
                        : t('One day', 'Один день')}
                    </button>
                  </div>
                </div>
              )}
              {picker === 'endDate' && (
                <MonthPicker
                  min={date}
                  value={last}
                  choose={(d) => chooseDay(d, true, true)}
                  close={close}
                />
              )}
              {problem && (
                <p id="end-date-problem" className="error" role="alert">
                  {problem}
                </p>
              )}
            </>
          )}
          {expanded && !date && (
            <p className="hint">
              {t(
                'This entry stays in its list. Drag it to the calendar later.',
                'Запись останется в списке. Позже её можно перетащить в календарь.',
              )}
            </p>
          )}
          <div className="editor-plan-options" onChange={() => setExpanded(true)}>
            {date && fields.kind !== 'note' && (
              <>
                <Recurrence
                  fields={fields}
                  patch={patch}
                  rule={rule}
                  setRule={(value) => {
                    setRule(value)
                    setExpanded(true)
                  }}
                  basis={basis}
                />
                <Alert fields={fields} patch={patch} canNotify={canNotify} />
              </>
            )}
          </div>
          {actions}
        </div>
        {children}
      </div>
    </>
  )
}
