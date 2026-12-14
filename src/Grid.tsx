import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointer,
} from 'react'
import { Check, ChevronDown, ChevronUp, Repeat2, Layers3, Plus } from 'lucide-react'
import {
  type Day,
  type Mark,
  type Segment,
  type Occurrence,
  type Snapshot,
  type Mode,
  type Edit,
  type LayerView,
  asDate,
  clock,
  today,
  nowMins,
  splitDays,
  clamp,
  sumDays,
  occurrence,
} from './model'
import {
  buildBlocks,
  type Zone,
  forLayer,
  schedulePositions,
  quarter,
  snap,
  steady,
  overlaps,
} from './layout'
import { useText, IconButton } from './ui'

type Props = {
  data: Snapshot
  days: Day[]
  mode: Mode
  layer: LayerView
  zoom: number
  items: Occurrence[]
  anchor: string
  select: (date: Day) => void
  create: (date: Day, start: number | null, duration?: number) => void
  open: (o: Occurrence) => void
  complete: (o: Occurrence) => void
  edit: (v: Edit) => void
  editBlock: (zone: Zone) => void
  moveBlock: (zone: Zone, date: Day, start: number) => void
  navigate: (days: number) => void
  scale: (sign: number) => void
  goNow: number
  reveal: { date: Day; start: number | null } | null
}
type Drag = { s?: Segment; zone?: Zone; edge?: 'start' | 'end'; date: Day }
type Ghost = { date: Day; start: number; end: number; title: string; mark: Mark; key?: string }
type Styles = CSSProperties & { '--count'?: number; '--hour'?: string; '--depth'?: number }
const dayNow = () => ({ date: today(), time: nowMins() })

export default function Grid(props: Props) {
  const {
    data,
    days,
    mode,
    layer,
    zoom,
    items,
    anchor,
    select,
    create,
    open,
    complete,
    edit,
    editBlock,
    moveBlock,
    goNow,
  } = props
  const { t, format } = useText()
  const wrap = useRef<HTMLDivElement>(null)
  const [now, setNow] = useState(dayNow)
  const [compact, setCompact] = useState(false)
  const [ghost, setGhost] = useState<Ghost | null>(null)
  const [inboxDrop, setDrop] = useState<Ghost | null>(null)
  const cleanup = useRef<() => void>(() => {})
  const rhythm = useRef({ dist: 0, last: 0, turn: 0 })
  const scale = zoom / 60
  const byDay = useMemo(() => splitDays(items, days), [items, days])
  const zones = useMemo(
    () => new Map(days.map((d) => [d, buildBlocks(data, d, byDay.get(d)!.timed)])),
    [data, days, byDay],
  )
  const lists = useMemo(() => new Map(data.lists.map((l) => [l.id, l])), [data.lists])
  const mark = (key: string) => lists.get(key)?.mark || 'solid'
  const isMonth = mode === 'month'
  const prevScale = useRef(scale)
  const active = ghost || inboxDrop
  const maxAll = Math.max(0, ...days.map((d) => byDay.get(d)!.allDay.length))
  useEffect(() => {
    const timer = setInterval(() => setNow(dayNow()), 15000)
    return () => {
      clearInterval(timer)
      cleanup.current()
    }
  }, [])
  useLayoutEffect(() => {
    if (!wrap.current || isMonth) return
    const el = wrap.current
    const start =
      goNow > 0 && days.includes(today())
        ? clamp(nowMins() - (el.clientHeight / scale) * 0.35, 0, 1440)
        : 7 * 60 + 30
    el.scrollTop = start * scale
  }, [isMonth, goNow])
  useLayoutEffect(() => {
    const el = wrap.current
    if (el && scale !== prevScale.current)
      el.scrollTop =
        ((el.scrollTop + el.clientHeight / 2) * scale) / prevScale.current - el.clientHeight / 2
    prevScale.current = scale
  }, [scale])
  // When a person saves an off-screen entry, make its day and start time
  // visible once. An ordinary edit or period change should keep the viewport.
  useLayoutEffect(() => {
    const el = wrap.current,
      target = props.reveal
    if (!el || !target || isMonth) return
    const column = el.querySelector<HTMLElement>('.day-cell[data-day="' + target.date + '"]')
    if (!column) return
    const area = el.getBoundingClientRect()
    const card = column.getBoundingClientRect()
    const gutter = el.querySelector('.hour-labels')?.clientWidth || 0
    const head = el.querySelector('.grid-header')?.clientHeight || 0
    if (card.right > area.right) el.scrollLeft += card.right - area.right
    else if (card.left < area.left + gutter) el.scrollLeft += card.left - area.left - gutter
    if (target.start !== null) {
      const y = card.top + target.start * scale
      if (y < area.top + head || y > area.bottom - 35)
        el.scrollTop += y - area.top - head - (el.clientHeight - head) * 0.3
    }
  }, [props.reveal])
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      if (e.metaKey || e.ctrlKey) {
        e.preventDefault()
        if (Date.now() - rhythm.current.turn > 95) {
          props.scale(e.deltaY < 0 ? 1 : -1)
          rhythm.current.turn = Date.now()
        }
        return
      }
      if (
        el.scrollWidth > el.clientWidth + 3 ||
        Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.3 ||
        Math.abs(e.deltaX) < 1
      )
        return
      e.preventDefault()
      const state = rhythm.current,
        time = Date.now()
      if (time - state.last > 180) state.dist = 0
      state.dist += e.deltaX
      state.last = time
      if (Math.abs(state.dist) > 55 && time - state.turn > 260) {
        props.navigate(Math.sign(state.dist))
        state.turn = time
        state.dist = 0
      }
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [props.navigate, props.scale, isMonth])

  function startDrag(e: ReactPointer, source: Drag) {
    if (e.button !== 0 || !e.isPrimary || (e.target as Element).closest('.tick')) return
    const lane = (e.currentTarget as HTMLElement).closest<HTMLElement>('.day-cell')!
    const { s, zone, edge, date } = source
    const originX = e.clientX,
      originY = e.clientY
    const initialTop = lane.getBoundingClientRect().top
    const pick = clamp(quarter((originY - initialTop) / scale), 0, 1425)
    const start = s ? (s.occ.start ?? 0) - s.offset : zone ? zone.start : pick
    const length = s ? s.occ.duration : zone ? zone.end - zone.start : 60
    const atEnd = (originY - initialTop) / scale > start + length / 2
    const title = s?.occ.title ?? zone?.title ?? t('New task', 'Новая задача')
    const key = s?.occ.key ?? zone?.id
    const marker = zone?.mark || mark(s?.occ.list || zone?.list || data.lists[0].id)
    const el = wrap.current!
    const last: { current: Ghost | null } = { current: null }
    let armed = e.pointerType !== 'touch',
      moved = false,
      stopped = false
    const longPress = window.setTimeout(() => {
      if (!stopped) armed = true
    }, 350)
    function reset() {
      stopped = true
      clearTimeout(longPress)
      document.removeEventListener('pointermove', motion)
      document.removeEventListener('pointerup', finish)
      document.removeEventListener('pointercancel', reset)
      window.removeEventListener('blur', reset)
      document.removeEventListener('keydown', escape, true)
      document.body.classList.remove('dragging')
      setGhost(null)
    }
    function escape(ev: KeyboardEvent) {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        reset()
      }
    }
    function motion(ev: PointerEvent) {
      if (stopped || ev.pointerId !== e.pointerId) return
      if (!moved && Math.hypot(ev.clientX - originX, ev.clientY - originY) < 5) return
      if (!armed) {
        reset()
        return
      }
      if (ev.cancelable) ev.preventDefault()
      moved = true
      document.body.classList.add('dragging')
      const bounds = el.getBoundingClientRect()
      if (ev.clientY > bounds.bottom - 22) el.scrollTop += 14
      if (ev.clientY < bounds.top + 94) el.scrollTop -= 14
      if (ev.clientX > bounds.right - 20) el.scrollLeft += 12
      if (ev.clientX < bounds.left + 65) el.scrollLeft -= 12
      const top = lane.getBoundingClientRect().top
      const delta = (ev.clientY - top - originY + initialTop) / scale
      let target = date
      if ((s || zone) && !edge) {
        const cells = Array.from(el.querySelectorAll<HTMLElement>('.day-cell'))
        const prev = cells.find((c) => c.dataset.day === last.current?.date)?.getBoundingClientRect()
        const over = cells.find((c) => {
          const r = c.getBoundingClientRect()
          return ev.clientX >= r.left && ev.clientX < r.right
        })
        target =
          (prev && ev.clientX >= prev.left - 4 && ev.clientX < prev.right + 4
            ? last.current?.date
            : over?.dataset.day) ?? date
      }
      let a = start,
        b = start + length
      if (zone) {
        a = clamp(start + quarter(delta), 0, 1440 - length)
        b = a + length
      } else if (!s) {
        const next = clamp(quarter((ev.clientY - top) / scale), 0, 1440)
        a = Math.min(next, pick)
        b = Math.max(pick, next, a + 15)
      } else if (edge === 'end') {
        b = clamp(quarter(start + length + delta), start + 5, 1440)
      } else if (edge === 'start') {
        a = clamp(quarter(start + delta), 0, b - 5)
      } else {
        const raw = start + delta
        const candidate = Math.abs(delta) * scale < 4 ? start : snap(raw, length, atEnd)
        a = steady(raw, candidate, last.current?.start, scale)
        b = a + length
      }
      const result = { date: target, start: a, end: b, title, mark: marker, key }
      last.current = result
      setGhost(result)
    }
    function finish(ev: PointerEvent) {
      if (ev.pointerId !== e.pointerId || stopped) return
      reset()
      if (!moved || !last.current) {
        if (s) open(s.occ)
        else if (zone) editBlock(zone)
        else create(date, pick)
        return
      }
      const { date: d, start: a, end: b } = last.current
      const bounds = el.getBoundingClientRect()
      if (
        ev.clientX < bounds.left ||
        ev.clientX > bounds.right ||
        ev.clientY < bounds.top ||
        ev.clientY > bounds.bottom
      )
        return
      if (s) {
        if (a === start && b - a === length && d === date) return
        edit({
          occ: s.occ,
          patch: {
            date: sumDays(d, Math.floor(a / 1440)),
            start: ((a % 1440) + 1440) % 1440,
            duration: b - a,
          },
        })
      } else if (zone) {
        if (d !== date || a !== zone.start) moveBlock(zone, d, a)
      } else create(d, a, b - a)
    }
    cleanup.current = reset
    document.addEventListener('pointermove', motion, { passive: false })
    document.addEventListener('pointerup', finish)
    document.addEventListener('pointercancel', reset)
    window.addEventListener('blur', reset)
    document.addEventListener('keydown', escape, true)
  }
  function draggable(occ: Occurrence) {
    return (
      <button
        className="all-item"
        key={occ.key}
        data-mark={mark(occ.list)}
        title={occ.title}
        onClick={(e) => {
          e.stopPropagation()
          open(occ)
        }}
      >
        {occ.kind === 'task' && <span className={'marker' + (occ.done ? ' filled' : '')} />}
        {occ.start !== null && mode === 'month' && <small>{clock(occ.start)}</small>}
        <span>{occ.title}</span>
      </button>
    )
  }
  const header = (d: Day) => (
    <button
      key={d}
      className={'day-label ' + (d === now.date ? 'today ' : '') + (weekdayEnd(d) ? 'weekend' : '')}
      onClick={() => select(d)}
      aria-label={format(d, { dateStyle: 'full' })}
    >
      <span>{format(d, { weekday: days.length <= 3 ? 'long' : 'short' })}</span>
      <b>{Number(d.slice(8))}</b>
    </button>
  )
  function weekdayEnd(d: Day) {
    return [0, 6].includes(asDate(d).getDay())
  }
  const sizes: Styles = { '--count': days.length, '--hour': zoom + 'px' }
  if (isMonth)
    return (
      <div className="month" ref={wrap}>
        {days.slice(0, 7).map((d) => (
          <div key={d} className="month-head">
            {format(d, { weekday: 'short' })}
          </div>
        ))}
        {days.map((d) => {
          const day = byDay.get(d)!
          const rows = [...day.allDay, ...day.timed.map((x) => x.occ)].filter(
            (o) => !layer || layer === o.layer,
          )
          return (
            <div
              key={d}
              className={
                'month-cell ' +
                (d.slice(0, 7) !== anchor.slice(0, 7) ? 'outside ' : '') +
                (d === now.date ? 'today' : '')
              }
              onClick={() => select(d)}
            >
              <div>
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    select(d)
                  }}
                >
                  {Number(d.slice(8))}
                </button>
                <IconButton
                  label={t('Add', 'Добавить')}
                  onClick={(e) => {
                    e.stopPropagation()
                    create(d, null)
                  }}
                >
                  <Plus />
                </IconButton>
              </div>
              {rows.slice(0, 3).map((o) => draggable(o))}
              {!!rows.length && (
                <div className="mini-marks">
                  {rows.slice(0, 4).map((o) => (
                    <i data-mark={mark(o.list)} key={o.key} />
                  ))}
                </div>
              )}
              {rows.length > 3 && (
                <button className="month-more">
                  +{rows.length - 3} {t('more', 'ещё')}
                </button>
              )}
            </div>
          )
        })}
      </div>
    )
  const offset = new Date().getTimezoneOffset()
  return (
    <div
      ref={wrap}
      className={'grid-wrap' + (days.length > 8 ? ' dense' : '')}
      style={sizes}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null)
      }}
      onDragEnd={() => setDrop(null)}
    >
      <div className="timegrid">
        <div className="grid-header">
          <div className="date-head">
            <div className="time-offset" title={Intl.DateTimeFormat().resolvedOptions().timeZone}>
              UTC{offset <= 0 ? '+' : '−'}
              {Math.floor(Math.abs(offset) / 60)}
              {offset % 60 ? ':' + String(Math.abs(offset) % 60).padStart(2, '0') : ''}
            </div>
            {days.map(header)}
          </div>
          <div className="all-head">
            <button className="all-label" onClick={() => setCompact(!compact)} aria-expanded={!compact}>
              {t('All day', 'Весь день')}
              {maxAll > 0 && (compact ? <ChevronDown size={12} /> : <ChevronUp size={12} />)}
            </button>
            {days.map((d) => {
              const all = byDay.get(d)!.allDay.filter((o) => !layer || o.layer === layer)
              return (
                <div
                  className="all-cell"
                  key={d}
                  data-day={d}
                  onClick={() => create(d, null)}
                  onDragOver={(e) => {
                    if (e.dataTransfer.types.includes('application/x-mellorin')) e.preventDefault()
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    setDrop(null)
                    const task = data.tasks.find(
                      (t) => t.id === e.dataTransfer.getData('application/x-mellorin'),
                    )
                    if (task) edit({ occ: occurrence(task), patch: { date: d, start: null } })
                  }}
                >
                  {compact
                    ? all.length > 0 && (
                        <button
                          className="count-pill"
                          onClick={(e) => {
                            e.stopPropagation()
                            setCompact(false)
                          }}
                        >
                          {all.length}
                        </button>
                      )
                    : all.map((o) => draggable(o))}
                </div>
              )
            })}
          </div>
        </div>
        <div className="timed-days">
          <div className="hour-labels">
            {Array.from({ length: 23 }, (_, i) => (
              <span key={i} style={{ top: (i + 1) * zoom }}>
                {clock((i + 1) * 60)}
              </span>
            ))}
            {days.includes(now.date) && <b style={{ top: now.time * scale }}>{clock(now.time)}</b>}
          </div>
          {days.map((date) => {
            const day = byDay.get(date)!
            const { front, back } = forLayer(day.timed, layer, (v) => v.occ.layer)
            const blocks = forLayer(zones.get(date)!, layer, (v) => v.layer)
            const overlapsNow =
              active?.date === date ? overlaps(front, active.start, active.end, active.key) : 0
            const dropTime = (e: React.DragEvent<HTMLDivElement>) =>
              clamp(quarter((e.clientY - e.currentTarget.getBoundingClientRect().top) / scale), 0, 1425)
            const { groups, cards } = schedulePositions(front, blocks.front)
            return (
              <div
                key={date}
                data-day={date}
                aria-label={format(date, { dateStyle: 'full' })}
                className={
                  'day-cell ' +
                  (date === now.date ? 'current ' : '') +
                  (weekdayEnd(date) ? 'weekend ' : '')
                }
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) startDrag(e, { date })
                }}
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes('application/x-mellorin')) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  const a = dropTime(e)
                  setDrop({
                    date,
                    start: a,
                    end: a + 60,
                    mark: 'solid',
                    title: t('Schedule here', 'Запланировать'),
                  })
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  setDrop(null)
                  const task = data.tasks.find(
                    (t) => t.id === e.dataTransfer.getData('application/x-mellorin'),
                  )
                  if (task)
                    edit({
                      occ: occurrence(task),
                      patch: { date, start: dropTime(e), ...(layer ? { layer } : {}) },
                    })
                }}
              >
                {blocks.back.map((b) => (
                  <div
                    className="block faded"
                    key={b.id}
                    aria-hidden="true"
                    data-mark={b.mark || mark(b.list)}
                    style={{ top: b.start * scale, height: (b.end - b.start) * scale }}
                  />
                ))}
                {back.map((s) => (
                  <div
                    key={s.occ.key}
                    aria-hidden="true"
                    className="event faded"
                    data-mark={mark(s.occ.list)}
                    style={{ top: s.start * scale, height: (s.end - s.start) * scale }}
                  >
                    {s.occ.title}
                  </div>
                ))}
                {groups.map(({ item: b, left, width }) => {
                  return (
                    <div
                      key={b.id}
                      className={'block ' + (active?.key === b.id ? 'moving' : '')}
                      data-mark={b.mark || mark(b.list)}
                      style={{
                        top: b.start * scale,
                        height: (b.end - b.start) * scale,
                        left: 'calc(' + left * 100 + '% + 2px)',
                        width: 'calc(' + width * 100 + '% - 4px)',
                      }}
                    >
                      <button
                        className="block-name"
                        title={b.title + ' · ' + clock(b.start) + '–' + clock(b.end)}
                        onPointerDown={(e) => {
                          e.stopPropagation()
                          startDrag(e, { date, zone: b })
                        }}
                        onClick={(e) => {
                          if (e.detail === 0) editBlock(b)
                        }}
                      >
                        <Layers3 size={11} />
                        <span>{b.title}</span>
                        <small>
                          {clock(b.start)}–{clock(b.end)}
                        </small>
                      </button>
                    </div>
                  )
                })}
                {cards.map(({ item: s, left, width, group }) => {
                  const o = s.occ
                  const header = group ? Math.max(0, 19 - (s.start - group.start) * scale) : 0
                  const full = (s.end - s.start) * scale
                  const inset = full - header >= 13 ? header : 0
                  const short = full - inset < 40
                  const label = o.title + ' · ' + clock(o.start!) + '–' + clock(o.start! + o.duration)
                  const indent = group ? (header && !inset ? 20 : 5) : 2
                  return (
                    <div
                      key={o.key}
                      data-key={o.key}
                      className={
                        'event ' +
                        (short ? 'brief ' : '') +
                        (o.done ? 'completed ' : '') +
                        (active?.key === o.key ? 'moving ' : '') +
                        (full - inset <= 19 ? 'tiny ' : '') +
                        (full - inset >= 58 ? 'tall ' : '')
                      }
                      data-mark={mark(o.list)}
                      style={{
                        top: s.start * scale + inset + 1,
                        height: Math.max(10, full - inset - 2),
                        left: 'calc(' + left * 100 + '% + ' + indent + 'px)',
                        width: 'calc(' + width * 100 + '% - ' + (indent + (group ? 5 : 3)) + 'px)',
                      }}
                    >
                      <button
                        className="event-body"
                        aria-label={label}
                        title={label}
                        onPointerDown={(e) => {
                          e.stopPropagation()
                          startDrag(e, { s, date })
                        }}
                        onClick={(e) => {
                          if (e.detail === 0) open(o)
                        }}
                      >
                        <span className="event-title">
                          {o.kind === 'task' && <i />}
                          {o.title}
                        </span>
                        {!short && (
                          <span className="event-time">
                            {clock(o.start!)}
                            <span>–{clock(o.start! + o.duration)}</span>
                            {o.recurring && <Repeat2 size={11} />}
                          </span>
                        )}
                      </button>
                      {o.kind === 'task' && (
                        <button
                          type="button"
                          className={'tick' + (o.done ? ' done' : '')}
                          aria-label={t('Complete', 'Завершить') + ' ' + o.title}
                          aria-pressed={o.done}
                          onClick={() => complete(o)}
                        >
                          {o.done && <Check size={12} />}
                        </button>
                      )}
                      {s.offset === 0 && (
                        <span
                          className="handle upper"
                          onPointerDown={(e) => {
                            e.stopPropagation()
                            startDrag(e, { s, date, edge: 'start' })
                          }}
                        />
                      )}
                      {s.offset + s.end === o.start! + o.duration && (
                        <span
                          className="handle lower"
                          onPointerDown={(e) => {
                            e.stopPropagation()
                            startDrag(e, { s, date, edge: 'end' })
                          }}
                        />
                      )}
                    </div>
                  )
                })}
                {date === now.date && <div className="now-line" style={{ top: now.time * scale }} />}
                {active?.date === date && (
                  <div
                    className="ghost"
                    data-mark={active.mark}
                    style={{
                      top: Math.max(0, active.start) * scale,
                      height: Math.max(12, (active.end - active.start) * scale),
                    }}
                  >
                    <strong>
                      {clock(active.start)} – {clock(active.end)}
                    </strong>
                    <span>{active.title}</span>
                    {!!overlapsNow && (
                      <small>
                        {t('Overlap', 'Совпадение')} · {overlapsNow} {t('min', 'мин')}
                      </small>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
