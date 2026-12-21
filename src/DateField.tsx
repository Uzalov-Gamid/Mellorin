import { useAnchoredPopup } from './useAnchoredPopup'
import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { type Day, monthAt, range, sumDays, today, weekStart } from './model'
import { datePage, dateValue, firstDate, lastDate } from './dateValue'
import { IconButton, capital, useText } from './ui'
import { macWindow } from './windowChrome'
import './dateField.css'

type CalendarProps = {
  value: Day
  min?: Day
  max?: Day
  choose: (v: Day) => void
  close: () => void
}

export function MonthPicker({
  value,
  min = '1900-01-01',
  max = '2200-12-31',
  choose,
  close,
}: CalendarProps) {
  const { t, format, prefs } = useText()
  const now = today()
  const start = dateValue(value) ?? now
  const [cursor, setCursor] = useState(start < min ? min : start > max ? max : start)
  const dayRef = useRef<HTMLButtonElement>(null)
  const month = monthAt(cursor, 0)
  const dates = range(weekStart(month, prefs.weekStartsOn), 42)
  function move(delta: number) {
    setCursor(datePage(cursor, delta, min, max))
  }
  useLayoutEffect(() => {
    dayRef.current?.focus({ preventScroll: true })
  }, [cursor])
  function moveByKey(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return
    const offset = (
      { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<string, number>
    )[e.key]
    if (offset) {
      const candidate = sumDays(cursor, offset)
      if (candidate >= min && candidate <= max) setCursor(candidate)
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      move((e.shiftKey ? 12 : 1) * (e.key === 'PageUp' ? -1 : 1))
    } else if (e.key === 'Home' || e.key === 'End') {
      const first = weekStart(cursor, prefs.weekStartsOn)
      const last = sumDays(first, 6)
      setCursor(e.key === 'Home' ? (first < min ? min : first) : dateValue(last, min, max) || max)
    } else return
    e.preventDefault()
    e.stopPropagation()
  }
  return (
    <section className="editor-picker date-calendar" aria-label={t('Choose date', 'Выбор даты')}>
      <div className="editor-month">
        <IconButton
          label={t('Previous month', 'Предыдущий месяц')}
          disabled={month <= min}
          onClick={() => move(-1)}
        >
          <ChevronLeft />
        </IconButton>
        <b aria-live="polite">
          {capital(format(month, { month: 'long', year: 'numeric' }).replace(' г.', ''))}
        </b>
        <IconButton
          label={t('Next month', 'Следующий месяц')}
          disabled={month.slice(0, 7) >= max.slice(0, 7)}
          onClick={() => move(1)}
        >
          <ChevronRight />
        </IconButton>
      </div>
      <div className="editor-days" role="group" aria-label={t('Days', 'Дни')}>
        {dates.slice(0, 7).map((d) => (
          <span key={d}>{format(d, { weekday: 'short' }).slice(0, 2)}</span>
        ))}
        {dates.map((d, i) =>
          d.startsWith('+') ? (
            <i key={i} aria-hidden="true" />
          ) : (
            <button
              type="button"
              key={d}
              ref={d === cursor ? dayRef : undefined}
              tabIndex={d === cursor ? 0 : -1}
              aria-pressed={d === value}
              aria-current={d === now ? 'date' : undefined}
              aria-label={d}
              className={d.slice(0, 7) !== month.slice(0, 7) ? 'outside' : ''}
              disabled={d < min || d > max}
              onClick={() => choose(d)}
              onKeyDown={moveByKey}
            >
              {Number(d.slice(8))}
            </button>
          ),
        )}
      </div>
      <button className="text-button" type="button" onClick={close}>
        {t('Cancel', 'Отмена')}
      </button>
    </section>
  )
}

function positionDate(el: HTMLDivElement, anchor: HTMLElement) {
  const bounds = anchor.getBoundingClientRect()
  const top = macWindow ? 48 : 8
  const { offsetWidth: w, offsetHeight: h } = el
  const bottom = innerHeight - 8 - h
  const y =
    bounds.bottom + 5 <= bottom || bounds.top - h - 5 < top ? bounds.bottom + 5 : bounds.top - h - 5
  el.style.left = Math.max(8, Math.min(innerWidth - w - 8, bounds.left)) + 'px'
  el.style.top = Math.max(top, Math.min(bottom, y)) + 'px'
}

function DatePopup({
  id,
  anchor,
  dismiss,
  ...calendar
}: CalendarProps & {
  id: string
  anchor: HTMLElement
  dismiss: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  useAnchoredPopup(box, anchor, dismiss, positionDate, true)
  return createPortal(
    <div
      id={id}
      className="date-popup"
      popover="manual"
      ref={box}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          calendar.close()
        }
        e.stopPropagation()
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <MonthPicker {...calendar} />
    </div>,
    anchor.closest('dialog') ?? document.body,
  )
}

type Props = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'defaultValue' | 'type' | 'onChange' | 'min' | 'max'
> & {
  value?: Day
  defaultValue?: Day
  min?: Day
  max?: Day
  onDateChange?: (value: Day) => void
  openCalendar?: () => void
  problem?: string
}

export function DateField({
  value,
  defaultValue,
  min = firstDate,
  max = lastDate,
  name,
  onDateChange,
  openCalendar,
  problem,
  ...props
}: Props) {
  const { t } = useText()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const anchor = useRef<HTMLSpanElement>(null)
  const origin = useRef<HTMLElement | null>(null)
  const [open, setOpen] = useState(false)
  const dismiss = useCallback(() => setOpen(false), [])
  const [stored, setStored] = useState(defaultValue ?? '')
  const current = value ?? stored
  const [draft, setDraft] = useState<{ raw: string; base: string }>()
  const text = draft?.base === current ? draft.raw : current
  const parsed = dateValue(text, min, max)
  const hint = t('Enter YYYY-MM-DD or DD.MM.YYYY.', 'Введите ГГГГ-ММ-ДД или ДД.ММ.ГГГГ.')
  const invalid = !!text && !parsed
  const error = invalid
    ? dateValue(text)
      ? t(`Choose a date between ${min} and ${max}.`, `Выберите дату с ${min} по ${max}.`)
      : hint
    : problem || ''
  useLayoutEffect(() => {
    input.current?.setCustomValidity(error)
  }, [error])

  function publish(day: Day) {
    if (value === undefined) setStored(day)
    onDateChange?.(day)
  }
  function edit(raw: string) {
    const day = dateValue(raw, min, max)
    if (day || (!raw && !props.required)) {
      setDraft({ raw, base: day ?? '' })
      publish(day ?? '')
    } else setDraft({ raw, base: current })
  }
  function show(target: HTMLElement) {
    if (openCalendar) return openCalendar()
    origin.current = target
    setOpen(true)
  }
  function close() {
    setOpen(false)
    origin.current?.focus({ preventScroll: true })
  }
  const field = (
    <input
      {...props}
      ref={input}
      type="text"
      className="date-input"
      autoComplete="off"
      spellCheck={false}
      size={10}
      min={min}
      max={max}
      placeholder={t('YYYY-MM-DD', 'ГГГГ-ММ-ДД')}
      aria-description={props['aria-description'] ?? hint}
      aria-invalid={!!error || props['aria-invalid']}
      aria-keyshortcuts="Alt+ArrowDown F4"
      value={text}
      onChange={(e) => edit(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => {
        if ((!invalid && (text || !props.required)) || !input.current?.form) setDraft(undefined)
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'F4' || (e.key === 'ArrowDown' && e.altKey)) {
          e.preventDefault()
          e.stopPropagation()
          show(e.currentTarget)
        }
      }}
    />
  )
  if (openCalendar) return field
  const label =
    t('Choose date', 'Выбрать дату') + (props['aria-label'] ? ' · ' + props['aria-label'] : '')
  return (
    <span className="date-field" ref={anchor}>
      {field}
      {name && <input type="hidden" name={name} value={current} />}
      <IconButton
        className="date-open"
        label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={(e) => (open ? setOpen(false) : show(e.currentTarget))}
      >
        <CalendarDays />
      </IconButton>
      {open && anchor.current && (
        <DatePopup
          id={id}
          anchor={anchor.current}
          value={current}
          min={min}
          max={max}
          choose={(day) => {
            publish(day)
            setDraft(undefined)
            close()
          }}
          close={close}
          dismiss={dismiss}
        />
      )}
    </span>
  )
}
