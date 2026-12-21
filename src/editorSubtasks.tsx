import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Circle, Ellipsis, CornerDownLeft, Link2, Plus, Repeat2, Search, X } from 'lucide-react'
import { closed, searchKey } from './lists'
import { SubtaskMenu, type ChildAction } from './editorSubtaskMenu'
import { displayTitle } from './meeting'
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

export const taskChoiceLimit = 40

// Use the same result labels and cap for both directions of a relation.
export function TaskSearch({
  tasks,
  candidates,
  link,
  dismiss,
  parentChoice,
}: {
  tasks: Task[]
  candidates: Task[]
  link: (id: string) => void
  dismiss: () => void
  parentChoice?: { value: string; blur: () => void }
}) {
  const { t, when, time } = useText()
  const [query, filter] = useState('')
  const byId = useMemo(() => new Map(tasks.map((row) => [row.id, row])), [tasks])
  const key = searchKey(query)
  // Keep the popup small even when a list contains thousands of tasks.
  const rows = []
  if (parentChoice && !key) rows.push({ value: '', label: t('None', 'Нет') })
  for (const item of candidates) {
    if (key && !searchKey(item.title).includes(key)) continue
    const parent = item.parent && byId.get(item.parent)
    const group = parent && displayTitle(parent)
    const date =
      item.date && [when(item.date), item.start != null && time(item.start)].filter(Boolean).join(' ')
    const repeat = item.rule && !parentChoice && t('Entire series', 'Вся серия')
    const layer = t('Layer ', 'Слой ') + item.layer
    const label = [displayTitle(item), group, date, repeat, layer].filter(Boolean).join(' · ')
    rows.push({ value: item.id, label })
    if (rows.length > taskChoiceLimit) break
  }
  return (
    <>
      <div className={parentChoice ? 'editor-link-picker' : 'check-input editor-link-picker'}>
        {!parentChoice && <Search aria-hidden="true" />}
        <ChoiceSearch
          id={parentChoice ? 'parent-task' : undefined}
          current={parentChoice?.value}
          blur={parentChoice?.blur}
          label={
            parentChoice
              ? t('Parent task', 'Родительская задача')
              : t('Find a task in this list', 'Найти задачу в этом списке')
          }
          query={query}
          filter={filter}
          rows={rows.slice(0, taskChoiceLimit)}
          choose={link}
          dismiss={dismiss}
        />
        {!parentChoice && (
          <IconButton
            tabIndex={0}
            label={t('Close task search', 'Закрыть поиск задач')}
            onClick={dismiss}
          >
            <X />
          </IconButton>
        )}
      </div>
      {!rows.length && (
        <span role="status" className="hint">
          {t('No matching tasks in this list.', 'В этом списке нет подходящих задач.')}
        </span>
      )}
      {rows.length > taskChoiceLimit && (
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

function LinkPicker({ tasks, owner, list, parent, link, dismiss }: LinkProps & { dismiss: () => void }) {
  const candidates = useMemo(
    () => subtaskChoices(tasks, owner, list, parent),
    [tasks, owner, list, parent],
  )
  return <TaskSearch tasks={tasks} candidates={candidates} link={link} dismiss={dismiss} />
}

type SubtasksProps = LinkProps & {
  items: Occurrence[]
  date: Occurrence['date']
  pending?: string
  setPending: (title?: string) => void
  accept: () => void
  toggle: (item: Occurrence) => void
  open: (item: Occurrence, action?: ChildAction) => void
  canDock: boolean
  stored: (id: string) => boolean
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
  canDock,
  stored,
  disabled,
  ...links
}: SubtasksProps) {
  const { t, time, when } = useText()
  const add = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const fromList = useRef<HTMLButtonElement>(null)
  const [choosing, choose] = useState(false)
  const [menu, showMenu] = useState<{ id: string; target: HTMLButtonElement }>()
  function actions(id: string, row: HTMLElement) {
    const target = row.querySelector<HTMLButtonElement>('.subtask-actions')
    if (target && !disabled) showMenu({ id, target })
  }
  const focus = useRef<string | null>(null)
  const typing = pending !== undefined
  const wasTyping = useRef(typing)
  useLayoutEffect(() => {
    if (typing !== wasTyping.current) (typing ? input : add).current?.focus()
    wasTyping.current = typing
    if (typing && document.activeElement === input.current)
      input.current?.scrollIntoView({ block: 'nearest' })
  }, [typing, items.length])
  useLayoutEffect(() => {
    if (choosing || focus.current === null) return
    const target =
      focus.current &&
      fromList.current
        ?.closest('section')
        ?.querySelector<HTMLButtonElement>('[data-child="' + CSS.escape(focus.current) + '"]')
    focus.current = null
    const control = target || fromList.current
    control?.focus()
  }, [choosing])
  function finish(id?: string) {
    if (id && !disabled) links.link(id)
    focus.current = id ?? ''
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
      {items.length > 0 && (
        <div className="editor-progress">
          <strong>{t('Subtasks', 'Подзадачи')}</strong>
          <span>
            {items.filter(closed).length} / {items.length}
          </span>
        </div>
      )}
      {items.map((item) => {
        const done = closed(item)
        const title = displayTitle(item)
        const date =
          item.date && !item.completedUndated && (parentDate !== item.date || item.start === null)
            ? when(item.date)
            : ''
        const schedule = [date, item.start !== null && time(item.start)].filter(Boolean).join(' · ')
        return (
          <div
            className="editor-subtask"
            key={item.id}
            onContextMenu={(e) => {
              e.preventDefault()
              e.stopPropagation()
              actions(item.id, e.currentTarget)
            }}
            onKeyDown={(e) => {
              if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
                e.preventDefault()
                e.stopPropagation()
                actions(item.id, e.currentTarget)
              }
            }}
          >
            <label>
              <input
                type="checkbox"
                tabIndex={0}
                aria-label={(done ? t('Reopen', 'Вернуть') : t('Complete', 'Завершить')) + ' ' + title}
                checked={done}
                disabled={disabled}
                onChange={() => toggle(item)}
              />
            </label>
            <button
              type="button"
              tabIndex={0}
              className="editor-child"
              aria-label={title}
              data-child={item.id}
              aria-keyshortcuts="Shift+F10"
              disabled={disabled}
              onClick={() => open(item)}
            >
              <span className={done ? 'editor-finished' : ''}>{title}</span>
              {item.showRepeatIcon && (
                <Repeat2 aria-label={t('Repeating task', 'Повторяющаяся задача')} />
              )}
              {schedule && <small>{schedule}</small>}
            </button>
            <IconButton
              tabIndex={-1}
              className="subtask-actions"
              label={t('Subtask actions', 'Действия с подзадачей') + ' · ' + title}
              disabled={disabled}
              aria-haspopup="menu"
              aria-expanded={menu?.id === item.id}
              onClick={(e) =>
                showMenu(menu?.id === item.id ? undefined : { id: item.id, target: e.currentTarget })
              }
            >
              <Ellipsis size={15} />
            </IconButton>
            {!disabled && menu?.id === item.id && (
              <SubtaskMenu
                target={menu.target}
                title={title}
                dock={canDock}
                stored={stored(item.id)}
                close={() => showMenu(undefined)}
                choose={(action) => open(item, action)}
              />
            )}
          </div>
        )
      })}
      {choosing ? (
        <LinkPicker {...links} link={finish} dismiss={() => finish()} />
      ) : typing ? (
        <div className="check-input">
          <Circle aria-hidden="true" />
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
            tabIndex={0}
            label={t('Add and continue', 'Добавить и продолжить')}
            disabled={disabled || !pending.trim()}
            onClick={next}
          >
            <CornerDownLeft />
          </IconButton>
          <IconButton
            tabIndex={0}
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
            tabIndex={0}
            ref={add}
            className="text-button editor-add-child"
            disabled={disabled}
            aria-label={t('Add subtask', 'Добавить подзадачу')}
            onClick={() => setPending('')}
          >
            <Plus aria-hidden="true" />
            {t('Add subtask', 'Добавить подзадачу')}
          </button>
          <button
            type="button"
            tabIndex={0}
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
