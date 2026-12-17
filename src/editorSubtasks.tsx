import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, CornerDownLeft, Link2, Plus, Repeat2, Search, Square, X } from 'lucide-react'
import { closed, searchKey } from './lists'
import type { Occurrence, Task } from './model'
import { ChoiceSearch } from './AppSelect'
import { subtaskChoices } from './editorChanges'
import { IconButton, useText } from './ui'

type LinkProps = {
  tasks: Task[]
  owner: string
  list: string
  parent?: string
  link: (id: string) => void
}

function LinkPicker({ tasks, owner, list, parent, link, dismiss }: LinkProps & { dismiss: () => void }) {
  const { t, when, time } = useText()
  const [query, filter] = useState('')
  const candidates = useMemo(
    () => subtaskChoices(tasks, owner, list, parent),
    [tasks, owner, list, parent],
  )
  const byId = useMemo(() => new Map(tasks.map((row) => [row.id, row])), [tasks])
  const key = searchKey(query)
  // Keep the popup small even when a list contains thousands of tasks.
  const rows = []
  const limit = 40
  for (const item of candidates) {
    if (key && !searchKey(item.title).includes(key)) continue
    const group = item.parent && byId.get(item.parent)?.title
    const date =
      item.date && [when(item.date), item.start != null && time(item.start)].filter(Boolean).join(' ')
    const repeat = item.rule && t('Entire series', 'Вся серия')
    const layer = t('Layer ', 'Слой ') + item.layer
    const label = [item.title, group, date, repeat, layer].filter(Boolean).join(' · ')
    rows.push({ value: item.id, label })
    if (rows.length > limit) break
  }
  return (
    <>
      <div className="check-input editor-link-picker">
        <Search aria-hidden="true" />
        <ChoiceSearch
          label={t('Find a task in this list', 'Найти задачу в этом списке')}
          query={query}
          filter={filter}
          rows={rows.slice(0, limit)}
          choose={link}
          dismiss={dismiss}
        />
        <IconButton label={t('Close task search', 'Закрыть поиск задач')} onClick={dismiss}>
          <X />
        </IconButton>
      </div>
      {!rows.length && (
        <span role="status" className="hint">
          {t('No matching tasks in this list.', 'В этом списке нет подходящих задач.')}
        </span>
      )}
      {rows.length > limit && (
        <span role="status" className="hint">
          {t(
            'Showing the first 40. Type to narrow the results.',
            'Показаны первые 40. Уточните название для поиска.',
          )}
        </span>
      )}
    </>
  )
}

type SubtasksProps = LinkProps & {
  items: Occurrence[]
  date: Occurrence['date']
  pending?: string
  setPending: (title?: string) => void
  accept: () => void
  toggle: (item: Occurrence) => void
  open: (item: Occurrence) => void
  disabled: boolean
}

export function EditorSubtasks({
  items,
  date: parentDate,
  pending,
  setPending,
  accept,
  toggle,
  open,
  disabled,
  ...links
}: SubtasksProps) {
  const { t, time, when } = useText()
  const add = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const fromList = useRef<HTMLButtonElement>(null)
  const [choosing, choose] = useState(false)
  const focus = useRef<string | null>(null)
  const typing = pending !== undefined
  const wasTyping = useRef(typing)
  useLayoutEffect(() => {
    if (typing !== wasTyping.current) (typing ? input : add).current?.focus()
    wasTyping.current = typing
  }, [typing])
  useLayoutEffect(() => {
    if (choosing || !focus.current) return
    const target = fromList.current
      ?.closest('section')
      ?.querySelector<HTMLButtonElement>('[data-child="' + CSS.escape(focus.current) + '"]')
    focus.current = null
    const control = target || fromList.current
    control?.focus()
  }, [choosing])
  function finish(id?: string) {
    if (id && !disabled) links.link(id)
    focus.current = id || 'cancel'
    choose(false)
  }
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
        const date =
          item.date && !item.completedUndated && (parentDate !== item.date || item.start === null)
            ? when(item.date)
            : ''
        const schedule = [date, item.start !== null && time(item.start)].filter(Boolean).join(' · ')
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
              disabled={disabled}
              onClick={() => open(item)}
            >
              <span className={done ? 'editor-finished' : ''}>{item.title}</span>
              {item.recurring && <Repeat2 aria-label={t('Repeating task', 'Повторяющаяся задача')} />}
              {schedule && <small>{schedule}</small>}
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
        )
      })}
      {choosing ? (
        <LinkPicker {...links} link={finish} dismiss={() => finish()} />
      ) : typing ? (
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
        <div className="editor-child-actions">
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
          <button
            type="button"
            ref={fromList}
            className="text-button editor-attach"
            disabled={disabled}
            onClick={() => choose(true)}
            aria-label={t('Link existing task', 'Вложить существующую задачу')}
            title={t('Link existing task', 'Вложить существующую задачу')}
          >
            <Link2 aria-hidden="true" />
            {t('From list', 'Из списка')}
          </button>
        </div>
      )}
    </section>
  )
}
