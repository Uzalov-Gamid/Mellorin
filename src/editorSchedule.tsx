import { DateField, MonthPicker } from './DateField'
import { AppSelect, choiceOpen } from './AppSelect'
import { TimeInput } from './TimeInput'
import { useState, useRef, useEffect, useLayoutEffect, type ReactNode } from 'react'
import { Bell, CalendarDays, Clock3, Layers, Plus, Repeat2, Sun, X } from 'lucide-react'
import { PriorityPicker } from './PriorityPicker'
import {
  type Fields,
  type Day,
  clock,
  newTaskMinutes,
  weekday,
  validDay,
  today,
  sumDays,
  mins,
  pad,
} from './model'
import { IconButton, useText } from './ui'
import {
  asReminder,
  changeRule,
  daySpan,
  editedEnd,
  endDate,
  maxDuration,
  presets,
  reminderOffset,
  reminderSteps,
  repeated,
  repeatPreset,
  spanDuration,
  timedFields,
  toggleWeekday,
  units,
  WEEKDAYS,
} from './editorModel'

type Change = (p: Partial<Fields>) => void
type Picker = 'date' | 'endDate' | 'start' | 'end'
const minDay = '1900-01-01',
  maxDay = '2200-12-31'
function DurationField({ value, change }: { value: number; change: (next: number) => void }) {
  const { t } = useText()
  const [invalid, setInvalid] = useState<string>()
  // A change to the end clock or end date supersedes an unfinished duration.
  useLayoutEffect(() => setInvalid(undefined), [value])
  return (
    <div className="field-pair editor-duration">
      <label htmlFor="task-duration">{t('Duration', 'Длительность')}</label>
      <div className="control-row">
        <input
          id="task-duration"
          type="number"
          inputMode="numeric"
          min={1}
          max={maxDuration}
          required
          value={invalid ?? value}
          aria-describedby="task-duration-unit"
          onChange={(e) => {
            const field = e.currentTarget
            if (!field.validity.valid) {
              setInvalid(field.value)
              return
            }
            setInvalid(undefined)
            change(field.valueAsNumber)
          }}
        />
        <small id="task-duration-unit">{t('min', 'мин')}</small>
      </div>
    </div>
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
  const field = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    field.current?.focus()
  }, [])
  return (
    <div
      className="control-row editor-picker"
      role="group"
      aria-label={t('Choose time', 'Выбор времени')}
    >
      <AppSelect
        ref={field}
        aria-label={t('Hours', 'Часы')}
        value={twelve ? hour % 12 || 12 : hour}
        onValueChange={(next) => {
          const n = +next
          set((twelve ? (n % 12) + period : n) * 60 + (minute % 60))
        }}
      >
        {Array.from({ length: twelve ? 12 : 24 }, (_, n) => (
          <option value={twelve ? n || 12 : n} key={n}>
            {twelve ? n || 12 : pad(n)}
          </option>
        ))}
      </AppSelect>
      <span>:</span>
      <AppSelect
        aria-label={t('Minutes', 'Минуты')}
        value={minute % 60}
        onValueChange={(next) => set(Math.floor(minute / 60) * 60 + +next)}
      >
        {Array.from({ length: 60 }, (_, n) => (
          <option value={n} key={n}>
            {pad(n)}
          </option>
        ))}
      </AppSelect>
      {twelve && (
        <AppSelect
          aria-label={t('AM or PM', 'До или после полудня')}
          value={period}
          onValueChange={(next) => set((minute % 720) + +next * 60)}
        >
          <option value={0}>AM</option>
          <option value={12}>PM</option>
        </AppSelect>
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
  expanded,
}: {
  fields: Fields
  patch: Change
  expanded: boolean
  rule: string
  setRule: (s: string) => void
  basis: Fields['repeatFrom']
}) {
  const { t, format } = useText()
  const { choice, days, editable, until, every, freq } = repeated(rule)
  const [custom, setCustom] = useState(false)
  const [savedRule, remember] = useState(rule)
  const detailed = editable && (custom || choice !== rule)
  function select(next: string) {
    if (next === 'source') return
    if (next === 'custom') {
      setCustom(true)
      setRule(editable ? rule : 'FREQ=WEEKLY')
      return
    }
    const updated = repeatPreset(rule, next)
    if (updated !== rule && rule && (!savedRule || repeated(savedRule).editable)) remember(rule)
    setCustom(false)
    setRule(updated)
  }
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
        <AppSelect
          id="repeat"
          aria-label={t('Repeat', 'Повтор')}
          value={expanded && detailed ? 'custom' : choice}
          onValueChange={select}
        >
          {[0, 1, 3, 2, 4, 5].map((i) => (
            <option key={presets[i]} value={presets[i]}>
              {repeatChoices[i]}
            </option>
          ))}
          <option value="custom">{t('Custom…', 'Настроить…')}</option>
          {choice === 'source' && (
            <option value="source">{t('Imported rule', 'Правило из файла')}</option>
          )}
        </AppSelect>
      </div>
      {savedRule &&
        savedRule !== rule &&
        (!rule || !repeated(savedRule).editable || repeated(savedRule).choice !== choice) && (
          <button
            type="button"
            className="text-button editor-restore-repeat"
            onClick={() => {
              setCustom(false)
              setRule(savedRule)
            }}
          >
            {repeated(savedRule).editable
              ? t('Restore previous repeat', 'Вернуть прежний повтор')
              : t('Restore imported rule', 'Вернуть правило из файла')}
          </button>
        )}
      {!!rule && (
        <>
          {editable ? (
            <div className="editor-indent editor-stack">
              {detailed && (
                <label className="field-pair">
                  <span>{t('Frequency', 'Частота')}</span>
                  <AppSelect
                    aria-label={t('Repeat frequency', 'Частота повтора')}
                    value={'FREQ=' + freq}
                    onValueChange={(next) => {
                      setCustom(true)
                      if (next !== 'FREQ=' + freq) setRule(repeatPreset(rule, next))
                    }}
                  >
                    {[1, 2, 4, 5].map((i) => (
                      <option key={presets[i]} value={presets[i]}>
                        {repeatChoices[i]}
                      </option>
                    ))}
                  </AppSelect>
                </label>
              )}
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
              <div className="control-row">
                <label htmlFor="task-until">{t('Until', 'До')}</label>
                <DateField
                  id="task-until"
                  min={minDay}
                  max={maxDay}
                  aria-label={t('Repeat until', 'Повторять до')}
                  value={until}
                  onDateChange={(day) => setRule(changeRule(rule, 'UNTIL', day.replaceAll('-', '')))}
                />
              </div>
            </div>
          ) : (
            <p className="hint editor-indent">{rule}</p>
          )}
          <label className="field-pair">
            <span>{t('Repeat from', 'Отсчёт')}</span>
            <AppSelect
              aria-label={t('Repeat from', 'Отсчёт')}
              value={fields.repeatFrom || ''}
              onValueChange={(next) =>
                patch({ repeatFrom: (next || undefined) as Fields['repeatFrom'] })
              }
            >
              <option value="">
                {t('Default', 'По умолчанию')} ·{' '}
                {basis === 'completion' ? t('completion', 'выполнение') : t('due date', 'срок')}
              </option>
              <option value="due">{t('Due date', 'По сроку')}</option>
              <option value="completion">{t('Completion date', 'По выполнению')}</option>
            </AppSelect>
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
          <span>{t('Reminder', 'Напоминание')}</span>
        </span>
        <AppSelect
          aria-label={t('Reminder', 'Напоминание')}
          value={!fields.reminder ? 'none' : custom ? 'custom' : String(minutes)}
          onValueChange={(raw) => {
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
        </AppSelect>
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
              <AppSelect
                aria-label={t('Reminder unit', 'Единица времени')}
                value={unit}
                onValueChange={(next) => adjust(value, +next)}
              >
                {units.map((v, i) => (
                  <option key={v} value={v}>
                    {[t('Minutes', 'мин.'), t('Hours', 'ч.'), t('Days', 'дн.'), t('Weeks', 'нед.')][i]}
                  </option>
                ))}
              </AppSelect>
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
  expanded,
  setExpanded,
  focusContent,
  fields,
  patch,
  rule,
  setRule,
  basis,
  canNotify,
  leading,
  meetingAction,
  entry,
  actions,
  children,
}: {
  expanded: boolean
  setExpanded: (value: boolean) => void
  focusContent: boolean
  leading: ReactNode
  meetingAction: ReactNode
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
  const { t, when, prefs, time, format } = useText()
  const panel = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const [picker, setPicker] = useState<Picker | null>(null)
  const span = daySpan(fields)
  const [rangeEnd, showEnd] = useState(!!span)
  const [invalidEnd, setInvalidEnd] = useState<Day | null>(null)
  const problem = invalidEnd
    ? t(
        'The end must be later than the start, within 366 days.',
        'Конец должен быть позже начала, в пределах 366 дней.',
      )
    : ''
  const origin = useRef<HTMLElement | null>(null)
  const { date, start } = fields
  const timed = date !== null && start !== null
  const last = endDate(fields)
  const canEnd = !timed || fields.duration > 0
  const hasEndDate = rangeEnd || span > 0
  const selected = !date ? 'none' : timed ? 'time' : 'day'
  const focusOnExpand = useRef<'date' | 'time' | 'end' | null>(null)
  // Focus the newly mounted field before the next edit, never a frame later.
  useLayoutEffect(() => {
    const target = focusOnExpand.current
    if (!expanded || !target) return
    focusOnExpand.current = null
    const selector =
      target === 'date' ? '#task-date' : target === 'end' ? '#task-end-date' : 'input.time-input'
    const field = panel.current?.querySelector<HTMLInputElement>(selector)
    if (field) field.focus()
    else panel.current?.querySelector<HTMLButtonElement>('button.on')?.focus()
  }, [expanded])

  function close() {
    setPicker(null)
    if (origin.current?.isConnected) origin.current.focus({ preventScroll: true })
    else toggle.current?.focus()
  }
  function expand(target: 'date' | 'time' | 'pick' | 'end') {
    focusOnExpand.current = target === 'pick' ? null : target
    setExpanded(true)
    if (target === 'pick') {
      origin.current = toggle.current
      setPicker('date')
    }
  }
  function collapse() {
    const invalid = panel.current?.querySelector<HTMLInputElement>('input:invalid')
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
      // A temporary switch to No date must not erase the repeat draft.
      // TaskForm already clears the rule on save when no date is attached.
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
  function updatePlan(next: Partial<Fields>) {
    patch(next)
    setExpanded(true)
  }
  function setPoint(point: boolean) {
    setInvalidEnd(null)
    setPicker(null)
    showEnd(false)
    patch({ duration: point ? 0 : newTaskMinutes(prefs) })
  }
  function setTime(v: number, end = false) {
    const change = end ? { duration: editedEnd(fields, v) } : { start: v }
    if (!expanded && !span && daySpan({ ...fields, ...change })) expand('end')
    patch(change)
    setInvalidEnd(null)
    if (picker) close()
  }

  const schedule = t('Schedule', 'Когда')
  const compactToggle = !date && !expanded ? t('Pick date', 'Выбрать дату') : schedule
  const dayLabel =
    date &&
    (date === today() || date === sumDays(today(), 1) || date.slice(0, 4) !== today().slice(0, 4)
      ? when(date)
      : format(date, { weekday: 'short', day: 'numeric', month: 'short' }))
  const summary = date
    ? when(date) +
      (timed ? ' · ' + time(start) + (fields.duration ? '–' + time(start + fields.duration) : '') : '') +
      (span && last ? ' · ' + when(last) : '')
    : t('No date', 'Без даты')
  function openDatePicker(end = false) {
    origin.current =
      expanded && document.activeElement instanceof HTMLElement ? document.activeElement : toggle.current
    setExpanded(true)
    setPicker(end ? 'endDate' : 'date')
  }
  const dateField = date && (
    <DateField
      id="task-date"
      openCalendar={() => openDatePicker()}
      aria-label={t('Date', 'Дата')}
      min={minDay}
      max={maxDay}
      required
      value={date}
      onDateChange={(day) => chooseDay(day)}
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
      <div
        className="editor-task-head"
        data-timed={(!!date && !expanded && fields.kind !== 'note') || undefined}
      >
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
            if (
              e.key === 'Escape' &&
              expanded &&
              !e.nativeEvent.isComposing &&
              !e.defaultPrevented &&
              !choiceOpen()
            ) {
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
            {dateField ? (
              <span className="editor-date-label">
                {dateField}
                <span aria-hidden="true">{dayLabel}</span>
              </span>
            ) : (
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
      </div>
      {/* Start on a neutral surface. A child shows its parent link before the title. */}
      <div
        className="dialog-content"
        tabIndex={focusContent ? -1 : undefined}
        data-focus={focusContent ? '' : undefined}
        onKeyDown={(e) => {
          // Backspace outside an input can navigate away in WebKit.
          if (e.target === e.currentTarget && e.key === 'Backspace') e.preventDefault()
        }}
      >
        {entry}
        <div className="editor-properties">
          {fields.kind !== 'note' && (
            <PriorityPicker value={fields.priority} onChange={(priority) => patch({ priority })} />
          )}
          <div className="editor-layers" role="radiogroup" aria-label={t('Layer', 'Слой')}>
            <Layers aria-hidden="true" />
            {([1, 2, 3] as const).map((layer) => {
              const name = prefs.names?.[layer - 1]
              const fallback = t('Layer ', 'Слой ') + layer
              const label = name && name !== fallback ? fallback + ' · ' + name : fallback
              return (
                <label key={layer} title={label}>
                  <input
                    type="radio"
                    name="entry-layer"
                    aria-label={label}
                    value={layer}
                    checked={fields.layer === layer}
                    tabIndex={fields.layer === layer ? 0 : -1}
                    onChange={() => patch({ layer })}
                  />
                  <span>{layer}</span>
                </label>
              )
            })}
          </div>
          {meetingAction}
          {actions}
        </div>
        <div
          className={expanded ? 'editor-schedule editor-stack' : 'editor-quick-actions'}
          id="entry-schedule"
          ref={panel}
          onInvalidCapture={() => setExpanded(true)}
          onKeyDown={(e) => {
            if (
              e.key !== 'Escape' ||
              !expanded ||
              e.nativeEvent.isComposing ||
              e.defaultPrevented ||
              choiceOpen()
            )
              return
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
                        {span > 0 && (
                          <small>
                            {span === 1 ? t('Next day', 'След. день') : '+' + span + t(' d', ' дн.')}
                          </small>
                        )}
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
              {timed && fields.duration > 0 && (
                <DurationField
                  value={fields.duration}
                  change={(duration) => {
                    setInvalidEnd(null)
                    setPicker(null)
                    patch({ duration })
                  }}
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
                      <DateField
                        id="task-end-date"
                        openCalendar={() => openDatePicker(true)}
                        required
                        min={date}
                        max={maxDay}
                        value={invalidEnd ?? last}
                        problem={problem}
                        aria-invalid={invalidEnd !== null}
                        aria-describedby={invalidEnd !== null ? 'end-date-problem' : undefined}
                        onDateChange={(day) => chooseDay(day, true)}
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
                rule
                  ? 'Saving without a date will remove the repeat rule.'
                  : 'This entry stays in its list. Drag it to the calendar later.',
                rule
                  ? 'При сохранении без даты правило повтора будет снято.'
                  : 'Запись останется в списке. Позже её можно перетащить в календарь.',
              )}
            </p>
          )}
          <div className="editor-plan-options" onChange={() => setExpanded(true)}>
            {date && fields.kind !== 'note' && (
              <>
                <Recurrence
                  expanded={expanded}
                  fields={fields}
                  patch={updatePlan}
                  rule={rule}
                  setRule={(value) => {
                    setRule(value)
                    setExpanded(true)
                  }}
                  basis={basis}
                />
                <Alert fields={fields} patch={updatePlan} canNotify={canNotify} />
              </>
            )}
          </div>
        </div>
        {children}
      </div>
    </>
  )
}
