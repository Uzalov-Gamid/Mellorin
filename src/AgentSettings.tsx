import { useEffect, useRef, useState, type FormEvent } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Check, ChevronLeft } from 'lucide-react'
import { AppSelect } from './AppSelect'
import { useText } from './ui'
import { native } from './storage'
import {
  agentError,
  connectionResult,
  connectionsChanged,
  isApi,
  labels,
  setDefault,
  useAgents,
  type Provider,
  type Agent,
} from './agents'
import './agents.css'

function Sharing({ id }: { id?: Provider }) {
  const { t } = useText()
  const destination =
    id === 'ollama'
      ? t('The model runs on this Mac.', 'Модель работает на этом Mac.')
      : id === 'claude'
        ? t(
            'Claude Code uses its configured API provider.',
            'Claude Code использует настроенного поставщика API.',
          )
        : id
          ? t('Requests go to ', 'Запросы получает ') + (id === 'anthropic' ? 'Anthropic.' : 'OpenAI.')
          : ''
  return (
    <>
      <h4>{t('What you share', 'Какие данные передаются')}</h4>
      <p>
        {destination}{' '}
        {t(
          'Only your message and selected context are shared when you press Send.',
          'При отправке передаются только ваше сообщение и выбранный контекст.',
        )}
      </p>
      <small>
        {t(
          'The agent can suggest changes. You decide what to apply or send.',
          'Агент предлагает изменения. Вы решаете, что применить или отправить.',
        )}
      </small>
    </>
  )
}

export default function AgentSettings({ demo }: { demo: boolean }) {
  const { t, ru } = useText()
  const { connected, error, preferred, refresh, failures } = useAgents(demo)
  const [id, open] = useState<Provider>()
  const available = native && !demo
  const help = {
    codex: t('Local CLI · Sign in with ChatGPT', 'На этом Mac · Вход через ChatGPT'),
    claude: t('Local CLI · API access for chat', 'На этом Mac · Доступ к чату через API'),
    ollama: t('Runs a local model on this Mac', 'Локальная модель на этом Mac'),
    openai: t('Use an OpenAI API key', 'Ключ API проекта OpenAI'),
    anthropic: t('Use an Anthropic API key', 'Ключ API Anthropic'),
  }
  function row(key: Provider) {
    const item = connected.find((a) => a.id === key)
    const issue = item && failures[key]
    const expired = issue === 'agent-login' || issue === 'agent-codex-api'
    const limit = issue === 'agent-limit'
    const action =
      expired && key === 'codex'
        ? t('Sign in again', 'Войти снова')
        : item
          ? t('Manage', 'Управление')
          : t('Connect', 'Подключить')
    const info =
      item && key === 'codex'
        ? t('Local CLI · Signed in with ChatGPT', 'На этом Mac · Вход через ChatGPT')
        : help[key]
    return (
      <div key={key} className="provider-row">
        <div>
          <b>{labels[key]}</b>
          <small>{issue ? agentError(issue, ru) : info + (item?.model ? ' · ' + item.model : '')}</small>
        </div>
        <span data-issue={!!issue || undefined}>
          {limit ? (
            t('Limit reached', 'Лимит исчерпан')
          ) : expired ? (
            t('Sign-in expired', 'Нужен вход')
          ) : issue ? (
            t('Check access', 'Проверьте доступ')
          ) : item ? (
            <>
              <Check size={14} />
              {t('Connected', 'Подключено')}
            </>
          ) : (
            t('Not connected', 'Не подключено')
          )}
        </span>
        <button
          type="button"
          className="pref-secondary"
          aria-label={action + ' ' + labels[key]}
          onClick={() => open(key)}
          disabled={!available || error}
        >
          {action}
        </button>
      </div>
    )
  }
  return (
    <div className="provider-settings">
      {!available && (
        <p>
          {t(
            'Connect agents in the desktop app outside the example week.',
            'Подключайте агентов в приложении на Mac вне демонстрационного режима.',
          )}
        </p>
      )}
      {error && (
        <p role="alert">
          {t('Could not load connections.', 'Не удалось прочитать подключения.')}{' '}
          <button type="button" onClick={refresh}>
            {t('Retry', 'Повторить')}
          </button>
        </p>
      )}
      {id && available && !error ? (
        <Connection
          key={id}
          id={id}
          selected={connected.find((item) => item.id === id)}
          navigate={open}
          saved={(removed) => {
            if (removed && id === preferred) setDefault('')
            connectionsChanged()
            open(undefined)
          }}
        />
      ) : (
        <>
          <h4>{t('Chat', 'Чат')}</h4>
          <div className="provider-row">
            <div>
              <b>{t('Default agent', 'Агент по умолчанию')}</b>
              <small>
                {t('Choose a different agent in any chat.', 'Агента можно сменить в любом чате.')}
              </small>
            </div>
            <AppSelect
              aria-label={t('Default agent', 'Агент по умолчанию')}
              value={preferred}
              disabled={!available || !connected.length}
              onValueChange={setDefault}
            >
              <option value="">{t('Built-in overview', 'Встроенный обзор')}</option>
              {connected.map(({ id }) => (
                <option key={id} value={id}>
                  {labels[id]}
                </option>
              ))}
            </AppSelect>
          </div>
          <h4>{t('Local apps', 'Приложения на Mac')}</h4>
          {row('codex')}
          {row('claude')}
          {row('ollama')}
          <h4>{t('API keys', 'Ключи API')}</h4>
          {row('openai')}
          {row('anthropic')}
          {connected.some((a) => failures[a.id]) ? (
            <>
              <h4>{t('When a request fails', 'Если запрос не удался')}</h4>
              <p>
                {t(
                  'Your draft is kept. Mellorin won’t retry or switch agents automatically.',
                  'Черновик сохранится. Mellorin не повторяет запрос и не меняет агента самостоятельно.',
                )}
              </p>
              <small>
                {t(
                  'Review the context before sharing it with another agent.',
                  'Перед отправкой другому агенту проверьте контекст.',
                )}
              </small>
            </>
          ) : (
            <Sharing />
          )}
        </>
      )}
    </div>
  )
}

type ConnectionProps = {
  id: Provider
  selected?: Agent
  navigate: (next?: Provider) => void
  saved: (removed: boolean) => void
}
type Operation = 'connect' | 'verify' | 'disconnect' | 'login' | 'terminal'
function Connection({ id, selected, navigate, saved }: ConnectionProps) {
  const { t, ru } = useText()
  const cli = id === 'codex' || id === 'claude'
  const api = isApi(id)
  const connected = !!selected
  const [model, change] = useState(selected?.model ?? '')
  const [custom, setCustom] = useState(!!selected?.model)
  const [running, run] = useState<Operation>()
  const [warning, warn] = useState('')
  const [verified, verify] = useState(false)
  const [attempt, retry] = useState(0)
  const [result, status] = useState<string>()
  const [models, setModels] = useState<string[]>([])
  const secret = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const busy = !!running
  const ready = result === 'ok'
  const installed =
    ready ||
    result === 'agent-login' ||
    result === 'agent-codex-api' ||
    result === 'agent-claude-external'
  const help = {
    codex: t(
      'Use the Codex CLI on this Mac with your ChatGPT plan. Your plan’s access and usage limits apply.',
      'Codex CLI на этом Mac использует доступ и лимиты вашего плана ChatGPT.',
    ),
    claude: t(
      'Use a supported API connection for this chat. Use your Claude subscription directly in Claude Code.',
      'Для этого чата нужен доступ через API. Подписка Claude работает в самом Claude Code.',
    ),
    ollama: t(
      'Choose a model already downloaded to this Mac.',
      'Выберите модель, загруженную на этот Mac.',
    ),
    openai: t(
      'Use a project API key. OpenAI API usage is billed separately from ChatGPT.',
      'Укажите ключ проекта OpenAI. Запросы к API оплачиваются отдельно от ChatGPT.',
    ),
    anthropic: t(
      'Use an Anthropic API key. API usage is billed separately from Claude.',
      'Укажите ключ Anthropic. Запросы к API оплачиваются отдельно от подписки Claude.',
    ),
  }
  useEffect(() => {
    const scroll = form.current?.closest('.pref-scroll')
    if (scroll) scroll.scrollTop = 0
  }, [])
  useEffect(() => {
    if (api) return
    let active = true
    status(undefined)
    const check = cli ? invoke<void>('agent_check_cli', { id }) : invoke<string[]>('local_models')
    check
      .then((values) => {
        if (!active) return
        if (!cli) {
          const available = values ?? []
          setModels(available)
          change((previous) =>
            available.includes(previous) ? previous : available.length === 1 ? available[0] : '',
          )
        }
        status('ok')
      })
      .catch((reason) => {
        if (active) {
          status(String(reason))
          if (connected) connectionResult(id, reason)
          setModels([])
        }
      })
    return () => {
      active = false
    }
  }, [id, cli, api, attempt, connected])
  function setModel(value: string) {
    change(value)
    verify(false)
    warn('')
  }
  async function perform(action: Operation) {
    if (busy) return
    const disconnect = action === 'disconnect'
    if (action === 'verify' && !form.current?.reportValidity()) return
    run(action)
    warn('')
    try {
      if (action === 'terminal') {
        await invoke('agent_open_terminal')
        return
      }
      if (action === 'login') {
        await invoke('agent_sign_in_codex')
        status('ok')
        return
      }
      if (disconnect) await invoke('agent_disconnect', { id })
      else {
        const apiKey = secret.current?.value.trim() || ''
        if (action === 'verify') {
          await invoke('agent_check_api', { id, model: model.trim(), apiKey })
          verify(true)
          return
        }
        if (secret.current) secret.current.value = ''
        await invoke('agent_connect', { id, model: model.trim(), apiKey })
      }
      connectionResult(id)
      saved(disconnect)
    } catch (reason) {
      if (secret.current) secret.current.value = ''
      if (action === 'login') status('agent-login')
      verify(false)
      warn(agentError(reason, ru))
      if (selected && action === 'connect' && cli) connectionResult(id, reason)
    } finally {
      if (action === 'login') connectionsChanged()
      run(undefined)
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    if ((!api && !ready) || (id === 'ollama' && !model)) return
    void perform('connect')
  }
  const recheck = (
    <button
      type="button"
      className="pref-secondary"
      disabled={!result || busy}
      onClick={() => {
        warn('')
        retry((i) => i + 1)
      }}
    >
      {cli ? t('Check again', 'Проверить ещё раз') : t('Refresh', 'Обновить')}
    </button>
  )
  const terminal = (
    <button
      type="button"
      disabled={busy}
      className="pref-secondary"
      onClick={() => void perform('terminal')}
    >
      {t('Open Terminal', 'Открыть Терминал')}
    </button>
  )
  return (
    <form ref={form} autoComplete="off" onSubmit={submit}>
      <h3>
        {selected ? '' : t('Connect ', 'Подключить ')}
        {labels[id]}
      </h3>
      <p>{help[id]}</p>
      <h4>{t('Connection', 'Подключение')}</h4>
      {cli && (
        <>
          <div className="provider-row">
            <div>
              <b>{labels[id]} CLI</b>
              <small>
                {t('Mellorin checks the command on this Mac.', 'Проверка команды на этом Mac.')}
              </small>
            </div>
            <span role="status">
              {!result ? (
                t('Checking…', 'Проверка…')
              ) : installed ? (
                <>
                  <Check size={14} />
                  {t('Installed', 'Установлен')}
                </>
              ) : (
                t('Unavailable', 'Недоступно')
              )}
            </span>
            {recheck}
          </div>
          {installed && (
            <div className="provider-row">
              <div>
                <b>{id === 'codex' ? 'ChatGPT' : t('Claude Code access', 'Доступ Claude Code')}</b>
                <small>
                  {id === 'codex'
                    ? t(
                        'Sign in through Codex. Changing accounts also affects your CLI.',
                        'Вход через Codex. Аккаунт также сменится в консоли.',
                      )
                    : t(
                        'For a subscription, run claude in Terminal.',
                        'Для работы по подписке запустите в Терминале команду claude.',
                      )}
                </small>
              </div>
              <span>
                {ready ? (
                  <>
                    <Check size={14} />
                    {t('Signed in', 'Вход выполнен')}
                  </>
                ) : result === 'agent-claude-external' ? (
                  t('CLI only', 'Только в CLI')
                ) : (
                  t('Sign in required', 'Нужен вход')
                )}
              </span>
              {id === 'codex' ? (
                <button
                  className="pref-secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => void perform('login')}
                >
                  {running === 'login'
                    ? t('Waiting…', 'Ожидание…')
                    : ready
                      ? t('Switch account', 'Сменить аккаунт')
                      : t('Sign in with ChatGPT', 'Войти через ChatGPT')}
                </button>
              ) : (
                terminal
              )}
            </div>
          )}
          {running === 'login' ? (
            <p role="status">
              {t(
                'Finish signing in in your browser. The connection is saved only when you confirm below.',
                'Завершите вход в браузере. Для подключения нажмите кнопку внизу.',
              )}
            </p>
          ) : (
            result &&
            !ready && (
              <p role="status">
                {id === 'codex' && result === 'agent-login'
                  ? t(
                      'You can also run codex login in Terminal, then check again.',
                      'Можно также выполнить codex login в Терминале и повторить проверку.',
                    )
                  : agentError(result, ru)}
              </p>
            )
          )}
          {id === 'claude' && !ready && (
            <button
              className="pref-secondary"
              type="button"
              onClick={() => navigate('anthropic')}
              disabled={busy}
            >
              {t('Use Anthropic API', 'Подключить Anthropic API')}
            </button>
          )}
          <h4>{t('Chat', 'Чат')}</h4>
          <div className="provider-row">
            <div>
              <b>{t('Model', 'Модель')}</b>
              <small>
                {t(
                  'Use the default or enter an available model ID.',
                  'Выберите стандартную модель или укажите доступный ID.',
                )}
              </small>
            </div>
            <AppSelect
              aria-label={t('Model selection', 'Выбор модели')}
              disabled={busy}
              value={custom ? 'custom' : ''}
              onValueChange={(value) => {
                setCustom(!!value)
                setModel('')
              }}
            >
              <option value="">
                {(id === 'codex' ? 'Codex' : 'CLI') + t(' default', ' по умолчанию')}
              </option>
              <option value="custom">{t('Custom ID', 'Свой ID')}</option>
            </AppSelect>
          </div>
        </>
      )}
      {api && (
        <label className="provider-row">
          <div>
            <b>{t('API key', 'Ключ API')}</b>
            <small>
              {t(
                'Saved in Keychain on this Mac when you connect.',
                'При подключении сохранится в Связке ключей на этом Mac.',
              )}
            </small>
          </div>
          <input
            type="password"
            aria-label={t('API key', 'Ключ API')}
            autoComplete="off"
            ref={secret}
            required={!selected}
            maxLength={1024}
            disabled={busy}
            onChange={() => {
              verify(false)
              warn('')
            }}
            placeholder={
              selected
                ? t('Leave empty to keep your key', 'Пустое поле сохранит текущий ключ')
                : undefined
            }
          />
        </label>
      )}
      {(api || (cli && custom)) && (
        <label className="provider-row">
          <div>
            <b>{t('Model', 'Модель')}</b>
            <small>
              {t(
                'Enter a model ID available to your account.',
                'Укажите доступный вашему аккаунту ID модели.',
              )}
            </small>
          </div>
          <input
            value={model}
            aria-label={t('Model', 'Модель')}
            onChange={(e) => setModel(e.target.value)}
            required
            autoCapitalize="off"
            spellCheck={false}
            maxLength={160}
            disabled={busy}
            placeholder={t('Model ID', 'ID модели')}
          />
        </label>
      )}
      {api && (
        <div className="provider-row">
          <div>
            <b>{t('Connection test', 'Проверка подключения')}</b>
            <small>
              {t(
                'Check model access without sending tasks or mail.',
                'Проверка доступа к модели без передачи задач и писем.',
              )}
            </small>
          </div>
          <span role="status">
            {verified ? (
              <>
                <Check size={14} />
                {t('Verified', 'Доступ есть')}
              </>
            ) : running === 'verify' ? (
              t('Checking…', 'Проверка…')
            ) : (
              t('Not checked', 'Не проверено')
            )}
          </span>
          <button
            className="pref-secondary"
            type="button"
            disabled={busy}
            onClick={() => void perform('verify')}
          >
            {t('Check connection', 'Проверить доступ')}
          </button>
        </div>
      )}
      {id === 'ollama' && (
        <>
          <div className="provider-row">
            <div>
              <b>{t('Ollama server', 'Сервер Ollama')}</b>
              <small>127.0.0.1:11434 · {t('This Mac', 'Этот Mac')}</small>
            </div>
            <span role="status">
              {!result ? (
                t('Checking…', 'Проверка…')
              ) : ready ? (
                <>
                  <Check size={14} />
                  {t('Running', 'Запущен')}
                </>
              ) : (
                t('Unavailable', 'Недоступно')
              )}
            </span>
            {recheck}
          </div>
          <div className="provider-row">
            <div>
              <b>{t('Local models', 'Локальные модели')}</b>
              <small>
                {t(
                  'Install models in Ollama, then refresh this list.',
                  'Установите модели в Ollama и обновите список.',
                )}
              </small>
            </div>
            <span>{ready ? t('Available · ', 'Доступно · ') + models.length : '—'}</span>
          </div>
          <h4>{t('Chat', 'Чат')}</h4>
          <div className="provider-row">
            <div>
              <b>{t('Model', 'Модель')}</b>
              <small>
                {t('Only locally installed models are shown.', 'Показаны только модели на этом Mac.')}
              </small>
            </div>
            <AppSelect
              aria-label={t('Model', 'Модель')}
              value={model}
              onValueChange={setModel}
              disabled={busy || !ready || !models.length}
            >
              <option value="" disabled>
                {t('Choose a model', 'Выберите модель')}
              </option>
              {models.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </AppSelect>
          </div>
        </>
      )}
      <Sharing id={id} />
      {selected && (
        <>
          <h4>{t('Manage connection', 'Управление подключением')}</h4>
          <div className="provider-row">
            <div>
              <b>
                {t('Disconnect ', 'Отключить ')}
                {labels[id]}
              </b>
              <small>
                {cli
                  ? t('You stay signed in to the CLI.', 'Сеанс в консольном приложении сохранится.')
                  : api
                    ? t('Removes the saved key from this Mac.', 'Сохранённый ключ удалится с этого Mac.')
                    : t(
                        'Downloaded models stay on this Mac.',
                        'Загруженные модели останутся на этом Mac.',
                      )}
              </small>
            </div>
            <button
              type="button"
              className="pref-secondary"
              disabled={busy}
              onClick={() => void perform('disconnect')}
            >
              {t('Disconnect', 'Отключить')}
            </button>
          </div>
        </>
      )}
      {warning && <p role="alert">{warning}</p>}
      <div className="provider-row provider-actions">
        <button type="button" disabled={busy} onClick={() => navigate()}>
          <ChevronLeft size={14} />
          {t('Back', 'Назад')}
        </button>
        <small>
          {id === 'ollama'
            ? t('No key or cloud account required.', 'Ключ и облачный аккаунт не нужны.')
            : t('Connecting does not send tasks or mail.', 'Подключение не передаёт задачи и письма.')}
        </small>
        <button
          type="submit"
          className="pref-secondary"
          disabled={busy || (!api && !ready) || (id === 'ollama' && !model)}
        >
          {running === 'connect'
            ? t('Checking…', 'Проверка…')
            : selected
              ? t('Check and save', 'Проверить и сохранить')
              : t('Connect ', 'Подключить ') + labels[id]}
        </button>
      </div>
    </form>
  )
}
