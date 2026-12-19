import { useLayoutEffect, useRef, type RefObject } from 'react'
import { clamp, HOUR_LEVELS, type Day, type Mode, type Prefs } from './model'
import { panStep, periodMotion, type PeriodEdges } from './periodMotion'
import './gridInteraction.css'

export function nearestZoom(value: number) {
  return HOUR_LEVELS.reduce((a, b) => (Math.abs(a - value) <= Math.abs(b - value) ? a : b))
}
export const rulerStep = (hour: number) => (hour >= 96 ? 15 : hour >= 56 ? 30 : 60)

// A trackpad can send a long tail of decreasing deltas after the fingers lift.
// A direction change or a distinct second impulse starts a new swipe immediately.
export function swipeTracker(preview?: (x: number) => void) {
  let distance = 0,
    last = 0,
    direction = 0,
    previous = 0,
    turned = false
  return (delta: number, stamp: number) => {
    const sign = Math.sign(delta),
      size = Math.abs(delta)
    if (!Number.isFinite(size)) return 0
    // A vertical report interrupts a partial swipe, but should not unlock
    // an already committed turn in the middle of trackpad momentum.
    if (!size) {
      distance = 0
      return 0
    }
    const elapsed = stamp - last
    if (turned && sign !== direction && size <= 3 && elapsed < 100) return 0
    // Distinguish a new stroke from a continuous decaying momentum tail.
    // Two quick flicks can start less than 100 ms apart on a Mac trackpad.
    const impulse =
      elapsed >= 72 ||
      (size >= 6 && size >= previous * 2 && previous <= 4) ||
      (elapsed >= 24 && size >= 15 && size >= previous * 2.5)
    if (sign !== direction || elapsed > 85 || (turned && impulse)) {
      distance = 0
      turned = false
    }
    direction = sign
    last = stamp
    previous = size
    if (turned) return 0
    distance += size
    // A flick that already crosses the threshold goes straight to the
    // incoming period. Do not shift the outgoing rows for a single frame.
    if (distance < 32) {
      preview?.(-direction * distance)
      return 0
    }
    turned = true
    return direction
  }
}

type Actions = {
  days: Day[]
  goNow: number
  mode: Mode
  zoom: number
  changeZoom: (value: number) => void
  navigate: (step: number) => void
}
type PinchEvent = Event & { scale?: number; clientY?: number }

export function useGridGestures(
  wrap: RefObject<HTMLDivElement | null>,
  options: Actions,
  { swipeNavigation = true, reduceMotion = false }: Pick<Prefs, 'swipeNavigation' | 'reduceMotion'>,
  edges: PeriodEdges,
  widths: number[],
) {
  const month = options.mode === 'month'
  const current = useRef(options)
  const previous = useRef(options.zoom)
  const motion = useRef<ReturnType<typeof periodMotion> | null>(null)
  const startDay = options.days[0]
  const lastPeriod = useRef({ day: startDay, mode: options.mode, widths })
  useLayoutEffect(() => {
    const old = lastPeriod.current
    lastPeriod.current = { day: startDay, mode: options.mode, widths }
    if (old.mode !== options.mode || old.widths.length !== widths.length) motion.current?.stop()
    else if (old.day !== startDay) motion.current?.arrive(options.mode, old.widths, widths)
  }, [startDay, options.mode, widths])
  const focus = useRef<{ hours: number; y: number } | null>(null)
  useLayoutEffect(() => {
    current.current = options
    const before = previous.current
    previous.current = options.zoom
    if (before === options.zoom) return
    const el = wrap.current,
      point = focus.current
    focus.current = null
    if (!el || month || !el.clientHeight) return
    const header = el.querySelector<HTMLElement>('.grid-header')?.offsetHeight || 0
    const y = point?.y ?? (el.clientHeight - header) / 2
    // Coordinates are relative to the beginning of the timed grid. A taller
    // all-day band must not displace the hour under the pointer.
    const hours = point?.hours ?? (el.scrollTop + y) / before
    el.scrollTop = hours * options.zoom - y
  })
  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const slide = periodMotion(el, reduceMotion, edges)
    motion.current = slide
    const tracker = () => swipeTracker((x) => slide.follow(x, true))
    let swipe = tracker()
    let touch:
      | {
          id: number
          x: number
          y: number
          time: number
          startTop: number
          pan: boolean
          axis?: 'x' | 'y'
        }
      | undefined
    let skipTap = false
    let pinch = 0
    // At low speeds a trackpad can go several frames between single pixels.
    // Keep that gesture continuous while leaving deliberate flicks immediate.
    const precisePause = 180
    let precise = false
    let horizontal = -Infinity
    let lastWheel = -Infinity,
      raw = 0
    const busy = () =>
      document.body.classList.contains('dragging') ||
      !!el.querySelector('.ghost,.all-ghost,.all-day-handle[data-resizing]') ||
      !!document.querySelector('.multi-rect,dialog[open],.tools-menu')
    function reset() {
      touch = undefined
      horizontal = -Infinity
      precise = false
      swipe = tracker()
      slide.stop()
    }
    function down(e: PointerEvent) {
      skipTap = false
      if (e.pointerType !== 'touch' || !e.isPrimary || pinch || busy()) {
        reset()
        return
      }
      const node = e.target as Element
      if (node.closest('.handle,.all-day-handle,.selecting')) return
      slide.stop()
      touch = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        time: e.timeStamp,
        startTop: el!.scrollTop,
        pan: !!node.closest('.event,.block-name'),
      }
    }
    function move(e: PointerEvent) {
      if (!touch || e.pointerId !== touch.id) return
      const x = e.clientX - touch.x
      const y = e.clientY - touch.y
      if (!touch.axis) {
        if (Math.hypot(x, y) < 6) return
        // A held card belongs to the event drag handler.
        if (e.timeStamp - touch.time >= 350 || busy()) {
          reset()
          return
        }
        touch.axis = Math.abs(x) > Math.abs(y) * 1.15 ? 'x' : 'y'
      }
      if (touch.axis === 'x') {
        if (swipeNavigation) slide.follow(x)
      }
      // Cards suppress native pan to support long-press dragging.
      else if (touch.pan) el!.scrollTop = touch.startTop - y
    }
    function up(e: PointerEvent) {
      if (!touch || e.pointerId !== touch.id) return
      const { x, axis } = touch
      touch = undefined
      if (!axis) return
      skipTap = true
      const distance = x - e.clientX
      if (swipeNavigation && axis === 'x' && Math.abs(distance) >= 42 && !busy())
        slide.turn(
          current.current.mode === 'week'
            ? panStep(lastPeriod.current.widths, distance)
            : Math.sign(distance),
          current.current.navigate,
        )
      else slide.settle()
    }
    function preventTap(e: MouseEvent) {
      if (!skipTap || !e.detail) return
      skipTap = false
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') reset()
    }
    function adjust(value: number, y?: number) {
      const size = nearestZoom(value)
      const opts = current.current
      if (size === opts.zoom || !el) return
      const top =
        el.querySelector<HTMLElement>('.grid-header')?.getBoundingClientRect().bottom ??
        el.getBoundingClientRect().top
      const end = el.getBoundingClientRect().bottom
      const offset = y !== undefined && y >= top && y <= end ? y - top : Math.max(0, (end - top) / 2)
      focus.current = { y: offset, hours: (el.scrollTop + offset) / opts.zoom }
      opts.changeZoom(size)
    }
    function wheel(event: WheelEvent) {
      if (!el || touch) return
      const gap = event.timeStamp - horizontal
      const x = Math.abs(event.deltaX)
      const y = Math.abs(event.deltaY)
      // A one-pixel diagonal is common after a horizontal gesture has begun.
      const jitter = event.deltaMode === 0 && x === y && x > 0 && x <= 2 && gap < precisePause
      if (!event.metaKey && !event.ctrlKey && x <= y && !jitter) {
        if (event.deltaY) swipe(0, event.timeStamp)
        return
      }
      if (event.metaKey || event.ctrlKey) {
        if (!el.clientHeight || busy()) return
        if (month || !event.deltaY) return
        event.preventDefault()
        if (pinch) return
        reset()
        const base = event.timeStamp - lastWheel < 180 ? raw : current.current.zoom
        const pixels =
          event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1)
        raw = clamp(
          base * Math.exp(-pixels * 0.014),
          HOUR_LEVELS[0],
          HOUR_LEVELS[HOUR_LEVELS.length - 1],
        )
        lastWheel = event.timeStamp
        adjust(raw, event.clientY)
        return
      }
      // Week and multi-day always fit. Avoid forced layout on every pixel
      // and reserve actual horizontal overflow for the scrollable month.
      if (!swipeNavigation || pinch || busy() || (month && el.scrollWidth > el.clientWidth + 3)) return
      event.preventDefault()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientWidth : 1
      const dx = event.deltaX * unit
      const { mode, navigate } = current.current
      if (gap >= (precise ? precisePause : 85)) precise = Math.abs(dx) < 8
      horizontal = event.timeStamp
      if (mode === 'week' || mode === 'multi' || (mode === 'day' && precise)) {
        if (
          slide.pan(
            dx,
            lastPeriod.current.widths,
            navigate,
            precise ? precisePause : 85,
            mode === 'week',
          )
        )
          return
      }
      const direction = swipe(dx, event.timeStamp)
      if (direction) slide.turn(direction, navigate)
    }
    function start(event: Event) {
      if (month || busy()) return
      event.preventDefault()
      reset()
      pinch = current.current.zoom
      lastWheel = -Infinity
    }
    function change(event: PinchEvent) {
      if (!pinch) return
      event.preventDefault()
      if (event.scale && Number.isFinite(event.scale) && event.scale > 0)
        adjust(pinch * event.scale, event.clientY)
    }
    function end(event: Event) {
      if (!pinch) return
      event.preventDefault()
      pinch = 0
    }
    const passive = { passive: false }
    el.addEventListener('pointerdown', down, true)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', reset)
    el.addEventListener('click', preventTap, true)
    window.addEventListener('blur', reset)
    window.addEventListener('keydown', escape)
    el.addEventListener('wheel', wheel, passive)
    el.addEventListener('gesturestart', start, passive)
    el.addEventListener('gesturechange', change, passive)
    el.addEventListener('gestureend', end, passive)
    return () => {
      motion.current = null
      slide.dispose()
      el.removeEventListener('pointerdown', down, true)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', reset)
      el.removeEventListener('click', preventTap, true)
      window.removeEventListener('blur', reset)
      window.removeEventListener('keydown', escape)
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('gesturestart', start)
      el.removeEventListener('gesturechange', change)
      el.removeEventListener('gestureend', end)
    }
  }, [wrap, month, swipeNavigation, reduceMotion, edges, options.mode, options.goNow])
}
