import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  CalendarCheck,
  ChevronRight,
  Mail,
  Maximize2,
  Minimize2,
  Plus,
  Reply,
  Sparkles,
  SquareCheck,
  X,
} from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import type { MailThread } from './mail'
import { MailRequests } from './MailRequests'
import { requestsFor } from './mailReviewModel'
import { native } from './storage'
import { agentError, connectionResult, labels, useAgents } from './agents'
import { AppSelect } from './AppSelect'
import {
  questionContext,
  dayAnswer,
  threadContext,
  threadAnswer,
  relatedTask,
  suggestion,
} from './briefModel'
import type { CommunicationProps } from './Communication'
import { IconButton, useText } from './ui'
import { displayTitle } from './meeting'
import { windowDragRegion } from './windowChrome'
import { listColor } from './colors'
import './dailyBrief.css'
import { agentPrompt, previewReference, type AgentReference } from './agentReference'
import './agentReference.css'
import './agents.css'

type ChatProps = CommunicationProps & { thread?: MailThread; startRequest?: (text: string) => void }
type Exchange = { question: string; answer: string; model: string; draft?: boolean }
export function AgentChat(props: ChatProps) {
  const { t, ru, time, when } = useText()
  const { mail, data, thread, visit, createTask, openTask, setChat } = props
  const [expanded, expand] = useState(false)
  const [query, write] = useState('')
  const [history, append] = useState<Exchange[]>([])
  const [waiting, wait] = useState(false)
  const [menu, show] = useState(false)
  const [models, setModels] = useState<string[]>()
  const [model, choose] = useState('')
  const [warning, warn] = useState('')
  const { connected, preferred, refresh } = useAgents(mail.demo)
  const [selected, selectProvider] = useState<string>()
  const provider = connected.find((a) => a.id === (selected ?? preferred))
  const unavailable = !!selected && !provider
  const activeName = provider ? labels[provider.id] : model || t('Built-in overview', 'Встроенный обзор')
  const [attachment, setAttachment] = useState<{ scope: string; reference: AgentReference }>()
  const scope = provider
    ? JSON.stringify([provider.id, provider.model, provider.generation, thread?.accountId, thread?.id])
    : ''
  const reference = scope && attachment?.scope === scope ? attachment.reference : undefined
  const include = !!reference
  function share(target: string) {
    setAttachment(
      target ? { scope: target, reference: previewReference(data, query, ru, thread) } : undefined,
    )
  }
  useEffect(() => {
    setAttachment(undefined)
  }, [scope])
  function select(id: string) {
    if (id === 'manage') {
      show(false)
      props.manageAgents()
      return
    }
    selectProvider(id)
    choose('')
    share('')
    warn('')
  }
  const threadMode = !!thread
  const panel = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const source = thread && relatedTask(thread, data)
  const sourceList = source && data.lists.find((l) => l.id === source.list)
  const active = threadMode || history.length > 0 || waiting
  const disabled = threadMode && !mail.settings.chatEnabled
  const label = thread
    ? t('Ask about this thread…', 'Спросить о переписке…')
    : t('Ask about your day…', 'Спросить о планах…')
  useEffect(() => {
    if (panel.current)
      panel.current.scrollTop = history.length || waiting ? panel.current.scrollHeight : 0
  }, [history, waiting])
  useEffect(() => {
    if (!menu) return
    const outside = (e: Event) => {
      if (!menuRef.current?.contains(e.target as Node)) show(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        show(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', esc, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', esc, true)
    }
  }, [menu])
  useEffect(() => {
    if (thread) input.current?.focus({ preventScroll: true })
  }, [thread?.id])
  async function send(question = query) {
    const prompt = question.trim()
    if (!prompt || disabled || waiting || unavailable) return
    if (reference?.day && questionContext(data, prompt).day !== reference.day) {
      // A shortcut or a newly typed question changed the day. Do not attach
      // either day's tasks automatically, even if the previous box was ticked.
      share('')
      write(prompt)
      show(false)
      warn(
        t(
          'The date changed. Select the tasks again to share them.',
          'Дата изменилась. Выберите задачи для отправки заново.',
        ),
      )
      return
    }
    show(false)
    wait(true)
    write('')
    warn('')
    const draft = !!thread && /draft|write a reply|черновик|напиши ответ/i.test(prompt)
    try {
      if (provider) {
        const payload = agentPrompt(prompt, reference)
        const answer = await invoke<string>('agent_ask', {
          id: provider.id,
          model: provider.model,
          generation: provider.generation,
          prompt: payload,
        })
        connectionResult(provider.id)
        append((prev) => [
          ...prev.slice(-29),
          { question: prompt, answer, model: labels[provider.id], draft },
        ])
        share('')
        return
      }
      const context = thread ? threadContext(thread) : questionContext(data, prompt)
      const answer = model
        ? await invoke<string>('local_answer', {
            model,
            question: prompt,
            context: JSON.stringify(context),
            ru,
          })
        : thread
          ? threadAnswer(thread, prompt, ru)
          : dayAnswer(data, prompt, ru)
      append((prev) => [...prev.slice(-29), { question: prompt, answer, model, draft }])
    } catch (reason) {
      write(prompt)
      if (provider) {
        selectProvider(provider.id)
        if (reason === 'agent-changed' || reason === 'agent-offline') {
          share('')
          refresh()
        }
        connectionResult(provider.id, reason)
        warn(agentError(reason, ru))
        return
      }
      warn(
        t(
          'Ollama did not answer. Check the selected model or use the built-in overview.',
          'Ollama не ответила. Проверьте модель или выберите встроенный обзор.',
        ),
      )
    } finally {
      wait(false)
    }
  }
  async function loadModels() {
    warn('')
    try {
      const values = await invoke<string[]>('local_models')
      setModels(values)
      if (!values.length) warn(t('No downloaded model found.', 'Загруженных моделей пока нет.'))
    } catch {
      warn(t('Ollama is unavailable on this device.', 'Ollama недоступна на этом устройстве.'))
    }
  }
  function draftReply() {
    if (!thread) return
    const last = history.at(-1)
    if (!thread.draft)
      mail.saveDraft(thread.id, last?.draft ? last.answer : suggestion(thread, ru), thread.accountId)
    visit('mail', { threadId: thread.id, mode: 'reply' })
  }
  function back() {
    if (thread) setChat(undefined)
    else append([])
  }
  const requests = thread ? requestsFor(thread) : []
  const reviewing = requests.length > 1
  const intro = thread && !reviewing ? threadAnswer(thread, '', ru) : ''
  return (
    <section
      className={'agent-chat ' + (thread ? 'in-mail' : 'in-brief') + (expanded ? ' expanded' : '')}
      data-active={active}
      aria-label={t('Agent', 'Агент')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          if (menu) {
            show(false)
            trigger.current?.focus()
          } else if (expanded) expand(false)
          else if (active) back()
          else input.current?.blur()
        }
      }}
    >
      {active && (
        <header className="agent-title" data-tauri-drag-region={windowDragRegion}>
          <Sparkles />
          <b>{t('Agent', 'Агент')}</b>
          <small>{unavailable ? t('Agent unavailable', 'Агент недоступен') : activeName}</small>
          {thread && (
            <IconButton
              label={expanded ? t('Collapse chat', 'Свернуть чат') : t('Expand chat', 'Развернуть чат')}
              onClick={() => expand(!expanded)}
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </IconButton>
          )}
          <IconButton label={t('Close chat', 'Закрыть чат')} onClick={back}>
            <X />
          </IconButton>
        </header>
      )}
      {active && (
        <div ref={panel} className="agent-content" aria-live="polite">
          {thread && (
            <button className="agent-source" onClick={() => setChat(undefined)}>
              <Mail />
              <span className="ellipsis">{thread.subject}</span>
              <ArrowUpRight />
            </button>
          )}
          {disabled ? (
            <button className="brief-link" onClick={() => visit('mail', { mode: 'accounts' })}>
              {t('Manage chat access', 'Настроить доступ к переписке')}
              <ChevronRight />
            </button>
          ) : (
            <>
              {thread &&
                (reviewing ? (
                  <MailRequests
                    thread={thread}
                    requests={requests}
                    mail={mail}
                    data={data}
                    createTask={createTask}
                    openTask={openTask}
                    source={source}
                    draftReply={draftReply}
                  />
                ) : (
                  <p>{intro}</p>
                ))}
              {!reviewing && source && (
                <button className="agent-linked" onClick={() => openTask(source.id)}>
                  <SquareCheck style={{ color: listColor(sourceList) }} />
                  <span>
                    <b className="ellipsis">{displayTitle(source)}</b>
                    <small>
                      {sourceList?.title} · {when(source.date)}
                      {source.start != null
                        ? ' · ' + time(source.start) + '–' + time(source.start + source.duration)
                        : ''}
                    </small>
                  </span>
                  <ArrowUpRight />
                </button>
              )}
              {!reviewing && source && source.id !== thread?.taskId && (
                <p>
                  {t(
                    'This task may cover part of the request. When would you like to send the result?',
                    'Эта задача может быть связана с просьбой. Когда вы хотите отправить результат?',
                  )}
                </p>
              )}
              {history.map((item, index) => (
                <div className="exchange" key={index}>
                  <p>{item.question}</p>
                  <small>{item.model || t('Built-in overview', 'Встроенный обзор')}</small>
                  <p>{item.answer}</p>
                </div>
              ))}
              {waiting && <p role="status">{t('Working…', 'Подготовка ответа…')}</p>}
              {thread && !reviewing && (
                <div className="brief-ops">
                  <button className="primary" onClick={draftReply}>
                    <Reply />
                    {thread.draft
                      ? t('Open draft', 'Открыть черновик')
                      : t('Draft reply', 'Черновик ответа')}
                  </button>
                  <button className="primary" onClick={() => createTask(thread)}>
                    <CalendarCheck />
                    {thread.taskId
                      ? t('View task', 'К задаче')
                      : source
                        ? t('Plan delivery', 'Запланировать отправку')
                        : t('Create task', 'Создать задачу')}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
      {!disabled && (
        <div className="agent-bottom">
          {unavailable ? (
            <p role="alert">
              {t(
                'This agent was disconnected. Choose an agent to continue.',
                'Агент отключён. Выберите агента для продолжения.',
              )}
            </p>
          ) : (
            warning && <p role="alert">{warning}</p>
          )}
          {reference && provider && (
            <label className="agent-reference">
              <span>
                {labels[provider.id]}
                {reference.day && ' · ' + reference.day} ·{' '}
                {t('Edit what you share', 'Измените перед отправкой')}
              </span>
              <textarea
                aria-label={t('Shared context', 'Контекст для отправки')}
                disabled={waiting}
                maxLength={12000}
                rows={Math.min(5, Math.max(2, reference.text.split('\n').length))}
                value={reference.text}
                onChange={(e) =>
                  setAttachment({ scope, reference: { ...reference, text: e.target.value } })
                }
              />
            </label>
          )}
          <div className="agent-input">
            <textarea
              ref={input}
              rows={2}
              disabled={waiting}
              placeholder={label}
              aria-label={label}
              value={query}
              maxLength={2800}
              onChange={(e) => write(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void send()
                }
              }}
            />
            <div className="agent-menu-anchor" ref={menuRef}>
              <IconButton
                label={t('Agent options', 'Возможности агента')}
                ref={trigger}
                aria-expanded={menu}
                disabled={waiting}
                onClick={() => show(!menu)}
              >
                <Plus />
              </IconButton>
              {menu && (
                <div className="agent-options">
                  {(thread
                    ? [
                        t('What is being requested?', 'О чём просят?'),
                        t('Draft a reply', 'Напиши ответ'),
                      ]
                    : [
                        t('What is next?', 'Какие планы?'),
                        t('When am I free today?', 'Когда я свободен сегодня?'),
                        t('Meetings tomorrow', 'Встречи завтра'),
                      ]
                  ).map((q) => (
                    <button key={q} onClick={() => void send(q)} disabled={waiting}>
                      {q}
                    </button>
                  ))}
                  {props.startRequest && !mail.demo && (
                    <button
                      onClick={() => {
                        show(false)
                        props.startRequest?.(query)
                      }}
                    >
                      {t('Calendar requests', 'Запросы к календарю')}
                    </button>
                  )}
                  <hr />
                  <button
                    aria-pressed={!model && !provider}
                    onClick={() => {
                      select('')
                      show(false)
                      warn('')
                    }}
                  >
                    {t('Built-in overview', 'Встроенный обзор')}
                  </button>
                  {native && !mail.demo && (
                    <>
                      <button onClick={() => select('manage')}>
                        {t('Manage agents', 'Настроить агентов')}
                      </button>
                      <button onClick={() => void loadModels()}>
                        {t('Find Ollama models', 'Найти модели Ollama')}
                      </button>
                      {models?.map((m) => (
                        <button
                          key={m}
                          aria-pressed={model === m}
                          onClick={() => {
                            select('')
                            choose(m)
                            show(false)
                            warn('')
                          }}
                        >
                          {m}
                        </button>
                      ))}
                      <small>
                        {thread
                          ? t(
                              'Only the Ollama shortcuts above automatically include text from this thread on this Mac.',
                              'Только при быстром выборе Ollama здесь к запросу на этом Mac автоматически добавляется текст переписки.',
                            )
                          : t(
                              'The Ollama shortcuts above include task titles and times for today or tomorrow on this Mac.',
                              'При быстром выборе Ollama здесь на этом Mac автоматически передаются названия и время дел на сегодня или завтра.',
                            )}
                      </small>
                    </>
                  )}
                </div>
              )}
            </div>
            {connected.length || unavailable ? (
              <div className="provider-input">
                <AppSelect
                  aria-label={t('Chat agent', 'Агент чата')}
                  value={unavailable ? 'unavailable' : model ? 'local' : (provider?.id ?? '')}
                  disabled={waiting}
                  onValueChange={select}
                >
                  {unavailable && (
                    <option value="unavailable" disabled>
                      {t('Select an agent', 'Выберите агента')}
                    </option>
                  )}
                  <optgroup label={t('For this chat', 'В этом чате')}>
                    <option value="">{t('Built-in overview', 'Встроенный обзор')}</option>
                    {model && (
                      <option value="local" disabled>
                        {model}
                      </option>
                    )}
                    {connected.map(({ id, model }) => (
                      <option key={id} value={id}>
                        {labels[id] + (model ? ' · ' + model : '')}
                      </option>
                    ))}
                  </optgroup>
                  <option value="manage">{t('Manage agents', 'Настроить агентов')}</option>
                </AppSelect>
                {provider && (
                  <label>
                    <input
                      type="checkbox"
                      checked={include}
                      disabled={waiting}
                      onChange={(e) => share(e.target.checked ? scope : '')}
                    />
                    {thread
                      ? t('Include last 5 messages', 'Приложить последние 5 писем')
                      : t('Include task titles and times', 'Приложить названия дел и время')}
                  </label>
                )}
              </div>
            ) : (
              <small>
                {model || t('Built-in · summaries and actions', 'Встроенные сводки и действия')}
              </small>
            )}
            <IconButton
              label={t('Ask agent', 'Спросить агента')}
              disabled={!query.trim() || waiting || unavailable}
              onClick={() => void send()}
            >
              <ArrowUp />
            </IconButton>
          </div>
        </div>
      )}
    </section>
  )
}
