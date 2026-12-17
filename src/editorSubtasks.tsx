import { useLayoutEffect, useRef } from 'react'
import { ChevronRight, CornerDownLeft, Plus, Repeat2, Square, X } from 'lucide-react'
import { closed } from './lists'
import type { Occurrence } from './model'
import { IconButton, useText } from './ui'

type SubtasksProps = {
  items: Occurrence[]
  pending?: string
  setPending: (title?: string) => void
  accept: () => void
  toggle: (item: Occurrence) => void
  open: (item: Occurrence) => void
  disabled: boolean
}

export function EditorSubtasks({
  items,
  pending,
  setPending,
  accept,
  toggle,
  open,
  disabled,
}: SubtasksProps) {
  const { t, time, when } = useText()
  const add = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const typing = pending !== undefined
  const wasTyping = useRef(typing)
  useLayoutEffect(() => {
    if (typing !== wasTyping.current) (typing ? input : add).current?.focus()
    wasTyping.current = typing
  }, [typing])
  function next() {
    if (pending?.trim()) {
      accept()
      input.current?.focus()
    } else setPending()
  }
  return (
    <section className="editor-subtasks" aria-label={t('Subtasks', 'Подзадачи')}>
      {items.map((item) => {
        const done = closed(item)
        const date = item.date && !item.completedUndated ? when(item.date) : ''
        return (
          <div className="editor-subtask" key={item.id}>
            <label>
              <input
                type="checkbox"
                aria-label={
                  (done ? t('Reopen', 'Вернуть') : t('Complete', 'Завершить')) + ' ' + item.title
                }
                checked={done}
                disabled={disabled}
                onChange={() => toggle(item)}
              />
            </label>
            <button
              type="button"
              className="editor-child"
              aria-label={item.title}
              data-child={item.id}
              onClick={() => open(item)}
            >
              <span className={done ? 'editor-finished' : ''}>{item.title}</span>
              {item.recurring && <Repeat2 aria-label={t('Repeating task', 'Повторяющаяся задача')} />}
              {date && (
                <small>
                  {date}
                  {item.start !== null && ' · ' + time(item.start)}
                </small>
              )}
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
        )
      })}
      {typing ? (
        <div className="check-input">
          <Square aria-hidden="true" />
          <input
            ref={input}
            type="text"
            aria-label={t('Subtask title', 'Название подзадачи')}
            maxLength={500}
            placeholder={t('Subtask title', 'Название подзадачи')}
            value={pending}
            onChange={(e) => setPending(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
              if (e.key !== 'Enter' && e.key !== 'Escape') return
              e.preventDefault()
              e.stopPropagation()
              if (e.repeat) return
              if (e.key === 'Escape') setPending()
              else next()
            }}
          />
          <IconButton
            label={t('Add and continue', 'Добавить и продолжить')}
            disabled={disabled || !pending.trim()}
            onClick={next}
          >
            <CornerDownLeft />
          </IconButton>
          <IconButton
            label={t('Cancel subtask input', 'Отменить ввод подзадачи')}
            onClick={() => setPending()}
          >
            <X />
          </IconButton>
        </div>
      ) : (
        <button
          type="button"
          ref={add}
          className="text-button editor-add-child"
          disabled={disabled}
          aria-label={t('Add subtask', 'Добавить подзадачу')}
          onClick={() => setPending('')}
        >
          <Plus aria-hidden="true" />
          {t('Add subtask', 'Подзадача')}
        </button>
      )}
    </section>
  )
}
