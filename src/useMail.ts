import { linkFor } from './mailTaskLinks'
import { useEffect, useMemo, useRef, useState } from 'react'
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
  canSendFrom,
  forgetAccount,
  emptyMail,
  mergeImports,
  readEml,
  mergeInbox,
  latestIncoming,
  type NativeMessage,
  type NativeAccount,
  type NativeStatus,
} from './mailData'
import { mailViews, removeMessage, restoreMessage } from './mailTrash'
import { exampleMail } from './mailExamples'
import { readCache, writeCache } from './mailCache'
import { useMailHistory } from './useMailHistory'
import { canEnableSending } from './mailView'

const unavailable = { google: false, microsoft: false, imap: false }
const failures: Record<string, [string, string]> = {
  'mail-missing': [
    'The message is no longer available on the server.',
    'Письмо больше недоступно на сервере.',
  ],
  'mail-folder': ['Folder unavailable on this server.', 'Папка недоступна на сервере.'],
  'mail-rate': [
    'The provider has temporarily limited requests. Retry in a minute.',
    'Сервис временно ограничил запросы. Повторите через минуту.',
  ],
  'mail-network': ['Check the network and server names.', 'Проверьте сеть и адреса серверов.'],
  'mail-smtp-unavailable': [
    'IMAP works, but SMTP is unavailable. Check the outgoing server or try again later.',
    'IMAP работает, но SMTP недоступен. Проверьте сервер отправки или повторите попытку позже.',
  ],
  'mail-smtp-tls': [
    'IMAP works, but SMTP could not establish a secure connection. Check the server and port.',
    'IMAP работает, но защищённое соединение с SMTP не установлено. Проверьте сервер и порт.',
  ],
  'mail-smtp-auth': [
    'IMAP works, but SMTP rejected the sign-in. Check sending permissions for the app password.',
    'IMAP работает, но SMTP отклонил вход. Проверьте разрешение на отправку у пароля приложения.',
  ],
  'mail-config-unrecognized': [
    'This account uses custom servers. Choose Reconnect to set up SMTP manually.',
    'У ящика нестандартные серверы. Выберите «Подключить заново», чтобы настроить SMTP вручную.',
  ],
  'mail-read-only': [
    'Sending is disabled. Open Mail accounts to set up sending.',
    'Отправка отключена. Настройте отправку в разделе «Почтовые ящики».',
  ],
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
  'mail-moved': [
    'The message changed. Review the conversation before trying again.',
    'Письмо изменилось. Проверьте переписку и повторите действие.',
  ],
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
  const [historyReady, setHistoryReady] = useState(false)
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
  function put(next: MailData, replacePresentation = false) {
    if (!loaded || next === current.current) return
    current.current = next
    setData(next)
    if (!demo) {
      const record = { revision: ++revision.current, data: next }
      pending.current = pending.current
        .then(() => (failed.current ? undefined : writeCache(record, replacePresentation)))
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
    void invoke<NativeStatus & { history?: boolean }>('mail_status', { loadAccounts: true })
      .then((status) => {
        if (!valid) return
        checked.current = true
        setHistoryReady(status.history === true)
        setGoogleImported(!!status.googleImported)
        setReady({ imap: status.supported, google: status.google, microsoft: status.microsoft })
        let next = current.current
        for (const acct of status.accounts)
          if (!next.accounts.some((a) => a.id === acct.id))
            next = attachAccount(next, acct, acct.provider === 'imap' ? null : false)
        put(next)
      })
      .catch((e) => {
        if (valid) setError(report(e))
      })
    return () => {
      valid = false
    }
  }, [active, loaded, demo])
  const { history, waitForReads } = useMailHistory({
    enabled: historyReady && native && !demo && loaded,
    active,
    data: current,
    failed,
    processing,
    put,
    report,
    pending,
  })
  async function perform(action: () => Promise<void>, onError?: (reason: unknown) => void) {
    if (!loaded || processing.current || failed.current) return false
    processing.current = true
    setBusy(true)
    setError('')
    try {
      await waitForReads()
      await action()
      return true
    } catch (e) {
      setError(report(e))
      onError?.(e)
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
    const { messages, readOnly } = await invoke<{ messages: NativeMessage[]; readOnly: boolean }>(
      'mail_inbox',
      { accountId: account.id },
    )
    if (!Array.isArray(messages) || typeof readOnly !== 'boolean') throw Error('mail-unavailable')
    put(mergeInbox(current.current, { ...account, readOnly }, messages), true)
  }
  async function connect(
    command: string,
    args: Record<string, unknown>,
    imap?: { gmailAppPassword: boolean; readOnly: boolean },
  ) {
    if (!native || demo) throw Error('mail-unavailable')
    const account = await invoke<NativeAccount>(command, args)
    const next = attachAccount(current.current, account, imap?.readOnly)
    // Remember the Google app-password form for Workspace domains too. Never cache credentials.
    if (account.provider === 'imap') {
      next.accounts.find((a) => a.id === account.id)!.gmailAppPassword = imap?.gmailAppPassword
    }
    put(next)
    // A valid account remains visible if its first sync failed.
    try {
      await sync(next.accounts.find((a) => a.id === account.id)!)
    } catch (e) {
      setError(t('Could not load messages. ', 'Не удалось загрузить письма. ') + report(e))
      put({
        ...current.current,
        accounts: current.current.accounts.map((a) =>
          a.id === account.id ? { ...a, error: report(e) } : a,
        ),
      })
    }
  }
  async function changeMessage(next: MailData) {
    const previous = current.current
    if (next === previous) throw Error('mail-moved')
    put(next)
    await pending.current
    if (failed.current) {
      // Do not announce a restore that was rejected by the cache revision check.
      if (current.current === next) {
        current.current = previous
        setData(previous)
      }
      throw Error('mail-cache')
    }
  }
  const visible = useMemo(() => mailViews(data.threads), [data.threads])
  return {
    ...data,
    threads: visible,
    history,
    focus,
    setFocus,
    busy: busy || (!loaded && !storageFailed),
    ready,
    demo,
    error: storageFailed ? t(...failures['mail-cache']) : error,
    clearError: () => setError(''),
    markRead: (id, read = true) => patch(id, { unread: !read, localRead: true }),
    star: (id, starred) => patch(id, { starred, localStar: true }),
    move: (id, folder) => {
      const currentFolder = current.current.threads.find((item) => item.id === id)?.folder
      if (currentFolder && currentFolder !== folder)
        patch(id, {
          folder,
          localFolder: true,
          trashedAt: folder === 'trash' ? Date.now() : undefined,
          previousFolder: folder === 'trash' ? currentFolder : undefined,
        })
    },
    removeMessage: (threadId, messageId, folder) =>
      perform(() =>
        changeMessage(removeMessage(current.current, threadId, messageId, folder, Date.now())),
      ),
    dismissRequest: (id, requestId, dismiss) => {
      const ids = new Set(current.current.threads.find((item) => item.id === id)?.dismissedRequestIds)
      if (dismiss) ids.add(requestId)
      else ids.delete(requestId)
      patch(id, { dismissedRequestIds: [...ids] })
    },
    restoreMessage: (entry) => perform(() => changeMessage(restoreMessage(current.current, entry))),
    linkTask: (id, taskId, requestId) => {
      const thread = current.current.threads.find((t) => t.id === id)
      if (thread) patch(id, linkFor(thread, taskId, requestId))
    },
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
        const threads: MailThread[] = []
        for (const f of files) {
          const item = await readEml(f).catch(() => {
            throw Error('eml')
          })
          threads.push(item)
        }
        const now = current.current
        const local: MailAccount = {
          id: 'import',
          address: t('On this device', 'На этом устройстве'),
          name: t('Imported messages', 'Импортированные письма'),
          provider: 'imap',
          localOnly: true,
        }
        put(
          {
            ...now,
            accounts: now.accounts.some((a) => a.id === 'import')
              ? now.accounts
              : [...now.accounts, local],
            threads: mergeImports(now.threads, threads),
          },
          true,
        )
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
    openProviderSetup: (target) =>
      perform(async () => {
        if (!native || demo) throw Error('mail-unavailable')
        await invoke('mail_open_provider_setup', { target })
      }),
    connectImap: ({ address, ...rest }, accountId, onSmtpFailure) =>
      perform(
        () =>
          connect(
            'mail_connect_imap',
            { accountId, config: { email: address.trim(), ...rest } },
            {
              readOnly: !!rest.readOnly,
              gmailAppPassword:
                rest.imapHost === 'imap.gmail.com' &&
                (rest.readOnly || (rest.smtpHost === 'smtp.gmail.com' && rest.smtpPort === 465)),
            },
          ),
        (e) => {
          // Only the SMTP phase can report these codes, after a successful IMAP login.
          const code = e instanceof Error ? e.message : String(e)
          if (!rest.readOnly && /^mail-smtp-(unavailable|tls|auth)$/.test(code)) onSmtpFailure?.()
        },
      ),
    signIn: (provider, clientId, accountId) =>
      perform(() =>
        connect('mail_connect_oauth', { accountId, provider, clientId: clientId?.trim() || undefined }),
      ),
    enableSending: (accountId) =>
      perform(async () => {
        const account = current.current.accounts.find((a) => a.id === accountId)
        if (!native || demo || !account || !canEnableSending(account)) throw Error('mail-account')
        const updated = await invoke<NativeAccount>('mail_enable_sending', { accountId })
        if (
          updated.id !== accountId ||
          updated.provider !== 'imap' ||
          updated.email.toLowerCase() !== account.address.toLowerCase()
        )
          throw Error('mail-account')
        put(attachAccount(current.current, updated, false))
      }),
    disconnect: (id) =>
      perform(async () => {
        const account = current.current.accounts.find((a) => a.id === id)
        if (!account) throw Error('mail-account')
        if (!demo && !account.localOnly) await invoke('mail_disconnect', { accountId: id })
        put(forgetAccount(current.current, id), true)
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
        const source =
          thread && latestIncoming({ ...thread, messages: thread.messages.filter((m) => !m.removed) })
        const sender = current.current.accounts.find((a) => a.id === (fromId || thread?.accountId))
        if (!source || !thread || !sender || !body.trim()) throw Error('mail-account')
        const receiver = current.current.accounts.find((a) => a.id === thread.accountId)
        if (!canSendFrom(sender) || !canSendFrom(receiver)) throw Error('mail-read-only')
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
