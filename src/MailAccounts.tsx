import { useState } from 'react'
import { Check, ChevronLeft, FileUp, Plus, RefreshCw, Settings2, Unlink } from 'lucide-react'
import { AppSelect } from './AppSelect'
import type { MailAccount, MailStore } from './mail'
import { MailMenu } from './MailMenu'
import { accountName } from './mailView'
import { IconButton, Sheet, useText } from './ui'
import { windowDragRegion } from './windowChrome'
import './mailAccounts.css'

type Props = {
  mail: MailStore
  close: () => void
  imported: () => void
  add: (account?: MailAccount) => void
}

export function MailAccounts({ mail, close, imported, add }: Props) {
  const { t, ru, lang } = useText()
  const { accounts, settings, updateSettings, busy } = mail
  const senders = accounts.filter((account) => !account.localOnly)
  const [dialog, show] = useState<{ id: string; disconnect: boolean }>()
  const account = accounts.find((item) => item.id === dialog?.id)
  const sources = settings.briefAccountIds
  const brief = !sources.length
    ? 'none'
    : sources.length === accounts.length && accounts.length > 1
      ? 'all'
      : sources.length === 1
        ? sources[0]
        : 'custom'
  const briefTitle = t('Include mail in Daily brief', 'Включать почту в обзор дня')
  const manage = t('Manage account', 'Управление ящиком')
  const unplug = t('Disconnect', 'Отключить')
  const remove = t('Remove local copies', 'Убрать локальные копии')
  const automatic = t('Default address', 'Адрес по умолчанию')
  function status(account: MailAccount) {
    if (account.error) return <span className="mail-issue">{account.error}</span>
    if (account.localOnly) return t('Local only', 'Только на устройстве')
    if (mail.demo) return t('Example account', 'Демоящик')
    const stamp = new Date(account.lastSync || '')
    if (!Number.isFinite(stamp.getTime())) return t('Not yet synced', 'Ещё не обновлялся')
    return (
      <>
        <Check size={14} />
        <time dateTime={account.lastSync} title={stamp.toLocaleString(lang)}>
          {t('Synced', 'Обновлено')}{' '}
          {stamp.toLocaleString(lang, {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          })}
        </time>
      </>
    )
  }
  async function disconnect(id: string) {
    if (await mail.disconnect(id)) {
      show(undefined)
      if (accounts.length === 1) close()
    }
  }
  return (
    <>
      <header className="mail-head" data-tauri-drag-region={windowDragRegion}>
        <IconButton label={t('Back to Mail', 'К почте')} onClick={close}>
          <ChevronLeft />
        </IconButton>
        <h1>{t('Mail accounts', 'Почтовые ящики')}</h1>
      </header>
      <div className="mail-scroll">
        <section className="mail-accounts">
          <div className="mail-accounts-head">
            <h2>{t('Connected accounts', 'Подключённые ящики')}</h2>
            <span className="spacer" />
            {!mail.demo && (
              <IconButton
                label={t('Import .eml files', 'Импортировать файлы .eml')}
                onClick={imported}
                disabled={busy}
              >
                <FileUp />
              </IconButton>
            )}
            <button type="button" className="primary" onClick={() => add()} disabled={busy}>
              <Plus />
              {t('Add account', 'Добавить ящик')}
            </button>
          </div>
          {accounts.map((item, index) => {
            const name = accountName(item, ru)
            const description = item.localOnly
              ? name
              : name +
                ' · ' +
                (item.provider === 'imap'
                  ? t('App password', 'Пароль приложения')
                  : t('Browser sign-in', 'Вход через браузер'))
            const options = [
              { label: manage, icon: Settings2, press: () => show({ id: item.id, disconnect: false }) },
              ...(!item.localOnly && !mail.demo
                ? [
                    {
                      label: t('Reconnect', 'Подключить заново'),
                      icon: RefreshCw,
                      press: () => add(item),
                    },
                  ]
                : []),
              {
                label: (item.localOnly ? remove : unplug) + '…',
                icon: Unlink,
                danger: true,
                press: () => show({ id: item.id, disconnect: true }),
              },
            ]
            return (
              <div className="mail-account-row" key={item.id}>
                <span className="mail-account-dot" data-index={index % 5} />
                <div className="mail-account-name">
                  <bdi>{item.address}</bdi>
                  <small>{description}</small>
                </div>
                <span className="mail-health">{status(item)}</span>
                <MailMenu
                  items={options}
                  disabled={busy}
                  label={t('Account options', 'Параметры ящика') + ' · ' + item.address}
                />
              </div>
            )
          })}
          {!mail.demo && !!senders.length && (
            <p>
              {t(
                'Refresh checks the latest 25 messages in each inbox.',
                'При обновлении загружаются последние 25 входящих писем каждого ящика.',
              )}
            </p>
          )}
          {!!senders.length && (
            <>
              <h2>{t('Sending mail', 'Отправка почты')}</h2>
              <div className="mail-pref">
                <label htmlFor="mail-default">{automatic}</label>
                <AppSelect
                  id="mail-default"
                  aria-label={automatic}
                  value={settings.defaultAccountId || senders[0].id}
                  onValueChange={(id) => updateSettings({ defaultAccountId: id })}
                >
                  {senders.map((sender) => (
                    <option key={sender.id} value={sender.id}>
                      {sender.address}
                    </option>
                  ))}
                </AppSelect>
              </div>
              <p>
                {t(
                  'Replies start from the address that received the message. You can change it before sending.',
                  'Для ответа выбирается ящик, который получил письмо. Перед отправкой его можно сменить.',
                )}
              </p>
            </>
          )}
          <h2>{t('Agent access', 'Доступ агента')}</h2>
          <div className="mail-pref">
            <label htmlFor="mail-chat">
              {t('Use selected messages in chat', 'Использовать выбранные письма в чате')}
            </label>
            <input
              id="mail-chat"
              type="checkbox"
              role="switch"
              checked={settings.chatEnabled}
              onChange={(e) => updateSettings({ chatEnabled: e.target.checked })}
            />
          </div>
          {!!accounts.length && (
            <div className="mail-pref">
              <label htmlFor="mail-brief">{briefTitle}</label>
              <AppSelect
                id="mail-brief"
                aria-label={briefTitle}
                value={brief}
                onValueChange={(next) => {
                  updateSettings({
                    briefAccountIds:
                      next === 'none' ? [] : next === 'all' ? accounts.map((item) => item.id) : [next],
                  })
                }}
              >
                {accounts.length > 1 && (
                  <option value="all">
                    {accounts.length === 2
                      ? t('Both accounts', 'Оба ящика')
                      : t('All accounts', 'Все ящики')}
                  </option>
                )}
                {brief === 'custom' && (
                  <option value="custom" disabled>
                    {t('Selected accounts', 'Выбранные ящики')}
                  </option>
                )}
                {accounts.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.address}
                  </option>
                ))}
                <option value="none">{t('None', 'Не включать')}</option>
              </AppSelect>
            </div>
          )}
          <p>
            {t(
              'Review drafts before sending. You decide which tasks to add.',
              'Перед отправкой вы проверяете черновик. Какие задачи создать, решаете вы.',
            )}
          </p>
        </section>
      </div>
      {account && (
        <Sheet
          small
          title={dialog?.disconnect ? (account.localOnly ? remove : unplug) : manage}
          close={() => {
            if (!busy) show(undefined)
          }}
        >
          <div className="mail-dialog">
            <strong>
              <bdi>{account.address}</bdi>
            </strong>
            {dialog?.disconnect ? (
              <p>
                {account.localOnly
                  ? t(
                      'This removes imported messages and their drafts from Mellorin. Your original files and linked tasks stay intact.',
                      'Из Mellorin исчезнут импортированные письма и их черновики. Исходные файлы и связанные задачи сохранятся.',
                    )
                  : t(
                      'This removes cached messages and drafts for this account from Mellorin. Messages on the server and linked tasks stay intact.',
                      'Mellorin удалит сохранённые на устройстве копии писем и черновики этого ящика. На сервере письма сохранятся. Связанные задачи останутся в календаре.',
                    )}
              </p>
            ) : (
              <>
                <p>
                  {accountName(account, ru)} · {status(account)}
                </p>
                <label>
                  <input
                    type="checkbox"
                    checked={sources.includes(account.id)}
                    onChange={(e) =>
                      updateSettings({
                        briefAccountIds: e.target.checked
                          ? [...sources, account.id]
                          : sources.filter((id) => id !== account.id),
                      })
                    }
                  />
                  {t('Include this account in Daily brief', 'Включить ящик в обзор дня')}
                </label>
                {!account.localOnly && !mail.demo && (
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => void mail.refresh(account.id)}
                  >
                    <RefreshCw />
                    {t('Refresh inbox', 'Обновить входящие')}
                  </button>
                )}
              </>
            )}
            {mail.error && (
              <p className="mail-issue" role="alert">
                {mail.error}
              </p>
            )}
            <div className="mail-dialog-actions">
              <button className="plain" data-focus disabled={busy} onClick={() => show(undefined)}>
                {dialog?.disconnect ? t('Cancel', 'Отмена') : t('Done', 'Готово')}
              </button>
              {dialog?.disconnect && (
                <button className="danger" disabled={busy} onClick={() => void disconnect(account.id)}>
                  {account.localOnly ? remove : unplug}
                </button>
              )}
            </div>
          </div>
        </Sheet>
      )}
    </>
  )
}
