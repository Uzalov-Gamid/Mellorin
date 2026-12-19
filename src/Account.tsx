import { invoke } from '@tauri-apps/api/core'
import { createContext, useState, type FormEvent } from 'react'
import { Lock, LogOut } from 'lucide-react'
import { windowDragRegion } from './windowChrome'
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
  const [warning, setWarning] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = signup ? t('Create account', 'Создать аккаунт') : t('Sign in', 'Войти')
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const form = e.currentTarget
    const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement
    const email = field('email').value.trim()
    const password = field('password').value
    if (signup && field('confirmation').value !== password) {
      setWarning(t('Passwords do not match.', 'Пароли не совпадают.'))
      field('confirmation').focus()
      return
    }
    setBusy(true)
    setWarning('')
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
      setWarning(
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
      )
      setBusy(false)
    }
  }
  return (
    <form className="account-form" onSubmit={save} aria-busy={busy}>
      <label>
        {t('Email', 'Электронная почта')}
        <input
          id="account-email"
          type="email"
          name="email"
          required
          autoComplete="username"
          spellCheck={false}
          autoCapitalize="off"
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
          minLength={8}
          maxLength={1024}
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
            autoComplete="new-password"
            required
            minLength={8}
            maxLength={1024}
            disabled={busy}
          />
        </label>
      )}
      {warning && <p role="alert">{warning}</p>}
      <div>
        {cancel && (
          <button type="button" disabled={busy} onClick={cancel}>
            {t('Cancel', 'Отмена')}
          </button>
        )}
        <button className="pref-secondary" type="submit" disabled={busy}>
          {busy ? '…' : submit}
        </button>
      </div>
    </form>
  )
}

export function Welcome({ signup, ru, done }: { signup: boolean; ru: boolean; done: () => void }) {
  const t = (en: string, russian: string) => (ru ? russian : en)
  return (
    <main className="account-start">
      <div data-tauri-drag-region={windowDragRegion} />
      <section>
        <h1>
          {signup
            ? t('Welcome to Mellorin', 'Добро пожаловать в Mellorin')
            : t('Welcome back', 'С возвращением')}
        </h1>
        <p>
          {signup
            ? t(
                'Create a local account for this device. Your email is only used to sign in.',
                'Создайте локальный аккаунт на этом устройстве. Почта нужна только для входа.',
              )
            : t(
                'Sign in to your local account on this device.',
                'Войдите в локальный аккаунт на этом устройстве.',
              )}
        </p>
        <AccountForm signup={signup} ru={ru} done={done} />
        <footer>
          <Lock size={13} />
          {t(
            'Your calendar stays on this device. No cloud sync or email recovery.',
            'Календарь хранится на этом устройстве. Синхронизация и восстановление по почте недоступны.',
          )}
        </footer>
      </section>
    </main>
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
