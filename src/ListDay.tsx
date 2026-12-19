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
  const [requested, setRequested] = useState<boolean>()
  const [pinned, setPinned] = useState(false)
  const [date, setDate] = useState(today)
  useLayoutEffect(() => {
    // Observe the whole list area, including its padding, to avoid a resize
    // loop when the schedule opens or the adjacent editor changes width.
    const host = dock.current!.parentElement!
    const measure = () => {
      // The editor only borrows space until it closes. Keep the agenda
      // mounted so the trigger, keyboard focus and scroll are retained.
      if (!host.closest('.app-shell')?.querySelector('dialog[data-editor-position="panel"][open]'))
        setWidth(host.clientWidth)
    }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(host, { box: 'border-box' })
    return () => resize.disconnect()
  }, [])
  const open = requested ?? width >= (expanded ? 1040 : 1130)
  const shownDay = open && width >= 846 ? date : undefined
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
