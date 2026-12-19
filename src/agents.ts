import { useEffect, useState } from 'react'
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
export type Agent = { id: Provider; model: string; connected: boolean }
export const isApi = (id: Provider) => id === 'openai' || id === 'anthropic'
const defaultKey = 'mellorin-default-provider'
const event = 'mellorin-agents'
export function setDefault(id: string) {
  localStorage.setItem(defaultKey, id)
  window.dispatchEvent(new Event(event))
}
export function useAgents(demo: boolean) {
  const enabled = native && !demo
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
      if (e.key === defaultKey) refresh()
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
