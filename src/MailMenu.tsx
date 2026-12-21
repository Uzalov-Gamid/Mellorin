import { useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Ellipsis, type LucideIcon } from 'lucide-react'
import { IconButton } from './ui'
import { useAnchoredPopup } from './useAnchoredPopup'
import { macWindow } from './windowChrome'

type Item = {
  icon: LucideIcon
  label: string
  press: () => void
  danger?: boolean
  detail?: string
  disabled?: boolean
}

function position(el: HTMLDivElement, target: HTMLElement) {
  const rect = target.getBoundingClientRect()
  const top =
    rect.bottom + el.offsetHeight + 12 > innerHeight ? rect.top - el.offsetHeight - 5 : rect.bottom + 5
  el.style.top = Math.max(macWindow ? 44 : 8, top) + 'px'
  el.style.left =
    Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, rect.right - el.offsetWidth)) + 'px'
}

function Menu({
  target,
  items,
  close,
  label,
  caption,
  note,
}: {
  target: HTMLElement
  items: Item[]
  close: () => void
  label: string
  caption?: string
  note?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  useAnchoredPopup(ref, target, close, position, true)
  function leave() {
    close()
    target.focus({ preventScroll: true })
  }
  function keyboard(e: KeyboardEvent<HTMLDivElement>) {
    e.stopPropagation()
    if (e.key === 'Tab' || e.key === 'Escape') {
      if (e.key === 'Escape') e.preventDefault()
      leave()
      return
    }
    const rows = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const index = rows.findIndex((row) => row === document.activeElement)
    const next =
      e.key === 'ArrowDown'
        ? (index + 1) % rows.length
        : e.key === 'ArrowUp'
          ? (index + rows.length - 1) % rows.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? rows.length - 1
              : -1
    if (next < 0) return
    e.preventDefault()
    rows[next]?.focus()
  }
  return createPortal(
    <div
      ref={ref}
      className={'mail-menu' + (caption ? ' mail-remove-menu' : '')}
      role="menu"
      aria-label={label}
      popover="manual"
      onKeyDown={keyboard}
    >
      {caption && <p>{caption}</p>}
      {items.map(({ label, icon: Icon, press, danger, detail, disabled }, i) => (
        <button
          key={label}
          type="button"
          role="menuitem"
          disabled={disabled}
          aria-label={label}
          className={danger ? 'mail-danger' : ''}
          tabIndex={i === 0 ? 0 : -1}
          onClick={() => {
            leave()
            press()
          }}
        >
          <Icon aria-hidden="true" />
          {detail ? (
            <span>
              {label}
              <small>{detail}</small>
            </span>
          ) : (
            label
          )}
        </button>
      ))}
      {note && <p>{note}</p>}
    </div>,
    target.closest('dialog') ?? document.body,
  )
}

export function MailMenu({
  items,
  label,
  disabled,
  icon: Icon = Ellipsis,
  caption,
  note,
}: {
  items: Item[]
  label: string
  disabled?: boolean
  icon?: LucideIcon
  caption?: string
  note?: string
}) {
  const [target, setTarget] = useState<HTMLElement>()
  return (
    <>
      <IconButton
        label={label}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={!!target}
        onClick={(e) => setTarget(target ? undefined : e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setTarget(e.currentTarget)
          }
        }}
      >
        <Icon />
      </IconButton>
      {target && (
        <Menu
          items={items}
          caption={caption}
          note={note}
          target={target}
          label={label}
          close={() => setTarget(undefined)}
        />
      )}
    </>
  )
}
