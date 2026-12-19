import './meetingEditor.css'
import { Check, Copy, Pencil, Unlink, Video, X } from 'lucide-react'
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { copyText } from './clipboard'
import { explicitMeeting } from './customMeeting'
import { meetingFor, meetingName, meetingRange, suggestedMeeting, type MeetingLink } from './meeting'
import { MeetingIcon, JoinMeeting } from './meetingUI'
import type { Fields } from './model'
import { IconButton, useText } from './ui'

// Keep the actual input mounted and in the original tab order. On entering
// the field the original text stays editable for the rest of the draft.
// Collapsing on blur would move Join out from under a pointer mid-click.
export function MeetingText({
  text,
  preview,
  placeholder,
  children,
}: {
  text: string
  preview?: string
  placeholder?: string
  children: ReactNode
}) {
  const [editing, edit] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!box.current?.contains(document.activeElement)) edit(false)
  }, [preview])
  const clean = !editing && preview !== undefined && preview !== text
  return (
    <div ref={box} className="meeting-text" data-preview={clean || undefined} onFocus={() => edit(true)}>
      {children}
      {clean && (
        <span aria-hidden="true" className="meeting-preview" data-placeholder={!preview || undefined}>
          {preview || placeholder}
        </span>
      )}
    </div>
  )
}

function Room({ link, number, edit }: { link: MeetingLink; number?: number; edit: () => void }) {
  const { t, ru } = useText()
  const name = meetingName(link, ru)
  const host = link.host
  const [copied, result] = useState<boolean>()
  useEffect(() => {
    if (copied === undefined) return
    const timeout = window.setTimeout(() => result(undefined), 2200)
    return () => clearTimeout(timeout)
  }, [copied])
  const label = name + (number ? ' · ' + number : '')
  const editLabel = t('Edit meeting link', 'Изменить ссылку на встречу') + ' · ' + label
  return (
    <div
      className="meeting-option"
      data-long-label={host.length > 14 || name.length > 12 || number ? '' : undefined}
    >
      <button
        className="meeting-provider"
        type="button"
        tabIndex={0}
        aria-label={editLabel}
        title={editLabel}
        onClick={edit}
      >
        <MeetingIcon provider={link.provider} />
        <span>
          <strong>
            {number && number + '. '}
            {link.provider === 'Custom' ? t('Online meeting', 'Онлайн-встреча') : name}
          </strong>
          <small>{host}</small>
        </span>
        <Pencil aria-hidden="true" />
      </button>
      <IconButton
        className="meeting-copy"
        tabIndex={0}
        label={t('Copy meeting link', 'Скопировать ссылку на встречу') + ' · ' + label}
        onClick={async () => result(await copyText(link.url))}
      >
        {copied ? <Check /> : <Copy />}
      </IconButton>
      <JoinMeeting link={link} number={number} />
      {copied !== undefined && (
        <span role="status" className={copied ? 'meeting-copied' : 'meeting-message'}>
          {copied
            ? t('Link copied', 'Ссылка скопирована')
            : t('Could not copy the link.', 'Не удалось скопировать ссылку.')}
        </span>
      )}
    </div>
  )
}

export function useMeetingEditor(
  fields: Fields,
  patch: (p: Partial<Fields>) => void,
  title: RefObject<HTMLInputElement | null>,
  notes: RefObject<HTMLTextAreaElement | null>,
) {
  const { t, ru } = useText()
  const [editor, change] = useState<{ before?: string }>()
  const urlInput = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const entry = useRef<HTMLDivElement>(null)
  const { kind, title: subject, notes: description, meetingUrl } = fields
  const meeting = useMemo(
    () => meetingFor({ kind, title: subject, notes: description, meetingUrl }, true, ru),
    [kind, subject, description, meetingUrl, ru],
  )
  const raw = meetingUrl?.trim()
  const explicit = raw ? explicitMeeting(raw) : undefined
  const missing = !!editor?.before && !raw
  const invalid = missing || (!!raw && !explicit)
  const editing = !!editor || invalid
  const suggested =
    editing && !raw ? suggestedMeeting({ kind, title: subject, notes: description }) : undefined
  const active = kind !== 'note'
  const edit = () => change({ before: meetingUrl })
  const focusBack = useRef(false)
  useLayoutEffect(() => {
    if (!active) return
    if (editing) urlInput.current?.focus()
    else if (focusBack.current) {
      focusBack.current = false
      const control =
        trigger.current ?? entry.current?.querySelector<HTMLButtonElement>('.meeting-provider')
      control?.focus({ preventScroll: true })
    }
  }, [editing, active])

  function finish(value?: string) {
    patch({ meetingUrl: value || undefined })
    focusBack.current = true
    change(undefined)
  }
  function editLink(link: MeetingLink) {
    if (link.url === explicit?.url) {
      edit()
      return
    }
    // Automatic rooms are still owned by the original text field.
    for (const field of [title.current, notes.current]) {
      if (!field) continue
      const range = meetingRange(field.value, link.url)
      if (!range) continue
      field.focus()
      field.setSelectionRange(...range)
      return
    }
  }
  const action =
    active &&
    !editing &&
    (meeting ? (
      <button
        type="button"
        className="editor-add-meeting linked"
        tabIndex={0}
        title={t('Meeting details', 'Детали встречи')}
        aria-label={t('Meeting details', 'Детали встречи')}
        onClick={() => {
          if (meeting.links.length === 1) editLink(meeting.links[0])
          else entry.current?.querySelector<HTMLButtonElement>('.meeting-provider')?.focus()
        }}
      >
        <Video aria-hidden="true" />
        <span>{t('Meeting', 'Встреча')}</span>
      </button>
    ) : (
      <button
        type="button"
        className="editor-add-meeting"
        tabIndex={0}
        ref={trigger}
        title={t('Add meeting link', 'Добавить ссылку на встречу')}
        aria-label={t('Add meeting', 'Добавить встречу')}
        onClick={edit}
      >
        <Video aria-hidden="true" />
        <span>{t('Meeting', 'Встреча')}</span>
      </button>
    ))
  const rooms = meeting?.links.filter((link) => !editing || link.url !== explicit?.url) ?? []
  const multiple = (meeting?.links.length ?? 0) > 1
  const controls = active && (
    <>
      {editing && (
        <div className="meeting-edit">
          <div className="meeting-address">
            {explicit ? <MeetingIcon provider={explicit.provider} /> : <Video aria-hidden="true" />}
            <input
              type="text"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              ref={urlInput}
              value={meetingUrl || ''}
              aria-label={t('Meeting link', 'Ссылка на встречу')}
              aria-invalid={invalid}
              aria-describedby={invalid ? 'meeting-problem' : undefined}
              placeholder="https://…"
              onChange={(e) => patch({ meetingUrl: e.target.value || undefined })}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
                if (e.key === 'Escape' || e.key === 'Enter') {
                  e.preventDefault()
                  e.stopPropagation()
                  if (e.key === 'Escape') finish(editor?.before)
                  else if (!invalid && raw) finish(raw)
                }
              }}
            />
            {editor?.before && (
              <IconButton
                tabIndex={0}
                label={t('Remove meeting link', 'Убрать ссылку на встречу')}
                onClick={() => finish()}
              >
                <Unlink />
              </IconButton>
            )}
            <IconButton
              tabIndex={0}
              label={t('Cancel link edit', 'Отменить правку ссылки')}
              onClick={() => finish(editor?.before)}
            >
              <X />
            </IconButton>
            <IconButton
              className="meeting-apply"
              tabIndex={0}
              label={t('Apply meeting link', 'Применить ссылку')}
              disabled={invalid || !raw}
              onClick={() => finish(raw)}
            >
              <Check />
            </IconButton>
          </div>
          {invalid ? (
            <small id="meeting-problem" role="alert">
              {missing
                ? t(
                    'Use Remove meeting link to disconnect this room.',
                    'Чтобы убрать встречу, нажмите значок разорванной цепочки.',
                  )
                : t(
                    'Enter an HTTPS room link, including the path.',
                    'Вставьте полную HTTPS-ссылку на комнату.',
                  )}
            </small>
          ) : suggested ? (
            <button
              type="button"
              tabIndex={0}
              className="meeting-suggestion"
              onClick={() => finish(suggested)}
            >
              {t('Use link from text', 'Взять ссылку из текста')} · {new URL(suggested).hostname}
            </button>
          ) : explicit ? (
            <small>
              {meetingName(explicit, ru)}
              {explicit.provider === 'Custom' &&
                t(' · Confirm before opening', ' · С подтверждением при входе')}
            </small>
          ) : (
            <small>
              {t(
                'Paste an invitation link from any meeting service.',
                'Вставьте ссылку на комнату из приглашения.',
              )}
            </small>
          )}
        </div>
      )}
      {rooms.length > 0 && (
        <div className="meeting-entry" ref={entry}>
          {multiple && <span>{t('Choose a meeting link', 'Выберите ссылку на встречу')}</span>}
          {rooms.map((link, index) => (
            <Room
              key={link.url}
              link={link}
              number={multiple ? index + 1 : undefined}
              edit={() => editLink(link)}
            />
          ))}
        </div>
      )}
    </>
  )
  return { action, controls, meeting, invalid, reset: () => change(undefined) }
}
