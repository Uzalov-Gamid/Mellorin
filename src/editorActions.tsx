import { useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Bookmark, Clock3, Copy, Ellipsis, Trash2 } from 'lucide-react'
import { IconButton, useText } from './ui'
import { useAnchoredPopup } from './useAnchoredPopup'

type Command = {
  icon: typeof Bookmark
  label: string
  run: () => void
  disabled: boolean
  danger?: boolean
}

export function EditorActions({
  invalid,
  stale,
  templates,
  duplicate,
  sessions,
  remove,
}: {
  invalid: boolean
  stale: boolean
  templates: () => void
  sessions?: () => void
  duplicate?: () => void
  remove?: () => void
}) {
  const { t } = useText()
  const [target, setTarget] = useState<HTMLButtonElement>()
  const actions: Command[] = [
    { icon: Bookmark, label: t('Templates', 'Шаблоны'), run: templates, disabled: invalid },
  ]
  if (duplicate)
    actions.push({ icon: Copy, label: t('Duplicate', 'Дублировать'), run: duplicate, disabled: invalid })
  if (sessions)
    actions.push({
      icon: Clock3,
      label: t('Work sessions', 'Рабочие сессии'),
      run: sessions,
      disabled: invalid || stale,
    })
  if (remove)
    actions.push({
      icon: Trash2,
      label: t('Move to Trash', 'Переместить в корзину'),
      run: remove,
      disabled: stale,
      danger: true,
    })

  return (
    <div className="editor-utilities">
      <IconButton
        tabIndex={0}
        label={t('More actions', 'Другие действия')}
        aria-haspopup="menu"
        aria-expanded={!!target}
        disabled={actions.every((a) => a.disabled)}
        onClick={(e) => setTarget(target ? undefined : e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setTarget(e.currentTarget)
          }
        }}
      >
        <Ellipsis />
      </IconButton>
      {target && <ActionMenu target={target} actions={actions} close={() => setTarget(undefined)} />}
    </div>
  )
}

function position(el: HTMLDivElement, target: HTMLElement) {
  const rect = target.getBoundingClientRect()
  const y = rect.top >= el.offsetHeight + 12 ? rect.top - el.offsetHeight - 4 : rect.bottom + 4
  el.style.top = Math.max(8, Math.min(innerHeight - el.offsetHeight - 8, y)) + 'px'
  el.style.left =
    Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, rect.right - el.offsetWidth)) + 'px'
}

function ActionMenu({
  target,
  actions,
  close,
}: {
  target: HTMLButtonElement
  actions: Command[]
  close: () => void
}) {
  const { t } = useText()
  const box = useRef<HTMLDivElement>(null)
  useAnchoredPopup(box, target, close, position, true)
  const first = actions.findIndex((a) => !a.disabled)
  function leave() {
    close()
    target.focus({ preventScroll: true })
  }
  function navigate(e: KeyboardEvent<HTMLDivElement>) {
    e.stopPropagation()
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.preventDefault()
      leave()
      return
    }
    const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
    const at = rows.findIndex((b) => b === document.activeElement)
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? rows.length - 1
          : e.key === 'ArrowDown'
            ? (at + 1) % rows.length
            : e.key === 'ArrowUp'
              ? (at + rows.length - 1) % rows.length
              : -1
    if (next >= 0) {
      e.preventDefault()
      rows[next].focus()
    }
  }
  return createPortal(
    <div
      className="editor-task-actions"
      role="menu"
      aria-label={t('Task actions', 'Действия с задачей')}
      ref={box}
      popover="manual"
      onKeyDown={navigate}
    >
      {actions.map(({ label, icon: Icon, run, disabled, danger }, i) => (
        <button
          type="button"
          role="menuitem"
          className={danger ? 'remove' : undefined}
          tabIndex={i === first ? 0 : -1}
          key={label}
          disabled={disabled}
          onClick={() => {
            leave()
            run()
          }}
        >
          <Icon size={15} aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>,
    target.closest('dialog') || document.body,
  )
}
