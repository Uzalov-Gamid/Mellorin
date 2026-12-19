import { useRef, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { PanelRightOpen, Pencil, SquareArrowOutUpRight, Trash2, Unlink } from 'lucide-react'
import { useAnchoredPopup } from './useAnchoredPopup'
import { useText } from './ui'

export type ChildAction = 'panel' | 'rename' | 'detach' | 'remove'

function place(el: HTMLDivElement, target: HTMLElement) {
  const box = target.getBoundingClientRect()
  const above = box.bottom + 5 + el.offsetHeight > innerHeight - 8 && box.top > innerHeight - box.bottom
  const y = above ? box.top - el.offsetHeight - 4 : box.bottom + 4
  el.style.top = Math.max(8, Math.min(innerHeight - el.offsetHeight - 8, y)) + 'px'
  el.style.left =
    Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, box.right - el.offsetWidth)) + 'px'
}

export function SubtaskMenu({
  target,
  title,
  dock,
  stored,
  close,
  choose,
}: {
  target: HTMLButtonElement
  title: string
  dock: boolean
  stored: boolean
  close: () => void
  choose: (action: ChildAction) => void
}) {
  const { t } = useText()
  const menu = useRef<HTMLDivElement>(null)
  useAnchoredPopup(menu, target, close, place, true)
  const actions: [ChildAction, typeof Pencil, string][] = [
    [
      'panel',
      dock ? PanelRightOpen : SquareArrowOutUpRight,
      dock ? t('Open in panel', 'Открыть в панели') : t('Open subtask', 'Открыть подзадачу'),
    ],
    ['rename', Pencil, t('Rename', 'Переименовать')],
    ['detach', Unlink, t('Remove from parent', 'Отделить от родителя')],
    [
      'remove',
      Trash2,
      stored ? t('Move to Trash', 'Переместить в корзину') : t('Remove draft', 'Удалить черновик'),
    ],
  ]
  function navigate(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing) return
    const buttons = Array.from(e.currentTarget.querySelectorAll('button'))
    const index = buttons.findIndex((b) => b === document.activeElement)
    e.stopPropagation()
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.preventDefault()
      target.focus({ preventScroll: true })
      close()
      return
    }
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? buttons.length - 1
          : e.key === 'ArrowDown'
            ? (index + 1) % buttons.length
            : e.key === 'ArrowUp'
              ? (index + buttons.length - 1) % buttons.length
              : -1
    if (next < 0) return
    e.preventDefault()
    buttons[next].focus()
  }
  return createPortal(
    <div
      ref={menu}
      className="editor-subtask-menu"
      role="menu"
      aria-label={title}
      popover="manual"
      onKeyDown={navigate}
    >
      {actions.map(([key, Icon, text], i) => (
        <button
          type="button"
          key={key}
          role="menuitem"
          tabIndex={i === 0 ? 0 : -1}
          onClick={() => {
            close()
            choose(key)
          }}
        >
          <Icon size={15} aria-hidden="true" />
          {text}
        </button>
      ))}
    </div>,
    target.closest('dialog') || document.body,
  )
}
