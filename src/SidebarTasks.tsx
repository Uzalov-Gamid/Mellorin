import { useState } from 'react'
import { CalendarDays, Check, ChevronDown, Clock3, FileText, Repeat2, X } from 'lucide-react'
import { type Snapshot, type Day, type Occurrence, type List } from './model'
import { type TaskActions } from './taskActions'
import { catalogue, closed, searchable, searchKey } from './lists'
import { IconButton, useText } from './ui'
import { listColor } from './colors'
import { displayTitle } from './meeting'

// Build a single index for all expanded lists. A moved occurrence can live in
// another list than its master, so keep the series until catalogue resolves it.
export function previewRows(
  data: Snapshot,
  day: Day,
  expanded: Set<string>,
  query: string,
  undated: boolean,
) {
  const groups = new Map<string, Occurrence[]>()
  const matchingLists = new Set<string>()
  const filtering = query !== '' || undated
  if (!filtering && !expanded.size) return groups
  if (query)
    for (const list of data.lists) {
      if (!list.archived && searchKey(list.title).includes(query)) matchingLists.add(list.id)
    }
  const tasks = filtering
    ? data.tasks
    : data.tasks.filter((task) => expanded.has(task.list) || task.rule)
  for (const entry of catalogue({ ...data, tasks }, 'all', day)) {
    if (closed(entry) || (undated && entry.date) || (!filtering && !expanded.has(entry.list))) continue
    if (query && !matchingLists.has(entry.list) && !searchable(entry).includes(query)) continue
    const entries = groups.get(entry.list)
    if (entries) entries.push(entry)
    else groups.set(entry.list, [entry])
  }
  for (const list of matchingLists) if (!undated && !groups.has(list)) groups.set(list, [])
  return groups
}

const step = 15
export function SidebarTasks({
  list,
  items,
  actions,
  draft,
  type,
  submit,
  cancel,
}: {
  list: List
  items: Occurrence[]
  actions: TaskActions
  draft?: string
  type: (text: string) => void
  submit: () => void
  cancel: () => void
}) {
  const { t, when, time } = useText()
  const [limit, setLimit] = useState(step)
  function stopTyping(from: HTMLElement) {
    from
      .closest('.sidebar-list')
      ?.querySelector<HTMLButtonElement>('.sidebar-add')
      ?.focus({ preventScroll: true })
    cancel()
  }
  return (
    <div
      className="sidebar-tasks"
      role="group"
      aria-label={t('Tasks in ', 'Задачи в списке · ') + list.title}
    >
      {draft !== undefined && (
        <form
          className="sidebar-new-task"
          onSubmit={(e) => {
            e.preventDefault()
            if (draft.trim()) {
              submit()
              e.currentTarget.querySelector('input')?.focus({ preventScroll: true })
            }
          }}
        >
          <span className="sidebar-task-box" aria-hidden="true" />
          <input
            maxLength={500}
            placeholder={t('New task', 'Новая задача')}
            aria-label={t('Task title in ', 'Название задачи · ') + list.title}
            value={draft}
            onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Escape') {
                e.stopPropagation()
                e.preventDefault()
                stopTyping(e.currentTarget)
              }
            }}
          />
          {draft.trim() ? (
            <button
              type="submit"
              className="icon"
              aria-label={t('Save task to ', 'Сохранить задачу · ') + list.title}
            >
              <Check />
            </button>
          ) : (
            <IconButton
              tabIndex={0}
              label={t('Cancel adding to ', 'Отменить добавление · ') + list.title}
              onClick={(e) => stopTyping(e.currentTarget)}
            >
              <X />
            </IconButton>
          )}
        </form>
      )}
      {!items.length && draft === undefined && (
        <p className="sidebar-empty">{t('No open tasks', 'Нет открытых задач')}</p>
      )}
      {items.slice(0, limit).map((item) => {
        const title = displayTitle(item)
        const date = item.date ? when(item.date) : ''
        const timeText = item.start === null ? '' : time(item.start)
        const description = [date, timeText, item.showRepeatIcon ? t('Repeating', 'Повторяется') : '']
          .filter(Boolean)
          .join(' · ')
        return (
          <div
            key={item.key}
            className="sidebar-task"
            data-id={item.id}
            draggable
            onDragStart={(e) => {
              if ((e.target as HTMLElement).closest('.icon,.sidebar-complete')) {
                e.preventDefault()
                return
              }
              e.currentTarget.dataset.dragTask = item.id
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('application/x-mellorin', item.id)
              e.dataTransfer.setData('application/x-mellorin-key', item.key)
            }}
            onDragEnd={(e) => {
              delete e.currentTarget.dataset.dragTask
            }}
            onContextMenu={(e) => {
              e.preventDefault()
              actions.menu(item, e.clientX, e.clientY)
            }}
          >
            {item.kind === 'task' ? (
              <button
                type="button"
                className="sidebar-complete"
                style={{ '--list-color': listColor(list) } as React.CSSProperties}
                tabIndex={0}
                aria-label={t('Complete in sidebar · ', 'Завершить в панели · ') + title}
                onClick={(e) => {
                  if (e.detail === 0 && !item.recurring) {
                    const row = e.currentTarget.closest('.sidebar-task')
                    const next =
                      row?.nextElementSibling?.querySelector<HTMLButtonElement>('.sidebar-complete') ||
                      row?.previousElementSibling?.querySelector<HTMLButtonElement>(
                        '.sidebar-complete',
                      ) ||
                      row
                        ?.closest('.sidebar-list')
                        ?.querySelector<HTMLButtonElement>('.sidebar-fold-list')
                    next?.focus({ preventScroll: true })
                  }
                  actions.complete(item)
                }}
              >
                <span className="sidebar-task-box" aria-hidden="true">
                  <Check />
                </span>
              </button>
            ) : (
              <span
                className="sidebar-kind"
                title={item.kind === 'event' ? t('Event', 'Событие') : t('Note', 'Заметка')}
              >
                {item.kind === 'event' ? <CalendarDays /> : <FileText />}
              </span>
            )}
            <button
              type="button"
              tabIndex={0}
              className="sidebar-task-name"
              aria-label={
                (item.kind === 'event'
                  ? t('Open event · ', 'Открыть событие · ')
                  : item.kind === 'note'
                    ? t('Open note · ', 'Открыть заметку · ')
                    : t('Open task · ', 'Открыть задачу · ')) + title
              }
              aria-description={description || undefined}
              onClick={() => actions.open(item)}
              onKeyDown={(e) => {
                if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
                e.preventDefault()
                const box = e.currentTarget.getBoundingClientRect()
                actions.menu(item, box.left, box.bottom)
              }}
            >
              <span>{title}</span>
              {description && (
                <span className="sidebar-meta" aria-hidden="true">
                  {item.showRepeatIcon && <Repeat2 />}
                  {date && (
                    <span>
                      <CalendarDays />
                      {date}
                    </span>
                  )}
                  {timeText && (
                    <span>
                      <Clock3 />
                      {timeText}
                    </span>
                  )}
                </span>
              )}
            </button>
            <IconButton
              className="sidebar-actions"
              tabIndex={0}
              aria-haspopup="menu"
              label={t('Task actions · ', 'Действия с задачей · ') + title}
              onClick={(e) => {
                e.currentTarget.focus({ preventScroll: true })
                const rect = e.currentTarget.getBoundingClientRect()
                actions.menu(item, rect.left, rect.bottom)
              }}
            >
              <ChevronDown />
            </IconButton>
          </div>
        )
      })}
      {items.length > limit && (
        <button className="plain sidebar-more" tabIndex={0} onClick={() => setLimit((n) => n + step)}>
          {t('Show more', 'Показать ещё')} · {items.length - limit}
        </button>
      )}
    </div>
  )
}
