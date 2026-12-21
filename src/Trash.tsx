import { linkedIds } from './mailTaskLinks'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  CircleCheck,
  FolderInput,
  Mail,
  Repeat2,
  Search,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import { AppSelect } from './AppSelect'
import { listColor } from './colors'
import { searchKey } from './lists'
import type { MailStore, MailThread } from './mail'
import { accountName } from './mailView'
import { displayTitle } from './meeting'
import { localOccurrence, type Snapshot, today, ymd } from './model'
import { IconButton, Sheet, TaskTime, useText } from './ui'
import { windowDragRegion } from './windowChrome'
import './trash.css'

const pageSize = 100
type Filter = 'all' | 'tasks' | 'mail'
type Props = {
  data: Snapshot
  mail: MailStore
  reconnect: (id: string) => void
  openMessage: (id: string) => void
  openTask: (id: string) => void
  restore: (id: string) => void
  close: () => void
}

export function Trash({ data, mail, openMessage, openTask, reconnect, restore, close }: Props) {
  const { t, format, time, ru } = useText()
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<Filter>('all')
  const [source, setSource] = useState('')
  const [selection, select] = useState('')
  const [restored, setRestored] = useState<MailThread>()
  const [limit, setLimit] = useState(pageSize)
  const input = useRef<HTMLInputElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const pending = useRef<{ id: string; index: number } | null>(null)
  const lists = useMemo(() => new Map(data.lists.map((l) => [l.id, l])), [data.lists])
  const rows = useMemo(() => {
    const tasks = data.trash.map(({ task, scope, original, listTitle, id, deletedAt }) => {
      // A renamed or rescheduled first occurrence is not the series template.
      const item =
        scope === 'all' && task.rule
          ? localOccurrence({ ...task, skip: {} })
          : localOccurrence(task, original)
      const list = lists.get(item.list)
      const from = list?.title || listTitle || t('Unavailable list', 'Недоступный список')
      const detail = [from, list?.sections?.find((s) => s.id === item.section)?.title]
        .filter(Boolean)
        .join(' · ')
      return {
        kind: 'tasks' as const,
        id: 'task-' + id,
        entry: id,
        deletedAt,
        source: 'list-' + item.list,
        from,
        title: displayTitle(item),
        detail,
        item,
        scope,
        color: list && listColor(list),
        key: searchKey(item.title + ' ' + detail),
      }
    })
    const messages = mail.threads
      .filter((thread) => thread.folder === 'trash')
      .map((thread) => {
        const account = mail.accounts.find((a) => a.id === thread.accountId)
        const from = account?.address || t('Unavailable account', 'Недоступный ящик')
        const last = thread.messages.at(-1)!
        const detail = [last.fromName || last.from, from].join(' · ')
        const deletedAt = last.removed?.at ?? thread.trashedAt
        return {
          kind: 'mail' as const,
          id: 'mail-' + thread.id,
          thread,
          account,
          deletedAt,
          source: 'mail-' + thread.accountId,
          from,
          title: thread.subject,
          detail,
          key: searchKey([thread.subject, detail, last.from].join(' ')),
        }
      })
    return [...tasks, ...messages].sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0))
  }, [data.trash, lists, mail.threads, mail.accounts, ru])
  type Row = (typeof rows)[number]
  const sources = new Map(
    rows.filter((r) => kind === 'all' || kind === r.kind).map((r) => [r.source, r.from]),
  )
  const needle = searchKey(query)
  const hits = rows.filter(
    (r) =>
      (kind === 'all' || kind === r.kind) &&
      (!source || r.source === source) &&
      (!needle || r.key.includes(needle)),
  )
  const selected = hits.find((r) => r.id === selection) ?? hits[0]
  const entry = selected?.kind === 'mail' ? selected.thread : undefined
  const linkedTasks = entry ? linkedIds(entry) : []
  const folder = entry?.originalThreadId
    ? (mail.threads.find((thread) => thread.id === entry.originalThreadId)?.folder ??
      entry.previousFolder)
    : entry?.previousFolder
  const folders = {
    inbox: t('Inbox', 'Входящие'),
    archive: t('Archive', 'Архив'),
    spam: t('Spam', 'Спам'),
    sent: t('Sent', 'Отправленные'),
    drafts: t('Drafts', 'Черновики'),
    hidden: t('Hidden', 'Скрытые'),
    trash: t('Trash', 'Корзина'),
  }
  const restoreTo =
    selected?.kind === 'tasks'
      ? lists.has(selected.item.list) && !lists.get(selected.item.list)?.archived
        ? selected.from
        : data.lists.find((l) => l.id === 'inbox' && !l.archived)?.title ||
          data.lists.find((l) => !l.archived)?.title
      : folders[folder ?? 'inbox']
  const labels = { all: t('All', 'Все'), tasks: t('Tasks', 'Задачи'), mail: t('Mail', 'Почта') }

  function search(value: string) {
    setQuery(value)
    select('')
    setLimit(pageSize)
    if (results.current) results.current.scrollTop = 0
  }

  function stamp(at: number | undefined, full = false) {
    if (at == null) return ''
    const deleted = new Date(at)
    const day = ymd(deleted)
    const hour = time(deleted.getHours() * 60 + deleted.getMinutes())
    return full
      ? format(day, { day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' + hour
      : day === today()
        ? hour
        : format(day, { day: 'numeric', month: 'short' })
  }

  function restoreRow(row: Row, index: number) {
    pending.current = { id: row.id, index }
    setRestored(undefined)
    if (row.kind === 'tasks') restore(row.entry)
    else
      void mail.restoreMessage(row.thread).then((ok) => {
        if (ok) setRestored(row.thread)
        else pending.current = null
      })
  }

  // Keep the next action at the same keyboard position, including the last row.
  useLayoutEffect(() => {
    if (source && !sources.has(source)) setSource('')
    const target = pending.current
    if (!target || rows.some(({ id }) => id === target.id)) return
    pending.current = null
    const buttons = results.current!.querySelectorAll<HTMLButtonElement>('.trash-restore')
    const index = Math.min(target.index, buttons.length - 1)
    select(selection ? (hits[index]?.id ?? '') : '')
    ;(buttons[index] ?? input.current)?.focus()
  }, [rows])

  return (
    <Sheet
      title={t('Trash', 'Корзина')}
      close={close}
      wide
      headerAction={
        <span className="trash-count" data-tauri-drag-region={windowDragRegion}>
          {hits.length}
        </span>
      }
    >
      <section className={'trash-panel' + (selection && selected ? ' has-detail' : '')}>
        <div className="trash-index">
          <div className="trash-filter">
            {(Object.keys(labels) as Filter[]).map((id) => (
              <button
                key={id}
                tabIndex={0}
                aria-pressed={kind === id}
                onClick={() => {
                  setKind(id)
                  setSource('')
                  search(query)
                }}
              >
                {labels[id]}
              </button>
            ))}
            <AppSelect
              aria-label={t('Source', 'Источник')}
              value={source}
              onValueChange={(value) => {
                setSource(value)
                search(query)
              }}
            >
              <option value="">{t('All sources', 'Все источники')}</option>
              {Array.from(sources, ([id, title]) => (
                <option value={id} key={id}>
                  {title}
                </option>
              ))}
            </AppSelect>
          </div>
          <div className="field-search">
            <Search aria-hidden />
            <input
              data-focus
              ref={input}
              role="searchbox"
              aria-label={t('Search Trash', 'Поиск в корзине')}
              placeholder={t('Search Trash', 'Поиск в корзине')}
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
                    ? t('Try a different search or filter.', 'Измените запрос или фильтр.')
                    : t(
                        'Deleted tasks and local mail will appear here.',
                        'Здесь появятся удалённые задачи и письма.',
                      )}
                </p>
              </div>
            )}
            {hits.slice(0, limit).map((row, index) => {
              const { id, title, detail, deletedAt } = row
              const isMail = row.kind === 'mail'
              return (
                <article className="trash-row" key={id} data-selected={selected?.id === id}>
                  <button
                    type="button"
                    tabIndex={0}
                    className="icon trash-restore"
                    title={t('Restore', 'Восстановить')}
                    aria-label={t('Restore', 'Восстановить')}
                    aria-describedby={'trash-' + index}
                    disabled={isMail && mail.busy}
                    onClick={() => restoreRow(row, index)}
                  >
                    <Undo2 aria-hidden />
                  </button>
                  <button
                    id={'trash-' + index}
                    className="trash-details"
                    tabIndex={0}
                    onClick={() => select(id)}
                  >
                    {isMail ? (
                      <Mail size={16} />
                    ) : (
                      <CircleCheck size={16} style={{ color: row.color }} />
                    )}
                    <span className="trash-summary">
                      <bdi className="ellipsis">{title}</bdi>
                      <small className="ellipsis">{detail}</small>
                      {!isMail && (
                        <span className="trash-extra">
                          <TaskTime item={row.item} absoluteDate />
                          {row.item.recurring && (
                            <span>
                              {(row.scope !== 'one' || row.item.showRepeatIcon) && (
                                <Repeat2 size={14} aria-hidden />
                              )}
                              {row.scope === 'one'
                                ? t('Only this occurrence', 'Только этот повтор')
                                : row.scope === 'following'
                                  ? t('This and following', 'Этот и следующие')
                                  : t('Entire series', 'Вся серия')}
                            </span>
                          )}
                        </span>
                      )}
                      {deletedAt != null && (
                        <span className="sr">
                          {t('Deleted', 'Удалено')} {stamp(deletedAt, true)}
                        </span>
                      )}
                    </span>
                    <time>{stamp(deletedAt)}</time>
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
          <p className="trash-note">
            {t(
              'Tasks and mail are restored on this device only. Nothing changes in your online mailbox.',
              'Задачи и письма восстанавливаются только на этом устройстве. Ящик на сервере не меняется.',
            )}
          </p>
        </div>
        {selected && (
          <section className="trash-inspector" aria-label={t('Details', 'Сведения')}>
            <div className="trash-head" data-tauri-drag-region={windowDragRegion}>
              <IconButton
                label={t('Back to Trash', 'К корзине')}
                onClick={() => {
                  select('')
                  input.current?.focus()
                }}
              >
                <ArrowLeft />
              </IconButton>
              {entry
                ? t('Message details', 'Сведения о письме')
                : t('Task details', 'Сведения о задаче')}
            </div>
            <div className="trash-body">
              <h2 dir="auto">{selected.title}</h2>
              <p>{selected.detail}</p>
              <h3>
                {entry
                  ? t('Message location', 'Расположение письма')
                  : t('Task location', 'Расположение задачи')}
                <small>{stamp(selected.deletedAt, true)}</small>
              </h3>
              <dl>
                {selected.kind === 'mail' ? (
                  <>
                    <dt>
                      <Mail />
                      {t('Account', 'Ящик')}
                    </dt>
                    <dd>{selected.account ? accountName(selected.account, ru) : selected.from}</dd>
                  </>
                ) : (
                  <>
                    <dt>
                      <CircleCheck />
                      {t('Planned for', 'Запланировано')}
                    </dt>
                    <dd>
                      <TaskTime item={selected.item} absoluteDate />
                    </dd>
                  </>
                )}
                <dt>
                  <Trash2 />
                  {t('Folder', 'Папка')}
                </dt>
                <dd>{t('Local Trash', 'Локальная корзина')}</dd>
                <dt>
                  <FolderInput />
                  {t('Restore to', 'Вернуть в')}
                </dt>
                <dd>{restoreTo}</dd>
              </dl>
              {linkedTasks.map((id) => {
                const linked = data.tasks.find((task) => task.id === id)
                return (
                  <div key={id}>
                    <h3>
                      {t('Linked task', 'Связанная задача')}
                      <small>{linked && lists.get(linked.list)?.title}</small>
                    </h3>
                    {linked ? (
                      <button className="trash-link" onClick={() => openTask(linked.id)}>
                        <CircleCheck
                          size={16}
                          style={{ color: lists.get(linked.list) && listColor(lists.get(linked.list)!) }}
                        />
                        <span>
                          <bdi>{displayTitle(linked)}</bdi>
                          <TaskTime item={localOccurrence(linked)} />
                        </span>
                        <ArrowUpRight size={14} />
                      </button>
                    ) : (
                      <p>
                        {t(
                          'The linked task is unavailable. Restoring mail will not recreate it.',
                          'Связанная задача недоступна. При восстановлении письма новая задача не создаётся.',
                        )}
                      </p>
                    )}
                  </div>
                )
              })}
              {entry && (
                <p>
                  {entry.originalThreadId
                    ? t(
                        'Only this message will be restored. Other messages and tasks are unchanged.',
                        'Вернётся только это письмо. Остальные письма и задачи не изменятся.',
                      )
                    : t(
                        'The entire conversation will be restored. Linked tasks are unchanged.',
                        'Вернётся вся переписка. Связанные задачи не изменятся.',
                      )}
                </p>
              )}
              {selected.kind === 'mail' && selected.account?.error && (
                <div className="trash-sync">
                  <p>
                    {t(
                      'Sync is unavailable. The local copy can still be restored.',
                      'Синхронизация недоступна. Локальную копию можно восстановить.',
                    )}
                  </p>
                  {!selected.account.localOnly && !mail.demo && (
                    <button
                      type="button"
                      className="plain"
                      disabled={mail.busy}
                      onClick={() => reconnect(selected.thread.accountId)}
                    >
                      {t('Reconnect account', 'Подключить ящик заново')}
                    </button>
                  )}
                </div>
              )}
              {selected.kind === 'tasks' && selected.item.notes && (
                <p className="trash-preview">{selected.item.notes}</p>
              )}
            </div>
            <div className="trash-actions">
              <span>{t('On this device only', 'Только на этом устройстве')}</span>
              <button
                type="button"
                className="primary"
                disabled={!!entry && mail.busy}
                onClick={() => restoreRow(selected, hits.indexOf(selected))}
              >
                {entry
                  ? t('Restore mail', 'Восстановить почту')
                  : t('Restore task', 'Восстановить задачу')}
              </button>
            </div>
          </section>
        )}
        {mail.error && (
          <div role="alert" className="trash-toast">
            {mail.error}
            <IconButton label={t('Dismiss', 'Скрыть')} onClick={mail.clearError}>
              <X />
            </IconButton>
          </div>
        )}
        {restored && !mail.error && (
          <div className="trash-toast" role="status">
            <span className="ellipsis">
              {t('Restored', 'Восстановлено')} · {restored.subject}
            </span>
            <button
              type="button"
              className="plain"
              onClick={() => openMessage(restored.originalThreadId ?? restored.id)}
            >
              {t('Open message', 'Открыть письмо')}
            </button>
            <IconButton label={t('Dismiss', 'Скрыть')} onClick={() => setRestored(undefined)}>
              <X />
            </IconButton>
          </div>
        )}
      </section>
    </Sheet>
  )
}
