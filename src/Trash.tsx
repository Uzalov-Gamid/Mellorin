import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Repeat2, Search, Trash2, Undo2, X } from 'lucide-react'
import { listColor } from './colors'
import { searchKey } from './lists'
import { displayTitle } from './meeting'
import { localOccurrence, type Snapshot, ymd } from './model'
import { IconButton, Sheet, TaskTime, useText } from './ui'
import './trash.css'

const pageSize = 100

export function Trash({
  data,
  restore,
  close,
}: {
  data: Snapshot
  restore: (id: string) => void
  close: () => void
}) {
  const { t, format, time } = useText()
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(pageSize)
  const input = useRef<HTMLInputElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const pending = useRef<{ id: string; index: number } | null>(null)
  const rows = useMemo(() => {
    const lists = new Map(data.lists.map((list) => [list.id, list]))
    return data.trash
      .map(({ task, scope, original, listTitle, id, deletedAt }) => {
        // A renamed or rescheduled first occurrence is not the series template.
        const item =
          scope === 'all' && task.rule
            ? localOccurrence({ ...task, skip: {} })
            : localOccurrence(task, original)
        const list = lists.get(item.list)
        const title = list?.title || listTitle
        return {
          id,
          item,
          scope,
          deletedAt,
          title,
          color: list && listColor(list),
          key: searchKey(item.title + ' ' + (title || '')),
        }
      })
      .sort((a, b) => b.deletedAt - a.deletedAt)
  }, [data.trash, data.lists])
  const needle = searchKey(query)
  const hits = needle ? rows.filter((row) => row.key.includes(needle)) : rows

  function search(value: string) {
    setQuery(value)
    setLimit(pageSize)
    if (results.current) results.current.scrollTop = 0
  }

  // Keep the next action at the same keyboard position, including the last row.
  useLayoutEffect(() => {
    const target = pending.current
    if (!target || rows.some(({ id }) => id === target.id)) return
    pending.current = null
    const buttons = results.current!.querySelectorAll<HTMLButtonElement>('.trash-restore')
    const next = buttons[Math.min(target.index, buttons.length - 1)]
    ;(next ?? input.current)?.focus()
  }, [rows])

  return (
    <Sheet title={t('Trash', 'Корзина')} close={close} wide>
      <section className="task-panel trash-panel">
        <div className="field-search">
          <Search aria-hidden />
          <input
            data-focus
            ref={input}
            role="searchbox"
            aria-label={t('Search Trash', 'Поиск в корзине')}
            placeholder={t('Search by title or list', 'Поиск по названию или списку')}
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query && !e.nativeEvent.isComposing) {
                e.preventDefault()
                search('')
              }
            }}
          />
          {query && (
            <IconButton
              tabIndex={0}
              label={t('Clear search', 'Очистить поиск')}
              onClick={() => {
                search('')
                input.current?.focus()
              }}
            >
              <X />
            </IconButton>
          )}
        </div>
        <div className="task-results" ref={results}>
          {!hits.length && (
            <div className="empty-panel" role="status">
              {rows.length ? <Search aria-hidden /> : <Trash2 aria-hidden />}
              <b>
                {rows.length
                  ? t('No matches', 'Ничего не найдено')
                  : t('Trash is empty', 'Корзина пуста')}
              </b>
              <p>
                {rows.length
                  ? t('Try a shorter query.', 'Попробуйте сократить запрос.')
                  : t('Deleted tasks will appear here.', 'Здесь появятся удалённые задачи.')}
              </p>
            </div>
          )}
          {hits.slice(0, limit).map(({ id, item, scope, title, color, deletedAt }, index) => {
            const deleted = new Date(deletedAt)
            return (
              <article className="trash-row" key={id}>
                <div id={'trash-' + id} className="trash-details">
                  <h3>{displayTitle(item)}</h3>
                  <div className="trash-meta">
                    {title && (
                      <span>
                        <i style={{ backgroundColor: color }} />
                        {title}
                      </span>
                    )}
                    <TaskTime item={item} absoluteDate />
                    {item.recurring && (
                      <span className="trash-scope">
                        <Repeat2 size={14} aria-hidden />
                        {scope === 'one'
                          ? t('Only this occurrence', 'Только этот повтор')
                          : scope === 'following'
                            ? t('This and following', 'Этот и следующие')
                            : t('Entire series', 'Вся серия')}
                      </span>
                    )}
                  </div>
                  <small>
                    {t('Deleted', 'Удалено')}{' '}
                    {format(ymd(deleted), { day: 'numeric', month: 'short', year: 'numeric' })} ·{' '}
                    {time(deleted.getHours() * 60 + deleted.getMinutes())}
                  </small>
                </div>
                <button
                  type="button"
                  tabIndex={0}
                  className="plain trash-restore"
                  aria-describedby={'trash-' + id}
                  onClick={() => {
                    pending.current = { id, index }
                    restore(id)
                  }}
                >
                  <Undo2 aria-hidden />
                  {t('Restore', 'Восстановить')}
                </button>
              </article>
            )
          })}
          {hits.length > limit && (
            <button
              type="button"
              tabIndex={0}
              className="plain"
              onClick={() => setLimit(limit + pageSize)}
            >
              {t('Show more', 'Показать ещё')} · {hits.length - limit}
            </button>
          )}
        </div>
      </section>
    </Sheet>
  )
}
