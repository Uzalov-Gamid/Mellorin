import { workedCalendar } from './workLog'
import { cardsFor, cardScope, cardPaint } from './cardAppearance'
import { createPortal } from 'react-dom'
import { createEdges } from './periodMotion'
import { choiceOpen } from './AppSelect'
import type { DraftSlot } from './Editors'
import './selectionDraft.css'
import type { PlannerSlot } from './plannerPreview'
import { eventColors } from './colors'
import { displayTitle, meetingFor, meetingName } from './meeting'
import { JoinMeeting, MeetingIcon } from './meetingUI'
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type PointerEvent as ReactPointer,
} from 'react'
import { Check, ChevronDown, ChevronUp, Repeat2, Layers3, Plus, X } from 'lucide-react'
import {
  type Day,
  distance,
  type Segment,
  type Occurrence,
  type Snapshot,
  type Mode,
  type Edit,
  type LayerView,
  asDate,
  newReminder,
  weekNumber,
  today,
  nowMins,
  splitDays,
  clamp,
  sumDays,
} from './model'
import {
  visibleBlocks,
  type Zone,
  forLayer,
  schedulePositions,
  timedCardRects,
  cardHitSize,
  cardPitch,
  nestingStyle,
  quarter,
  snap,
  steady,
  backdropBands,
} from './layout'
import './nesting.css'
import './compactCards.css'
import { fitDayWidths } from './dayWidths'
import { restorePosition } from './viewState'
import { asDuration } from './deskShared'
import { useGridGestures, rulerStep } from './gridGestures'
import { AllDayHeight } from './AllDayHeight'
import {
  draggedOccurrence,
  visibleParts,
  previewSelection,
  ghostOf,
  conflictMinutes,
  resizeMinute,
  type Ribbon as Ghost,
} from './drag'
import { CountdownLine } from './deskDates'
import { DayMarkers } from './deskMarkers'
import { countOnDay } from './deskLogic'
import { freeWindows, spanLabel } from './deskPlan'
import { useSelection, edgeScroll } from './selection'
import type { TaskActions } from './taskActions'
import { useText, IconButton } from './ui'

type Props = {
  suggestions?: PlannerSlot[]
  shiftSuggestion: (key: string, day: Day, start: number) => void
  skipSuggestion: (key: string) => void
  data: Snapshot
  days: Day[]
  mode: Mode
  layer: LayerView
  zoom: number
  items: Occurrence[]
  trackItems: Occurrence[]
  trackDays: Day[]
  anchor: string
  select: (date: Day) => void
  create: (date: Day, start: number | null, duration?: number) => void
  open: (o: Occurrence) => void
  complete: (o: Occurrence) => void
  edit: (v: Edit) => void
  editBlock: (zone: Zone) => void
  moveBlock: (zone: Zone, date: Day, start: number) => void
  navigate: (days: number) => void
  changeZoom: (value: number) => void
  resizeAllDay: (value: number | undefined) => void
  collapseAllDay: (compact: boolean) => void
  actions: TaskActions
  planner: (day: Day, start: number) => void
  selection: Set<string>
  chooseMany: (selection: Set<string>) => void
  editMode: boolean
  groupMove: (minutes: number, days: number) => void
  creationList: Snapshot['lists'][number]
  pendingCreation?: DraftSlot
  pendingEdit?: Edit
  pendingDrag?: { items: Occurrence[]; minutes: number; days: number }
  goNow: number
  reveal: { date: Day; start: number | null } | null
}
type Drag = { s?: Segment; zone?: Zone; edge?: 'start' | 'end'; date: Day }
type Styles = CSSProperties & {
  '--now-visibility'?: string
  '--now-pos'?: string
  '--count'?: number
  '--hour'?: string
  '--tracks'?: string
  '--depth'?: number
}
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
  const { t, format, ru, time, prefs } = useText()
  const gridTime = (minutes: number) => time(minutes, prefs.hourFormat === '12')
  const wrap = useRef<HTMLDivElement>(null)
  const [now, setNow] = useState(dayNow)
  const compact = !!data.settings[0].compactAllDay
  const setCompact = props.collapseAllDay
  const [ghost, setGhost] = useState<Ghost | null>(null)
  const [inboxDrop, setDrop] = useState<Ghost | null>(null)
  const cleanup = useRef<() => void>(() => {})
  const step = rulerStep(zoom)
  const scale = zoom / 60
  const { trackDays, trackItems } = props
  const byDay = useMemo(() => splitDays(trackItems, trackDays), [trackItems, trackDays])
  const worked = useMemo(
    () => workedCalendar(data, trackDays),
    [data.tasks, data.sessions, data.lists, data.settings[0].showDone, trackDays],
  )
  const meetings = useMemo(() => {
    const result = new Map<string, NonNullable<ReturnType<typeof meetingFor>>>()
    for (const occ of trackItems) {
      const meeting = meetingFor(occ, false, ru)
      if (meeting) result.set(occ.key, meeting)
    }
    return result
  }, [trackItems, ru])
  const dayIds = useMemo(
    () =>
      new Map(
        [...byDay].map(([d, items]) => [
          d,
          new Set([...items.allDay.map((o) => o.id), ...items.timed.map((s) => s.occ.id)]),
        ]),
      ),
    [byDay],
  )
  const zones = useMemo(
    () => new Map(trackDays.map((d) => [d, visibleBlocks(data, d, byDay.get(d)!.timed)])),
    [data.blocks, data.lists, data.settings[0].language, trackDays, byDay],
  )
  // Request enough space for overlapping cards and nested block captions.
  const lanes = useMemo(
    () =>
      new Map(
        trackDays.map((date) => {
          const timed = byDay.get(date)!.timed
          const history = worked.byDay.get(date)!.timed
          const { front, back } = forLayer(
            history.length ? [...timed, ...history] : timed,
            layer,
            (v) => v.occ.layer,
          )
          const blocks = forLayer(zones.get(date)!, layer, (v) => v.layer)
          // A planner preview shares the painted timeline with real bookings.
          // Keep the proposed times untouched for dragging and scheduling.
          const proposed = props.suggestions?.filter((v) => v.date === date)
          const rects = timedCardRects(proposed?.length ? [...front, ...proposed] : front, scale)
          const { groups, cards } = schedulePositions(front, blocks.front, cardPitch / scale, rects)
          const bands = backdropBands(blocks.front, front, cardPitch / scale)
          const compactHeads = new Set<string>()
          let minWidth = 0
          for (const { item, group } of cards) {
            if (
              group &&
              (item.start - group.start) * scale < cardPitch &&
              (item.end - group.start) * scale < 2 * cardPitch
            )
              compactHeads.add(group.id)
          }
          for (const { item, group } of groups)
            if (group && (item.start - group.start) * scale < cardPitch) compactHeads.add(group.id)
          const inherited = new Map<string, number>()
          for (const { item, group, width } of groups) {
            const offset = group
              ? (inherited.get(group.id) || 0) + (compactHeads.has(group.id) ? cardPitch : 0)
              : 0
            inherited.set(item.id, offset)
            if (offset) minWidth = Math.max(minWidth, Math.min(64000, Math.ceil((offset + 98) / width)))
          }
          // Reserve room for the title and checkbox after every ancestor's side caption.
          const cardIndent = (group?: Zone) =>
            group
              ? (inherited.get(group.id) || 0) + 5 + (compactHeads.has(group.id) ? cardHitSize : 0)
              : 2
          for (const { group, width, nesting } of cards) {
            if (group || width < 0.92 || nesting?.type === 'inset') {
              // Inset cards lose a four-pixel gutter on both sides.
              const needed =
                cardIndent(group) + (group ? 5 : 3) + 66 + (nesting?.type === 'inset' ? 8 : 0)
              minWidth = Math.max(minWidth, Math.min(64000, Math.ceil(needed / width)))
            }
          }
          return [
            date,
            {
              front,
              back,
              blocks,
              groups,
              cards,
              rects,
              bands,
              compactHeads,
              minWidth,
              inherited,
              cardIndent,
            },
          ]
        }),
      ),
    [byDay, worked, zones, layer, scale, trackDays, props.suggestions],
  )
  const lists = useMemo(() => new Map(data.lists.map((l) => [l.id, l])), [data.lists])
  const appearance = cardsFor(prefs, mode === 'month' ? 'month' : 'calendar')
  const scope = cardScope(appearance)
  const colors = (o: { list: string; color?: string }) => {
    const paint = eventColors(lists.get(o.list), o.color)
    return { ...paint, ...cardPaint(appearance, paint['--card-fill']) }
  }
  function cardTime(start: number, duration: number, short = false) {
    if (appearance.time === 'hidden') return null
    if (appearance.time === 'duration') return duration ? asDuration(duration, ru) : null
    if (short || appearance.time === 'start' || !duration) return gridTime(start)
    return (
      <>
        {gridTime(start)}
        <span> → {gridTime(start + duration)}</span>
      </>
    )
  }
  const mark = (key: string) => lists.get(key)?.mark || 'solid'
  const isMonth = mode === 'month'
  const [monthSlots, setMonthSlots] = useState(2)
  const [daySpace, setDaySpace] = useState(0)
  useLayoutEffect(() => {
    const grid = wrap.current
    const ruler = grid?.querySelector<HTMLElement>('.hour-labels')
    if (!grid || isMonth || !ruler) return
    const measure = () => {
      const room = grid.clientWidth - ruler.offsetWidth
      if (room > 0) setDaySpace(room)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    observer.observe(ruler)
    return () => observer.disconnect()
  }, [isMonth])
  // Reserve the last visible row for the overflow link instead of clipping it
  // on a short laptop screen. All six weeks share the same cell height.
  useLayoutEffect(() => {
    const grid = wrap.current
    if (!isMonth || !grid) return
    const measure = () => {
      const cell = grid.querySelector<HTMLElement>('.month-cell')
      const head = cell?.firstElementChild
      if (!cell || !head) return
      const available = cell.clientHeight - head.clientHeight - 6
      setMonthSlots(clamp(Math.floor(available / cardPitch), 2, 4))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    return () => observer.disconnect()
  }, [isMonth])
  const initialScroll = useRef(-1)
  const visible = (data.settings[0].area || 'calendar') === 'calendar'
  useSelection(
    wrap,
    { enabled: visible, edit: props.editMode, selected: props.selection, change: props.chooseMany },
    isMonth,
  )
  const draft = props.pendingCreation
  const slot: Ghost | null = draft?.date
    ? {
        date: draft.date,
        start: draft.start ?? 0,
        end: (draft.start ?? 0) + draft.duration,
        allDay: draft.start === null,
        title:
          draft.kind === 'event'
            ? t('New event', 'Новое событие')
            : draft.kind === 'note'
              ? t('New note', 'Новая заметка')
              : t('New task', 'Новая задача'),
        mark: mark(draft.list),
      }
    : null
  // An empty-grid drag has no existing entry key. Keep its tint and actual
  // footprint unchanged when the editor takes over on pointer release.
  const slotColors =
    ghost && !ghost.key ? eventColors(props.creationList) : slot && draft ? colors(draft) : undefined
  const active = ghost || inboxDrop || (props.pendingEdit ? ghostOf(props.pendingEdit, mark) : slot)
  const previews = active
    ? [
        active,
        ...(active.group
          ? previewSelection(
              items.filter((o) => o.key !== active.key && props.selection.has(o.key)),
              active.group,
              mark,
            )
          : []),
      ]
    : props.pendingDrag
      ? previewSelection(props.pendingDrag.items, props.pendingDrag, mark)
      : []
  const movingKeys = new Set(previews.map((v) => v.key).filter((v): v is string => !!v))
  useEffect(() => {
    const clear = () => setDrop(null)
    document.addEventListener('dragend', clear)
    document.addEventListener('drop', clear)
    return () => {
      document.removeEventListener('dragend', clear)
      document.removeEventListener('drop', clear)
    }
  }, [])
  const maxAll = Math.max(
    0,
    ...days.map((d) => byDay.get(d)!.allDay.length + countOnDay(data, d, dayIds.get(d))),
  )
  useEffect(() => {
    const timer = setInterval(() => setNow(dayNow()), 15000)
    return () => {
      clearInterval(timer)
      cleanup.current()
    }
  }, [])
  useLayoutEffect(() => {
    if (!visible || !wrap.current || isMonth) {
      if (isMonth) initialScroll.current = -1
      return
    }
    const el = wrap.current
    if (initialScroll.current === goNow) return
    const position = initialScroll.current < 0 ? restorePosition(data) : undefined
    initialScroll.current = goNow
    const start =
      goNow > 0 && days.includes(today())
        ? clamp(nowMins() - (el.clientHeight / scale) * 0.35, 0, 1440)
        : 7 * 60 + 30 - 12 / scale
    el.scrollTop = position && goNow === 0 ? position.scroll : start * scale
    if (position && goNow === 0) {
      el.scrollLeft = position.left
      if (position.selected) {
        const key = position.selected
        Array.from(el.querySelectorAll<HTMLElement>('.event'))
          .find((v) => v.dataset.key === key)
          ?.querySelector<HTMLElement>('.event-body')
          ?.focus({ preventScroll: true })
      }
    }
  }, [isMonth, goNow, visible])
  const preferred = days.map((d) => lanes.get(d)!.minWidth)
  const widths = fitDayWidths(preferred, daySpace)
  const edges = useMemo(() => (trackDays === days ? null : createEdges()), [trackDays === days])
  useGridGestures(wrap, props, prefs, edges, widths)
  // When a person saves an off-screen entry, make its day and start time
  // visible once. An ordinary edit or period change should keep the viewport.
  useLayoutEffect(() => {
    const el = wrap.current,
      target = props.reveal
    if (!el || !target || isMonth || !visible) return
    const column = el.querySelector<HTMLElement>(
      '.period-strip > .day-cell[data-day="' + target.date + '"]',
    )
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

  function startDrag(e: ReactPointer, source: Drag) {
    if (e.button !== 0 || !e.isPrimary || (e.target as Element).closest('.tick')) return
    const lane = (e.currentTarget as HTMLElement).closest<HTMLElement>('.day-cell')!
    const { s, zone, edge, date } = source
    const originX = e.clientX,
      originY = e.clientY
    const area = lane.getBoundingClientRect()
    const frame = (e.currentTarget as HTMLElement)
      .closest<HTMLElement>('.event,.block')
      ?.getBoundingClientRect()
    const placement =
      frame && s
        ? {
            left: clamp((frame.left - area.left) / area.width, 0, 1),
            width: Math.min(1, frame.width / area.width),
          }
        : {}
    const initialTop = area.top
    const pick = clamp(quarter((originY - initialTop) / scale), 0, 1425)
    const start = s ? (s.occ.start ?? 0) - s.offset : zone ? zone.start : pick
    const length = s ? s.occ.duration : zone ? zone.end - zone.start : 60
    const atEnd = (originY - initialTop) / scale > start + length / 2
    const title = s ? displayTitle(s.occ) : (zone?.title ?? t('New task', 'Новая задача'))
    const key = s?.occ.key ?? zone?.id
    const marker = zone?.mark || mark(s?.occ.list || zone?.list || props.creationList.id)
    const el = wrap.current!
    const last: { current: Ghost | null } = { current: null }
    const group =
      !!s &&
      !props.suggestions?.some((v) => v.key === s.occ.key) &&
      !edge &&
      props.selection.size > 1 &&
      props.selection.has(s.occ.key)
    let ticker = 0
    // Edges are dedicated resize targets, including on touch. Only a card
    // body needs a long press to distinguish a drag from a scroll or swipe.
    const handle = edge ? e.currentTarget : null
    if (e.nativeEvent.isTrusted) handle?.setPointerCapture(e.pointerId)
    let armed = !!edge || e.pointerType !== 'touch',
      moved = false,
      stopped = false
    const longPress = window.setTimeout(() => {
      if (!stopped) armed = true
    }, 350)
    function reset() {
      stopped = true
      clearTimeout(longPress)
      cancelAnimationFrame(ticker)
      document.removeEventListener('pointermove', motion)
      document.removeEventListener('pointerup', finish)
      document.removeEventListener('pointercancel', reset)
      window.removeEventListener('blur', reset)
      document.removeEventListener('keydown', escape, true)
      document.body.classList.remove('dragging', 'resizing-time')
      if (handle?.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId)
      setGhost(null)
    }
    function escape(ev: KeyboardEvent) {
      if (ev.key === 'Escape' && !ev.defaultPrevented && !choiceOpen()) {
        ev.preventDefault()
        ev.stopPropagation()
        reset()
      }
    }
    function motion(ev: PointerEvent) {
      if (stopped || ev.pointerId !== e.pointerId) return
      if (!moved && Math.hypot(ev.clientX - originX, ev.clientY - originY) < (edge ? 3 : 5)) return
      if (!armed) {
        reset()
        return
      }
      if (ev.cancelable) ev.preventDefault()
      if (!moved) {
        moved = true
        document.body.classList.add('dragging')
        if (edge) document.body.classList.add('resizing-time')
      }
      cancelAnimationFrame(ticker)
      const allDay =
        s &&
        !edge &&
        !group &&
        document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('.all-cell')?.dataset.day
      if (allDay) {
        if (last.current?.allDay && allDay === last.current.date) return
        const result = { date: allDay, start: 0, end: length, title, mark: marker, key, allDay: true }
        last.current = result
        setGhost(result)
        return
      }
      if (edgeScroll(el, ev.clientX, ev.clientY)) ticker = requestAnimationFrame(() => motion(ev))
      const top = lane.getBoundingClientRect().top
      const delta = (ev.clientY - top - originY + initialTop) / scale
      let target = date
      if ((s || zone) && !edge) {
        const cells = Array.from(el.querySelectorAll<HTMLElement>('.period-strip > .day-cell'))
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
        a =
          start +
          15 *
            clamp(
              Math.round(delta / 15),
              Math.ceil(-start / 15),
              Math.floor((1440 - start - length) / 15),
            )
        b = a + length
      } else if (!s) {
        const next = clamp(quarter((ev.clientY - top) / scale), 0, 1440)
        a = Math.min(next, pick)
        b = Math.max(pick, next, a + 15)
      } else if (edge === 'end') {
        b = clamp(resizeMinute(start + length, delta, scale), start + Math.min(15, length || 15), 1440)
      } else if (edge === 'start') {
        a = clamp(resizeMinute(start, delta, scale), 0, Math.min(1425, b - Math.min(15, length)))
      } else {
        const raw = start + delta
        const candidate =
          Math.abs(delta) * scale < 4
            ? start
            : group
              ? start + quarter(delta)
              : snap(raw, length, atEnd, s.offset)
        a = steady(raw, candidate, last.current?.allDay ? undefined : last.current?.start, scale)
        b = a + length
      }
      // The pointer usually produces many reports within one snap interval.
      // Keep autoscroll running but spare React identical projections.
      const prior = last.current
      if (prior && !prior.allDay && prior.date === target && prior.start === a && prior.end === b) return
      const result: Ghost = {
        date: target,
        start: a,
        end: b,
        title,
        mark: marker,
        key,
        ...placement,
        ...(group
          ? {
              group: {
                minutes: distance(date, target) * 1440 + a - start,
                days: distance(date, target),
              },
            }
          : {}),
        ...(edge ? { edge, from: [start, start + length] } : {}),
      }
      last.current = result
      setGhost(result)
    }
    function finish(ev: PointerEvent) {
      if (ev.pointerId !== e.pointerId || stopped) return
      // A quick release or auto-scroll can move the drop point since the last pointermove.
      if (moved || Math.hypot(ev.clientX - originX, ev.clientY - originY) >= (edge ? 3 : 5)) motion(ev)
      if (stopped) return
      reset()
      if (!moved || !last.current) {
        if (s) {
          if (group && props.editMode) {
            const keys = new Set(props.selection)
            keys.delete(s.occ.key)
            props.chooseMany(keys)
          } else open(props.suggestions?.find((v) => v.key === s.occ.key)?.occ ?? s.occ)
        } else if (zone) editBlock(zone)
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
        if (props.suggestions?.some((v) => v.key === s.occ.key)) {
          if (!last.current.allDay && !group) props.shiftSuggestion(s.occ.key, d, a)
          return
        }
        if (last.current.allDay) {
          edit({ occ: s.occ, patch: { date: d, start: null } })
          return
        }
        const sticky = el.querySelector('.grid-header')?.getBoundingClientRect()
        const ruler = el.querySelector('.hour-labels')?.getBoundingClientRect()
        if ((sticky && ev.clientY < sticky.bottom) || (ruler && ev.clientX < ruler.right)) return
        if (a === start && b - a === length && d === date) return
        if (group) {
          props.groupMove(distance(date, d) * 1440 + a - start, distance(date, d))
          return
        }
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
    const meeting = meetings.get(occ.key)
    const provider = meeting?.links[0].provider
    if (layer && layer !== occ.layer)
      return (
        <span
          key={occ.key}
          className="all-item faded"
          data-meeting={provider}
          aria-hidden="true"
          data-mark={mark(occ.list)}
          data-kind={occ.kind}
          style={colors(occ)}
        >
          {provider && <MeetingIcon provider={provider} />}
          <span>{meeting?.title ?? occ.title}</span>
        </span>
      )
    return (
      <button
        className={
          'all-item' +
          (props.selection.has(occ.key) ? ' picked' : '') +
          (movingKeys.has(occ.key) ? ' moving' : '')
        }
        data-key={occ.key}
        data-card-pattern={occ.done ? appearance.completed : appearance.planned}
        data-meeting={provider}
        aria-description={provider}
        aria-pressed={props.selection.has(occ.key)}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
          props.actions.menu(occ, e.clientX, e.clientY)
        }}
        draggable={!props.editMode || props.selection.has(occ.key)}
        onDragStart={(e) => {
          e.dataTransfer.setData('application/x-mellorin-day', occ.key)
          e.dataTransfer.setData('application/x-mellorin', occ.id)
          e.dataTransfer.effectAllowed = 'move'
        }}
        key={occ.key}
        data-mark={mark(occ.list)}
        data-kind={occ.kind}
        style={colors(occ)}
        onClick={(e) => {
          e.stopPropagation()
          if (props.editMode) {
            const keys = new Set(props.selection)
            if (keys.has(occ.key)) keys.delete(occ.key)
            else keys.add(occ.key)
            props.chooseMany(keys)
          } else open(occ)
        }}
      >
        {provider && <MeetingIcon provider={provider} />}
        {occ.kind === 'task' && <span className={'marker' + (occ.done ? ' filled' : '')} />}
        {occ.start !== null && mode === 'month' && appearance.time !== 'hidden' && (
          <small>{cardTime(occ.start, occ.duration)}</small>
        )}
        <span>{meeting?.title ?? occ.title}</span>
      </button>
    )
  }
  const gapsFor = useMemo(
    () =>
      new Map(
        trackDays.map((d) => {
          const free = freeWindows(byDay.get(d)!.timed, zones.get(d)!)
          const from = d < now.date ? 1440 : Math.max(480, d === now.date ? now.time : 0)
          const remaining = free.flatMap(([a, b]) =>
            b > from ? [[Math.max(a, from), b] as [number, number]] : [],
          )
          const minutes = remaining.reduce((n, [a, b]) => n + b - a, 0)
          return [d, { free, remaining, minutes }]
        }),
      ),
    [byDay, zones, trackDays, now.date, now.time],
  )
  const header = (d: Day, index: number) => {
    const capacity = d >= now.date ? asDuration(gapsFor.get(d)!.minutes, ru) : ''
    const description = capacity
      ? t(
          `Free time between ${time(480)} and midnight, excluding elapsed time`,
          `Свободно с ${time(480)} до полуночи, без прошедшего времени`,
        ) +
        ' · ' +
        capacity
      : undefined
    return (
      <button
        key={d}
        className={'day-label ' + (d === now.date ? 'today ' : '') + (weekdayEnd(d) ? 'weekend' : '')}
        data-tight={widths[index] < 66 ? 'true' : undefined}
        onClick={() => select(d)}
        aria-label={format(d, { dateStyle: 'full' })}
        aria-description={description}
        title={description}
      >
        <span>{format(d, { weekday: days.length <= 3 ? 'long' : 'short' })}</span>
        <b>{Number(d.slice(8))}</b>
        <small className="day-free">{capacity}</small>
      </button>
    )
  }
  function weekdayEnd(d: Day) {
    return [0, 6].includes(asDate(d).getDay())
  }
  // The neighbouring pages live outside the document at rest. They cannot
  // participate in focus, search, selection, hit testing or scroll sizing.
  const strip = (row: number, cell: (date: Day, index: number) => ReactNode) => (
    <div className="period-clip">
      <div className="period-strip">{days.map(cell)}</div>
      {edges && createPortal(trackDays.slice(0, days.length).map(cell), edges[row].before)}
      {edges && createPortal(trackDays.slice(-days.length).map(cell), edges[row].after)}
    </div>
  )
  const sizes: Styles = {
    '--count': days.length,
    '--now-visibility': days.includes(now.date) ? 'block' : 'none',
    '--now-pos': now.time * scale + 'px',
    '--hour': zoom + 'px',
    '--tracks': widths.map((w) => 'minmax(0,' + w + 'fr)').join(' '),
  }
  if (isMonth)
    return (
      <div className="month" ref={wrap} {...scope}>
        {days.slice(0, 7).map((d) => (
          <div key={d} className="month-head">
            {format(d, { weekday: 'short' })}
          </div>
        ))}
        {days.map((d) => {
          const day = byDay.get(d)!
          const rows = [...day.allDay, ...day.timed.map((x) => x.occ)].sort((a, b) =>
            layer ? +(a.layer !== layer) - +(b.layer !== layer) : 0,
          )
          const listed = rows.length > monthSlots ? monthSlots - 1 : rows.length
          const dateTitle = format(d, { dateStyle: 'full' })
          return (
            <div
              key={d}
              data-day={d}
              role="group"
              aria-label={dateTitle}
              className={
                'month-cell ' +
                (d.slice(0, 7) !== anchor.slice(0, 7) ? 'outside ' : '') +
                (d === now.date ? 'today' : '')
              }
              onClick={() => select(d)}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('application/x-mellorin')) e.preventDefault()
              }}
              onDrop={(e) => {
                e.preventDefault()
                const o = draggedOccurrence(data, e.dataTransfer)
                if (!o || o.date === d) return
                if (o.date && props.selection.has(o.key) && props.selection.size > 1) {
                  const n = distance(o.date, d)
                  props.groupMove(n * 1440, n)
                } else edit({ occ: o, patch: { date: d, ...(layer ? { layer } : {}) } })
              }}
            >
              <div>
                <button
                  aria-label={dateTitle}
                  aria-current={d === now.date ? 'date' : undefined}
                  onClick={(e) => {
                    e.stopPropagation()
                    select(d)
                  }}
                >
                  {Number(d.slice(8))}
                </button>
                <IconButton
                  label={t('Add', 'Добавить') + ' · ' + dateTitle}
                  onClick={(e) => {
                    e.stopPropagation()
                    create(d, null)
                  }}
                >
                  <Plus />
                </IconButton>
              </div>
              {rows.slice(0, listed).map((o) => draggable(o))}
              {!!rows.length && (
                <div className="mini-marks">
                  {rows.slice(0, 4).map((o) => (
                    <i style={colors(o)} data-mark={mark(o.list)} key={o.key} />
                  ))}
                </div>
              )}
              {rows.length > listed && (
                <button className="month-more">
                  +{rows.length - listed} {t('more', 'ещё')}
                </button>
              )}
            </div>
          )
        })}
      </div>
    )

  return (
    <div
      ref={wrap}
      data-step={step}
      className={'grid-wrap' + (props.editMode ? ' selecting' : '')}
      data-hour-format={prefs.hourFormat}
      {...scope}
      style={{ ...scope.style, ...sizes }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null)
      }}
      onDragEnd={() => setDrop(null)}
    >
      <div className="timegrid">
        <div className="grid-header">
          <div className="date-head">
            <div className="time-offset">
              <span title={t('Week', 'Неделя') + ' ' + weekNumber(anchor)}>
                {t('W', 'Н')}
                {weekNumber(anchor)}
              </span>
            </div>
            {strip(0, header)}
          </div>
          <div className="all-head">
            <button className="all-label" onClick={() => setCompact(!compact)} aria-expanded={!compact}>
              {t('All day', 'Весь день')}
              {maxAll > 0 && (compact ? <ChevronDown size={12} /> : <ChevronUp size={12} />)}
            </button>
            {strip(1, (d) => {
              const all = byDay.get(d)!.allDay
              const count = all.length + countOnDay(data, d, dayIds.get(d))
              return (
                <div
                  className="all-cell"
                  role="group"
                  aria-label={t('All day', 'Весь день') + ' · ' + format(d, { dateStyle: 'full' })}
                  key={d}
                  data-day={d}
                  onClick={() => create(d, null)}
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes('application/x-mellorin')) return
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                    setDrop({
                      date: d,
                      start: 0,
                      end: 0,
                      title: t('All day', 'Весь день'),
                      allDay: true,
                      mark: 'solid',
                    })
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    setDrop(null)
                    const o = draggedOccurrence(data, e.dataTransfer)
                    if (!o || (o.date === d && o.start === null)) return
                    if (o.date && props.selection.has(o.key) && props.selection.size > 1) {
                      const days = distance(o.date, d)
                      props.groupMove(days * 1440, days)
                    } else edit({ occ: o, patch: { date: d, start: null, ...(layer ? { layer } : {}) } })
                  }}
                >
                  {previews
                    .filter((o) => o.allDay && o.date === d)
                    .map((g, i) => (
                      <div
                        className="all-ghost"
                        key={g.key || i}
                        data-draft={slot ? true : undefined}
                        style={slotColors}
                      >
                        {g.title}
                      </div>
                    ))}
                  {compact ? (
                    count > 0 && (
                      <button
                        className="count-pill"
                        onClick={(e) => {
                          e.stopPropagation()
                          setCompact(false)
                        }}
                      >
                        {count}
                      </button>
                    )
                  ) : (
                    <>
                      <CountdownLine
                        data={data}
                        day={d}
                        actions={props.actions}
                        excludedIds={dayIds.get(d)}
                      />
                      {all.map((o) => draggable(o))}
                    </>
                  )}
                </div>
              )
            })}
          </div>
          {!compact && <AllDayHeight value={data.settings[0].allDayHeight} save={props.resizeAllDay} />}
        </div>
        <div className="timed-days">
          <div className="hour-labels">
            {Array.from({ length: 1440 / step }, (_, i) => {
              const minute = i * step
              const nearNow = days.includes(now.date) && Math.abs(minute - now.time) * scale < 15
              return (
                <span
                  key={minute}
                  data-minute={minute}
                  className={minute % 60 ? 'minor-tick' : 'hour-tick'}
                  style={{ top: minute * scale, visibility: nearNow ? 'hidden' : undefined }}
                >
                  {gridTime(minute)}
                </span>
              )
            })}
            {days.includes(now.date) && <b style={{ top: now.time * scale }}>{time(now.time)}</b>}
          </div>
          {strip(2, (date, index) => {
            const compression = Math.min(1, widths[index] / Math.max(1, lanes.get(date)!.minWidth))
            const {
              front,
              back,
              blocks,
              groups,
              cards,
              rects,
              bands,
              compactHeads,
              inherited,
              cardIndent,
            } = lanes.get(date)!
            const parts = visibleParts(previews, date)
            const dropTime = (e: React.DragEvent<HTMLDivElement>) =>
              clamp(quarter((e.clientY - e.currentTarget.getBoundingClientRect().top) / scale), 0, 1425)
            const { free: gaps, remaining } = gapsFor.get(date)!
            const minGap = data.settings[0].minGap || 0
            return (
              <div
                key={date}
                data-day={date}
                role="group"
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
                  if (
                    !e.dataTransfer.types.some(
                      (x) => x === 'application/x-mellorin' || x === 'application/x-mellorin-day',
                    )
                  )
                    return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  const a = dropTime(e)
                  const dragged = data.tasks.find(
                    (v) =>
                      v.id ===
                      document.querySelector('[data-drag-task]')?.getAttribute('data-drag-task'),
                  )
                  setDrop({
                    date,
                    start: a,
                    end:
                      a +
                      (dragged?.start != null || (dragged && dragged.duration !== 60)
                        ? dragged.duration
                        : (data.settings[0].defaultDuration ?? 60)),
                    mark: dragged ? mark(dragged.list) : 'solid',
                    title: t('Schedule here', 'Запланировать'),
                  })
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  setDrop(null)
                  const o = draggedOccurrence(data, e.dataTransfer)
                  if (o)
                    edit({
                      occ: o,
                      patch: {
                        date,
                        start: dropTime(e),
                        ...(layer ? { layer } : {}),
                        ...(o.start === null && (o.duration === 60 || o.duration >= 1440 || !o.duration)
                          ? { duration: data.settings[0].defaultDuration ?? 60 }
                          : {}),
                        ...(o.start === null && !o.reminder && o.kind !== 'note'
                          ? newReminder(data.settings[0])
                          : {}),
                      },
                    })
                }}
              >
                <DayMarkers data={data} actions={props.actions} day={date} free={gaps} />
                {minGap > 0 &&
                  remaining
                    .filter(([a, b]) => b - a >= minGap)
                    .map(([a, b]) => (
                      <div
                        key={a}
                        className="free-gap"
                        style={{ top: a * scale + 1, height: Math.max(9, (b - a) * scale - 2) }}
                      >
                        <button
                          title={spanLabel(a, b)}
                          aria-label={t('Free time ', 'Свободное время ') + spanLabel(a, b)}
                          onClick={() => props.planner(date, a)}
                        >
                          {b - a} {t('min', 'мин')}
                        </button>
                      </div>
                    ))}
                {blocks.back.map((b) => (
                  <div
                    className="block faded"
                    key={b.id}
                    aria-hidden="true"
                    data-mark={b.mark || mark(b.list)}
                    style={{ ...colors(b), top: b.start * scale, height: (b.end - b.start) * scale }}
                  />
                ))}
                {back.map((s) => {
                  const height = (s.end - s.start) * scale
                  const frame = { top: s.start * scale, height }
                  const meeting = meetings.get(s.occ.key)
                  return (
                    <Fragment key={s.occ.key}>
                      <span className="card-surface" aria-hidden="true" style={frame} />
                      <div
                        aria-hidden="true"
                        className="event faded"
                        data-meeting={meeting?.links[0].provider}
                        data-mark={mark(s.occ.list)}
                        style={{
                          ...colors(s.occ),
                          ...frame,
                          paddingBlock: Math.min(5, Math.max(0, (height - 15) / 2)),
                        }}
                      >
                        {meeting && <MeetingIcon provider={meeting.links[0].provider} />}
                        {meeting?.title ?? s.occ.title}
                      </div>
                    </Fragment>
                  )
                })}
                {bands.map(({ block: b, start, end, left, width }, i) => (
                  <div
                    key={b.id + '-' + i}
                    className={'band' + (movingKeys.has(b.id) ? ' moving' : '')}
                    aria-hidden="true"
                    data-mark={b.mark || mark(b.list)}
                    style={{
                      ...colors(b),
                      top: start * scale,
                      height: (end - start) * scale,
                      left: 'calc(' + left * 100 + '% + 2px)',
                      width: 'calc(' + width * 100 + '% - 4px)',
                    }}
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      startDrag(e, { date, zone: b })
                    }}
                  />
                ))}
                {groups.map(({ item: b, left, width }) => {
                  const compact = compactHeads.has(b.id)
                  const side = (inherited.get(b.id) || 0) * compression
                  return (
                    <div
                      key={b.id}
                      className={
                        'block ' +
                        (compact ? 'side-heading ' : '') +
                        (b.depth ? 'nested ' : '') +
                        (active?.key === b.id ? 'moving' : '')
                      }
                      data-mark={b.mark || mark(b.list)}
                      style={{
                        ...colors(b),
                        top: b.start * scale,
                        ...(compact ? { '--block-caption': cardHitSize * compression + 'px' } : {}),
                        height: Math.max(cardPitch, (b.end - b.start) * scale),
                        left: 'calc(' + left * 100 + '% + ' + (2 + side) + 'px)',
                        width: 'calc(' + width * 100 + '% - ' + (4 + side) + 'px)',
                      }}
                    >
                      <button
                        className="block-name"
                        aria-description={b.title + ' · ' + time(b.start) + '–' + time(b.end)}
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
                          {time(b.start)}–{time(b.end)}
                        </small>
                      </button>
                    </div>
                  )
                })}
                {cards.map(({ item: s, left, width, group, nesting, insetRect }) => {
                  const o = s.occ
                  const meeting = meetings.get(o.key)
                  const provider = meeting?.links[0].provider
                  const title = meeting?.title ?? o.title
                  const service =
                    meeting &&
                    (meeting.links.length > 1
                      ? t('Meeting links', 'Ссылки на встречу') + ' · ' + meeting.links.length
                      : meetingName(meeting.links[0], ru))
                  const header = group ? Math.max(0, cardPitch - (s.start - group.start) * scale) : 0
                  const inset =
                    group && !compactHeads.has(group.id) && nesting?.type !== 'inset' ? header : 0
                  const label =
                    title +
                    ' · ' +
                    time(o.start!) +
                    (o.duration ? '–' + time(o.start! + o.duration) : '')
                  const gutter = nesting?.type === 'inset' ? 4 : 0
                  const indent = cardIndent(group) * compression + gutter
                  const rect = insetRect ?? rects.get(s)!
                  const available = rect.height - inset
                  const short = insetRect ? available < 38 : (s.end - s.start) * scale - inset < 40
                  const compact = available < cardHitSize
                  const frame = {
                    top: rect.top + inset,
                    height: rect.height - inset,
                    left: 'calc(' + left * 100 + '% + ' + indent + 'px)',
                    width: 'calc(' + width * 100 + '% - ' + (indent + gutter + (group ? 5 : 3)) + 'px)',
                  }
                  // A containing meeting may share its lower half with another
                  // task. Use only its clear caption area for the Join action.
                  const host = nesting?.type === 'host' ? nesting : undefined
                  const headingOnly = host && (host.end - host.start) * scale < 38
                  const source = worked.source.get(o.key)
                  if (source)
                    return (
                      <div
                        key={o.key}
                        data-work-session={source.id}
                        className={
                          'event work-session ' +
                          (short ? 'brief ' : '') +
                          (compact ? 'compressed ' : '')
                        }
                        data-card-pattern={appearance.completed}
                        data-nesting={nesting?.type}
                        style={{
                          ...colors(o),
                          ...nestingStyle(nesting, scale, inset),
                          ...(compact && { '--compact-height': frame.height + 'px' }),
                          ...frame,
                        }}
                      >
                        <button
                          className="event-body"
                          disabled={props.editMode}
                          aria-label={t('Worked', 'Отработано') + ' · ' + label}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => open(source)}
                        >
                          <span className="event-title">{title}</span>
                          {!short && !headingOnly && (
                            <span className="event-time">
                              {t('Worked', 'Отработано')} {cardTime(o.start!, o.duration)}
                            </span>
                          )}
                        </button>
                      </div>
                    )
                  const join =
                    meeting?.links.length === 1 &&
                    !props.editMode &&
                    (!host || (host.end - host.start) * scale >= 76) &&
                    frame.height >= 28
                      ? meeting.links[0]
                      : undefined
                  const card = (
                    <div
                      data-key={o.key}
                      data-card-pattern={o.done ? appearance.completed : appearance.planned}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        props.actions.menu(o, e.clientX, e.clientY)
                      }}
                      className={
                        'event ' +
                        (props.selection.has(o.key) ? 'picked ' : '') +
                        (short ? 'brief ' : '') +
                        (compact ? 'compressed ' : '') +
                        (o.done ? 'completed ' : '') +
                        (movingKeys.has(o.key) ? 'moving ' : '') +
                        (available <= cardHitSize ? 'tiny ' : '') +
                        (available >= 56 ? 'tall ' : '')
                      }
                      data-preview={compact || short || headingOnly ? label : undefined}
                      data-mark={mark(o.list)}
                      data-kind={o.kind}
                      data-meeting={provider}
                      data-inline-join={join && frame.height < 61 ? '' : undefined}
                      data-room-lang={meeting ? (ru ? 'ru' : 'en') : undefined}
                      data-nesting={nesting?.type}
                      data-heading-only={headingOnly || undefined}
                      style={{
                        ...colors(o),
                        ...nestingStyle(nesting, scale, inset),
                        ...(compact && { '--compact-height': frame.height + 'px' }),
                        ...frame,
                      }}
                    >
                      <button
                        className="event-body"
                        aria-pressed={props.selection.has(o.key)}
                        aria-label={label}
                        aria-description={service}
                        onPointerDown={(e) => {
                          e.stopPropagation()
                          startDrag(e, { s, date })
                        }}
                        onClick={(e) => {
                          if (e.detail === 0) {
                            if (e.metaKey || e.ctrlKey || props.editMode) {
                              const keys = new Set(props.selection)
                              if (keys.has(o.key)) keys.delete(o.key)
                              else keys.add(o.key)
                              props.chooseMany(keys)
                            } else open(o)
                          }
                        }}
                      >
                        {provider && <MeetingIcon provider={provider} />}
                        <span className="event-title">{title}</span>
                        {(compact || headingOnly) && !meeting && appearance.time !== 'hidden' && (
                          <span className="brief-start" aria-hidden="true">
                            <span>{cardTime(o.start!, o.duration, true)}</span>
                          </span>
                        )}
                        {!short &&
                          !headingOnly &&
                          (appearance.time !== 'hidden' || o.showRepeatIcon) && (
                            <span className="event-time">
                              {cardTime(o.start!, o.duration)}
                              {o.showRepeatIcon && <Repeat2 size={11} />}
                            </span>
                          )}
                        {service && !short && nesting?.type !== 'host' && service !== title && (
                          <span className="meeting-service" aria-hidden="true">
                            {service}
                          </span>
                        )}
                      </button>
                      {join && <JoinMeeting link={join} grid />}
                      {o.kind === 'task' && appearance.completion !== 'hidden' && frame.height >= 16 && (
                        <button
                          type="button"
                          className={'tick' + (o.done ? ' done' : '')}
                          aria-label={t('Complete', 'Завершить') + ' ' + title}
                          aria-pressed={o.done}
                          onClick={() => complete(o)}
                        >
                          {o.done && <Check size={12} />}
                        </button>
                      )}
                      {s.offset === 0 && o.duration > 0 && (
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
                  return (
                    <Fragment key={o.key}>
                      {o.done && <span className="card-surface" aria-hidden="true" style={frame} />}
                      {card}
                    </Fragment>
                  )
                })}
                {props.suggestions
                  ?.filter((v) => v.date === date)
                  .map((slot) => {
                    const { occ, start, end, duration, key } = slot
                    const title = displayTitle(occ)
                    const rect = rects.get(slot)!
                    const compact = rect.height < cardHitSize
                    const label =
                      t('Proposed time', 'Предложенное время') +
                      ' · ' +
                      title +
                      ' · ' +
                      time(start) +
                      '–' +
                      time(end)
                    const s: Segment = {
                      date,
                      start,
                      end,
                      offset: 0,
                      occ: { ...occ, date, start, duration },
                    }
                    return (
                      <div
                        key={key}
                        className={
                          'event proposal ' +
                          (rect.height < 40 ? 'brief ' : '') +
                          (compact ? 'compressed ' : '') +
                          (movingKeys.has(key) ? 'moving' : '')
                        }
                        data-preview={compact ? label : undefined}
                        data-card-pattern={appearance.suggested}
                        data-kind="task"
                        style={{
                          ...colors(occ),
                          ...(compact && { '--compact-height': rect.height + 'px' }),
                          ...rect,
                        }}
                      >
                        <button
                          className="event-body"
                          aria-label={label}
                          onPointerDown={(e) => {
                            e.stopPropagation()
                            startDrag(e, { s, date })
                          }}
                          onClick={(e) => {
                            if (!e.detail) open(occ)
                          }}
                          onKeyDown={(e) => {
                            if (!e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return
                            e.preventDefault()
                            props.shiftSuggestion(
                              key,
                              date,
                              clamp(start + (e.key === 'ArrowDown' ? 15 : -15), 0, 1439),
                            )
                          }}
                        >
                          {rect.height >= 40 && appearance.time !== 'hidden' && (
                            <span className="event-time">{cardTime(start, duration)}</span>
                          )}
                          <span className="event-title">{title}</span>
                        </button>
                        <IconButton
                          className="proposal-skip"
                          label={t('Remove proposal', 'Убрать предложение') + ' · ' + title}
                          onClick={() => props.skipSuggestion(key)}
                        >
                          <X />
                        </IconButton>
                      </div>
                    )
                  })}
                {date === now.date && <div className="now-line" style={{ top: now.time * scale }} />}
                {parts.map((part, index) => {
                  const overlapsNow = conflictMinutes(front, part, movingKeys)
                  const width = part.width ?? 1,
                    left = part.left ?? 0
                  const rawHeight = (part.finish - part.begin) * scale
                  const height = Math.max(slotColors && rawHeight ? 2 : cardHitSize, rawHeight)
                  return (
                    <div
                      key={part.key || index}
                      className={'ghost' + (part.key !== active?.key ? ' secondary-ghost' : '')}
                      data-mark={part.mark}
                      data-draft={slotColors ? (height < 36 ? 'brief' : 'timed') : undefined}
                      style={{
                        ...slotColors,
                        top: part.begin * scale,
                        left: 'calc(' + left * 100 + '% + 1px)',
                        width: 'calc(' + width * 100 + '% - 2px)',
                        height,
                      }}
                    >
                      <strong>
                        {time(part.start)}
                        {part.end !== part.start && ' – ' + time(part.end)}
                      </strong>
                      <span>{part.title}</span>
                      {!!overlapsNow && (
                        <small>
                          {t('Overlap', 'Совпадение')} · {overlapsNow} {t('min', 'мин')}
                        </small>
                      )}
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
