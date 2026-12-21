import { invoke } from '@tauri-apps/api/core'
import { ArrowUpRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { explicitMeeting } from './customMeeting'
import { demoMeeting, meetingName, type MeetingLink } from './meeting'
import { native } from './storage'
import { useText } from './ui'
import './meeting.css'

export { MeetingIcon } from './meetingIcon'

export function JoinMeeting({
  link,
  grid = false,
  number,
}: {
  link: MeetingLink
  grid?: boolean
  number?: number
}) {
  const { t, ru } = useText()
  const pending = useRef(false)
  const [message, show] = useState('')
  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => show(''), 4500)
    return () => clearTimeout(timer)
  }, [message])

  async function join() {
    if (pending.current) return
    const target = explicitMeeting(link.url)
    if (target && demoMeeting(target)) {
      show(t('Example meeting. Joining is disabled.', 'Пример встречи. Подключение отключено.'))
      return
    }
    pending.current = true
    try {
      if (!target || target.provider !== link.provider || target.host !== link.host) throw Error()
      const custom = target.provider === 'Custom'
      if (native) {
        if (custom) await invoke('confirm_meeting', { url: target.url, ru })
        else await invoke('open_meeting', { url: target.url })
      } else {
        if (
          custom &&
          !window.confirm(
            target.host +
              '\n\n' +
              t(
                'Unknown meeting provider. Open this site?',
                'Сервис встреч не распознан. Открыть этот сайт?',
              ),
          )
        )
          return
        window.open(target.url, '_blank', 'noopener,noreferrer')
      }
    } catch {
      show(t('Could not open the meeting.', 'Не удалось открыть встречу.'))
    } finally {
      pending.current = false
    }
  }
  const label = t('Join', 'Подключиться')
  const name = meetingName(link, ru)
  return (
    <>
      <button
        type="button"
        className="meeting-join"
        tabIndex={grid ? undefined : 0}
        data-lang={ru ? 'ru' : 'en'}
        aria-description={name === link.host ? undefined : link.host}
        aria-label={label + ' · ' + name + (number ? ' · ' + number : '')}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          if (e.detail <= 1) void join()
        }}
      >
        <span>{label}</span>
        {ru && <span className="join-brief">Войти</span>} <ArrowUpRight aria-hidden="true" size={14} />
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
