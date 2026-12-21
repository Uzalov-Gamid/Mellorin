import { useMemo } from 'react'
import { ArrowLeft, ArrowUpRight, CheckCircle, Mail } from 'lucide-react'
import type { MailAccount, MailStore } from './mail'
import { excerpt } from './briefModel'
import { reviewInbox } from './mailReviewModel'
import { IconButton, useText } from './ui'
import { windowDragRegion } from './windowChrome'
import './mailReview.css'

type Props = {
  mail: MailStore
  accountId: string
  back: () => void
  manage: () => void
  reconnect: (account: MailAccount) => void
}

export function MailReview({ mail, accountId, back, manage, reconnect }: Props) {
  const { t, ru, time } = useText()
  const { accounts, counts, total, attention } = useMemo(
    () => reviewInbox(mail, accountId),
    [mail.accounts, mail.settings, mail.threads, accountId],
  )
  const title = t('Inbox review', 'Разбор почты')
  const partial = accounts.some((a) => a.error)
  return (
    <section className="mail-reader mail-review" aria-label={title}>
      <header className="mail-head" data-tauri-drag-region={windowDragRegion}>
        <IconButton label={t('Back to inbox', 'К входящим')} onClick={back}>
          <ArrowLeft />
        </IconButton>
        <b className="ellipsis">{title}</b>
        <span className="spacer" />
        <button className="primary" onClick={manage}>
          {t('Review settings', 'Настроить обзор')}
        </button>
      </header>
      <div className="mail-scroll">
        <div className="mail-paper">
          <h1>
            {accounts.length
              ? ru
                ? 'Проверено переписок на устройстве — ' + total
                : total +
                  (total === 1 ? ' local conversation reviewed' : ' local conversations reviewed')
              : t('Choose inboxes to review', 'Выберите ящики для разбора')}
          </h1>
          <p>
            {!accounts.length
              ? t(
                  'Include an account in Daily brief to review it here.',
                  'Добавьте ящик в обзор дня, чтобы просматривать его здесь.',
                )
              : partial
                ? t(
                    'Some mailboxes could not sync. You can still review the messages on this device.',
                    'Часть ящиков не обновилась. Доступны письма, уже сохранённые на устройстве.',
                  )
                : t(
                    'Checks the latest incoming text in each local conversation. Refresh loads up to 25 recent messages per inbox.',
                    'Проверяется последнее входящее письмо каждой локальной переписки. Обновление загружает до 25 последних писем из каждого ящика.',
                  )}
          </p>
          {!!accounts.length && (
            <>
              <h3>{t('Selected inboxes', 'Выбранные ящики')}</h3>
              {accounts.map((account) => (
                <div className="mail-review-item" key={account.id}>
                  <span className="mail-account-dot" data-index={mail.accounts.indexOf(account) % 5} />
                  <span>
                    <bdi>{account.address}</bdi>
                    <small>
                      {t('Reviewed', 'Проверено')} · {counts.get(account.id)}
                      {account.error && ' · ' + account.error}
                    </small>
                  </span>
                  {account.error && !account.localOnly && !mail.demo ? (
                    <button
                      type="button"
                      className="primary"
                      disabled={mail.busy}
                      onClick={() => reconnect(account)}
                    >
                      {t('Reconnect', 'Подключить')}
                    </button>
                  ) : (
                    <small>
                      <CheckCircle size={13} /> {t('Checked locally', 'На устройстве')}
                    </small>
                  )}
                </div>
              ))}
              <h3>
                {t('Needs your attention', 'Требует внимания')} <small>{attention.length}</small>
              </h3>
              {attention.map(({ thread, requests }) => {
                const message = thread.messages.at(-1)!
                const date = new Date(message.date)
                return (
                  <button
                    type="button"
                    key={thread.id}
                    className="mail-review-item"
                    onClick={() => mail.setFocus({ mode: 'message', threadId: thread.id })}
                  >
                    <Mail size={15} />
                    <span>
                      <bdi>{thread.subject}</bdi>
                      <small>
                        {message.fromName} · {time(date.getHours() * 60 + date.getMinutes())}
                        {!!requests.length && ' · ' + t('Requests', 'Просьбы') + ' ' + requests.length}
                      </small>
                      <span>{requests[0]?.quote || excerpt(message.body)}</span>
                    </span>
                    <ArrowUpRight size={14} />
                  </button>
                )
              })}
              {!attention.length && (
                <p>
                  {t(
                    'No requests found in these conversations.',
                    'В этих переписках просьб не найдено.',
                  )}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  )
}
