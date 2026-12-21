import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileUp,
  Lock,
  MailOpen,
  Plus,
  Send,
  Server,
  UserRound,
} from 'lucide-react'
import { AppSelect } from './AppSelect'
import type { ImapCredentials, MailAccount, MailProvider, MailStore } from './mail'
import { isMailRu } from './mailView'
import { native } from './storage'
import { useText } from './ui'
import { windowDragRegion } from './windowChrome'
import './mailSetup.css'

export type MailStep = 'empty' | 'providers' | MailProvider

type Props = {
  mail: MailStore
  step: MailStep
  account?: MailAccount
  choose: (step: MailStep) => void
  cancel: () => void
  imported: () => void
  connected: () => void
}

function Mark({ provider, size = 25 }: { provider: MailProvider; size?: number }) {
  if (provider === 'imap') return <Server size={size - 2} aria-hidden="true" />
  if (provider === 'microsoft')
    return (
      <svg width={size} height={size} viewBox="0 0 25 25" aria-hidden="true">
        <rect width="12" height="12" fill="#f25022" />
        <rect x="13" width="12" height="12" fill="#7fba00" />
        <rect y="13" width="12" height="12" fill="#00a4ef" />
        <rect x="13" y="13" width="12" height="12" fill="#ffb900" />
      </svg>
    )
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#ea4335" d="M2.19 7.03A11 11 0 0 1 19.5 3.94L16.36 7a6.6 6.6 0 0 0-10.63 2.93Z" />
      <path fill="#fbbc04" d="M2.19 7.03 5.73 9.9a6.6 6.6 0 0 0 0 4.2l-3.54 2.87a11 11 0 0 1 0-9.94Z" />
      <path
        fill="#34a853"
        d="m2.19 16.97 3.54-2.9a6.6 6.6 0 0 0 10.45 3.03l3.48 2.71a11 11 0 0 1-17.47-2.84Z"
      />
      <path
        fill="#4285f4"
        d="M12 9.95h10.44c.17.84.23 1.53.23 2.31 0 3.19-1.11 5.79-3.1 7.63l-3.54-2.67a5.17 5.17 0 0 0 2.19-3H12Z"
      />
    </svg>
  )
}

function EmptyMail() {
  return (
    <svg width="160" height="96" viewBox="0 0 160 96" fill="none" aria-hidden="true">
      <g strokeWidth="1.25" strokeLinejoin="round" strokeLinecap="round">
        <path d="M28 66h-9m14 7H7m121-52h16m-9 7h17" stroke="var(--border)" />
        <path
          d="M40 41 75 13a8 8 0 0 1 10 0l35 28v37H40Z"
          fill="var(--panel)"
          stroke="var(--action-border)"
        />
        <rect
          x="49"
          y="21"
          width="62"
          height="52"
          rx="4"
          fill="var(--surface-raised)"
          stroke="var(--quiet)"
        />
        <path d="M60 33h21m-21 7h38m-38 7h30" stroke="var(--muted)" strokeWidth="2" />
        <path
          d="M40 41 80 66l40-25v34a6 6 0 0 1-6 6H46a6 6 0 0 1-6-6Z"
          fill="var(--panel)"
          stroke="var(--quiet)"
        />
        <path
          d="m41.5 79 31-20a14 14 0 0 1 15 0l31 20a6 6 0 0 1-4.5 2H46a6 6 0 0 1-4.5-2Z"
          fill="var(--secondary)"
          stroke="var(--quiet)"
        />
        <circle cx="115" cy="71" r="16" fill="var(--paper)" />
        <circle cx="115" cy="71" r="12.5" fill="var(--ink)" stroke="var(--ink)" />
        <path d="M115 63v8l5 3" stroke="var(--paper)" strokeWidth="1.75" />
      </g>
    </svg>
  )
}

export function MailSetup({ mail, step, choose, cancel, imported, connected, account }: Props) {
  const { t } = useText()
  const gmailReconnect =
    step === 'imap' &&
    !!account &&
    (account.gmailAppPassword ?? /@(gmail|googlemail)\.com$/i.test(account.address))
  const back = (
    <button
      type="button"
      className="plain"
      disabled={mail.busy}
      onClick={() => (account ? cancel() : choose('providers'))}
    >
      <ChevronLeft />
      {t('Back', 'Назад')}
    </button>
  )
  const unavailable = mail.demo
    ? t(
        'The example week cannot connect to real accounts.',
        'В примере недели подключение настоящих ящиков отключено.',
      )
    : !native
      ? t(
          'Connect an account in the macOS desktop app. You can import .eml files here.',
          'Подключить ящик можно в приложении для macOS. Здесь доступен импорт .eml.',
        )
      : !mail.ready.imap && !mail.ready.google && !mail.ready.microsoft
        ? t(
            'Direct sign-in is unavailable on this device. You can import .eml files instead.',
            'Подключение ящика на этом устройстве недоступно. Можно импортировать файлы .eml.',
          )
        : ''
  function provider(kind: MailProvider, name: string, detail: string) {
    return (
      <button type="button" className="mail-provider" onClick={() => choose(kind)}>
        <span className="mail-mark">
          <Mark provider={kind} />
        </span>
        <span>
          <b>{name}</b>
          <small>{detail}</small>
        </span>
        <ChevronRight aria-hidden="true" />
      </button>
    )
  }
  return (
    <>
      <header className="mail-head" data-tauri-drag-region={windowDragRegion}>
        <h1>{t('Mail', 'Почта')}</h1>
      </header>
      <div key={step} className="mail-scroll">
        <div className="mail-setup">
          <section className={'mail-step mail-step-' + step}>
            {step === 'empty' ? (
              <>
                <EmptyMail />
                <h2>{t('Bring your inboxes together', 'Вся почта в одном месте')}</h2>
                <p>
                  {t(
                    'Read and reply across accounts. Turn an email into a task without leaving your inbox.',
                    'Читайте письма из разных ящиков, отвечайте на них и создавайте задачи прямо из переписки.',
                  )}
                </p>
                <button className="primary" onClick={() => choose('providers')} disabled={mail.busy}>
                  <Plus />
                  {t('Connect account', 'Подключить ящик')}
                </button>
                {!mail.demo && (
                  <button className="plain" onClick={imported} disabled={mail.busy}>
                    <FileUp />
                    {t('Import .eml files', 'Импортировать файлы .eml')}
                  </button>
                )}
              </>
            ) : step === 'providers' ? (
              <>
                <h2>{t('Connect an account', 'Подключить ящик')}</h2>
                <p>
                  {t(
                    'Choose your email provider. You can add more accounts later.',
                    'Выберите почтовый сервис. Другие ящики можно будет добавить позже.',
                  )}
                </p>
                <div className="mail-providers">
                  {provider(
                    'google',
                    'Google',
                    t('Gmail and Google Workspace', 'Gmail и Google Workspace'),
                  )}
                  {provider(
                    'microsoft',
                    'Microsoft',
                    t(
                      'Outlook, Microsoft 365 and Azure AD work accounts',
                      'Outlook, Microsoft 365 и рабочие аккаунты Azure AD',
                    ),
                  )}
                  {provider(
                    'imap',
                    'IMAP',
                    t('Mail.ru and other IMAP providers', 'Mail.ru и другие сервисы с IMAP'),
                  )}
                </div>
                {unavailable && <p className="mail-hint">{unavailable}</p>}
                <div className="mail-setup-actions">
                  <button className="primary" onClick={cancel}>
                    {t('Cancel', 'Отмена')}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="mail-setup-title">
                  <span className="mail-mark">
                    <Mark provider={gmailReconnect ? 'google' : step} size={26} />
                  </span>
                  <h2>
                    {step === 'google' || gmailReconnect
                      ? t('Connect Gmail', 'Подключить Gmail')
                      : step === 'microsoft'
                        ? t('Sign in with Microsoft', 'Вход через Microsoft')
                        : t('Connect with IMAP', 'Подключение по IMAP')}
                  </h2>
                </div>
                {unavailable && (
                  <p className="mail-notice" role="note">
                    {unavailable}
                  </p>
                )}
                {gmailReconnect ? (
                  <GmailPassword mail={mail} account={account} connected={connected} back={back} />
                ) : step === 'imap' ? (
                  <ImapForm mail={mail} account={account} connected={connected} back={back} />
                ) : (
                  <BrowserSignIn
                    provider={step}
                    mail={mail}
                    account={account}
                    connected={connected}
                    back={back}
                  />
                )}
              </>
            )}
          </section>
        </div>
      </div>
    </>
  )
}

type FormProps = Pick<Props, 'mail' | 'account' | 'connected'> & { back: React.ReactNode }

function BrowserSignIn({
  provider,
  mail,
  account,
  connected,
  back,
}: FormProps & { provider: 'google' | 'microsoft' }) {
  const { t } = useText()
  const google = provider === 'google'
  const [client, setClient] = useState('')
  const [appPassword, usePassword] = useState(false)
  const supported = native && !mail.demo && (mail.ready.imap || mail.ready[provider])
  const available = supported && !mail.busy
  const configured = mail.ready[provider]
  const label = google
    ? t('Continue with Google', 'Продолжить с Google')
    : t('Continue with Microsoft', 'Продолжить с Microsoft')
  const fallback = google && supported && mail.ready.imap && !account && (
    <div className="gmail-fallback">
      <button
        type="button"
        disabled={!available}
        onClick={() => {
          mail.clearError()
          usePassword(true)
        }}
      >
        {t('Use an app password instead', 'Использовать пароль приложения')} <ChevronRight size={15} />
      </button>
      <small>
        {t(
          'For eligible accounts with 2-Step Verification. No Google Cloud setup needed.',
          'Для доступных аккаунтов с двухэтапной проверкой. Настройка Google Cloud не требуется.',
        )}
      </small>
    </div>
  )
  async function signIn(e: FormEvent) {
    e.preventDefault()
    if (!available || (!configured && !client.trim() && !account)) return
    if (await mail.signIn(provider, client.trim() || undefined, account?.id)) connected()
  }
  if (google && appPassword && !account)
    return (
      <GmailPassword
        mail={mail}
        connected={connected}
        back={
          <button
            type="button"
            disabled={mail.busy}
            onClick={() => {
              mail.clearError()
              usePassword(false)
            }}
          >
            <ChevronLeft size={15} />
            {t('Back', 'Назад')}
          </button>
        }
      />
    )
  return (
    <form onSubmit={signIn}>
      <p>
        {google && !configured && !account && supported
          ? t(
              'Use an app password with 2-Step Verification or set up a Google desktop client for browser sign-in.',
              'Подключите ящик с паролем приложения при двухэтапной проверке или настройте клиент Google для входа в браузере.',
            )
          : google
            ? t(
                'Choose a Google account in your browser and review the permissions before you return to Mellorin.',
                'Выберите аккаунт Google в браузере, проверьте разрешения и вернитесь в Mellorin.',
              )
            : t(
                'Choose your Outlook or Microsoft 365 account in your default browser. Review the permissions, then return to Mellorin.',
                'Выберите аккаунт Outlook или Microsoft 365 в браузере, проверьте разрешения и вернитесь в Mellorin.',
              )}
      </p>
      {account && (
        <p>
          <bdi>{account.address}</bdi>
        </p>
      )}
      {!configured && fallback}
      {google && supported && (!configured || mail.googleImported) && (
        <div className="gmail-client">
          <div>
            <span>
              {mail.googleImported
                ? t('Desktop client saved in Keychain', 'Клиент сохранён в Связке ключей')
                : t('Desktop client JSON', 'JSON настольного клиента')}
            </span>
            <button
              type="button"
              className="primary"
              disabled={!available}
              onClick={async () => {
                if (await mail.importGoogleClient()) setClient('')
              }}
            >
              <FileUp size={14} />
              {mail.googleImported
                ? t('Replace file…', 'Заменить файл…')
                : t('Choose file…', 'Выбрать файл…')}
            </button>
          </div>
          {!configured && (
            <>
              <p className="mail-hint">
                {t(
                  'Enable the Gmail API, add your address as a test user and download an OAuth client for Desktop app.',
                  'Включите Gmail API, добавьте адрес в тестовые пользователи и скачайте OAuth-клиент типа Desktop app.',
                )}
              </p>
              <div>
                <button
                  type="button"
                  disabled={!available}
                  onClick={() => void mail.openProviderSetup('api')}
                >
                  Gmail API <ExternalLink size={13} />
                </button>
                <button
                  type="button"
                  disabled={!available}
                  onClick={() => void mail.openProviderSetup('oauth')}
                >
                  Google Cloud · OAuth <ExternalLink size={13} />
                </button>
              </div>
            </>
          )}
        </div>
      )}
      <h3>{t('Access requested by Mellorin', 'Для чего Mellorin нужен доступ')}</h3>
      <ul className="mail-permissions">
        {!google && (
          <li>
            <UserRound size={16} />
            {t('Identify your Microsoft account', 'Определять ваш аккаунт Microsoft')}
          </li>
        )}
        <li>
          <MailOpen size={16} />
          {t('Read your email', 'Читать письма')}
        </li>
        <li>
          <Send size={16} />
          {t('Send replies you confirm', 'Отправлять подтверждённые вами ответы')}
        </li>
      </ul>
      {(!google || !supported) && (
        <div className="mail-auth-note">
          <ExternalLink size={15} />
          <span>
            {google
              ? t('Sign-in takes place on Google’s website.', 'Вход выполняется на сайте Google.')
              : t(
                  'Work accounts may use Microsoft Entra ID (Azure AD).',
                  'Для рабочего аккаунта может потребоваться Microsoft Entra ID (Azure AD).',
                )}
          </span>
        </div>
      )}
      {supported && !configured && (
        <details className="mail-help">
          <summary>
            <ChevronRight />
            {t('Advanced settings · Client ID', 'Дополнительные параметры · Client ID')}
          </summary>
          <p>
            {t(
              'This build has no OAuth client configured. Enter a public desktop client ID, not a password or client secret.',
              'В этой сборке не настроен OAuth. Укажите открытый идентификатор клиента для настольного приложения. Пароль и секрет клиента здесь не нужны.',
            )}
          </p>
          <label className="mail-field">
            <span>Client ID</span>
            <input
              value={client}
              onChange={(e) => setClient(e.target.value)}
              autoComplete="off"
              disabled={!available}
            />
          </label>
        </details>
      )}
      {configured && fallback}
      <div className="mail-setup-actions">
        {back}
        <button
          type="submit"
          className="primary"
          disabled={!available || (!configured && !client.trim() && !account)}
        >
          <Mark provider={provider} size={14} />
          {label}
        </button>
      </div>
    </form>
  )
}

function ReadOnlySwitch({
  mail,
  checked,
  change,
}: {
  mail: MailStore
  checked: boolean
  change: (checked: boolean) => void
}) {
  const { t } = useText()
  return (
    <label className="mail-read-mode">
      <b>{t('Read only · IMAP', 'Только чтение · IMAP')}</b>
      <span className="pref-toggle">
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={!native || !mail.ready.imap || mail.busy || mail.demo}
          onChange={(e) => {
            change(e.target.checked)
            mail.clearError()
          }}
        />
        <span aria-hidden="true" />
      </span>
    </label>
  )
}

function useImapPassword(mail: MailStore, accountId: string | undefined, connected: () => void) {
  const secret = useRef<HTMLInputElement>(null)
  const [canRetry, setCanRetry] = useState(false)
  useEffect(() => {
    const input = secret.current
    return () => {
      if (input) input.value = ''
    }
  }, [])
  function reset(clearPassword = true) {
    if (clearPassword && secret.current) secret.current.value = ''
    setCanRetry(false)
    if (mail.error) mail.clearError()
  }
  function onChange(e: FormEvent) {
    reset(e.target !== secret.current)
  }
  async function verify(credentials: ImapCredentials) {
    const input = secret.current
    if (!input) return
    // Keep the password only in this form, and only for an explicit IMAP-only retry.
    let retry = false
    const ok = await mail.connectImap(credentials, accountId, () => {
      retry = true
    })
    if (secret.current !== input) return
    if (!retry) input.value = ''
    setCanRetry(retry)
    if (ok) connected()
  }
  return { secret, canRetry, reset, verify, onChange }
}

function ImapForm({ mail, account, connected, back }: FormProps) {
  const { t } = useText()
  const { secret, canRetry, reset, verify, onChange } = useImapPassword(mail, account?.id, connected)
  const [address, setAddress] = useState(account?.address ?? '')
  const [readOnly, setReadOnly] = useState(!!account?.readOnly)
  const [imap, setImap] = useState<string>()
  const [smtp, setSmtp] = useState<string>()
  const [smtpPort, setSmtpPort] = useState(465)
  const mailRu = isMailRu(address)
  const gmail = /@(gmail|googlemail)\.com$/i.test(address.trim())
  const incoming = imap ?? (mailRu ? 'imap.mail.ru' : gmail ? 'imap.gmail.com' : '')
  const outgoing = smtp ?? (mailRu ? 'smtp.mail.ru' : gmail ? 'smtp.gmail.com' : '')
  const available = native && mail.ready.imap && !mail.demo && !mail.busy
  const security = t('Security', 'Защита')
  const imapLabel = t('Incoming mail · IMAP', 'Входящая почта · IMAP')
  const smtpLabel = t('Outgoing mail · SMTP', 'Исходящая почта · SMTP')
  function restoreDefaults() {
    reset()
    setImap(undefined)
    setSmtp(undefined)
    setSmtpPort(465)
  }
  async function connect(e: FormEvent, only = readOnly) {
    e.preventDefault()
    if (!available || !secret.current?.value) return
    const credentials: ImapCredentials = {
      address: address.trim(),
      password:
        gmail && incoming === 'imap.gmail.com'
          ? secret.current.value.replace(/\s/g, '')
          : mailRu && incoming === 'imap.mail.ru'
            ? secret.current.value.trim()
            : secret.current.value,
      imapHost: incoming.trim(),
      imapPort: 993,
      ...(only ? { readOnly: true } : { smtpHost: outgoing.trim(), smtpPort }),
    }
    await verify(credentials)
  }
  return (
    <form onSubmit={connect} autoComplete="off" onChange={onChange}>
      <p>
        {t(
          'Use an app password created for Mellorin in your email provider’s settings.',
          'Создайте пароль для Mellorin в настройках вашего почтового сервиса.',
        )}
      </p>
      <div className="mail-fields">
        <label className="mail-field">
          <span>{t('Email address', 'Адрес почты')}</span>
          <input
            type="email"
            placeholder="name@mail.ru"
            value={address}
            required
            spellCheck={false}
            autoCapitalize="off"
            disabled={mail.busy || mail.demo}
            readOnly={!!account}
            onChange={(e) => {
              if (address.split('@')[1] !== e.target.value.split('@')[1]) restoreDefaults()
              setAddress(e.target.value)
            }}
          />
        </label>
        <label className="mail-field">
          <span>{t('App password', 'Пароль приложения')}</span>
          <input type="password" autoComplete="off" ref={secret} disabled={!available} required />
        </label>
      </div>
      <details className="mail-help" open={mailRu || !address}>
        <summary>
          <ChevronRight />
          {t('How to get a Mail.ru app password', 'Где взять пароль приложения Mail.ru')}
        </summary>
        <ol>
          <li>
            {t(
              'Check that your Mail.ru account has a phone number.',
              'Проверьте, что к аккаунту Mail.ru привязан телефон.',
            )}
          </li>
          <li>
            {t(
              'Open Settings → All settings → Security → App passwords.',
              'Откройте Настройки → Все настройки → Безопасность → Пароли для внешних приложений.',
            )}
          </li>
          <li>
            {t(
              'Create a password named Mellorin and select Full access to Mail.',
              'Создайте пароль с именем Mellorin и выберите «Полный доступ к Почте».',
            )}
          </li>
          <li>{t('Paste the generated password above.', 'Вставьте полученный пароль в поле выше.')}</li>
        </ol>
        {available && (
          <button
            type="button"
            className="mail-password-link"
            onClick={() => void mail.openProviderSetup('mailRuPassword')}
          >
            {t('Open Mail.ru app passwords', 'Открыть пароли приложений Mail.ru')}
            <ExternalLink size={13} />
          </button>
        )}
      </details>
      <div className="mail-servers">
        {mailRu &&
          (incoming === 'imap.mail.ru' &&
          (readOnly || (outgoing === 'smtp.mail.ru' && smtpPort === 465)) ? (
            <small>{t('Mail.ru server settings applied', 'Серверы Mail.ru подставлены')}</small>
          ) : (
            <button
              type="button"
              className="plain"
              disabled={mail.busy || mail.demo}
              onClick={restoreDefaults}
            >
              {t('Restore Mail.ru servers', 'Подставить серверы Mail.ru')}
            </button>
          ))}
        <div className="mail-server">
          <label className="mail-field">
            <span>{imapLabel}</span>
            <input
              value={incoming}
              placeholder="imap.mail.ru"
              required
              onChange={(e) => setImap(e.target.value)}
              disabled={mail.busy || mail.demo}
              spellCheck={false}
              autoCapitalize="off"
            />
          </label>
          <div className="mail-field">
            <span>{t('Port', 'Порт')}</span>
            <div>993</div>
          </div>
          <div className="mail-field">
            <span>{security}</span>
            <div>
              <Lock size={13} />
              TLS
            </div>
          </div>
        </div>
        <ReadOnlySwitch mail={mail} checked={readOnly} change={setReadOnly} />
        {!readOnly && (
          <div className="mail-server">
            <label className="mail-field">
              <span>{smtpLabel}</span>
              <input
                value={outgoing}
                placeholder="smtp.mail.ru"
                required
                onChange={(e) => setSmtp(e.target.value)}
                disabled={mail.busy || mail.demo}
                spellCheck={false}
                autoCapitalize="off"
              />
            </label>
            <div className="mail-field">
              <span>{t('Port', 'Порт')}</span>
              <AppSelect
                aria-label={t('SMTP port', 'Порт SMTP')}
                value={smtpPort}
                onValueChange={(v) => {
                  reset()
                  setSmtpPort(Number(v))
                }}
                disabled={mail.busy || mail.demo}
              >
                <option value="465">465</option>
                <option value="587">587</option>
              </AppSelect>
            </div>
            <div className="mail-field">
              <span>{security}</span>
              <div>
                <Lock size={13} />
                {smtpPort === 587 ? 'STARTTLS' : 'TLS'}
              </div>
            </div>
          </div>
        )}
      </div>
      <p className="mail-hint">
        {readOnly
          ? t(
              'Check the incoming server. Only this server receives your address and app password. You can read mail and save local drafts. Sending is off.',
              'Проверьте входящий сервер. Только он получит адрес и пароль приложения. Можно читать письма и сохранять черновики на устройстве. Отправка отключена.',
            )
          : t(
              'Check both server names. Both receive your address and app password.',
              'Проверьте оба адреса серверов. На оба уйдут ваш адрес и пароль приложения.',
            )}
      </p>
      <div className="mail-setup-actions">
        {back}
        {canRetry && (
          <button
            type="button"
            className="secondary"
            disabled={!available}
            onClick={(e) => void connect(e, true)}
          >
            {t('Connect read-only', 'Подключить только чтение')}
          </button>
        )}
        <button type="submit" className="primary" disabled={!available}>
          {t('Connect account', 'Подключить ящик')}
        </button>
      </div>
    </form>
  )
}

function GmailPassword({ mail, account, connected, back }: FormProps) {
  const { t } = useText()
  const { secret, canRetry, reset, verify, onChange } = useImapPassword(mail, account?.id, connected)
  const [address, setAddress] = useState(account?.address ?? '')
  const [readOnly, setReadOnly] = useState(!!account?.readOnly)
  const [invalid, flag] = useState(false)
  const enabled = native && mail.ready.imap && !mail.demo && !mail.busy
  async function submit(e: FormEvent, only = readOnly) {
    e.preventDefault()
    if (!enabled || !secret.current) return
    const password = secret.current.value.replace(/\s/g, '')
    if (!/^[a-zA-Z0-9]{16}$/.test(password)) {
      reset()
      flag(true)
      secret.current.focus()
      return
    }
    flag(false)
    await verify({
      address: address.trim(),
      password,
      imapHost: 'imap.gmail.com',
      imapPort: 993,
      ...(only ? { readOnly: true } : { smtpHost: 'smtp.gmail.com', smtpPort: 465 }),
    })
  }
  return (
    <form onSubmit={submit} autoComplete="off" onChange={onChange}>
      <p>
        {t(
          'Generate a 16-character app password for Mellorin in your Google account. Never enter your normal Google password here.',
          'Создайте пароль приложения из 16 символов для Mellorin в аккаунте Google. Не вводите обычный пароль от Google.',
        )}
      </p>
      <div className="gmail-client">
        <button
          type="button"
          disabled={!enabled}
          onClick={() => void mail.openProviderSetup('appPassword')}
        >
          {t('Open Google app passwords', 'Открыть пароли приложений Google')} <ExternalLink size={14} />
        </button>
      </div>
      <div className="mail-fields">
        <label className="mail-field">
          <span>{t('Email address', 'Адрес почты')}</span>
          <input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            type="email"
            placeholder="name@gmail.com"
            readOnly={!!account}
            autoCapitalize="off"
            spellCheck={false}
            required
            disabled={!enabled}
          />
        </label>
        <label className="mail-field">
          <span>{t('App password', 'Пароль приложения')}</span>
          <input
            type="password"
            autoComplete="off"
            ref={secret}
            onChange={() => flag(false)}
            maxLength={64}
            required
            disabled={!enabled}
          />
        </label>
      </div>
      {invalid && (
        <p role="alert">
          {t('Enter the 16-character app password.', 'Введите пароль приложения из 16 символов.')}
        </p>
      )}
      <ReadOnlySwitch mail={mail} checked={readOnly} change={setReadOnly} />
      <p className="mail-hint">
        {readOnly
          ? t(
              'Saved in Keychain on this Mac. Read Gmail over IMAP and save local drafts. Mellorin won’t contact SMTP or send mail.',
              'Пароль сохранится в Связке ключей на этом Mac. Можно читать Gmail по IMAP и сохранять черновики. Mellorin не подключится к SMTP и не отправит письма.',
            )
          : t(
              'Saved in Keychain on this Mac. Mellorin reads messages over IMAP and sends confirmed replies over SMTP.',
              'Пароль сохранится в Связке ключей на этом Mac. Mellorin читает письма по IMAP и отправляет подтверждённые ответы по SMTP.',
            )}
      </p>
      <div className="mail-setup-actions">
        {back}
        {canRetry && (
          <button
            type="button"
            className="secondary"
            disabled={!enabled}
            onClick={(e) => void submit(e, true)}
          >
            {t('Connect read-only', 'Подключить только чтение')}
          </button>
        )}
        <button type="submit" className="primary" disabled={!enabled}>
          {t('Connect Gmail', 'Подключить Gmail')}
        </button>
      </div>
    </form>
  )
}
