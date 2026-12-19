import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { today, type Snapshot, type Day, type CalendarPosition } from './model'
import { position } from './windows'
import { sameRecord } from './storage'

export function restorePosition(s: Snapshot) {
  const saved = s.settings[0].viewport
  return position || (saved?.recorded === today() ? saved : undefined)
}

// Save intentional scrolling and navigation. The initial scroll into view must
// never create a database or change the revision in a fresh second window.
export function useViewState(
  data: Snapshot,
  write: (s: Snapshot) => void,
  location: { day: Day; rollingWeek: boolean },
  demo: boolean,
  selection: RefObject<string | undefined>,
  flush: RefObject<() => void>,
  deferSwipe: boolean,
) {
  const disabled = !!position || demo
  const previous = useRef(location)
  const moved = useRef<(delay: number) => void>(() => {})
  const pending = useRef<number | undefined>(undefined)
  const next = useRef<CalendarPosition | undefined>(undefined)
  const current = useRef({ data, write, location })
  useLayoutEffect(() => {
    current.current = { data, write, location }
  }, [data, write, location])
  useEffect(() => {
    if (disabled) return
    function save() {
      const mark = next.current
      window.clearTimeout(pending.current)
      pending.current = undefined
      next.current = undefined
      const { data, write } = current.current
      const p = data.settings[0]
      if (!mark || sameRecord(p.viewport, mark)) return
      write({ ...data, settings: [{ ...p, viewport: mark }] })
    }
    function read(delay = 165) {
      const {
        location: { day, rollingWeek },
        data,
      } = current.current
      const el = document.querySelector<HTMLElement>('.grid-wrap')
      const previous = data.settings[0].viewport
      const visible = !!el?.clientHeight
      const mark = {
        day,
        ...(rollingWeek && { rollingWeek }),
        recorded: today(),
        scroll: visible ? Math.max(0, el.scrollTop) : (previous?.scroll ?? data.settings[0].zoom * 7.5),
        left: visible ? Math.max(0, el.scrollLeft) : (previous?.left ?? 0),
        selected: selection.current,
      }
      next.current = mark
      window.clearTimeout(pending.current)
      if (delay) pending.current = window.setTimeout(save, delay)
      else save()
    }
    let interactive = false
    const action = (ev: Event) => {
      if (ev.target instanceof Element && ev.target.closest('.calendar-main,.sidebar,.grid-wrap'))
        interactive = true
    }
    const scroll = (ev: Event) => {
      if (
        interactive &&
        ev.target instanceof HTMLElement &&
        ev.target.matches('.grid-wrap') &&
        ev.target.clientHeight
      )
        read()
    }
    flush.current = () => {
      // A close request can arrive between painting the new day and the
      // passive navigation effect below. Capture that day before shutdown.
      if (previous.current !== current.current.location) {
        previous.current = current.current.location
        read(0)
      } else save()
    }
    moved.current = read
    document.addEventListener('pointerdown', action, true)
    document.addEventListener('keydown', action, true)
    document.addEventListener('wheel', action, { capture: true, passive: true })
    document.addEventListener('gesturestart', action, { capture: true, passive: true })
    document.addEventListener('scroll', scroll, true)
    return () => {
      flush.current = () => {}
      window.clearTimeout(pending.current)
      moved.current = () => {}
      document.removeEventListener('pointerdown', action, true)
      document.removeEventListener('keydown', action, true)
      document.removeEventListener('wheel', action, true)
      document.removeEventListener('gesturestart', action, true)
      document.removeEventListener('scroll', scroll, true)
    }
  }, [disabled, flush, selection])
  useEffect(() => {
    if (previous.current !== location) {
      previous.current = location
      // The desktop close handler flushes this pending mark before waiting
      // for SQLite. Web reloads, buttons and keys keep immediate saves.
      if (!disabled) moved.current(deferSwipe ? 320 : 0)
    }
  }, [location, disabled, deferSwipe])
}
