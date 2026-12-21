import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useText } from './ui'

// The preferred width is independent of the width available right now.
// Keep the preview local and save only the final pointer position.
export function RightPanelDivider({
  host,
  controls,
  label,
  initial,
  minimum,
  value,
  maximum,
  save,
}: {
  host: string
  controls: string
  label: string
  initial: number
  minimum: number
  value?: number
  maximum: number
  save: (width?: number) => void
}) {
  const { t } = useText()
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; x: number; width: number } | null>(null)
  const [preview, setPreview] = useState<number>()
  const clamp = (n: number) => Math.min(maximum, Math.max(minimum, Math.round(n)))
  const width = clamp(preview ?? value ?? initial)
  useLayoutEffect(() => {
    const panel = ref.current!.closest<HTMLElement>(host)!
    panel.style.setProperty('--panel-width', width + 'px')
  }, [host, width])
  const cancel = () => {
    const id = drag.current?.id
    drag.current = null
    if (id !== undefined && ref.current?.hasPointerCapture(id)) ref.current.releasePointerCapture(id)
    setPreview(undefined)
  }
  useEffect(() => {
    window.addEventListener('blur', cancel)
    return () => window.removeEventListener('blur', cancel)
  }, [])
  return (
    <div
      ref={ref}
      className="right-panel-grip"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-controls={controls}
      aria-label={label}
      aria-valuemin={minimum}
      aria-valuemax={maximum}
      aria-valuenow={width}
      aria-description={t(
        'Drag or use ← and → to resize. Double-click or Enter to reset.',
        'Потяните или нажмите ← и → для изменения ширины. Двойной щелчок или Enter для сброса.',
      )}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary || drag.current) return
        e.preventDefault()
        e.currentTarget.focus({ preventScroll: true })
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { id: e.pointerId, x: e.clientX, width }
      }}
      onPointerMove={(e) => {
        const start = drag.current
        if (start?.id === e.pointerId) setPreview(clamp(start.width + start.x - e.clientX))
      }}
      onPointerUp={(e) => {
        const start = drag.current
        if (start?.id !== e.pointerId) return
        const next = clamp(start.width + start.x - e.clientX)
        cancel()
        if (next !== start.width) save(next)
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onDoubleClick={() => save(undefined)}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return
        if (e.key === 'Escape' && drag.current) cancel()
        else if (drag.current) return
        else if (e.key === 'Enter') save(undefined)
        else if (e.key === 'Home') save(minimum)
        else if (e.key === 'End') save(maximum)
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          const next = clamp(width + (e.key === 'ArrowLeft' ? 1 : -1) * (e.shiftKey ? 1 : 10))
          if (next !== width) save(next)
        } else return
        e.preventDefault()
        e.stopPropagation()
      }}
    />
  )
}
