import { invoke } from '@tauri-apps/api/core'
import { createContext, useState, useEffect, useRef, type FormEvent, type ReactNode } from 'react'
import { Lock, LogOut } from 'lucide-react'
import { windowDragRegion } from './windowChrome'
import { MellorinMark, WelcomeArt } from './WelcomeArt'
import './account.css'

export type Account = { phase: 'active' | 'legacy' | 'login' | 'signup'; email?: string }
export const AccountContext = createContext<Account | null>(null)

function AccountForm({
  signup,
  ru,
  done,
  cancel,
}: {
  signup: boolean
  ru: boolean
  done: () => void
  cancel?: () => void
}) {
  const t = (en: string, russian: string) => (ru ? russian : en)
  type Input = 'email' | 'password' | 'confirmation'
  const formRef = useRef<HTMLFormElement>(null)
  const [warning, setWarning] = useState<{ field: Input; message: string }>()
  useEffect(() => {
    if (warning) formRef.current?.querySelector<HTMLInputElement>(`[name="${warning.field}"]`)?.focus()
  }, [warning])
  const invalid = (field: Input) =>
    warning?.field === field
      ? {
          'aria-invalid': true,
          'aria-describedby': 'account-error',
        }
      : {}
  const [busy, setBusy] = useState(false)
  const submit = signup ? t('Create account', 'Создать аккаунт') : t('Sign in', 'Войти')
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const form = e.currentTarget
    const field = (name: Input) => form.elements.namedItem(name) as HTMLInputElement
    const email = field('email').value.trim()
    const password = field('password').value
    const [username, domain] = email.split('@')
    // HTML accepts a bare host and counts UTF-16 units. Match the native
    // account rules before submitting so valid fields never need retyping.
    if (
      !field('email').validity.valid ||
      username.length > 64 ||
      !domain?.includes('.') ||
      domain.split('.').some((label) => !label)
    ) {
      return setWarning({
        field: 'email',
        message: t('Enter a valid email address.', 'Введите корректный адрес почты.'),
      })
    }
    const length = Array.from(password).length
    if (!password.trim() || length < 8 || length > 1024) {
      return setWarning({
        field: 'password',
        message: t(
          'Use 8–1024 characters, including at least one non-space character.',
          'Введите от 8 до 1024 символов. Пароль не может состоять только из пробелов.',
        ),
      })
    }
    if (signup && field('confirmation').value !== password) {
      return setWarning({
        field: 'confirmation',
        message: t('Passwords do not match.', 'Пароли не совпадают.'),
      })
    }
    setBusy(true)
    setWarning(undefined)
    try {
      const session = await invoke<Account>(signup ? 'account_register' : 'account_login', {
        email,
        password,
      })
      if (session.phase !== 'active') throw Error('account-storage')
      form.reset()
      done()
    } catch (reason) {
      field('password').value = ''
      if (signup) field('confirmation').value = ''
      setWarning({
        field: 'password',
        message:
          String(reason) === 'account-storage'
            ? t(
                'Could not access the local account. Try again.',
                'Не удалось открыть локальный профиль. Повторите попытку.',
              )
            : String(reason) === 'account-busy'
              ? t('Wait a moment and try again.', 'Подождите немного и попробуйте снова.')
              : signup
                ? t('Check the email and password.', 'Проверьте почту и пароль.')
                : t('Email or password is incorrect.', 'Неверная почта или пароль.'),
      })
      setBusy(false)
    }
  }
  return (
    <form
      className="account-form"
      noValidate
      ref={formRef}
      onSubmit={save}
      aria-busy={busy}
      onChange={() => {
        if (warning) setWarning(undefined)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && cancel && !busy) {
          e.preventDefault()
          e.stopPropagation()
          cancel()
        }
      }}
    >
      <label>
        {t('Email', 'Электронная почта')}
        <input
          id="account-email"
          type="email"
          name="email"
          {...invalid('email')}
          required
          autoComplete="username"
          spellCheck={false}
          autoCapitalize="off"
          placeholder="name@example.com"
          autoFocus
          maxLength={254}
          disabled={busy}
        />
      </label>
      <label>
        {t('Password', 'Пароль')}
        <input
          id="account-password"
          type="password"
          name="password"
          {...invalid('password')}
          minLength={8}
          maxLength={2048}
          required
          autoComplete={signup ? 'new-password' : 'current-password'}
          disabled={busy}
          placeholder={signup ? t('At least 8 characters', 'Минимум 8 символов') : undefined}
        />
      </label>
      {signup && (
        <label>
          {t('Confirm password', 'Повторите пароль')}
          <input
            id="account-confirm"
            type="password"
            name="confirmation"
            {...invalid('confirmation')}
            autoComplete="new-password"
            required
            minLength={8}
            maxLength={2048}
            disabled={busy}
          />
        </label>
      )}
      {warning && (
        <p id="account-error" role="alert">
          {warning.message}
        </p>
      )}
      <div>
        <button className="pref-secondary" type="submit" disabled={busy}>
          {busy ? '…' : submit}
        </button>
        {cancel && (
          <button type="button" disabled={busy} onClick={cancel}>
            {t('Cancel', 'Отмена')}
          </button>
        )}
      </div>
    </form>
  )
}

function StartFrame({ children }: { children: ReactNode }) {
  return (
    <main className="account-start">
      <div className="account-drag" data-tauri-drag-region={windowDragRegion} />
      <WelcomeArt />
      <section>
        <MellorinMark />
        {children}
      </section>
    </main>
  )
}

export function ProfileUnavailable({
  ru,
  busy,
  retry,
}: {
  ru: boolean
  busy: boolean
  retry: () => Promise<void>
}) {
  const [retrying, setRetrying] = useState(false)
  const t = (en: string, russian: string) => (ru ? russian : en)
  return (
    <StartFrame>
      <h1>{t('Couldn’t open your profile', 'Не удалось открыть профиль')}</h1>
      <p role="alert">
        {busy
          ? t(
              'This profile is in use. Close the other copy of Mellorin and try again.',
              'Профиль занят. Закройте другую копию Mellorin и попробуйте снова.',
            )
          : t(
              'Your calendar is unchanged. Check access to your data and try again.',
              'Календарь остался без изменений. Проверьте доступ к данным и попробуйте снова.',
            )}
      </p>
      <div className="account-actions">
        <button
          type="button"
          disabled={retrying}
          onClick={() => {
            setRetrying(true)
            void retry().finally(() => setRetrying(false))
          }}
        >
          {retrying ? '…' : t('Try again', 'Повторить')}
        </button>
      </div>
    </StartFrame>
  )
}

export function Welcome({ signup, ru, done }: { signup: boolean; ru: boolean; done: () => void }) {
  const t = (en: string, russian: string) => (ru ? russian : en)
  const [step, setStep] = useState<'intro' | 'create' | 'missing' | 'login'>(signup ? 'intro' : 'login')
  const intro = step === 'intro'
  const missing = step === 'missing'
  return (
    <StartFrame>
      <h1
        key={step}
        className={intro ? 'account-greeting' : undefined}
        tabIndex={-1}
        autoFocus={intro || missing}
      >
        {intro
          ? t('Welcome to Mellorin', 'Добро пожаловать в Mellorin')
          : missing
            ? t('No local account yet', 'На устройстве пока нет аккаунта')
            : signup
              ? t('Create account', 'Создать аккаунт')
              : t('Welcome back', 'С возвращением')}
      </h1>
      {intro || missing ? (
        <>
          <p>
            {intro
              ? t(
                  'Your tasks, meetings, and calendar in one place.',
                  'Задачи, встречи и календарь в одном месте.',
                )
              : t(
                  'Sign-in is available on the device where you created your account. You can create a separate account here.',
                  'Войти можно на устройстве, где создан аккаунт. Здесь можно создать отдельный локальный аккаунт.',
                )}
          </p>
          <div className="account-actions">
            <button type="button" data-account-create onClick={() => setStep('create')}>
              {t('Create account', 'Создать аккаунт')}
            </button>
            <button type="button" onClick={() => setStep(missing ? 'intro' : 'missing')}>
              {missing ? t('Back', 'Назад') : t('Sign in', 'Войти')}
            </button>
          </div>
        </>
      ) : (
        <AccountForm
          signup={signup}
          ru={ru}
          done={done}
          cancel={signup ? () => setStep('intro') : undefined}
        />
      )}
      <footer>
        <Lock size={13} aria-hidden="true" />
        {intro
          ? t('Your calendar stays on this device.', 'Календарь хранится на этом устройстве.')
          : t(
              'Local account only. No cloud sync or email recovery.',
              'Локальный аккаунт без синхронизации и восстановления по почте.',
            )}
      </footer>
    </StartFrame>
  )
}

export function ProfileAccess({
  account,
  ru,
  disabled,
}: {
  account: Account
  ru: boolean
  disabled: boolean
}) {
  const t = (en: string, russian: string) => (ru ? russian : en)
  const [register, setRegister] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = () => window.location.reload()
  async function logout() {
    setBusy(true)
    try {
      await invoke('account_logout')
      refresh()
    } catch (reason) {
      setError(
        String(reason) === 'account-windows'
          ? t('Close other Mellorin windows first.', 'Сначала закройте другие окна Mellorin.')
          : t('Sign out failed. Try again.', 'Не удалось выйти. Попробуйте снова.'),
      )
      setBusy(false)
    }
  }
  return (
    <div className="local-access">
      <h4>{t('Local account', 'Локальный аккаунт')}</h4>
      <div>
        <span>
          {account.email ||
            t(
              'Keep your current calendar and set up sign-in on this device.',
              'Настройте вход на этом устройстве. Все текущие записи сохранятся.',
            )}
        </span>
        {account.phase === 'active' ? (
          <button className="pref-secondary" type="button" disabled={busy || disabled} onClick={logout}>
            <LogOut size={14} />
            {t('Sign out', 'Выйти')}
          </button>
        ) : (
          !register && (
            <button
              className="pref-secondary"
              type="button"
              disabled={disabled}
              onClick={() => setRegister(true)}
            >
              {t('Create account', 'Создать аккаунт')}
            </button>
          )
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {register && (
        <>
          <p>
            {t(
              'One account per device profile. No cloud sync or email recovery.',
              'Один аккаунт на локальный профиль. Синхронизация и восстановление по почте недоступны.',
            )}
          </p>
          <AccountForm signup ru={ru} done={refresh} cancel={() => setRegister(false)} />
        </>
      )}
    </div>
  )
}
