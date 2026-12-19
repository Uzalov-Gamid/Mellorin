import { useEffect, useRef, useState, type FormEvent } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Check, ChevronLeft } from 'lucide-react'
import { AppSelect } from './AppSelect'
import { useText } from './ui'
import { native } from './storage'
import { agentError, isApi, labels, setDefault, useAgents, type Provider } from './agents'
import './agents.css'

export default function AgentSettings({ demo }: { demo: boolean }) {
  const { t, ru } = useText()
  const { rows, connected, error, preferred, refresh } = useAgents(demo)
  const [id, open] = useState<Provider>()
  const [model, change] = useState('')
  const [busy, wait] = useState(false)
  const [warning, warn] = useState('')
  const secret = useRef<HTMLInputElement>(null)
  const available = native && !demo
  const selected = connected.find((a) => a.id === id)
  const api = id && isApi(id)
  const cli = id === 'codex' || id === 'claude'
  const help = {
    codex: t('Use your ChatGPT sign-in with Codex CLI.', 'Использует вход ChatGPT в Codex CLI.'),
    claude: t('Use your Claude Code sign-in.', 'Использует вход в Claude Code.'),
    ollama: t('Run a local model on this Mac.', 'Локальная модель на этом Mac.'),
    openai: t('Use an OpenAI API key.', 'Подключение по ключу OpenAI API.'),
    anthropic: t('Use an Anthropic API key.', 'Подключение по ключу Anthropic API.'),
  }
  function navigate(next?: Provider) {
    warn('')
    open(next)
    change(rows.find((row) => row.id === next)?.model ?? '')
  }
  async function save(e?: FormEvent) {
    e?.preventDefault()
    if (!id || busy || !available) return
    const disconnect = !e
    const apiKey = secret.current?.value.trim() || ''
    if (secret.current) secret.current.value = ''
    wait(true)
    warn('')
    try {
      if (disconnect) await invoke('agent_disconnect', { id })
      else await invoke('agent_connect', { id, model: model.trim(), apiKey })
      if (disconnect && id === preferred) setDefault('')
      refresh()
      navigate()
    } catch (reason) {
      warn(agentError(reason, ru))
    } finally {
      wait(false)
    }
  }
  function row(key: Provider) {
    const item = connected.find((i) => i.id === key)
    const action = item ? t('Manage', 'Управление') : t('Connect', 'Подключить')
    return (
      <div key={key} className="provider-row">
        <div>
          <b>{labels[key]}</b>
          <small>{item?.model || help[key]}</small>
        </div>
        <span>
          {item ? (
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
          onClick={() => navigate(key)}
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
      {id ? (
        <form autoComplete="off" onSubmit={save}>
          <h3>
            {selected ? t('Manage ', 'Настроить ') : t('Connect ', 'Подключить ')}
            {labels[id]}
          </h3>
          <p>
            {help[id]}{' '}
            {api
              ? t('API usage is billed separately.', 'Запросы к API оплачиваются отдельно.')
              : cli
                ? t(
                    'If needed, sign in from Terminal first.',
                    'При необходимости сначала войдите в Терминале.',
                  ) +
                  ' ' +
                  (id === 'codex' ? 'codex login' : 'claude auth login')
                : t(
                    'Start Ollama and use a downloaded model.',
                    'Запустите Ollama и укажите загруженную модель.',
                  )}
          </p>
          <h4>{t('Connection', 'Подключение')}</h4>
          {cli && <CliStatus key={id} id={id} disabled={busy} />}
          {api && (
            <label className="provider-row">
              <div>
                <b>{t('API key', 'Ключ API')}</b>
                <small>
                  {t('Saved in Keychain on this Mac.', 'Сохранится в Связке ключей на этом Mac.')}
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
                placeholder={
                  selected
                    ? t('Leave empty to keep your key', 'Пустое поле сохранит текущий ключ')
                    : undefined
                }
              />
            </label>
          )}
          <label className="provider-row">
            <div>
              <b>{t('Model', 'Модель')}</b>
              <small>
                {cli
                  ? t('Leave empty to use the default.', 'Оставьте пустым для выбора по умолчанию.')
                  : t('Enter an available model ID.', 'Укажите доступный ID модели.')}
              </small>
            </div>
            <input
              value={model}
              aria-label={t('Model', 'Модель')}
              onChange={(e) => change(e.target.value)}
              required={!cli}
              autoCapitalize="off"
              spellCheck={false}
              maxLength={160}
              disabled={busy}
              placeholder={cli ? t('Default', 'По умолчанию') : t('Model ID', 'ID модели')}
            />
          </label>
          <p>
            {t(
              'The connection check sends no calendar or email content.',
              'При проверке подключения содержимое почты и календаря не передаётся.',
            )}
          </p>
          {warning && <p role="alert">{warning}</p>}
          <div className="provider-row">
            <button type="button" disabled={busy} onClick={() => navigate()}>
              <ChevronLeft size={14} />
              {t('Back', 'Назад')}
            </button>
            {selected && (
              <button type="button" disabled={busy} onClick={() => void save()}>
                {t('Disconnect', 'Отключить')}
              </button>
            )}
            <button type="submit" className="pref-secondary" disabled={busy}>
              {busy
                ? t('Checking…', 'Проверка…')
                : selected
                  ? t('Check and save', 'Проверить и сохранить')
                  : t('Connect ', 'Подключить ') + labels[id]}
            </button>
          </div>
        </form>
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
        </>
      )}
      <h4>{t('What you share', 'Какие данные передаются')}</h4>
      <p>
        {t(
          'Only the current message and the context you select are shared when you press Send. Codex and OpenAI use OpenAI servers. Claude uses Anthropic. Ollama runs locally.',
          'При отправке передаются только текущее сообщение и выбранный контекст. Codex и OpenAI используют серверы OpenAI, Claude — Anthropic. Ollama работает локально.',
        )}
      </p>
      <small>
        {t(
          'Agents can suggest changes. You decide what to apply or send.',
          'Агент предлагает изменения. Вы решаете, что применить или отправить.',
        )}
      </small>
    </div>
  )
}

function CliStatus({ id, disabled }: { id: 'codex' | 'claude'; disabled: boolean }) {
  const { t, ru } = useText()
  const [check, retry] = useState(0)
  const [result, setResult] = useState<string>()
  useEffect(() => {
    let active = true
    setResult(undefined)
    invoke<void>('agent_check_cli', { id })
      .then(() => {
        if (active) setResult('ok')
      })
      .catch((reason) => {
        if (active) setResult(String(reason))
      })
    return () => {
      active = false
    }
  }, [id, check])
  const installed = result === 'ok' || result === 'agent-login'
  return (
    <>
      <div className="provider-row">
        <div>
          <b>{id === 'codex' ? 'Codex CLI' : 'Claude Code'}</b>
          <small>{t('Checked on this Mac.', 'Проверка на этом Mac.')}</small>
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
        <button
          type="button"
          className="pref-secondary"
          disabled={!result || disabled}
          onClick={() => retry((i) => i + 1)}
        >
          {t('Check again', 'Проверить ещё раз')}
        </button>
      </div>
      {installed && (
        <div className="provider-row">
          <div>
            <b>{id === 'codex' ? 'ChatGPT' : 'Claude'}</b>
            <small>{t('Switch accounts in the CLI.', 'Сменить аккаунт можно в терминале.')}</small>
          </div>
          <span>
            {result === 'ok' ? (
              <>
                <Check size={14} />
                {t('Signed in', 'Вход выполнен')}
              </>
            ) : (
              t('Sign in required', 'Нужен вход')
            )}
          </span>
        </div>
      )}
      {result && result !== 'ok' && <p role="status">{agentError(result, ru)}</p>}
      <h4>{t('Chat', 'Чат')}</h4>
    </>
  )
}
