import { useCallback, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  MoveHorizontal,
  MoveVertical,
  RotateCcw,
} from 'lucide-react'
import { useAnchoredPopup } from './useAnchoredPopup'
import { useText } from './ui'
import { macWindow } from './windowChrome'
import './preferencesSize.css'

export const sidebarSize = { min: 176, max: 360, initial: 328, step: 10 }
export const daySize = { min: 24, initial: 34, step: 20 }

type Dimension = 'sidebar' | 'day'
type Apply = (next: number | undefined) => void
type Anchor = { target: HTMLElement; x?: number; y?: number }

function SizePopup({
  anchor,
  axis,
  saved,
  save,
  close,
}: {
  anchor: Anchor
  axis: Dimension
  saved?: number
  save: Apply
  close: () => void
}) {
  const { t } = useText()
  const ref = useRef<HTMLDivElement>(null)
  const { target, x, y } = anchor
  const side = axis === 'sidebar'
  const title = side ? t('Sidebar', 'Боковая панель') : t('All-day row', 'Строка «Весь день»')
  const spec = side ? sidebarSize : daySize
  // The automatic sidebar width depends on the active workspace. The all-day
  // row also adjusts to its content and viewport. Prefer the actual divider
  // when mounted, falling back to the preference in views without one.
  const divider =
    target.getAttribute('role') === 'separator'
      ? target
      : document.querySelector(side ? '.sidebar-grip' : '.all-day-handle')
  const current = Number(divider?.getAttribute('aria-valuenow')) || saved || spec.initial
  const maximum = Number(divider?.getAttribute('aria-valuemax')) || (side ? sidebarSize.max : 65535)
  const place = useCallback(
    (el: HTMLDivElement, trigger: HTMLElement) => {
      const rect = trigger.getBoundingClientRect()
      const margin = 8
      const left =
        x ?? (side && trigger.getAttribute('role') === 'separator' ? rect.right + margin : rect.left)
      const topEdge = macWindow ? 44 : margin
      const limit = innerHeight - margin - el.offsetHeight
      const below = y ?? (rect.height > 100 ? rect.top + rect.height / 2 : rect.bottom + 5)
      const above = (y ?? rect.top) - el.offsetHeight - 5
      const top = below > limit && above >= topEdge ? above : below
      el.style.left = Math.max(margin, Math.min(left, innerWidth - margin - el.offsetWidth)) + 'px'
      el.style.top = Math.max(topEdge, Math.min(top, limit)) + 'px'
    },
    [x, y, side],
  )
  useAnchoredPopup(ref, target, close, place, true)
  function leave() {
    close()
    target.focus({ preventScroll: true })
  }
  function apply(next: number | undefined) {
    leave()
    save(next)
  }
  function keys(e: KeyboardEvent<HTMLDivElement>) {
    e.stopPropagation()
    if (e.key === 'Tab') {
      leave()
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      leave()
      return
    }
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
    if (!items.length) return
    const at = items.findIndex((item) => item === document.activeElement)
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? items.length - 1
          : e.key === 'ArrowDown'
            ? (at + 1) % items.length
            : e.key === 'ArrowUp'
              ? (at + items.length - 1) % items.length
              : -1
    if (next < 0) return
    e.preventDefault()
    items[next]?.focus()
  }
  const options = [
    {
      label: side ? t('Narrower', 'Уже') : t('Shorter', 'Ниже'),
      icon: side ? ArrowLeft : ArrowUp,
      disabled: current <= spec.min,
      next: Math.max(spec.min, current - spec.step),
    },
    {
      label: side ? t('Wider', 'Шире') : t('Taller', 'Выше'),
      icon: side ? ArrowRight : ArrowDown,
      disabled: current >= maximum,
      next: Math.min(maximum, current + spec.step),
    },
    {
      label: t('Reset size', 'Сбросить размер'),
      icon: RotateCcw,
      disabled: saved == null,
      next: undefined,
    },
  ]
  const first = options.findIndex((item) => !item.disabled)
  return createPortal(
    <div
      ref={ref}
      className="pref-size-menu"
      popover="manual"
      role="menu"
      aria-label={title}
      onKeyDown={keys}
    >
      <strong tabIndex={first === -1 ? 0 : undefined}>{title}</strong>
      {options.map(({ label, icon: Icon, disabled, next }, index) => (
        <button
          key={label}
          type="button"
          role="menuitem"
          tabIndex={first === index ? 0 : -1}
          disabled={disabled}
          onClick={() => apply(next)}
        >
          <Icon size={15} aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>,
    target.closest('dialog') ?? document.body,
  )
}

export function useSizeMenu(axis: Dimension, saved: number | undefined, save: Apply) {
  const [anchor, setAnchor] = useState<Anchor>()
  const close = () => setAnchor(undefined)
  function context(e: MouseEvent<HTMLElement>) {
    e.preventDefault()
    e.stopPropagation()
    setAnchor({ target: e.currentTarget, x: e.clientX, y: e.clientY })
  }
  function keyboard(e: KeyboardEvent<HTMLElement>) {
    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
    e.preventDefault()
    e.stopPropagation()
    setAnchor({ target: e.currentTarget })
  }
  return {
    trigger: { 'aria-haspopup': 'menu' as const, 'aria-expanded': !!anchor, onContextMenu: context },
    keyboard,
    toggle: (e: MouseEvent<HTMLElement>) => setAnchor(anchor ? undefined : { target: e.currentTarget }),
    popup: anchor && <SizePopup anchor={anchor} axis={axis} saved={saved} save={save} close={close} />,
  }
}

export function SizeButton({
  axis,
  saved,
  save,
  disabled,
}: {
  axis: Dimension
  saved?: number
  save: Apply
  disabled?: boolean
}) {
  const { t } = useText()
  const menu = useSizeMenu(axis, saved, save)
  const Icon = axis === 'sidebar' ? MoveHorizontal : MoveVertical
  const title =
    axis === 'sidebar'
      ? t('Sidebar width', 'Ширина боковой панели')
      : t('All-day row height', 'Высота строки «Весь день»')
  const status = saved == null ? t('Automatic', 'Автоматически') : t('Custom', 'Вручную')
  return (
    <>
      <button
        className="pref-size-button"
        type="button"
        aria-label={title}
        title={title + ' · ' + status}
        aria-description={status}
        disabled={disabled}
        {...menu.trigger}
        onClick={menu.toggle}
        onKeyDown={menu.keyboard}
      >
        <Icon aria-hidden="true" size={16} />
      </button>
      {menu.popup}
    </>
  )
}
