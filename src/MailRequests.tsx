import { ArrowUpRight, CircleCheck, LockKeyhole } from 'lucide-react'
import type { CommunicationProps } from './Communication'
import { listColor } from './colors'
import type { MailThread } from './mail'
import type { requestsFor } from './mailReviewModel'
import { displayTitle } from './meeting'
import type { Task } from './model'
import { TaskTime, useText } from './ui'
import { localOccurrence, ymd } from './model'
import './mailRequests.css'

type Props = Pick<CommunicationProps, 'mail' | 'data' | 'createTask' | 'openTask'> & {
  thread: MailThread
  requests: ReturnType<typeof requestsFor>
  source?: Task
  draftReply: () => void
}

export function MailRequests({
  mail,
  thread,
  data,
  createTask,
  openTask,
  source,
  draftReply,
  requests,
}: Props) {
  const { t, ru, time, when } = useText()
  const message = thread.messages.at(-1)!
  const date = new Date(message.date)
  const name = message.fromName || message.from
  const account = mail.accounts.find((a) => a.id === thread.accountId)
  const visible = requests.filter((r) => !r.dismissed)
  const firstDelivery = requests.find((r) => !r.reply)
  const title = ru
    ? 'Просьбы от ' + name + ' · ' + visible.length
    : visible.length + (visible.length === 1 ? ' request from ' : ' requests from ') + name
  const hasDraft = !!thread.draft
  return (
    <section className="mail-requests" aria-label={t('Review requests', 'Разобрать просьбы')}>
      <h2>{title}</h2>
      <small>
        {when(ymd(date))} · {time(date.getHours() * 60 + date.getMinutes())} · {account?.address}
      </small>
      {requests.map((request) => {
        const { id, quote, reply, dismissed } = request
        const linkedId = thread.requestTasks?.[id]
        const linked = linkedId && data.tasks.find((task) => task.id === linkedId)
        const suggestion = !linkedId && request === firstDelivery && !thread.taskId ? source : undefined
        const task = linked || suggestion
        const list = task && data.lists.find((l) => l.id === task.list)
        const heading = reply
          ? /confirm|подтверд/iu.test(quote)
            ? t('Confirm receipt', 'Подтвердить получение')
            : t('Reply', 'Ответить')
          : /\bsend\b|пришли|отправ/iu.test(quote)
            ? t('Send materials', 'Отправить материалы')
            : t('Follow up', 'Выполнить просьбу')
        if (dismissed)
          return (
            <div key={id} className="mail-request-hidden">
              <small className="ellipsis">{quote}</small>
              <button
                type="button"
                className="plain"
                onClick={() => mail.dismissRequest(thread.id, id, false)}
              >
                {t('Undo', 'Вернуть')}
              </button>
            </div>
          )
        return (
          <section key={id}>
            <h3>
              {heading}
              <small>{request.time || (reply ? t('Reply', 'Ответ') : t('Task', 'Задача'))}</small>
            </h3>
            <blockquote dir="auto">{quote}</blockquote>
            {task && (
              <>
                {suggestion && (
                  <p>
                    {t(
                      'This task may cover part of the request.',
                      'Возможно, эта задача относится к просьбе.',
                    )}
                  </p>
                )}
                <button type="button" className="agent-linked" onClick={() => openTask(task.id)}>
                  <CircleCheck size={16} style={{ color: listColor(list) }} />
                  <span>
                    <b className="ellipsis">{displayTitle(task)}</b>
                    <small>{list?.title}</small>
                    <TaskTime item={localOccurrence(task)} />
                  </span>
                  <ArrowUpRight />
                </button>
              </>
            )}
            {linkedId && !linked && (
              <p>
                {t(
                  'The linked task is unavailable. Check Trash.',
                  'Связанная задача недоступна. Проверьте корзину.',
                )}
              </p>
            )}
            {!reply && !linkedId && (
              <p>{t('When would you like to work on this?', 'Когда хотите этим заняться?')}</p>
            )}
            <div className="brief-ops">
              {reply && (
                <button className="primary" onClick={draftReply}>
                  {hasDraft ? t('Open draft', 'Открыть черновик') : t('Draft reply', 'Черновик ответа')}
                </button>
              )}
              {!linkedId && (
                <button
                  className={reply ? 'plain' : 'primary'}
                  onClick={() =>
                    createTask(thread, id, request === firstDelivery ? thread.subject : quote)
                  }
                >
                  {reply
                    ? t('Create task', 'Создать задачу')
                    : t('Plan delivery', 'Запланировать отправку')}
                </button>
              )}
              {suggestion && (
                <button className="plain" onClick={() => mail.linkTask(thread.id, suggestion.id, id)}>
                  {t('Link to task', 'Связать с задачей')}
                </button>
              )}
              <button className="plain" onClick={() => mail.dismissRequest(thread.id, id, true)}>
                {t('Dismiss', 'Скрыть')}
              </button>
            </div>
          </section>
        )
      })}
      {!visible.some((r) => r.reply) && (
        <button className="plain" onClick={draftReply}>
          {hasDraft ? t('Open draft', 'Открыть черновик') : t('Draft reply', 'Черновик ответа')}
        </button>
      )}
      <small className="mail-request-hint">
        <LockKeyhole size={13} />
        {t('Nothing is sent until you review the reply.', 'Перед отправкой вы проверите ответ.')}
      </small>
    </section>
  )
}
