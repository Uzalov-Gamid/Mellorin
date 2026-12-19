import { invoke } from '@tauri-apps/api/core'
import { ArrowUpRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { demoMeeting, meetingFor, meetingLink, type MeetingLink } from './meeting'
import type { Fields } from './model'
import { native } from './storage'
import { useText } from './ui'
import './meeting.css'

// Inline artwork: rendering a calendar must never contact a provider.
export function MeetingIcon({ provider }: Pick<MeetingLink, 'provider'>) {
  return (
    <svg aria-hidden="true" className="meeting-icon" viewBox="0 0 32 32">
      {provider === 'Google Meet' ? (
        <>
          <circle cx="16" cy="16" r="16" fill="white" />
          <path fill="#fbbc04" d="M5 12l5-5h10v5H10v4H5Z" />
          <path fill="#4285f4" d="M5 12h5v9H5Z" />
          <path fill="#1967d2" d="M5 20h15v5H8q-3 0-3-3Z" />
          <path fill="#34a853" d="M17 7h3q2 0 2 2v13q0 3-3 3h-2Z M22 14l5-4q1-1 1 1v10q0 2-1 1l-5-4Z" />
          <path fill="#ea4335" d="M17 7h3q2 0 2 2v3h-5Z" />
          <path fill="#188038" d="M22 14v4l-2-2Z" />
        </>
      ) : provider === 'Zoom' ? (
        <>
          <circle cx="16" cy="16" r="16" fill="#2875f4" />
          <path fill="white" d="M6 10h10q3 0 3 3v9H9q-3 0-3-3Z M21 14l5-4v12l-5-4Z" />
        </>
      ) : (
        <>
          <circle cx="16" cy="16" r="16" fill="white" />
          <circle cx="23" cy="11" r="2.7" fill="#5059c9" />
          <path fill="#5059c9" d="M19 15h8v4a4 4 0 0 1-8 0Z" />
          <circle cx="16" cy="9" r="3.5" fill="#7b83eb" />
          <path fill="#7b83eb" d="M10 14h12v6a6 6 0 0 1-12 0Z" />
          <rect x="4" y="10" width="13" height="13" rx="1.5" fill="#464eb8" />
          <path stroke="white" strokeWidth="1.7" d="M7 13h7m-3.5 0v7" />
        </>
      )}
    </svg>
  )
}

export function JoinMeeting({
  link,
  grid = false,
  number,
}: {
  link: MeetingLink
  grid?: boolean
  number?: number
}) {
  const { t } = useText()
  const [message, show] = useState('')
  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => show(''), 4500)
    return () => clearTimeout(timer)
  }, [message])

  async function join() {
    const target = meetingLink(link.url)
    if (target && demoMeeting(target)) {
      show(t('Example meeting. Joining is disabled.', 'Пример встречи. Подключение отключено.'))
      return
    }
    try {
      if (!target || target.provider !== link.provider) throw Error()
      if (native) await invoke('open_meeting', { url: target.url })
      else window.open(target.url, '_blank', 'noopener,noreferrer')
    } catch {
      show(t('Could not open the meeting.', 'Не удалось открыть встречу.'))
    }
  }
  const label = t('Join', 'Подключиться')
  return (
    <>
      <button
        type="button"
        className="meeting-join"
        aria-label={label + ' · ' + link.provider + (number ? ' · ' + number : '')}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          if (e.detail <= 1) void join()
        }}
      >
        {label} <ArrowUpRight aria-hidden="true" size={14} />
      </button>
      {message &&
        (grid ? (
          createPortal(
            <div className="toast" role="status">
              {message}
            </div>,
            document.body,
          )
        ) : (
          <span className="meeting-message" role="status">
            {message}
          </span>
        ))}
    </>
  )
}

export function MeetingEntry({ fields }: { fields: Fields }) {
  const meeting = meetingFor(fields)
  const { t } = useText()
  if (!meeting) return null
  const multiple = meeting.links.length > 1
  return (
    <div className="meeting-entry">
      {multiple && <span>{t('Choose a meeting link', 'Выберите ссылку на встречу')}</span>}
      {meeting.links.map((link, index) => (
        <div className="meeting-option" key={link.url}>
          <span className="meeting-provider">
            <MeetingIcon provider={link.provider} />
            {multiple ? index + 1 + '. ' + link.host : link.provider}
          </span>
          <JoinMeeting link={link} number={multiple ? index + 1 : undefined} />
        </div>
      ))}
    </div>
  )
}
