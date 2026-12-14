import { choiceOpen } from './AppSelect'
import { useEffect, useRef, type RefObject } from 'react'
import { clamp } from './model'
import './selection.css'

export function edgeScroll(el: HTMLElement, x: number, y: number) {
  const box = el.getBoundingClientRect()
  if (x < box.left || x > box.right || y < box.top || y > box.bottom) return false
  const head = el.querySelector('.grid-header')?.getBoundingClientRect().bottom ?? box.top
  const ruler = box.left + (el.querySelector('.hour-labels')?.clientWidth || 0)
  const speed = (v: number, lo: number, hi: number) =>
    v > hi - 24
      ? Math.ceil((v - hi + 24) * 0.5)
      : v < lo + 24
        ? Math.floor(Math.max(-24, v - lo - 24) * 0.5)
        : 0
  const { scrollLeft, scrollTop } = el
  el.scrollLeft += speed(x, ruler, box.right)
  el.scrollTop += speed(y, head, box.bottom)
  return el.scrollLeft !== scrollLeft || el.scrollTop !== scrollTop
}

type Options = {
  enabled: boolean
  edit: boolean
  selected: Set<string>
  change: (keys: Set<string>) => void
}

// Capture before React's card drag. A drag on an already selected card
// belongs to the group-move handler. Touch scrolling remains available.
export function useSelection(ref: RefObject<HTMLDivElement | null>, options: Options, month: boolean) {
  const latest = useRef(options)
  latest.current = options
  useEffect(() => {
    const view = ref.current
    if (!view || !options.enabled) return
    let cancel: (() => void) | undefined
    let skip = false
    const prevent = (ev: MouseEvent) => {
      if (skip) {
        ev.stopImmediatePropagation()
        ev.preventDefault()
        skip = false
      }
    }
    const start = (event: PointerEvent) => {
      const { selected, edit, change } = latest.current
      const element = event.target as HTMLElement
      if (event.button !== 0 || !event.isPrimary || event.altKey || cancel) return
      const lane = element.closest<HTMLElement>('.day-cell,.all-cell,.month-cell')
      if (!lane || element.closest('dialog,.desk-marker-dot,.handle,.block-name,.count-pill')) return
      skip = false
      const item = element.closest<HTMLElement>('[data-key]')?.dataset.key
      const modifier = event.metaKey || event.ctrlKey || event.shiftKey
      const group = item && selected.size > 1 && selected.has(item) && !modifier
      if (!modifier && (!edit || group)) {
        if (selected.size && !group) change(new Set())
        return
      }
      event.stopImmediatePropagation()
      event.preventDefault()
      const box = document.createElement('div')
      box.setAttribute('aria-hidden', 'true')
      box.className = 'multi-rect'
      document.body.append(box)
      const origin = lane.getBoundingClientRect()
      const dx = event.clientX - origin.left,
        dy = event.clientY - origin.top
      const elements = [...view.querySelectorAll<HTMLElement>('[data-key]')].filter(
        (row) => !!row.dataset.key,
      )
      const base = event.shiftKey ? new Set(selected) : new Set<string>()
      const listeners = new AbortController()
      const opts = { capture: true, signal: listeners.signal }
      let x = event.clientX,
        y = event.clientY,
        drawn = false,
        frame = 0,
        last = new Set<string>()
      const render = () => {
        if (!drawn) return
        const rect = lane.getBoundingClientRect()
        const viewport = view.getBoundingClientRect()
        const top = view.querySelector('.grid-header')?.getBoundingClientRect().bottom || viewport.top
        const left = clamp(Math.min(rect.left + dx, x), viewport.left, viewport.right)
        const right = clamp(Math.max(rect.left + dx, x), viewport.left, viewport.right)
        const y0 = lane.matches('.all-cell') ? rect.top + dy : Math.max(top, rect.top + dy)
        const a = clamp(Math.min(y0, y), viewport.top, viewport.bottom)
        const b = clamp(Math.max(y0, y), viewport.top, viewport.bottom)
        Object.assign(box.style, {
          display: 'block',
          left: left + 'px',
          width: Math.max(1, right - left) + 'px',
          top: a + 'px',
          height: Math.max(1, b - a) + 'px',
        })
        const keys = new Set(base)
        for (const row of elements) {
          if (!row.isConnected) continue
          const r = row.getBoundingClientRect()
          const header = row.closest('.all-cell')
          const yMin = header ? Math.min(rect.top + dy, y) : Math.max(top, Math.min(rect.top + dy, y))
          const yMax = header ? Math.min(top, Math.max(rect.top + dy, y)) : Math.max(rect.top + dy, y)
          if (
            r.width &&
            r.height &&
            r.right > left &&
            r.left < right &&
            r.bottom > yMin &&
            r.top < yMax &&
            yMax > yMin
          )
            keys.add(row.dataset.key!)
        }
        for (const row of elements) row.classList.toggle('marquee-hit', keys.has(row.dataset.key!))
        last = keys
      }
      const repeat = () => {
        frame = 0
        if (drawn && edgeScroll(view, x, y)) {
          render()
          frame = requestAnimationFrame(repeat)
        }
      }
      const move = (e: PointerEvent) => {
        if (e.pointerId !== event.pointerId) return
        x = e.clientX
        y = e.clientY
        if (!drawn && Math.hypot(x - event.clientX, y - event.clientY) < 4) return
        drawn = true
        render()
        if (!frame) frame = requestAnimationFrame(repeat)
      }
      const end = (accept: boolean) => {
        listeners.abort()
        cancelAnimationFrame(frame)
        box.remove()
        elements.forEach((row) => row.classList.remove('marquee-hit'))
        cancel = undefined
        skip = true
        setTimeout(() => {
          skip = false
        }, 0)
        if (accept) {
          if (!drawn) {
            last = new Set(selected)
            if (item) {
              if (last.has(item)) last.delete(item)
              else last.add(item)
            } else last.clear()
          }
          change(last)
        }
      }
      cancel = () => end(false)
      window.addEventListener('blur', cancel, opts)
      document.addEventListener(
        'keydown',
        (e) => {
          if (e.key === 'Escape' && !e.defaultPrevented && !choiceOpen()) {
            e.preventDefault()
            e.stopImmediatePropagation()
            end(false)
          }
        },
        opts,
      )
      document.addEventListener('pointermove', move, opts)
      document.addEventListener(
        'pointerup',
        (e) => {
          if (e.pointerId === event.pointerId) {
            move(e)
            end(true)
          }
        },
        opts,
      )
      document.addEventListener('pointercancel', cancel, opts)
    }
    view.addEventListener('pointerdown', start, true)
    view.addEventListener('click', prevent, true)
    return () => {
      cancel?.()
      view.removeEventListener('pointerdown', start, true)
      view.removeEventListener('click', prevent, true)
    }
  }, [ref, options.enabled, month])
}
