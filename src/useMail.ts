import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type {
  MailStore,
  MailData,
  MailThread,
  MailFocus,
  MailProvider,
  MailMessage,
  MailAccount,
} from './mail'
import { native } from './storage'
import { useText } from './ui'
import {
  attachAccount,
  forgetAccount,
  emptyMail,
  ordered,
  readEml,
  mergeInbox,
  latestIncoming,
  type NativeMessage,
  type NativeAccount,
  type NativeStatus,
} from './mailData'
import { exampleMail } from './mailExamples'
import { readCache, writeCache } from './mailCache'

const unavailable = { google: false, microsoft: false, imap: false }
const failures: Record<string, [string, string]> = {
  'mail-network': ['Check the network and server names.', 'Проверьте сеть и адреса серверов.'],
  'mail-google-file': [
    'Choose a Google OAuth JSON file for a Desktop app.',
    'Выберите JSON-файл Google OAuth для приложения типа Desktop app.',
  ],
  'mail-auth': [
    'Sign-in failed. Check your credentials or app password.',
    'Не удалось войти. Проверьте данные входа или пароль приложения.',
  ],
  'mail-tls': [
    'Secure connection failed. Check the server and port.',
    'Не удалось установить защищённое соединение. Проверьте сервер и порт.',
  ],
  'mail-config': [
    'A desktop OAuth client is required for this provider.',
    'Для этого провайдера нужна регистрация OAuth для настольного клиента.',
  ],
  'mail-cancelled': ['Sign-in cancelled.', 'Вход отменён.'],
  'mail-busy': ['Another sign-in is in progress.', 'Дождитесь окончания другого входа.'],
  'mail-timeout': ['The server did not respond in time.', 'Сервер не ответил вовремя.'],
  'mail-changed': [
    'This conversation changed. Review the recipient again.',
    'Переписка изменилась. Проверьте получателя ещё раз.',
  ],
  'mail-invalid': ['Check the address and server settings.', 'Проверьте адрес и параметры сервера.'],
  'mail-send': [
    'Delivery unconfirmed. Check Sent before retrying.',
    'Доставка не подтверждена. Перед повтором проверьте отправленные письма.',
  ],
  'mail-account': ['Reconnect the account.', 'Подключите ящик заново.'],
  'mail-keychain': ['No access to Keychain.', 'Нет доступа к Связке ключей.'],
  'mail-limit': ['The mail server returned too much data.', 'Слишком большой объём данных от сервера.'],
  eml: [
    'Choose up to 25 valid .eml messages, up to 12 MB each and 25 MB total.',
    'Выберите до 25 писем .eml, до 12 МБ каждое и до 25 МБ всего.',
  ],
  'mail-cache': [
    'Mail changed in another window or could not be saved. Copy unsaved drafts before reloading.',
    'Данные изменились в другом окне или их не удалось сохранить. Скопируйте черновики перед перезапуском.',
  ],
}
export function useMail(demo: boolean, active: boolean): MailStore {
  const { t } = useText()
  const [data, setData] = useState<MailData>(() => (demo ? exampleMail() : emptyMail()))
  const current = useRef(data)
  const [error, setError] = useState('')
  const [storageFailed, setStorageFailed] = useState(false)
  const [focus, setFocus] = useState<MailFocus>({})
  const [googleImported, setGoogleImported] = useState(false)
  const [ready, setReady] = useState<Record<MailProvider, boolean>>(unavailable)
  const [loaded, setLoaded] = useState(demo)
  const [busy, setBusy] = useState(false)
  const revision = useRef(0)
  const processing = useRef(false)
  const pending = useRef(Promise.resolve())
  const failed = useRef(false)
  const report = (reason: unknown) => {
    const label = failures[reason instanceof Error ? reason.message : String(reason)]
    return label
      ? t(...label)
      : t('This mailbox is unavailable. Check your setup.', 'Ящик недоступен. Проверьте настройки.')
  }
  function cannotSave() {
    failed.current = true
    setStorageFailed(true)
  }
  function put(next: MailData) {
    if (!loaded || next === current.current) return
    current.current = next
    setData(next)
    if (!demo) {
      const record = { revision: ++revision.current, data: next }
      pending.current = pending.current
        .then(() => (failed.current ? undefined : writeCache(record)))
        .catch(cannotSave)
    }
  }
  useEffect(() => {
    if (demo) return
    let valid = true
    void readCache()
      .then((value) => {
        if (!valid) return
        if (value) {
          revision.current = value.revision
          current.current = value.data
          setData(value.data)
        }
        setLoaded(true)
      })
      .catch(() => {
        if (valid) cannotSave()
      })
    return () => {
      valid = false
    }
  }, [demo])
  const checked = useRef(false)
  useEffect(() => {
    if (!active || !loaded || !native || demo || checked.current) return
    let valid = true
    void invoke<NativeStatus>('mail_status', { loadAccounts: true })
      .then((status) => {
        if (!valid) return
        checked.current = true
        setGoogleImported(!!status.googleImported)
        setReady({ imap: status.supported, google: status.google, microsoft: status.microsoft })
        let next = current.current
        for (const acct of status.accounts)
          if (!next.accounts.some((a) => a.id === acct.id)) next = attachAccount(next, acct)
        put(next)
      })
      .catch((e) => {
        if (valid) setError(report(e))
      })
    return () => {
      valid = false
    }
  }, [active, loaded, demo])
  async function perform(action: () => Promise<void>) {
    if (!loaded || processing.current || failed.current) return false
    processing.current = true
    setBusy(true)
    setError('')
    try {
      await action()
      return true
    } catch (e) {
      setError(report(e))
      return false
    } finally {
      processing.current = false
      setBusy(false)
    }
  }
  function patch(id: string, changes: Partial<MailThread>) {
    const now = current.current
    const source = now.threads.find((item) => item.id === id)
    if (!source || Object.entries(changes).every(([key, v]) => source[key as keyof MailThread] === v))
      return
    put({
      ...now,
      threads: now.threads.map((item) => (item.id === id ? { ...item, ...changes } : item)),
    })
  }
  async function sync(account: MailAccount) {
    if (demo || account.localOnly) return
    const rows = await invoke<NativeMessage[]>('mail_inbox', { accountId: account.id })
    put(mergeInbox(current.current, account, rows))
  }
  async function connect(command: string, args: Record<string, unknown>) {
    if (!native || demo) throw Error('mail-unavailable')
    const account = await invoke<NativeAccount>(command, args)
    const next = attachAccount(current.current, account)
    put(next)
    // A valid account remains visible if its first sync failed.
    try {
      await sync(next.accounts.find((a) => a.id === account.id)!)
    } catch (e) {
      setError(report(e))
      put({
        ...current.current,
        accounts: current.current.accounts.map((a) =>
          a.id === account.id ? { ...a, error: report(e) } : a,
        ),
      })
    }
  }
  return {
    ...data,
    focus,
    setFocus,
    busy: busy || (!loaded && !storageFailed),
    ready,
    demo,
    error: storageFailed ? t(...failures['mail-cache']) : error,
    clearError: () => setError(''),
    markRead: (id, read = true) => patch(id, { unread: !read }),
    star: (id, starred) => patch(id, { starred }),
    move: (id, folder) => patch(id, { folder }),
    linkTask: (id, taskId) => patch(id, { taskId }),
    saveDraft: (id, text, fromId) =>
      patch(id, { draft: text || undefined, draftFromId: text ? fromId : undefined }),
    updateSettings: (settings) =>
      put({ ...current.current, settings: { ...current.current.settings, ...settings } }),
    importFiles: (files) =>
      perform(async () => {
        if (
          files.length === 0 ||
          files.length > 25 ||
          files.reduce((n, f) => n + f.size, 0) > 25 * 1024 * 1024
        )
          throw Error('eml')
        const threads = new Map<string, MailThread>()
        for (const f of files) {
          const item = await readEml(f).catch(() => {
            throw Error('eml')
          })
          threads.set(item.id, item)
        }
        const now = current.current
        for (const item of now.threads) threads.set(item.id, item)
        const local: MailAccount = {
          id: 'import',
          address: t('On this device', 'На этом устройстве'),
          name: t('Imported messages', 'Импортированные письма'),
          provider: 'imap',
          localOnly: true,
        }
        put({
          ...now,
          accounts: now.accounts.some((a) => a.id === 'import')
            ? now.accounts
            : [...now.accounts, local],
          threads: ordered([...threads.values()]),
        })
      }),
    googleImported,
    importGoogleClient: () =>
      perform(async () => {
        if (!native || demo) throw Error('mail-unavailable')
        if (await invoke<boolean>('mail_import_google_client')) {
          setGoogleImported(true)
          setReady((prev) => ({ ...prev, google: true }))
        }
      }),
    openGoogleSetup: (target) =>
      perform(async () => {
        if (!native || demo) throw Error('mail-unavailable')
        await invoke('mail_open_google_setup', { target })
      }),
    connectImap: ({ address, ...rest }, accountId) =>
      perform(() =>
        connect('mail_connect_imap', { accountId, config: { email: address.trim(), ...rest } }),
      ),
    signIn: (provider, clientId, accountId) =>
      perform(() =>
        connect('mail_connect_oauth', { accountId, provider, clientId: clientId?.trim() || undefined }),
      ),
    disconnect: (id) =>
      perform(async () => {
        const account = current.current.accounts.find((a) => a.id === id)
        if (!account) throw Error('mail-account')
        if (!demo && !account.localOnly) await invoke('mail_disconnect', { accountId: id })
        put(forgetAccount(current.current, id))
      }),
    refresh: (id) =>
      perform(async () => {
        let issue: unknown
        for (const account of current.current.accounts)
          if (!id || account.id === id) {
            try {
              await sync(account)
            } catch (e) {
              issue = e
              put({
                ...current.current,
                accounts: current.current.accounts.map((a) =>
                  a.id === account.id ? { ...a, error: report(e) } : a,
                ),
              })
            }
          }
        if (issue) throw issue
      }),
    sendReply: (id, body, fromId, review) =>
      perform(async () => {
        const thread = current.current.threads.find((a) => a.id === id)
        const source = thread && latestIncoming(thread)
        const sender = current.current.accounts.find((a) => a.id === (fromId || thread?.accountId))
        if (
          !source ||
          !thread ||
          !sender ||
          sender.localOnly ||
          !body.trim() ||
          current.current.accounts.find((a) => a.id === thread.accountId)?.localOnly
        )
          throw Error('mail-account')
        const to = source.replyTo || source.from
        if (source.id !== review.id || to !== review.to) throw Error('mail-changed')
        const message = {
          accountId: sender.id,
          from: sender.address,
          to,
          subject: /^re:/i.test(thread.subject) ? thread.subject : 'Re: ' + thread.subject,
          body,
          inReplyTo: source.messageId,
          threadId: thread.accountId === sender.id ? thread.providerThreadId : undefined,
        }
        if (!demo) await invoke('mail_send', { message })
        const outgoing: MailMessage = {
          id: crypto.randomUUID(),
          date: new Date().toISOString(),
          from: sender.address,
          to,
          fromName: t('Me', 'Я'),
          outgoing: true,
          body,
        }
        const after = current.current.threads.find((a) => a.id === id)
        if (!after) return
        const cleared =
          after.draft === thread.draft || after.draft === body
            ? { draft: undefined, draftFromId: undefined }
            : {}
        patch(id, { messages: [...after.messages, outgoing], ...cleared, unread: false })
      }),
  }
}
