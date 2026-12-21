import { workedCalendar } from './workLog'
import { cardsFor, cardScope, cardPaint } from './cardAppearance'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Circle, CircleCheck, Pin, Plus, X } from 'lucide-react'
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
import { cardPitch, nestingStyle, schedulePositions, timedCardRects } from './layout'
import { asDuration } from './deskShared'
import { eventColors } from './colors'
import { meetingFor, meetingName } from './meeting'
import { JoinMeeting, MeetingIcon } from './meetingUI'
import type { TaskActions } from './taskActions'
import { RightPanelDivider } from './RightPanelDivider'
import './listDay.css'

type Props = { data: Snapshot; actions: TaskActions }
const hour = 84
const scale = hour / 60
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
        <RightPanelDivider
          host=".list-workspace"
          controls="list-day"
          label={t('Day schedule width', 'Ширина расписания дня')}
          initial={initial}
          minimum={minimum}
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
  const appearance = cardsFor(prefs, 'day')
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
  const { allDay, slots, rects, source } = useMemo(() => {
    const worked = workedCalendar(data, [date])
    const day = splitDays(calendarItems(data, date, date), [date]).get(date)!
    day.timed.push(...worked.byDay.get(date)!.timed)
    const rects = timedCardRects(day.timed, scale, 1)
    return {
      source: worked.source,
      allDay: day.allDay,
      slots: schedulePositions(day.timed, [], cardPitch / scale, rects).cards,
      rects,
    }
  }, [data.tasks, data.sessions, data.lists, data.settings[0].showDone, date])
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
  function item(o: Occurrence, slot?: (typeof slots)[number]) {
    const paint = eventColors(lists.get(o.list), o.color)
    const range = slot && time(slot.item.start) + '–' + time(slot.item.end)
    const inset = slot?.nesting?.type === 'inset' ? 4 : 0
    const style = slot && {
      ...(slot.insetRect ?? rects.get(slot.item)!),
      ...nestingStyle(slot.nesting, scale, 0),
      left: `calc(${slot.left * 100}% + ${inset}px)`,
      width: `calc(${slot.width * 100}% - ${2 + 2 * inset}px)`,
    }
    const origin = source.get(o.key)
    const meet = origin ? undefined : meetingFor(o, false, ru)
    const link = meet?.links[0]
    const title = origin ? t('Worked', 'Отработано') + ' · ' + o.title : (meet?.title ?? o.title)
    const name = link && meetingName(link, ru)
    const background = !!prefs.layer && prefs.layer !== o.layer
    return (
      <div
        key={o.key}
        className="day-entry"
        data-work-session={origin?.id}
        data-nesting={slot?.nesting?.type}
        data-done={o.done || undefined}
        data-background={background || undefined}
        data-meeting={link?.provider}
        data-card-pattern={
          background ? undefined : origin || o.done ? appearance.completed : appearance.planned
        }
        style={{ ...paint, ...cardPaint(appearance, paint['--card-fill']), ...style }}
      >
        <div className="day-entry-content">
          <button
            className="day-entry-open"
            title={[title, range, name].filter(Boolean).join(' · ')}
            aria-label={[t('Open in schedule', 'Открыть в расписании'), title, range]
              .filter(Boolean)
              .join(' · ')}
            onClick={() => actions.open(origin ?? o)}
            onContextMenu={(e) => {
              e.preventDefault()
              if (!origin) actions.menu(o, e.clientX, e.clientY)
            }}
          >
            <span>
              {link && <MeetingIcon provider={link.provider} />}
              <strong>{title}</strong>
            </span>
            {slot && appearance.time !== 'hidden' && (
              <small>
                {appearance.time === 'duration'
                  ? asDuration(o.duration, ru)
                  : appearance.time === 'start'
                    ? time(slot.item.start)
                    : range}
              </small>
            )}
          </button>
          {link && meet.links.length === 1 && range && !background && (
            <div className="day-join">
              <small className="ellipsis">{name}</small>
              <JoinMeeting link={link} grid />
            </div>
          )}
          {!origin && o.kind === 'task' && !background && appearance.completion !== 'hidden' && (
            <button
              type="button"
              className="day-check"
              aria-pressed={o.done}
              aria-label={t('Complete', 'Завершить') + ' ' + title}
              onClick={() => actions.complete(o)}
            >
              {o.done ? <CircleCheck className="day-complete" aria-hidden /> : <Circle aria-hidden />}
            </button>
          )}
        </div>
      </div>
    )
  }
  return (
    <aside
      id="list-day"
      {...cardScope(appearance)}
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
          <div className="day-items">{slots.map((slot) => item(slot.item.occ, slot))}</div>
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
