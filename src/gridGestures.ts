import { useLayoutEffect, useRef, type RefObject } from 'react'
import { clamp, HOUR_LEVELS } from './model'

export function nearestZoom(value: number) {
  return HOUR_LEVELS.reduce((a, b) => (Math.abs(a - value) <= Math.abs(b - value) ? a : b))
}
export const rulerStep = (hour: number) => (hour >= 96 ? 15 : hour >= 56 ? 30 : 60)

// A trackpad can send a long tail of decreasing deltas after the fingers lift.
// A direction change or a distinct second impulse starts a new swipe immediately.
export function swipeTracker() {
  let distance = 0,
    last = 0,
    direction = 0,
    previous = 0,
    turned = false
  return (delta: number, stamp: number) => {
    const sign = Math.sign(delta),
      size = Math.abs(delta)
    if (!size || !Number.isFinite(size)) return 0
    const elapsed = stamp - last
    if (
      sign !== direction ||
      elapsed > 170 ||
      (turned && size >= 15 && size > previous * 3 && (previous <= 3 || elapsed >= 30))
    ) {
      distance = 0
      turned = false
    }
    direction = sign
    last = stamp
    previous = size
    if (turned) return 0
    distance += size
    if (distance < 55) return 0
    turned = true
    return direction
  }
}

type Actions = { zoom: number; changeZoom: (value: number) => void; navigate: (step: number) => void }
type PinchEvent = Event & { scale?: number; clientY?: number }

export function useGridGestures(
  wrap: RefObject<HTMLDivElement | null>,
  options: Actions,
  month: boolean,
) {
  const current = useRef(options)
  const previous = useRef(options.zoom)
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
    const swipe = swipeTracker()
    let pinch = 0
    let lastWheel = -Infinity,
      raw = 0
    const busy = () =>
      !!el.querySelector('.ghost,.all-ghost') || !!document.querySelector('.multi-rect,dialog[open]')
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
      if (!el || !el.clientHeight || busy()) return
      if (event.metaKey || event.ctrlKey) {
        if (month || !event.deltaY) return
        event.preventDefault()
        if (pinch) return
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
      if (
        pinch ||
        el.scrollWidth > el.clientWidth + 3 ||
        Math.abs(event.deltaX) <= Math.abs(event.deltaY)
      )
        return
      event.preventDefault()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientWidth : 1
      const direction = swipe(event.deltaX * unit, event.timeStamp)
      if (direction) current.current.navigate(direction)
    }
    function start(event: Event) {
      if (month || busy()) return
      event.preventDefault()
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
    el.addEventListener('wheel', wheel, passive)
    el.addEventListener('gesturestart', start, passive)
    el.addEventListener('gesturechange', change, passive)
    el.addEventListener('gestureend', end, passive)
    return () => {
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('gesturestart', start)
      el.removeEventListener('gesturechange', change)
      el.removeEventListener('gestureend', end)
    }
  }, [wrap, month])
}
