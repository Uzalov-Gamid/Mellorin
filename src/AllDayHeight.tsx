import { useLayoutEffect, useRef } from 'react'
import { useText } from './ui'
import { daySize, useSizeMenu } from './preferencesSize'
import './allDayHeight.css'

const { min: minimum, step } = daySize

type Props = { value?: number; save: (value: number | undefined) => void }
type Drag = { id: number; y: number; start: number }

export function AllDayHeight({ value, save }: Props) {
  const { t, ru } = useText()
  const ref = useRef<HTMLDivElement>(null)
  const commit = useRef(save)
  const menu = useSizeMenu('day', value, save)
  useLayoutEffect(() => {
    commit.current = save
  }, [save])

  useLayoutEffect(() => {
    const handle = ref.current
    const header = handle?.parentElement
    const row = header?.querySelector<HTMLElement>('.all-head')
    const viewport = header?.closest<HTMLElement>('.grid-wrap')
    if (!handle || !header || !row || !viewport) return

    const controller = new AbortController()
    const options = { signal: controller.signal }
    let drag: Drag | undefined
    let preview: number | undefined
    let maximum = minimum
    let saved = value
    const clamp = (n: number) => Math.min(maximum, Math.max(minimum, Math.round(n)))
    const size = () => clamp(row.clientHeight)

    // The preference keeps its original size if a smaller window limits it.
    // Preview only changes the local grid until the pointer is released.
    const paint = () => {
      const requested = preview ?? saved
      if (requested === undefined) row.style.removeProperty('--all-day-height')
      else row.style.setProperty('--all-day-height', clamp(requested) + 'px')
      const pixels = requested === undefined ? size() : clamp(requested)
      handle.setAttribute('aria-valuenow', String(pixels))
      handle.setAttribute(
        'aria-valuetext',
        (requested === undefined ? (ru ? 'Автоматически, ' : 'Automatic, ') : '') +
          pixels +
          (ru ? ' пикс.' : ' px'),
      )
    }
    const measure = () => {
      const height = viewport.clientHeight
      const fixed = header.offsetHeight - row.clientHeight
      maximum = Math.max(minimum, Math.min(Math.floor(height * 0.55), height - fixed - minimum))
      row.style.setProperty('--all-day-limit', maximum + 'px')
      handle.setAttribute('aria-valuemax', String(maximum))
      paint()
    }
    const accept = (next: number | undefined) => {
      if (next === saved) return
      saved = next
      paint()
      commit.current(next)
    }
    const stop = () => {
      if (!drag) return
      const id = drag.id
      drag = undefined
      preview = undefined
      handle.removeAttribute('data-resizing')
      if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id)
      paint()
    }
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !e.isPrimary || drag) return
      e.preventDefault()
      e.stopPropagation()
      // WebKit can match :focus-visible after programmatic pointer focus.
      handle.setAttribute('data-pointer', '')
      handle.focus({ preventScroll: true })
      handle.setPointerCapture(e.pointerId)
      drag = { id: e.pointerId, y: e.clientY, start: size() }
      handle.setAttribute('data-resizing', '')
    }
    const move = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return
      const next = clamp(drag.start + e.clientY - drag.y)
      preview = next === drag.start ? undefined : next
      paint()
    }
    const end = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return
      move(e)
      // Keep the preview in place when releasing the pointer. Restoring the
      // previous height first forces a second layout of the entire time grid.
      if (preview !== undefined) accept(preview)
      stop()
    }
    const cancel = (e: PointerEvent) => {
      if (drag?.id === e.pointerId) stop()
    }
    const reset = () => {
      stop()
      accept(undefined)
    }
    const key = (e: KeyboardEvent) => {
      handle.removeAttribute('data-pointer')
      if (e.altKey || e.ctrlKey || e.metaKey) return
      if (e.key === 'Escape' && drag) stop()
      else if (drag) return
      else if (e.key === 'Enter') reset()
      else if (e.key === 'Home') accept(minimum)
      else if (e.key === 'End') accept(maximum)
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const before = size()
        const next = clamp(before + (e.key === 'ArrowDown' ? 1 : -1) * (e.shiftKey ? 1 : step))
        if (next !== before) accept(next)
      } else return
      e.preventDefault()
      e.stopPropagation()
    }

    row.setAttribute('data-resizable', '')
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    observer.observe(header)
    handle.addEventListener('pointerdown', down, options)
    handle.addEventListener('pointermove', move, options)
    handle.addEventListener('pointerup', end, options)
    handle.addEventListener('pointercancel', cancel, options)
    handle.addEventListener('lostpointercapture', cancel, options)
    handle.addEventListener('dblclick', reset, options)
    handle.addEventListener('keydown', key, options)
    handle.addEventListener(
      'blur',
      () => {
        handle.removeAttribute('data-pointer')
        stop()
      },
      options,
    )
    window.addEventListener('blur', stop, options)
    return () => {
      controller.abort()
      observer.disconnect()
      stop()
      row.removeAttribute('data-resizable')
      row.style.removeProperty('--all-day-height')
      row.style.removeProperty('--all-day-limit')
    }
  }, [value, ru])

  return (
    <>
      <div
        ref={ref}
        className="all-day-handle"
        {...menu.trigger}
        onKeyDown={menu.keyboard}
        role="separator"
        tabIndex={0}
        aria-label={t('All-day row height', 'Высота строки «Весь день»')}
        aria-orientation="horizontal"
        aria-valuemin={minimum}
        aria-description={t(
          'Drag or use ↑ and ↓ to resize. Right-click or Shift+F10 for sizes. Double-click or Enter to reset.',
          'Потяните или нажмите ↑ и ↓ для изменения высоты. Правый щелчок или Shift+F10 открывает меню. Двойной щелчок или Enter вернёт авторазмер.',
        )}
      />
      {menu.popup}
    </>
  )
}
