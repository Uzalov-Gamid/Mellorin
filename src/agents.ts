import { useEffect, useState, useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { native } from './storage'

export const labels = {
  codex: 'Codex',
  claude: 'Claude Code',
  ollama: 'Ollama',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
}
export type Provider = keyof typeof labels
export type Agent = { id: Provider; model: string; connected: boolean; generation: number }
export const isApi = (id: Provider) => id === 'openai' || id === 'anthropic'
const defaultKey = 'mellorin-default-provider'
const event = 'mellorin-agents'
const connectionKey = 'mellorin-provider-version'
export function connectionsChanged() {
  // Notify other windows without writing provider details to browser storage.
  localStorage.setItem(connectionKey, crypto.randomUUID())
  window.dispatchEvent(new Event(event))
}
// Retain only the provider and a known error code while the app is open.
// Never persist provider diagnostics, prompts, addresses or credentials.
let issues: Partial<Record<Provider, string>> = {}
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export function connectionResult(id: Provider, reason?: unknown) {
  const code = String(reason ?? '')
  if (
    code &&
    ![
      'agent-limit',
      'agent-login',
      'agent-codex-api',
      'agent-claude-external',
      'agent-key',
      'agent-install',
      'agent-model',
    ].includes(code)
  )
    return
  issues = { ...issues, [id]: code || undefined }
  listeners.forEach((listener) => listener())
}
export function setDefault(id: string) {
  localStorage.setItem(defaultKey, id)
  window.dispatchEvent(new Event(event))
}
export function useAgents(demo: boolean) {
  const enabled = native && !demo
  const failures = useSyncExternalStore(subscribe, () => issues)
  const [rows, setRows] = useState<Agent[]>([])
  const [error, setError] = useState(false)
  const [preferred, setPreferred] = useState('')
  useEffect(() => {
    if (!enabled) return
    let request = 0
    function refresh() {
      const next = ++request
      void invoke<Agent[]>('agents_status')
        .then((data) => {
          if (next !== request) return
          const valid = data.filter((row) => Object.hasOwn(labels, row.id))
          setRows(valid)
          setError(false)
          setPreferred(localStorage.getItem(defaultKey) ?? '')
        })
        .catch(() => {
          if (next === request) {
            setRows([])
            setError(true)
          }
        })
    }
    function sync(e: StorageEvent) {
      if (e.key === defaultKey || e.key === connectionKey) refresh()
    }
    refresh()
    window.addEventListener(event, refresh)
    window.addEventListener('focus', refresh)
    window.addEventListener('storage', sync)
    return () => {
      ++request
      window.removeEventListener(event, refresh)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('storage', sync)
    }
  }, [enabled])
  const connected = enabled ? rows.filter((row) => row.connected) : []
  return {
    rows: enabled ? rows : [],
    connected,
    error,
    failures,
    preferred: connected.find((row) => row.id === preferred)?.id ?? '',
    refresh: () => window.dispatchEvent(new Event(event)),
  }
}
export function agentError(reason: unknown, ru: boolean): string {
  const errors: Record<string, [string, string]> = {
    'agent-install': [
      'Install the command-line app on this Mac, then try again.',
      'Установите консольное приложение на этом Mac и повторите попытку.',
    ],
    'agent-login': [
      'Sign in through the command-line app first.',
      'Сначала войдите через консольное приложение.',
    ],
    'agent-limit': [
      'Usage limit reached. Try later or choose another agent for this chat.',
      'Лимит исчерпан. Повторите позже или выберите другого агента для этого чата.',
    ],
    'agent-codex-api': [
      'Codex is using an API key. Sign in with ChatGPT through Codex or connect OpenAI separately.',
      'В Codex используется ключ API. Войдите через ChatGPT в Codex или подключите OpenAI отдельно.',
    ],
    'agent-claude-external': [
      'Use your subscription directly in Claude Code. For chat here, connect the Anthropic API.',
      'Используйте подписку в самом Claude Code. Для чата здесь подключите Anthropic по ключу API.',
    ],
    'agent-terminal': [
      'Open Terminal from Applications → Utilities.',
      'Откройте Терминал через Программы → Утилиты.',
    ],
    'agent-changed': [
      'This connection changed. Check the agent and select the context again.',
      'Подключение изменилось. Проверьте агента и выберите контекст заново.',
    ],
    'agent-key': ['Check the API key and its permissions.', 'Проверьте ключ API и его права.'],
    'agent-model': [
      'Check the model ID and your access to it.',
      'Проверьте название модели и доступ к ней.',
    ],
    'agent-keychain': ['Allow Mellorin to use Keychain.', 'Разрешите Mellorin доступ к Связке ключей.'],
    'agent-timeout': ['The agent did not respond in time.', 'Агент не ответил вовремя.'],
    'agent-busy': ['Wait for the current request to finish.', 'Дождитесь завершения запроса.'],
    'agent-offline': [
      'Check the connection in Settings → Agents.',
      'Проверьте подключение в Настройках → Агенты.',
    ],
    'agent-network': [
      'Check the service and your network connection.',
      'Проверьте доступность сервиса и подключение к сети.',
    ],
  }
  return (errors[String(reason)] ?? [
    'Agent unavailable. Check your settings.',
    'Агент недоступен. Проверьте настройки.',
  ])[ru ? 1 : 0]
}
