import type { MailStore, MailThread, MailFocus } from './mail'
import type { Snapshot, Occurrence, Layer } from './model'
import { IconButton, useText } from './ui'
import { CalendarDays } from 'lucide-react'
import { lazy, Suspense } from 'react'
import './communication.css'

const AgentChat = lazy(() => import('./AgentChat').then((m) => ({ default: m.AgentChat })))
const DailyBrief = lazy(() => import('./DailyBrief').then((m) => ({ default: m.DailyBrief })))
const MailWorkspace = lazy(() => import('./MailWorkspace').then((m) => ({ default: m.MailWorkspace })))
export type CommunicationProps = {
  section: 'mail' | 'brief'
  mail: MailStore
  data: Snapshot
  visit: (s: 'mail' | 'brief', focus?: MailFocus, chat?: string) => void
  createTask: (t: MailThread, requestId?: string, title?: string) => void
  openTask: (id: string) => void
  open: (item: Occurrence) => void
  chatId?: string
  setChat: (id?: string) => void
  manageAgents: () => void
  narrow: boolean
  backToCalendar: () => void
  editorOpen: boolean
  canSave: boolean
  showDay: (date: string, layer: Layer) => void
  saveRequest: (base: Snapshot, next: Snapshot) => Promise<void>
}
export function Communication(props: CommunicationProps) {
  const { section, narrow, backToCalendar, mail, createTask, openTask, editorOpen, setChat } = props
  const { t } = useText()
  const thread =
    props.chatId && props.chatId === mail.focus.threadId && mail.focus.mode === 'message'
      ? mail.threads.find((item) => item.id === props.chatId)
      : undefined
  return (
    <div className="communication">
      {narrow && (
        <div className="comm-nav">
          <IconButton label={t('Back to calendar', 'К календарю')} onClick={backToCalendar}>
            <CalendarDays />
          </IconButton>
          <button onClick={() => props.visit('mail')}>{t('Mail', 'Почта')}</button>
          <button onClick={() => props.visit('brief')}>{t('Daily brief', 'Обзор дня')}</button>
        </div>
      )}
      <div className="comm-body">
        <Suspense fallback={<div role="status">{t('Opening', 'Открытие')}</div>}>
          {section === 'brief' && <DailyBrief {...props} />}
          {section === 'mail' && (
            <MailWorkspace
              mail={mail}
              createTask={createTask}
              openTask={openTask}
              askAgent={(thread) => setChat(thread.id)}
              compact={editorOpen || !!thread}
            />
          )}
          {section === 'mail' && thread && (
            <div className="chat-pane" hidden={editorOpen}>
              <AgentChat key={thread.id} {...props} thread={thread} />
            </div>
          )}
        </Suspense>
      </div>
    </div>
  )
}
