import { lazy, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Mail,
  MailPlus,
  RefreshCw,
  Reply,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react'
import type { CommunicationProps } from './Communication'
import type { MailThread } from './mail'
import { agenda, excerpt, needsReview, suggestion } from './briefModel'
import { capital, IconButton, useText } from './ui'
import { displayTitle, meetingFor, meetingName } from './meeting'
import { JoinMeeting, MeetingIcon } from './meetingUI'
import { asDuration, useClock } from './deskShared'
import { listColor } from './colors'
import { today, nowMins, type Occurrence } from './model'
import { windowDragRegion } from './windowChrome'
import { AgentChat } from './AgentChat'
import './dailyBrief.css'

const CalendarRequests = lazy(() => import('./CalendarRequests'))
export function DailyBrief(props: CommunicationProps) {
  const { data, mail, visit, open } = props
  const { t, ru, time, format } = useText()
  const stamp = useClock(30000)
  const day = today(),
    now = nowMins()
  const [updated, refresh] = useState(Date.now)
  const [request, start] = useState<string>()
  const [more, setMore] = useState(false)
  const [sources, show] = useState(false)
  const control = useRef<HTMLDivElement>(null)
  const { meeting, remaining, allDay } = useMemo(() => agenda(data, day, now), [data, day, now, stamp])
  const attention = useMemo(() => needsReview(mail), [mail.threads, mail.settings])
  const date = capital(format(day, { weekday: 'long', month: 'long', day: 'numeric' }))
  const meet = meeting && meetingFor(meeting.occ, false, ru)
  const link = meet?.links.length === 1 ? meet.links[0] : undefined
  const wait = meeting ? meeting.start - now : 0
  const later = remaining.filter((item) => item !== meeting)
  const desc = meeting
    ? wait > 0
      ? t('Your next event starts in ', 'До ближайшего события ') + asDuration(wait, ru) + '.'
      : t('An event is in progress.', 'Сейчас идёт событие.')
    : t('No more events scheduled today.', 'На сегодня встреч больше нет.')
  const changed = new Date(updated)
  const activeIds = mail.settings.briefAccountIds
  useEffect(() => {
    if (!sources) return
    const dismiss = (e: Event) => {
      if (!control.current?.contains(e.target as Node)) show(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        show(false)
        control.current?.querySelector('button')?.focus()
      }
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', esc, true)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', esc, true)
    }
  }, [sources])
  function row(o: Occurrence, hour?: number) {
    const list = data.lists.find((l) => l.id === o.list)
    return (
      <button type="button" className="brief-event" key={o.key} onClick={() => open(o)}>
        <time>{hour == null ? t('All day', 'Весь день') : time(hour)}</time>
        <i style={{ background: o.color || listColor(list) }} />
        <span className="ellipsis">{displayTitle(o)}</span>
        {hour != null && <small>{asDuration(o.duration, ru)}</small>}
        <ChevronRight />
      </button>
    )
  }
  function go(thread: MailThread, mode: 'message' | 'reply', agent = false) {
    if (mode === 'reply' && !thread.draft)
      mail.saveDraft(thread.id, suggestion(thread, ru), thread.accountId)
    visit('mail', { threadId: thread.id, mode }, agent ? thread.id : undefined)
  }
  return (
    <>
      {request !== undefined && (
        <CalendarRequests {...props} initial={request} dismiss={() => start(undefined)} />
      )}
      <main
        className="daily-brief"
        hidden={request !== undefined}
        style={request !== undefined ? { display: 'none' } : undefined}
      >
        <header className="brief-head" data-tauri-drag-region={windowDragRegion}>
          <h1>{t('Daily brief', 'Обзор дня')}</h1>
          <small>
            {t('Updated at ', 'Обновлено в ')}
            {time(changed.getHours() * 60 + changed.getMinutes())}
          </small>
          <IconButton
            label={t('Refresh brief', 'Обновить обзор')}
            disabled={mail.busy}
            onClick={async () => {
              const accounts = mail.accounts.filter((a) => activeIds.includes(a.id) && !a.localOnly)
              let ok = true
              for (const a of accounts)
                if (!(await mail.refresh(a.id))) {
                  ok = false
                  break
                }
              if (ok) refresh(Date.now())
            }}
          >
            <RefreshCw />
          </IconButton>
          <div ref={control} className="brief-source">
            <IconButton
              label={t('Daily brief sources', 'Источники обзора')}
              aria-expanded={sources}
              onClick={() => show(!sources)}
            >
              <SlidersHorizontal />
            </IconButton>
            {sources && (
              <div
                className="brief-choices"
                role="group"
                aria-label={t('Mail sources', 'Почтовые ящики')}
              >
                <b>{t('Daily brief sources', 'Источники обзора')}</b>
                {mail.accounts.map((a) => {
                  const enabled = activeIds.includes(a.id)
                  return (
                    <button
                      key={a.id}
                      aria-pressed={enabled}
                      onClick={() =>
                        mail.updateSettings({
                          briefAccountIds: enabled
                            ? activeIds.filter((id) => id !== a.id)
                            : [...activeIds, a.id],
                        })
                      }
                    >
                      <span className="ellipsis">{a.address}</span>
                      {enabled && <Check />}
                    </button>
                  )
                })}
                <button onClick={() => visit('mail', { mode: 'accounts' })}>
                  <MailPlus />
                  {t('Manage accounts', 'Управление ящиками')}
                </button>
              </div>
            )}
          </div>
          {!mail.demo && (
            <button
              className="brief-open brief-requests"
              aria-label={t('Calendar requests', 'Запросы к календарю')}
              title={t('Calendar requests', 'Запросы к календарю')}
              onClick={() => start('')}
            >
              <Sparkles />
              <span>{t('Calendar requests', 'Запросы к календарю')}</span>
            </button>
          )}
          <button className="brief-open" onClick={() => visit('mail', { mode: 'inbox' })}>
            <Mail />
            {t('Open mail', 'К почте')}
          </button>
        </header>
        <div className="brief-scroll">
          <article className="brief-inner">
            <h2>{date}</h2>
            <p>
              {desc}{' '}
              {attention.length > 0 &&
                t('Messages to review', 'Разобрать писем') + ' · ' + attention.length}
            </p>
            {mail.error && <p role="alert">{mail.error}</p>}
            {meeting && (
              <div className="brief-meet">
                {link ? (
                  <MeetingIcon provider={link.provider} />
                ) : (
                  <i
                    style={{
                      background:
                        meeting.occ.color ||
                        listColor(data.lists.find((l) => l.id === meeting.occ.list)),
                    }}
                  />
                )}
                <div>
                  <b className="ellipsis">{meet?.title ?? displayTitle(meeting.occ)}</b>
                  <small>
                    {time(meeting.start)} – {time(meeting.end)}
                    {link ? ' · ' + meetingName(link, ru) : ''}
                  </small>
                </div>
                <button className="brief-view" onClick={() => open(meeting.occ)}>
                  {t('View task', 'Открыть')}
                </button>
                {link && <JoinMeeting link={link} grid />}
              </div>
            )}
            <h3>{t('Needs your attention', 'Требует внимания')}</h3>
            {attention.slice(0, more ? undefined : 2).map((thread) => {
              const msg = thread.messages.at(-1)!
              const when = new Date(msg.date)
              return (
                <div key={thread.id} className="brief-letter">
                  <Mail />
                  <div>
                    <button className="brief-read" onClick={() => go(thread, 'message')}>
                      <strong className="ellipsis">{thread.subject}</strong>
                      <ArrowUpRight />
                    </button>
                    <small>
                      {msg.fromName} · {time(when.getHours() * 60 + when.getMinutes())}
                    </small>
                    <p>{excerpt(msg.body)}</p>
                    <div className="brief-ops">
                      <button className="primary" onClick={() => go(thread, 'reply')}>
                        <Reply />
                        {thread.draft
                          ? t('Open draft', 'Открыть черновик')
                          : t('Draft reply', 'Черновик ответа')}
                      </button>
                      {mail.settings.chatEnabled && (
                        <button onClick={() => go(thread, 'message', true)}>
                          <Sparkles />
                          {t('Ask agent', 'Спросить агента')}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
            {attention.length > 2 && (
              <button className="brief-link" onClick={() => setMore(!more)}>
                {more
                  ? t('Show less', 'Свернуть')
                  : t('Show all', 'Показать все') + ' · ' + attention.length}
              </button>
            )}
            {!attention.length &&
              (!activeIds.length ? (
                <button
                  className="brief-link"
                  onClick={() => (mail.accounts.length ? show(true) : visit('mail', { mode: 'inbox' }))}
                >
                  <MailPlus />
                  {mail.accounts.length
                    ? t('Choose mail sources', 'Выбрать почту для обзора')
                    : t('Connect a mailbox', 'Подключить почту')}
                </button>
              ) : (
                <p>
                  {t(
                    'No pending requests found in the selected inboxes.',
                    'В выбранных ящиках не найдено новых просьб.',
                  )}
                </p>
              ))}
            <h3>{t('Later today', 'Планы на сегодня')}</h3>
            {allDay.map((o) => row(o))}
            {later.map((s) => row(s.occ, s.start))}
            {!allDay.length && !later.length && (
              <p>{t('No other items today.', 'Других дел на сегодня нет.')}</p>
            )}
          </article>
        </div>
        <AgentChat {...props} startRequest={start} />
      </main>
    </>
  )
}
