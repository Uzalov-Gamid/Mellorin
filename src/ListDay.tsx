import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { CalendarDays, Check, ChevronLeft, ChevronRight, Pin, Plus, X } from 'lucide-react'
import {
  nowMins,
  splitDays,
  sumDays,
  today,
  validDay,
  type Day,
  type Occurrence,
  type Snapshot,
} from './model'
import { capital, IconButton, useText } from './ui'
import { calendarItems } from './projections'
import { position } from './layout'
import { eventColors } from './colors'
import { meetingFor, meetingName } from './meeting'
import { JoinMeeting, MeetingIcon } from './meetingUI'
import type { TaskActions } from './taskActions'
import './listDay.css'

type Props = { data: Snapshot; actions: TaskActions }
const hour = 84
const minimum = 256
const initial = 320
const listMinimum = 400
const rail = 48
const hours = Array.from({ length: 24 }, (_, h) => h * 60)

export function ListDay({
  data,
  actions,
  expanded,
  onDayChange,
}: Props & { expanded: boolean; onDayChange?: (day: Day | undefined) => void }) {
  const { t } = useText()
  const dock = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const lastScroll = useRef<{ date: Day; top: number } | null>(null)
  const [width, setWidth] = useState(0)
  const [autoOpen, setAutoOpen] = useState(false)
  const [requested, setRequested] = useState<boolean>()
  const [pinned, setPinned] = useState(false)
  const [date, setDate] = useState(today)
  useLayoutEffect(() => {
    // Measure outside the padded list. After a large resize its own
    // padding can temporarily be wider than the space the window offers.
    const host = dock.current!.parentElement!.parentElement!
    let viewport = 0
    const measure = () => {
      setWidth(host.clientWidth)
      // Toggling the list tree or borrowing space for the task editor should
      // not decide whether the day stays open. Recheck only on window resize.
      if (
        viewport !== window.innerWidth &&
        !host.closest('.app-shell')?.querySelector('dialog[data-editor-position="panel"][open]')
      ) {
        viewport = window.innerWidth
        setAutoOpen(host.clientWidth >= (expanded ? 1040 : 1130))
      }
    }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(host, { box: 'border-box' })
    return () => resize.disconnect()
  }, [expanded])
  const prefs = data.settings[0]
  const open = requested ?? (prefs.listDayWidth !== undefined || autoOpen)
  const maximum = Math.max(minimum, width - rail - listMinimum)
  const shownDay =
    open && width >= minimum + rail + listMinimum && window.innerWidth >= 846 ? date : undefined
  useEffect(() => onDayChange?.(shownDay), [shownDay, onDayChange])
  const dismiss = () => {
    setRequested(false)
    trigger.current?.focus({ preventScroll: true })
  }
  return (
    <div ref={dock} className="day-dock" data-open={open} data-pinned={pinned}>
      <div className="day-switches">
        <IconButton
          ref={trigger}
          label={t('Day schedule', 'Расписание дня')}
          aria-expanded={open}
          aria-controls={open ? 'list-day' : undefined}
          onClick={() => setRequested(!open)}
        >
          <CalendarDays />
        </IconButton>
        <IconButton
          label={t('Add to selected day', 'Добавить на выбранный день')}
          onClick={() => actions.quickCreate({ date: open ? date : today() })}
        >
          <Plus />
        </IconButton>
      </div>
      {open && (
        <DayDivider
          value={prefs.listDayWidth}
          maximum={maximum}
          save={(listDayWidth) => {
            setRequested(true)
            actions.update({ ...data, settings: [{ ...prefs, listDayWidth }] })
          }}
        />
      )}
      {open && (
        <Schedule
          data={data}
          actions={actions}
          date={date}
          change={setDate}
          restore={lastScroll.current?.date === date ? lastScroll.current.top : undefined}
          remember={(top) => {
            lastScroll.current = { date, top }
          }}
          pinned={pinned}
          pin={() => {
            setRequested(true)
            setPinned(!pinned)
          }}
          dismiss={dismiss}
        />
      )}
    </div>
  )
}

// The preferred width is independent of the width available right now.
// Keep the preview local and save only the final pointer position.
function DayDivider({
  value,
  maximum,
  save,
}: {
  value?: number
  maximum: number
  save: (width?: number) => void
}) {
  const { t } = useText()
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; x: number; width: number } | null>(null)
  const [preview, setPreview] = useState<number>()
  const clamp = (n: number) => Math.min(maximum, Math.max(minimum, Math.round(n)))
  const width = clamp(preview ?? value ?? initial)
  useLayoutEffect(() => {
    const host = ref.current!.closest<HTMLElement>('.list-workspace')!
    host.style.setProperty('--agenda', width + 'px')
  }, [width])
  const cancel = () => {
    const id = drag.current?.id
    drag.current = null
    if (id !== undefined && ref.current?.hasPointerCapture(id)) ref.current.releasePointerCapture(id)
    setPreview(undefined)
  }
  useEffect(() => {
    window.addEventListener('blur', cancel)
    return () => window.removeEventListener('blur', cancel)
  }, [])
  return (
    <div
      ref={ref}
      className="day-grip"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-controls="list-day"
      aria-label={t('Day schedule width', 'Ширина расписания дня')}
      aria-valuemin={minimum}
      aria-valuemax={maximum}
      aria-valuenow={width}
      title={t(
        'Drag to resize. Double-click to reset.',
        'Потяните для изменения ширины. Двойной щелчок сбрасывает размер.',
      )}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary || drag.current) return
        e.preventDefault()
        e.currentTarget.focus({ preventScroll: true })
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { id: e.pointerId, x: e.clientX, width }
      }}
      onPointerMove={(e) => {
        const start = drag.current
        if (start?.id === e.pointerId) setPreview(clamp(start.width + start.x - e.clientX))
      }}
      onPointerUp={(e) => {
        const start = drag.current
        if (start?.id !== e.pointerId) return
        const next = clamp(start.width + start.x - e.clientX)
        cancel()
        if (next !== start.width) save(next)
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onDoubleClick={() => save(undefined)}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return
        if (e.key === 'Escape' && drag.current) cancel()
        else if (drag.current) return
        else if (e.key === 'Enter') save(undefined)
        else if (e.key === 'Home') save(minimum)
        else if (e.key === 'End') save(maximum)
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          const next = clamp(width + (e.key === 'ArrowLeft' ? 1 : -1) * (e.shiftKey ? 1 : 10))
          if (next !== width) save(next)
        } else return
        e.preventDefault()
        e.stopPropagation()
      }}
    />
  )
}

function Schedule({
  data,
  actions,
  date,
  change,
  pinned,
  pin,
  dismiss,
  restore,
  remember,
}: Props & {
  restore?: number
  remember: (value: number) => void
  date: Day
  change: (value: Day) => void
  pinned: boolean
  pin: () => void
  dismiss: () => void
}) {
  const { t, format, time, prefs, ru } = useText()
  const [now, setNow] = useState(() => ({ day: today(), minute: nowMins() }))
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const timer = window.setInterval(() => setNow({ day: today(), minute: nowMins() }), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  useLayoutEffect(() => {
    const el = scroller.current!
    const minute = date === today() ? nowMins() : 9 * 60
    el.scrollTop = restore ?? Math.max(0, (minute * hour) / 60 - Math.min(185, el.clientHeight * 0.32))
  }, [date])
  const lists = useMemo(() => new Map(data.lists.map((l) => [l.id, l])), [data.lists])
  const { allDay, slots } = useMemo(() => {
    const day = splitDays(calendarItems(data, date, date), [date]).get(date)!
    return { allDay: day.allDay, slots: position(day.timed, 19) }
  }, [data.tasks, data.lists, data.settings[0].showDone, date])
  const previous = sumDays(date, -1),
    next = sumDays(date, 1)
  const caption = capital(
    format(date, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      ...(date.slice(0, 4) !== now.day.slice(0, 4) ? { year: 'numeric' } : {}),
    }),
  )
  function item(o: Occurrence, style?: CSSProperties, range?: string) {
    const meet = meetingFor(o, false, ru)
    const link = meet?.links[0]
    const title = meet?.title ?? o.title
    const name = link && meetingName(link, ru)
    const background = !!prefs.layer && prefs.layer !== o.layer
    return (
      <div
        key={o.key}
        className="day-entry"
        data-done={o.done || undefined}
        data-background={background || undefined}
        data-meeting={link?.provider}
        style={{ ...eventColors(lists.get(o.list), o.color), ...style }}
      >
        <button
          className="day-entry-open"
          title={[title, range, name].filter(Boolean).join(' · ')}
          aria-label={[t('Open in schedule', 'Открыть в расписании'), title, range]
            .filter(Boolean)
            .join(' · ')}
          onClick={() => actions.open(o)}
          onContextMenu={(e) => {
            e.preventDefault()
            actions.menu(o, e.clientX, e.clientY)
          }}
        >
          <span>
            {link ? <MeetingIcon provider={link.provider} /> : o.done && <Check aria-hidden />}
            <strong>{title}</strong>
          </span>
          {range && <small>{range}</small>}
        </button>
        {link && meet.links.length === 1 && range && !background && (
          <div className="day-join">
            <small className="ellipsis">{name}</small>
            <JoinMeeting link={link} grid />
          </div>
        )}
      </div>
    )
  }
  return (
    <aside
      id="list-day"
      aria-label={t('Day schedule', 'Расписание дня')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          dismiss()
        }
      }}
    >
      <header>
        <button
          className="day-caption ellipsis"
          onClick={() => change(today())}
          title={t('Return to today', 'Вернуться к сегодняшнему дню')}
        >
          {caption}
        </button>
        <IconButton
          label={t('Previous day', 'Предыдущий день')}
          disabled={!validDay(previous)}
          onClick={() => change(previous)}
        >
          <ChevronLeft />
        </IconButton>
        <IconButton
          label={t('Next day', 'Следующий день')}
          disabled={!validDay(next)}
          onClick={() => change(next)}
        >
          <ChevronRight />
        </IconButton>
        <IconButton
          className="keep-day"
          label={t('Keep day visible', 'Закрепить расписание')}
          aria-pressed={pinned}
          onClick={pin}
        >
          <Pin />
        </IconButton>
        <IconButton label={t('Close schedule', 'Скрыть расписание')} onClick={dismiss}>
          <X />
        </IconButton>
      </header>
      {!!allDay.length && (
        <div className="day-all">
          <small>{t('All day', 'Весь день')}</small>
          <div>{allDay.map((o) => item(o))}</div>
        </div>
      )}
      <div
        className="day-scroll"
        ref={scroller}
        onScroll={(e) => {
          if (e.currentTarget.clientHeight) remember(e.currentTarget.scrollTop)
        }}
      >
        <div className="day-hours" style={{ '--hour': hour + 'px' } as CSSProperties}>
          {hours.map((m) => (
            <div key={m} className="day-hour">
              <small>{time(m, prefs.hourFormat === '12')}</small>
              <button
                aria-label={t('Schedule at ', 'На ') + time(m)}
                onClick={() => actions.quickCreate({ date, start: m })}
              >
                <Plus />
              </button>
            </div>
          ))}
          <div className="day-items">
            {slots.map(({ item: s, lane, lanes, span }) =>
              item(
                s.occ,
                {
                  top: (s.start * hour) / 60,
                  height: Math.max(24, ((s.end - s.start) * hour) / 60 - 1),
                  left: (lane / lanes) * 100 + '%',
                  width: 'calc(' + (span / lanes) * 100 + '% - 2px)',
                },
                time(s.start) + ' – ' + time(s.end),
              ),
            )}
          </div>
          {date === now.day && (
            <div className="day-now" style={{ top: (now.minute * hour) / 60 }}>
              <small>{time(now.minute, prefs.hourFormat === '12')}</small>
            </div>
          )}
        </div>
      </div>
    </aside>
  )
}
