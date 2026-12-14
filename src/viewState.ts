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
  day: Day,
  demo: boolean,
  selection: RefObject<string | undefined>,
  flush: RefObject<() => void>,
) {
  const disabled = !!position || demo
  const previous = useRef(day)
  const moved = useRef(() => {})
  const pending = useRef<number | undefined>(undefined)
  const next = useRef<CalendarPosition | undefined>(undefined)
  const current = useRef({ data, write, day })
  useLayoutEffect(() => {
    current.current = { data, write, day }
  }, [data, write, day])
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
    function read() {
      const { day, data } = current.current
      const el = document.querySelector<HTMLElement>('.grid-wrap')
      const previous = data.settings[0].viewport
      const visible = !!el?.clientHeight
      const mark = {
        day,
        recorded: today(),
        scroll: visible ? Math.max(0, el.scrollTop) : (previous?.scroll ?? data.settings[0].zoom * 7.5),
        left: visible ? Math.max(0, el.scrollLeft) : (previous?.left ?? 0),
        selected: selection.current,
      }
      next.current = mark
      window.clearTimeout(pending.current)
      pending.current = window.setTimeout(save, 165)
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
    const anchor = () => {
      read()
      save()
    }
    flush.current = save
    moved.current = anchor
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
    if (previous.current !== day) {
      previous.current = day
      if (!disabled) moved.current()
    }
  }, [day, disabled])
}
