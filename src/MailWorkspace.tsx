import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  ChevronLeft,
  EyeOff,
  FileText,
  Inbox,
  ListChecks,
  MailOpen,
  Mails,
  Mailbox,
  PanelLeft,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import { choiceOpen } from './AppSelect'
import type { MailAccount, MailStore, MailThread } from './mail'
import { latestIncoming } from './mailData'
import {
  accountName,
  matchingThreads,
  preview,
  readerThread,
  visibleMessages,
  type MailBox,
} from './mailView'
import { MailAccounts } from './MailAccounts'
import { MailReview } from './MailReview'
import { MailReader } from './MailReader'
import { MailSetup, type MailStep } from './MailSetup'
import { today, sumDays } from './model'
import { capital, IconButton, useText } from './ui'
import { windowDragRegion } from './windowChrome'
import './mail.css'

type Props = {
  mail: MailStore
  createTask: (thread: MailThread) => void
  openTask: (id: string) => void
  askAgent: (thread: MailThread) => void
  compact: boolean
}

export function MailWorkspace({ mail, createTask, openTask, askAgent, compact }: Props) {
  const { t, ru, format, time } = useText()
  const file = useRef<HTMLInputElement>(null)
  const selectedRow = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [step, setStep] = useState<MailStep>('providers')
  const [pendingReconnect, setReconnect] = useState<MailAccount>()
  const reconnect = mail.focus.reconnectId
    ? mail.accounts.find((a) => a.id === mail.focus.reconnectId)
    : pendingReconnect
  const [foldersOpen, showFolders] = useState(false)
  const [folder, setFolder] = useState<MailBox>('inbox')
  const [accountId, setAccount] = useState('')
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const deferred = useDeferredValue(query)
  const { accounts, threads, busy, focus } = mail
  const filter = accounts.find((item) => item.id === accountId)
  const selected = threads.find((item) => item.id === focus.threadId)
  const thread = selected && readerThread(selected, folder)
  const account = accounts.find((item) => item.id === thread?.accountId)
  const setup = focus.mode === 'setup'
  const managing = focus.mode === 'accounts'
  const inMailbox = !setup && !managing && accounts.length > 0
  const reviewing = focus.mode === 'review'
  const reading = !!((reviewing || (thread && account)) && inMailbox)
  const visibleAccount = filter?.id || ''
  const days = useMemo(
    () => matchingThreads(threads, folder, visibleAccount, deferred),
    [threads, folder, visibleAccount, deferred],
  )
  const folders = {
    inbox: [t('Inbox', 'Входящие'), Inbox],
    starred: [t('Starred', 'Со звездой'), Star],
    all: [t('All mail', 'Вся почта'), Mails],
    sent: [t('Sent', 'Отправленные'), Send],
    drafts: [t('Drafts', 'Черновики'), FileText],
    archive: [t('Archive', 'Архив'), Archive],
    spam: [t('Spam', 'Спам'), ShieldAlert],
    trash: [t('Trash', 'Корзина'), Trash2],
    hidden: [t('Hidden', 'Скрытые'), EyeOff],
  } as const
  const active = threads.filter((item) => !visibleAccount || item.accountId === visibleAccount)
  const inboxUnread = (item: MailThread) => {
    if (!item.unread) return 0
    const entries = visibleMessages(item, 'inbox')
    return entries.length ? Math.max(1, entries.filter((m) => m.unread).length) : 0
  }
  const unread = active.reduce((n, item) => n + inboxUnread(item), 0)
  const drafts = active.reduce(
    (n, item) =>
      n +
      Number(!!item.draft) +
      item.messages.filter((m) => m.remoteFolder === 'drafts' && !m.removed && !item.localFolder).length,
    0,
  )
  const remoteFolder = folder === 'hidden' ? undefined : folder
  const remote = mail.history
  const keys = accounts
    .filter((a) => !a.localOnly)
    .map((a) => a.id)
    .join('|')
  const working = !!remoteFolder && !!remote?.loading(remoteFolder, visibleAccount)
  const issue = remoteFolder && remote?.issue(remoteFolder, visibleAccount)
  // Reading from the cache is immediate. Page in both inboxes independently
  // and continue into Sent. Other folders are read when they are selected.
  useEffect(() => {
    if (!remote || !remoteFolder || !inMailbox || !keys) return
    let cancelled = false
    const sync = async (id: string) => {
      if (cancelled) return
      const ok = await remote.open(remoteFolder, id)
      if (!cancelled && ok && remoteFolder === 'inbox') void remote.open('sent', id)
    }
    for (const account of accounts)
      if (!account.localOnly && (!visibleAccount || account.id === visibleAccount))
        void Promise.resolve().then(() => sync(account.id))
    return () => {
      cancelled = true
    }
  }, [!!remote, remoteFolder, visibleAccount, inMailbox, keys])
  const counts = useMemo(() => {
    let messages = 0,
      conversations = 0
    for (const rows of days.values())
      for (const item of rows) {
        conversations++
        messages +=
          folder === 'drafts'
            ? Number(!!item.draft) + item.messages.filter((m) => m.remoteFolder === 'drafts').length
            : visibleMessages(item, folder).length
      }
    return { messages, conversations }
  }, [days, folder])
  const [cap, setCap] = useState(120)
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setCap(120)
    if (listRef.current) listRef.current.scrollTop = 0
  }, [folder, visibleAccount, deferred])
  const displayed = useMemo(() => {
    let remaining = cap
    const rows: [string, MailThread[]][] = []
    for (const [date, group] of days) {
      if (remaining <= 0) break
      rows.push([date, group.slice(0, remaining)])
      remaining -= group.length
    }
    return rows
  }, [days, cap])
  const more = () => setCap((old) => old + 120)
  function refresh() {
    if (remote && remoteFolder) void remote.open(remoteFolder, filter?.id, true)
    else void mail.refresh(filter?.id)
  }
  const notSynced = accounts.some(
    (a) => !a.localOnly && !a.lastSync && (!visibleAccount || a.id === visibleAccount),
  )
  const syncable =
    !mail.demo &&
    accounts.some((item) => !item.localOnly && (!visibleAccount || visibleAccount === item.id))
  const mailTitle = t('Mail', 'Почта')
  const searchLabel = t('Search mail', 'Поиск по почте')
  const importLabel = t('Import .eml files', 'Импортировать файлы .eml')
  const currentDay = today()
  function clearSearch() {
    setSearchOpen(false)
    setQuery('')
  }
  function list() {
    if (reading && selectedRow.current) {
      const row = selectedRow.current
      requestAnimationFrame(() => row.focus({ preventScroll: true }))
    }
    showFolders(false)
    mail.setFocus({ mode: 'inbox' })
  }
  function navigate(next: MailBox, id = visibleAccount) {
    setFolder(next)
    setAccount(id)
    clearSearch()
    list()
  }
  function closeAccounts() {
    if (thread) mail.setFocus({ mode: 'message', threadId: thread.id })
    else list()
  }
  function manage() {
    showFolders(false)
    mail.setFocus({ mode: 'accounts' })
  }
  function add(item?: MailAccount) {
    mail.clearError()
    setReconnect(item)
    setStep(item?.provider || 'providers')
    mail.setFocus({ mode: 'setup' })
  }
  function leaveSetup() {
    mail.clearError()
    setReconnect(undefined)
    setStep('providers')
    if (accounts.length) manage()
    else list()
  }
  function select(step: MailStep) {
    mail.clearError()
    if (step === 'providers' && !setup) add()
    else setStep(step)
  }
  function retreat() {
    mail.clearError()
    if (reconnect || step === 'providers') leaveSetup()
    else setStep('providers')
  }
  function chooseFiles() {
    file.current?.click()
  }
  useEffect(() => {
    // Opening a thread marks it read once. A manual "mark unread" must
    // survive subsequent renders while that same thread stays open.
    if (reading && thread?.unread) mail.markRead(thread.id)
  }, [reading, thread?.id])
  useEffect(() => {
    if (searchOpen) search.current?.focus()
  }, [searchOpen])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        compact ||
        choiceOpen() ||
        document.querySelector('dialog[open],.mail-menu,.sidebar.mobile-open')
      )
        return
      if (
        e.target instanceof HTMLElement &&
        e.target !== document.body &&
        !e.target.closest('.mail-workspace')
      )
        return
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyF' && inMailbox) {
        e.preventDefault()
        showFolders(false)
        if (reading) list()
        setSearchOpen(true)
        search.current?.focus()
        search.current?.select()
        return
      }
      if (e.key !== 'Escape' || e.repeat) return
      if (setup) {
        if (!busy) retreat()
      } else if (managing) closeAccounts()
      else if (foldersOpen) showFolders(false)
      else if ((searchOpen || query) && e.target === search.current) clearSearch()
      else if (focus.mode === 'reply') mail.setFocus({ mode: 'message', threadId: thread?.id })
      else if (reading) list()
      else if (searchOpen || query) clearSearch()
      else return
      e.preventDefault()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  })
  function folderPane() {
    return (
      <aside className="mail-folders" aria-label={t('Mail folders', 'Папки почты')}>
        <header className="mail-head" data-tauri-drag-region={windowDragRegion}>
          <IconButton
            className="mail-small-nav"
            label={t('Back to mail', 'К почте')}
            onClick={() => showFolders(false)}
          >
            <ChevronLeft />
          </IconButton>
          <h1>{mailTitle}</h1>
          <span className="spacer" />
          <IconButton label={t('Manage mail accounts', 'Управление почтовыми ящиками')} onClick={manage}>
            <Settings />
          </IconButton>
        </header>
        <nav aria-label={t('Folders', 'Папки')}>
          {(Object.keys(folders) as MailBox[]).map((id) => {
            const [name, Icon] = folders[id]
            const count = id === 'inbox' ? unread : id === 'drafts' ? drafts : 0
            return (
              <button
                key={id}
                type="button"
                className="mail-folder"
                aria-current={folder === id ? 'page' : undefined}
                onClick={() => navigate(id, id === 'inbox' ? '' : visibleAccount)}
              >
                <Icon /> {name}
                {count > 0 && <small aria-hidden="true">{count}</small>}
              </button>
            )
          })}
        </nav>
        <div className="mail-caption">
          {t('Accounts', 'Ящики')}
          <IconButton
            label={t('Connect another account', 'Подключить ещё один ящик')}
            onClick={() => add()}
          >
            <Plus />
          </IconButton>
        </div>
        {accounts.length > 1 && (
          <button
            type="button"
            className="mail-folder mail-combined"
            aria-pressed={!filter}
            onClick={() => navigate(folder, '')}
          >
            <Mailbox />
            {t('All accounts', 'Все ящики')}
          </button>
        )}
        {accounts.map((item, index) => {
          const count = threads.reduce(
            (n, row) => n + (row.accountId === item.id ? inboxUnread(row) : 0),
            0,
          )
          return (
            <button
              type="button"
              className="mail-filter"
              key={item.id}
              aria-pressed={item === filter}
              title={item.address}
              onClick={() => navigate(folder, item === filter ? '' : item.id)}
            >
              <span className="mail-account-dot" data-index={index % 5} />
              <span className="ellipsis">
                <b className="ellipsis">{accountName(item, ru)}</b>
                <small className="ellipsis">
                  <bdi>{item.address}</bdi>
                </small>
              </span>
              {count > 0 && <small aria-hidden="true">{count}</small>}
            </button>
          )
        })}
        <span className="spacer" />
        <p className="mail-local-note">
          {t(
            'Changes to folders, flags and drafts stay on this device.',
            'Изменения папок, отметок и черновиков сохраняются на этом устройстве.',
          )}
        </p>
        <button className="plain mail-manage" onClick={manage}>
          <SlidersHorizontal />
          {t('Manage accounts', 'Управление ящиками')}
        </button>
      </aside>
    )
  }
  function row(item: MailThread) {
    const index = accounts.findIndex((account) => account.id === item.accountId)
    const address = accounts[index]?.address || ''
    const matches = visibleMessages(item, folder)
    const last =
      (item.messages.some((m) => m.remoteFolder) ? matches.at(-1) : undefined) ?? item.messages.at(-1)!
    const sender = last.remoteFolder ? last : (latestIncoming(item) ?? last)
    const recipient = (folder === 'sent' || (last.outgoing && folder !== 'inbox')) && last.to
    const date = new Date(last.date)
    const body = folder === 'drafts' && item.draft ? item.draft : last.body
    return (
      <button
        key={item.id}
        type="button"
        className={'mail-item' + (item.unread ? ' mail-unread' : '')}
        ref={thread?.id === item.id ? selectedRow : undefined}
        aria-current={thread?.id === item.id ? 'true' : undefined}
        onClick={() =>
          mail.setFocus({
            threadId: item.id,
            mode: folder === 'drafts' && item.draft ? 'reply' : 'message',
          })
        }
      >
        <span className="mail-marker">
          {item.unread && <i aria-label={t('Unread', 'Не прочитано')} />}
        </span>
        <span className="mail-sender">
          <bdi className="ellipsis">
            {recipient ? t('To ', 'Кому ') + recipient : sender.fromName || sender.from}
          </bdi>
          {item.messages.length > 1 && <small>{item.messages.length}</small>}
          {item.starred && <Star aria-label={t('Starred', 'Со звездой')} />}
        </span>
        <bdi className="mail-subject ellipsis">{item.subject}</bdi>
        <bdi className="mail-excerpt ellipsis">{preview(body || '')}</bdi>
        <span className="mail-origin" title={address}>
          <span className="mail-account-dot" data-index={index % 5} />
          <bdi className="ellipsis">{address}</bdi>
        </span>
        <time dateTime={last.date}>
          {Number.isFinite(date.getTime()) ? time(date.getHours() * 60 + date.getMinutes()) : '—'}
        </time>
      </button>
    )
  }
  function messages() {
    return (
      <section
        className={'mail-list' + (reading ? ' mail-mini' : '')}
        aria-label={t('Messages', 'Письма')}
      >
        <header
          className={'mail-head' + (searchOpen ? ' is-searching' : '')}
          data-tauri-drag-region={windowDragRegion}
        >
          <IconButton
            className="mail-small-nav"
            label={t('Show folders', 'Показать папки')}
            onClick={() => showFolders(true)}
          >
            <PanelLeft />
          </IconButton>
          <h1 className="ellipsis">{folders[folder][0]}</h1>
          {!remote && folder === 'inbox' && !!unread && (
            <small>{ru ? 'Новых ' + unread : unread + ' unread'}</small>
          )}
          <span className="spacer" />
          {folder === 'inbox' && !reading && (
            <IconButton
              label={t('Inbox review', 'Разбор почты')}
              onClick={() => mail.setFocus({ mode: 'review' })}
            >
              <ListChecks />
            </IconButton>
          )}
          {syncable && remoteFolder && (
            <IconButton
              disabled={busy || working}
              label={
                folder === 'inbox'
                  ? t('Refresh inbox', 'Обновить входящие')
                  : t('Refresh folder', 'Обновить папку')
              }
              onClick={refresh}
            >
              <RefreshCw />
            </IconButton>
          )}
          <IconButton
            className="mail-open-search"
            label={searchLabel}
            onClick={() => setSearchOpen(true)}
          >
            <Search />
          </IconButton>
          <div className="mail-search">
            <Search size={15} />
            <input
              ref={search}
              type="search"
              autoComplete="off"
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {(searchOpen || query) && (
              <IconButton label={t('Clear search', 'Очистить поиск')} onClick={clearSearch}>
                <X />
              </IconButton>
            )}
          </div>
        </header>
        {filter && (
          <button
            className="mail-clear-filter"
            onClick={() => navigate(folder, '')}
            title={t('Show all accounts', 'Все ящики')}
          >
            <bdi className="ellipsis">{filter.address}</bdi>
            <X />
          </button>
        )}
        {remote && (
          <div className="mail-counts" role="status">
            <span className="ellipsis">
              {folder === 'inbox' && !filter && accounts.length > 1
                ? t('All inboxes', 'Все входящие') + ' · '
                : ''}
              {ru
                ? 'Писем ' + counts.messages
                : counts.messages + (counts.messages === 1 ? ' message' : ' messages')}
              {counts.messages !== counts.conversations && (
                <span className="mail-threads-count">
                  {' · ' + (ru ? 'Цепочек ' + counts.conversations : counts.conversations + ' threads')}
                </span>
              )}
              {!query &&
                folder === 'inbox' &&
                !!unread &&
                ' · ' + (ru ? 'Новых ' + unread : unread + ' unread')}
            </span>
            {working && <span className="mail-syncing">{t('Syncing…', 'Загрузка…')}</span>}
          </div>
        )}
        {issue && !working && (
          <div className="mail-folder-error" role="alert">
            <span>{issue}</span>
            <button type="button" onClick={refresh}>
              {t('Retry', 'Повторить')}
            </button>
          </div>
        )}
        <div
          className="mail-scroll"
          ref={listRef}
          onScroll={(e) => {
            const el = e.currentTarget
            if (counts.conversations > cap && el.scrollHeight - el.scrollTop - el.clientHeight < 480)
              more()
          }}
        >
          {displayed.map(([day, items]) => (
            <div key={day}>
              <div className="mail-period">
                <b>
                  {day === currentDay
                    ? t('Today', 'Сегодня')
                    : day === sumDays(currentDay, -1)
                      ? t('Yesterday', 'Вчера')
                      : capital(format(day, { weekday: 'long' }))}
                </b>
                <span>
                  {format(day, {
                    month: 'short',
                    day: 'numeric',
                    year: day.slice(0, 4) !== currentDay.slice(0, 4) ? 'numeric' : undefined,
                  })}
                </span>
              </div>
              {items.map(row)}
            </div>
          ))}
          {counts.conversations > cap && (
            <button className="mail-load-more" type="button" onClick={more}>
              {t('Show older messages', 'Показать более ранние письма')}
            </button>
          )}
          {!days.size && !working && !issue && (
            <div className="mail-none">
              <MailOpen size={24} />
              {notSynced && folder === 'inbox'
                ? t('Refresh the inbox to load messages.', 'Обновите входящие, чтобы загрузить письма.')
                : query
                  ? t('No matching messages', 'Письма не найдены')
                  : t('No messages here', 'В этой папке нет писем')}
            </div>
          )}
        </div>
      </section>
    )
  }
  return (
    <main className="mail-workspace" aria-label={mailTitle}>
      {!mail.demo && (
        <input
          hidden
          type="file"
          accept=".eml,message/rfc822"
          multiple
          ref={file}
          aria-label={importLabel}
          onChange={async (e) => {
            const files = Array.from(e.currentTarget.files ?? [])
            e.currentTarget.value = ''
            if (files.length && (await mail.importFiles(files))) navigate('inbox', '')
          }}
        />
      )}
      {mail.error && (
        <div className="mail-banner mail-issue" role="alert">
          {mail.error}
          <IconButton label={t('Dismiss', 'Скрыть')} onClick={mail.clearError}>
            <X />
          </IconButton>
        </div>
      )}
      {busy && (
        <div role="status" className="mail-banner">
          {t('Updating mail…', 'Обновление почты…')}
        </div>
      )}
      {managing ? (
        <MailAccounts mail={mail} close={closeAccounts} imported={chooseFiles} add={add} />
      ) : !inMailbox ? (
        <MailSetup
          mail={mail}
          step={setup ? (reconnect?.provider ?? step) : 'empty'}
          choose={select}
          cancel={leaveSetup}
          imported={chooseFiles}
          connected={() => {
            setStep('providers')
            setReconnect(undefined)
            navigate('inbox', '')
          }}
          account={reconnect}
        />
      ) : (
        <div
          className={
            'mail-layout' +
            (reading ? ' is-reading' : '') +
            (foldersOpen ? ' is-folders' : '') +
            (compact ? ' is-focused' : '')
          }
        >
          {folderPane()}
          {messages()}
          {reviewing && (
            <MailReview
              mail={mail}
              accountId={visibleAccount}
              back={list}
              manage={manage}
              reconnect={add}
            />
          )}
          {thread && account && (
            <MailReader
              key={thread.id}
              mail={mail}
              thread={thread}
              preferred={
                thread.messages.some((m) => m.remoteFolder)
                  ? visibleMessages(thread, folder).at(-1)?.id
                  : undefined
              }
              account={account}
              compact={compact}
              back={list}
              createTask={createTask}
              openTask={openTask}
              askAgent={askAgent}
            />
          )}
        </div>
      )}
    </main>
  )
}
