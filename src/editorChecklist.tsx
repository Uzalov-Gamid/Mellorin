import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Ellipsis,
  GripVertical,
  ListTree,
  Plus,
  Trash2,
} from 'lucide-react'
import { reordered } from './editorModel'
import { type Check, id } from './model'
import { IconButton, useText } from './ui'

type Props = {
  checks: Check[]
  change: (items: Check[]) => void
  step: string
  setStep: (value: string) => void
  convert?: (item: Check) => boolean
  disabled: boolean
}

type Drag = { from: number; over: number; pointer: number }

export function EditorChecklist({ checks, change, step, setStep, convert, disabled }: Props) {
  const { t } = useText()
  const root = useRef<HTMLElement>(null)
  const [options, show] = useState<string>()
  const [collapsed, collapse] = useState(false)
  const folded = collapsed && !!checks.length && checks.every((item) => item.title.trim())
  const [position, setPosition] = useState('')
  const [drag, setDrag] = useState<Drag>()
  const [announcement, announce] = useState('')
  const focus = useRef<{ index: number; target: string } | null>(null)
  const destination = Number(position) - 1
  const valid = Number.isInteger(destination) && destination >= 0 && destination < checks.length
  const add = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    const next = focus.current
    if (!next) return
    focus.current = null
    const row = root.current?.querySelectorAll('[data-check-row]')[next.index]
    const el = row?.querySelector<HTMLElement>(next.target) ?? add.current
    el?.focus({ preventScroll: true })
    el?.scrollIntoView({ block: 'nearest' })
    if (el instanceof HTMLInputElement && el.classList.contains('check-position')) el.select()
  }, [checks, options])

  // Pointer capture keeps a touch drag on the grip. Escape, a lost pointer
  // or a drop outside the list leaves the draft unchanged.
  const moving = !!drag
  useLayoutEffect(() => {
    if (!moving) return
    function cancel(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setDrag(undefined)
    }
    document.addEventListener('keydown', cancel, true)
    return () => document.removeEventListener('keydown', cancel, true)
  }, [moving])

  function changeCheck(index: number, patch: Partial<Check>) {
    change(checks.map((row, i) => (index === i ? { ...row, ...patch } : row)))
  }
  function saveItem() {
    if (!step.trim() || checks.length >= 500) return
    change([...checks, { id: id(), title: step.trim(), done: false }])
    setStep('')
    add.current?.focus()
  }
  function toggle(index: number) {
    const item = checks[index]
    const open = options !== item.id
    setPosition(String(index + 1))
    show(open ? item.id : undefined)
    focus.current = { index, target: open && checks.length > 1 ? '.check-position' : '.check-actions' }
  }
  function move(from: number, to: number) {
    if (disabled || to < 0 || to >= checks.length) return
    if (from === to) {
      if (options) toggle(from)
      return
    }
    show(undefined)
    focus.current = { index: to, target: '.check-grip' }
    change(reordered(checks, from, to - from))
    announce(t('Moved to position ', 'Новая позиция ') + (to + 1) + ' / ' + checks.length)
  }
  function remove(index: number) {
    show(undefined)
    focus.current = { index: Math.min(index, checks.length - 2), target: '.check-title' }
    change(checks.filter((_, n) => n !== index))
  }

  function pointer(e: PointerEvent<HTMLButtonElement>, commit: boolean) {
    if (!drag || drag.pointer !== e.pointerId) return
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-check-row]')
    const over = hit && root.current?.contains(hit) ? Number(hit.dataset.checkRow) : -1
    if (commit) {
      setDrag(undefined)
      move(drag.from, over)
    } else {
      if (over !== drag.over) setDrag({ ...drag, over })
      const scroller = root.current?.closest('.dialog-content')
      if (scroller) {
        const box = scroller.getBoundingClientRect()
        if (e.clientY < box.top + 20) scroller.scrollTop -= 12
        if (e.clientY > box.bottom - 20) scroller.scrollTop += 12
      }
    }
  }

  return (
    <section className="editor-checks" ref={root} aria-label={t('Checklist', 'Чек-лист')}>
      {checks.length > 0 && (
        <button
          type="button"
          className="editor-progress"
          aria-expanded={!folded}
          tabIndex={0}
          disabled={checks.some((item) => !item.title.trim())}
          onClick={() => {
            show(undefined)
            collapse(!folded)
          }}
        >
          <strong>{t('Checklist', 'Чек-лист')}</strong>
          <span>
            {checks.filter((item) => item.done).length} / {checks.length}
          </span>
          <ChevronDown aria-hidden="true" />
        </button>
      )}
      <span className="sr" aria-live="polite">
        {announcement}
      </span>
      {!folded &&
        checks.map((item, i) => {
          const active = options === item.id
          const title = item.title.trim()
          const side =
            drag?.over === i && i !== drag.from ? (i < drag.from ? 'before' : 'after') : undefined
          return (
            <div
              className="editor-check"
              key={item.id}
              data-check-row={i}
              data-drop={side}
              data-dragging={drag?.from === i || undefined}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey) return
                if (active && e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  toggle(i)
                } else if (e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
                  e.preventDefault()
                  e.stopPropagation()
                  move(i, i + (e.key === 'ArrowUp' ? -1 : 1))
                }
              }}
            >
              <div className="check-input">
                {checks.length > 1 && (
                  <IconButton
                    className="check-grip"
                    tabIndex={0}
                    label={t('Reorder item', 'Переместить пункт') + ' ' + (i + 1)}
                    disabled={disabled}
                    aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        if (!e.repeat) toggle(i)
                      }
                    }}
                    onPointerDown={(e) => {
                      if (e.button || !e.isPrimary || disabled) return
                      e.currentTarget.setPointerCapture(e.pointerId)
                      show(undefined)
                      setDrag({ from: i, over: i, pointer: e.pointerId })
                    }}
                    onPointerMove={(e) => pointer(e, false)}
                    onPointerUp={(e) => pointer(e, true)}
                    onLostPointerCapture={() => setDrag(undefined)}
                    onClick={(e) => {
                      if (!e.detail) toggle(i)
                    }}
                  >
                    <GripVertical />
                  </IconButton>
                )}
                <input
                  type="checkbox"
                  checked={item.done}
                  aria-label={item.title || t('Complete item', 'Отметить пункт')}
                  onChange={() => changeCheck(i, { done: !item.done })}
                />
                <input
                  type="text"
                  className="check-title"
                  required
                  value={item.title}
                  aria-label={t('Checklist item', 'Пункт чек-листа')}
                  onChange={(e) => changeCheck(i, { title: e.target.value })}
                />
                {checks.length > 1 && (
                  <div className="check-arrows">
                    <IconButton
                      label={t('Move item up', 'Переместить выше')}
                      disabled={disabled || !i}
                      onClick={() => move(i, i - 1)}
                    >
                      <ArrowUp />
                    </IconButton>
                    <IconButton
                      label={t('Move item down', 'Переместить ниже')}
                      disabled={disabled || i === checks.length - 1}
                      onClick={() => move(i, i + 1)}
                    >
                      <ArrowDown />
                    </IconButton>
                  </div>
                )}
                <IconButton
                  className="check-actions"
                  tabIndex={0}
                  label={t('Item actions', 'Действия с пунктом') + ' ' + (i + 1)}
                  aria-expanded={active}
                  disabled={disabled}
                  onClick={() => toggle(i)}
                >
                  <Ellipsis />
                </IconButton>
              </div>
              {active && (
                <div
                  className="check-tools"
                  role="group"
                  aria-label={t('Checklist actions', 'Действия с пунктом')}
                >
                  {checks.length > 1 && (
                    <div className="check-to">
                      <label>
                        {t('Move to position', 'На позицию')}
                        <input
                          className="check-position"
                          inputMode="numeric"
                          value={position}
                          onChange={(e) => setPosition(e.target.value)}
                          onKeyDown={(e) => {
                            if (
                              e.key === 'Enter' &&
                              !e.nativeEvent.isComposing &&
                              !e.metaKey &&
                              !e.ctrlKey
                            ) {
                              e.preventDefault()
                              if (valid) move(i, destination)
                            }
                          }}
                        />
                      </label>
                      <span>/ {checks.length}</span>
                      <button
                        type="button"
                        className="text-button"
                        disabled={!valid || disabled}
                        onClick={() => move(i, destination)}
                      >
                        {t('Move', 'Переместить')}
                      </button>
                    </div>
                  )}
                  {convert && (
                    <button
                      type="button"
                      tabIndex={0}
                      className="text-button"
                      disabled={disabled || !title || title.length > 500}
                      aria-description={
                        title.length > 500
                          ? t(
                              'Shorten the title to 500 characters',
                              'Сократите название до 500 символов',
                            )
                          : undefined
                      }
                      onClick={() => {
                        if (convert(item)) {
                          remove(i)
                          announce(t('Converted to subtask', 'Пункт стал подзадачей'))
                        }
                      }}
                    >
                      <ListTree />
                      {t('Convert to subtask', 'Сделать подзадачей')}
                    </button>
                  )}
                  <button
                    type="button"
                    tabIndex={0}
                    className="text-button remove"
                    disabled={disabled}
                    onClick={() => remove(i)}
                  >
                    <Trash2 />
                    {t('Remove item', 'Убрать пункт')}
                  </button>
                </div>
              )}
            </div>
          )
        })}
      {!folded && checks.length < 500 && (
        <div className="check-input check-add">
          <IconButton label={t('Add item', 'Добавить пункт')} disabled={!step.trim()} onClick={saveItem}>
            <Plus />
          </IconButton>
          <input
            ref={add}
            aria-label={t('Add a checklist item', 'Добавить пункт в чек-лист')}
            placeholder={t('Add a checklist item', 'Добавить пункт в чек-лист')}
            value={step}
            onChange={(e) => setStep(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.metaKey && !e.ctrlKey) {
                e.preventDefault()
                saveItem()
              }
            }}
          />
        </div>
      )}
    </section>
  )
}
