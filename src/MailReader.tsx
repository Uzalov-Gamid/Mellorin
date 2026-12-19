import { useEffect, useRef, useState } from 'react'
import {
  Archive,
  ArrowLeft,
  ArrowUpRight,
  Inbox,
  Mail,
  MailOpen,
  Reply,
  Send,
  ShieldAlert,
  Sparkles,
  SquareCheck,
  Star,
  Trash2,
} from 'lucide-react'
import { AppSelect } from './AppSelect'
import type { MailAccount, MailFolder, MailMessage, MailStore, MailThread } from './mail'
import { latestIncoming } from './mailData'
import { MailMenu } from './MailMenu'
import { preview } from './mailView'
import { today, ymd } from './model'
import { IconButton, Sheet, useText } from './ui'
import { windowDragRegion } from './windowChrome'
import './mailReader.css'

type Props = {
  mail: MailStore
  thread: MailThread
  account: MailAccount
  compact: boolean
  back: () => void
  createTask: (thread: MailThread) => void
  openTask: (id: string) => void
  askAgent: (thread: MailThread) => void
}

function Letter({ message, last }: { message: MailMessage; last: boolean }) {
  const { t, format, time } = useText()
  const [expanded, setExpanded] = useState(false)
  const name = message.outgoing ? t('Me', 'Я') : message.fromName || message.from
  const initials = (message.fromName || name)
    .trim()
    .split(/\s+/, 2)
    .map((s) => Array.from(s)[0])
    .join('')
    .toUpperCase()
  const date = new Date(message.date)
  const day = ymd(date)
  const stamp = Number.isFinite(date.getTime())
    ? [
        day === today() ? t('Today', 'Сегодня') : format(day, { month: 'short', day: 'numeric' }),
        time(date.getHours() * 60 + date.getMinutes()),
      ].join(', ')
    : '—'
  const meta = <time dateTime={message.date}>{stamp}</time>
  const avatar = (
    <span className="mail-avatar" aria-hidden="true">
      {initials}
    </span>
  )
  const author = (
    <>
      {avatar}
      <span className="mail-sender-detail">
        <strong>
          <bdi>{name}</bdi>
        </strong>{' '}
        {name !== message.from && <bdi dir="ltr">&lt;{message.from}&gt;</bdi>}
        {message.to && (
          <small>
            {t('To', 'Кому')} <bdi dir="ltr">{message.to}</bdi>
          </small>
        )}
        {message.replyTo && message.replyTo !== message.from && (
          <small>
            {t('Reply to', 'Адрес ответа')} <bdi dir="ltr">{message.replyTo}</bdi>
          </small>
        )}
      </span>
      {meta}
    </>
  )
  // Render only text, including for imported HTML messages. No image, link
  // or markup from a remote sender is inserted into the webview.
  return (
    <>
      {last ? (
        <div className="mail-author">{author}</div>
      ) : (
        <button
          type="button"
          className={expanded ? 'mail-author' : 'mail-history'}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? (
            author
          ) : (
            <>
              {avatar}
              <strong className="ellipsis">
                <bdi>{name}</bdi>
              </strong>
              <span className="ellipsis">{preview(message.body)}</span>
              {meta}
            </>
          )}
        </button>
      )}
      {(last || expanded) && (
        <div className="mail-body" dir="auto">
          {message.body && message.body.length < 12000
            ? message.body.split(/\r?\n\r?\n/).map((text, index) => <p key={index}>{text}</p>)
            : message.body || t('No text in this message.', 'Письмо без текста.')}
        </div>
      )}
    </>
  )
}

function Composer({
  mail,
  thread,
  account,
  source,
  close,
}: Pick<Props, 'mail' | 'thread' | 'account'> & { source: MailMessage; close: () => void }) {
  const { t } = useText()
  const senders = mail.accounts.filter((item) => !item.localOnly)
  const [fromId, setFrom] = useState(thread.draftFromId || account.id)
  const [text, setText] = useState(thread.draft || '')
  const [review, setReview] = useState<{ id: string; to: string }>()
  const [sending, setSending] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const pending = useRef<{ text: string; fromId: string } | undefined>(undefined)
  const from = senders.find((item) => item.id === fromId)
  const to = source.replyTo || source.from
  const sender = account.localOnly ? source.to || t('Local draft', 'Локальный черновик') : from?.address
  const canSend = !account.localOnly && !!from && !!text.trim() && !!to && !mail.busy
  const changed = review && (review.id !== source.id || review.to !== to)
  useEffect(() => {
    input.current?.focus({ preventScroll: true })
    input.current?.closest('.mail-composer')?.scrollIntoView({ block: 'nearest' })
    // A reply survives leaving this thread. Explicit Cancel discards only
    // pending changes, preserving the previously saved draft.
    return () => {
      const draft = pending.current
      if (draft?.text.trim()) mail.saveDraft(thread.id, draft.text, draft.fromId)
    }
  }, [])
  function dismiss() {
    pending.current = undefined
    close()
  }
  async function send() {
    if (!review || changed || !canSend || sending) return
    setSending(true)
    const sent = await mail.sendReply(thread.id, text, fromId, review)
    setSending(false)
    if (sent) dismiss()
    else setReview(undefined)
  }
  return (
    <section className="mail-composer" aria-label={t('Reply draft', 'Черновик ответа')}>
      <div className="mail-address">
        <span>{t('From', 'От кого')}</span>
        {account.localOnly || senders.length < 2 ? (
          <bdi>{sender}</bdi>
        ) : (
          <AppSelect
            aria-label={t('Send from', 'Отправить с адреса')}
            value={fromId}
            disabled={sending}
            onValueChange={(id) => {
              setFrom(id)
              pending.current = { text, fromId: id }
            }}
          >
            {senders.map((item) => (
              <option key={item.id} value={item.id}>
                {item.address}
              </option>
            ))}
          </AppSelect>
        )}
      </div>
      <div className="mail-address">
        <span>{t('To', 'Кому')}</span>
        <bdi>
          {source.fromName && source.fromName !== to && source.from === to ? source.fromName + ' ' : ''}
          &lt;{to}&gt;
        </bdi>
      </div>
      <textarea
        ref={input}
        value={text}
        readOnly={sending}
        rows={4}
        aria-label={t('Reply text', 'Текст ответа')}
        dir="auto"
        placeholder={t('Write your reply…', 'Введите ответ…')}
        onChange={(e) => {
          setText(e.target.value)
          pending.current = { text: e.target.value, fromId }
        }}
      />
      <p>
        {account.localOnly
          ? t(
              'Imported message. You can save a local draft, but sending is unavailable.',
              'Импортированное письмо. Можно сохранить локальный черновик, отправка недоступна.',
            )
          : mail.demo
            ? t(
                'Example only. No email will leave this device.',
                'Пример. Письмо не отправится за пределы устройства.',
              )
            : t(
                'Drafts stay in Mellorin on this device.',
                'Черновики сохраняются в Mellorin на этом устройстве.',
              )}
      </p>
      <div className="mail-compose-actions">
        <button
          type="button"
          className="plain"
          disabled={sending || !text.trim()}
          onClick={() => {
            mail.saveDraft(thread.id, text, fromId)
            dismiss()
          }}
        >
          {t('Save draft', 'Сохранить черновик')}
        </button>
        <span className="spacer" />
        <button type="button" className="plain" disabled={sending} onClick={dismiss}>
          {t('Cancel', 'Отмена')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!canSend}
          aria-label={t('Send reply', 'Отправить ответ')}
          onClick={() => setReview({ id: source.id, to })}
        >
          <Send />
          {t('Send', 'Отправить')}
        </button>
      </div>
      {review && (
        <Sheet
          title={t('Review reply', 'Проверьте ответ')}
          close={() => {
            if (!sending) setReview(undefined)
          }}
        >
          <div className="mail-dialog">
            <strong>
              <bdi>{thread.subject}</bdi>
            </strong>
            <p>
              {t('From', 'От кого')} <bdi>{sender}</bdi>
              <br />
              {t('To', 'Кому')} <bdi dir="ltr">{review.to}</bdi>
            </p>
            <div className="mail-review-body" dir="auto">
              {text}
            </div>
            {changed && (
              <p role="alert">
                {t(
                  'A new message arrived. Check the recipient again.',
                  'Пришло новое письмо. Проверьте адрес ответа ещё раз.',
                )}
              </p>
            )}
            {mail.demo && (
              <p>
                {t(
                  'This adds a reply to the example only. No email is sent.',
                  'Ответ добавится только в пример. Настоящее письмо не отправится.',
                )}
              </p>
            )}
            <div className="mail-dialog-actions">
              <button
                type="button"
                data-focus
                className="plain"
                disabled={sending}
                onClick={() => setReview(undefined)}
              >
                {t('Back to draft', 'К черновику')}
              </button>
              <button
                type="button"
                className="primary"
                disabled={!!changed || !canSend || sending}
                onClick={() => void send()}
              >
                <Send />
                {mail.demo
                  ? t('Send in example', 'Отправить в примере')
                  : t('Confirm send', 'Подтвердить отправку')}
              </button>
            </div>
          </div>
        </Sheet>
      )}
    </section>
  )
}

export function MailReader({
  mail,
  thread,
  account,
  compact,
  back,
  createTask,
  openTask,
  askAgent,
}: Props) {
  const { t, ru } = useText()
  const [prompt, show] = useState<'agent' | 'discard'>()
  const replying = mail.focus.mode === 'reply'
  const source = latestIncoming(thread)
  const taskId = thread.taskId
  const star = thread.starred ? t('Remove star', 'Снять звезду') : t('Star message', 'Отметить звездой')
  const count = thread.messages.length
  const total = ru
    ? ({ one: 'письмо', few: 'письма', many: 'писем', other: 'писем' } as Record<string, string>)[
        new Intl.PluralRules('ru').select(count)
      ]
    : count === 1
      ? 'message'
      : 'messages'
  const closeReply = () => mail.setFocus({ mode: 'message', threadId: thread.id })
  function move(folder: MailFolder) {
    mail.move(thread.id, folder)
    back()
  }
  const options = [
    {
      label: thread.unread
        ? t('Mark as read', 'Отметить прочитанным')
        : t('Mark as unread', 'Отметить непрочитанным'),
      icon: thread.unread ? MailOpen : Mail,
      press: () => mail.markRead(thread.id, thread.unread),
    },
    ...(thread.folder !== 'inbox'
      ? [{ label: t('Move to inbox', 'Во входящие'), icon: Inbox, press: () => move('inbox') }]
      : []),
    ...(thread.folder !== 'archive'
      ? [{ label: t('Archive', 'В архив'), icon: Archive, press: () => move('archive') }]
      : []),
    ...(thread.folder !== 'spam'
      ? [{ label: t('Move to spam', 'В спам'), icon: ShieldAlert, press: () => move('spam') }]
      : []),
    ...(thread.folder !== 'trash'
      ? [
          {
            label: t('Move to trash', 'В корзину'),
            icon: Trash2,
            danger: true,
            press: () => move('trash'),
          },
        ]
      : []),
  ]
  const title = taskId ? t('Open task', 'Открыть задачу') : t('Create task', 'Создать задачу')
  const agent = t('Ask agent', 'Спросить агента')
  return (
    <article className={'mail-reader' + (replying ? ' is-replying' : '')} aria-label={thread.subject}>
      <header className="mail-head" data-tauri-drag-region={windowDragRegion}>
        {compact ? (
          <span className="mail-back">{t('Message', 'Письмо')}</span>
        ) : (
          <>
            <IconButton label={t('Back to message list', 'К списку писем')} onClick={back}>
              <ArrowLeft />
            </IconButton>
            <span className="mail-back">{t('Mail', 'Почта')}</span>
            <span className="spacer" />
            <button
              className="primary"
              aria-label={title}
              title={title}
              onClick={() => (taskId ? openTask(taskId) : createTask(thread))}
            >
              {taskId ? <ArrowUpRight /> : <SquareCheck />}
              <span>{title}</span>
            </button>
            <button
              className="primary"
              aria-label={agent}
              title={
                mail.settings.chatEnabled
                  ? agent
                  : t(
                      'Enable selected messages in Mail accounts',
                      'Разрешите доступ к выбранным письмам в настройках почты',
                    )
              }
              onClick={() => {
                if (!mail.settings.chatEnabled) return show('agent')
                if (replying) closeReply()
                askAgent(thread)
              }}
            >
              <Sparkles />
              <span>{agent}</span>
            </button>
          </>
        )}
      </header>
      <div className="mail-scroll">
        <div className="mail-paper">
          <h1 dir="auto">{thread.subject}</h1>
          <div className="mail-meta">
            <Mail size={14} />
            <span>
              {count} {total}
            </span>
            <i />
            <span className="mail-account-dot" data-index={mail.accounts.indexOf(account) % 5} />
            <span className="ellipsis">
              <bdi>{account.address}</bdi>
            </span>
            <span className="spacer" />
            {!compact && (
              <>
                <IconButton
                  label={star}
                  aria-pressed={thread.starred}
                  className="mail-star"
                  onClick={() => mail.star(thread.id, !thread.starred)}
                >
                  <Star />
                </IconButton>
                <MailMenu
                  disabled={mail.busy}
                  label={t('Message actions', 'Действия с письмом')}
                  items={options}
                />
              </>
            )}
          </div>
          {thread.messages.map((message, i) => (
            <Letter key={message.id} message={message} last={i === count - 1} />
          ))}
          {!compact &&
            source &&
            (replying ? (
              <Composer
                account={account}
                mail={mail}
                thread={thread}
                source={source}
                close={closeReply}
              />
            ) : (
              <div className="mail-reply-row">
                <button
                  type="button"
                  className="primary"
                  onClick={() => mail.setFocus({ threadId: thread.id, mode: 'reply' })}
                >
                  <Reply />
                  {thread.draft ? t('Edit draft', 'Изменить черновик') : t('Reply', 'Ответить')}
                </button>
                {thread.draft && (
                  <button type="button" className="plain" onClick={() => show('discard')}>
                    {t('Discard draft', 'Удалить черновик')}
                  </button>
                )}
              </div>
            ))}
        </div>
      </div>
      {prompt && (
        <Sheet
          small
          title={
            prompt === 'agent'
              ? t('Agent access', 'Доступ агента')
              : t('Discard draft?', 'Удалить черновик?')
          }
          close={() => show(undefined)}
        >
          <div className="mail-dialog">
            <p>
              {prompt === 'agent'
                ? t(
                    'Access to selected messages is off. You can enable it in Mail accounts.',
                    'Доступ к выбранным письмам отключён. Его можно включить в настройках почтовых ящиков.',
                  )
                : t(
                    'This removes the draft from this device. The original conversation stays in your mailbox.',
                    'Черновик будет удалён с этого устройства. Исходная переписка останется в ящике.',
                  )}
            </p>
            <div className="mail-dialog-actions">
              <button type="button" className="plain" data-focus onClick={() => show(undefined)}>
                {t('Cancel', 'Отмена')}
              </button>
              {prompt === 'agent' ? (
                <button
                  type="button"
                  className="primary"
                  onClick={() => mail.setFocus({ mode: 'accounts', threadId: thread.id })}
                >
                  {t('Mail accounts', 'Почтовые ящики')}
                </button>
              ) : (
                <button
                  type="button"
                  className="danger"
                  onClick={() => {
                    mail.saveDraft(thread.id, '')
                    show(undefined)
                  }}
                >
                  {t('Discard draft', 'Удалить черновик')}
                </button>
              )}
            </div>
          </div>
        </Sheet>
      )}
    </article>
  )
}
