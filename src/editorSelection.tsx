import { useLayoutEffect, useRef, useState } from 'react'
import { CalendarDays, Circle, CircleCheck, Notebook, Repeat2, X } from 'lucide-react'
import type { Day, Occurrence } from './model'
import { sumDays } from './model'
import { meetingFor, meetingName, displayTitle } from './meeting'
import { MeetingIcon } from './meetingIcon'
import { bulkPatch, BulkError, type BulkAction } from './toolsBulk'
import { IconButton, useText } from './ui'

type Props = {
  startCollapsed?: boolean
  rows: Occurrence[]
  action: BulkAction | null
  start: Day
  deselect?: (key: string) => void
}

const step = 40

// Use the very same projection as Apply. No shadow copy of the user's tasks
// is created by the preview, and an incomplete field never changes the draft.
export function EditorSelection({ rows, action, start, deselect, startCollapsed }: Props) {
  const { t, ru, when, time } = useText()
  const [limit, setLimit] = useState(step)
  const [open, setOpen] = useState(!!deselect && !startCollapsed)
  const summary = useRef<HTMLDetailsElement>(null)
  const restore = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (restore.current === null) return
    const buttons = summary.current?.querySelectorAll<HTMLButtonElement>('.selection-remove')
    const index = restore.current
    restore.current = null
    if (buttons?.length) buttons[Math.min(index, buttons.length - 1)].focus()
  }, [rows, limit])
  function slot({ date, start, duration }: Pick<Occurrence, 'date' | 'start' | 'duration'>) {
    if (!date) return when(null)
    if (start === null) {
      const days = Math.ceil(duration / 1440)
      return (
        when(date) +
        (days > 1 ? ' – ' + when(sumDays(date, days - 1)) : '') +
        ' · ' +
        t('All day', 'Весь день')
      )
    }
    const finish = start + duration
    const endDay = Math.floor(finish / 1440)
    return (
      when(date) +
      ' · ' +
      time(start) +
      (!duration ? '' : '–' + (endDay ? when(sumDays(date, endDay)) + ' · ' : '') + time(finish % 1440))
    )
  }
  function preview(o: Occurrence) {
    if (!action || !['date', 'drag', 'shift', 'clear', 'schedule'].includes(action.kind)) return
    try {
      const patch = bulkPatch(o, action, start)
      if (
        !patch ||
        (patch.start === undefined && patch.date === undefined && patch.duration === undefined)
      )
        return
      const next = slot({ ...o, ...patch })
      const zone = action.kind === 'schedule' ? action.changes.zone : undefined
      if (next !== slot(o) || zone) return next + (zone ? ' · ' + zone : '')
    } catch (error) {
      if (!(error instanceof BulkError)) throw error
      return ru ? error.ru : error.en
    }
  }
  return (
    <details
      ref={summary}
      className="tools-summary"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        {deselect || rows.length > 1
          ? t('Selected', 'Выбрано') + ' · ' + rows.length
          : displayTitle(rows[0])}
      </summary>
      {open && (
        <div className="selection-rows">
          {rows.slice(0, limit).map((o, index) => {
            const meeting = meetingFor(o, false, ru)
            const link = meeting?.links[0]
            const title = meeting?.title || displayTitle(o)
            const label = slot(o)
            const after = preview(o)
            const Type =
              o.kind === 'task'
                ? o.done
                  ? CircleCheck
                  : Circle
                : o.kind === 'note'
                  ? Notebook
                  : CalendarDays
            return (
              <div key={o.key} className="selection-row">
                {link ? <MeetingIcon provider={link.provider} /> : <Type aria-hidden="true" size={15} />}
                <div className="selection-info">
                  <strong title={title}>
                    {title}
                    {o.showRepeatIcon && (
                      <Repeat2 aria-label={t('Repeating task', 'Повторяющаяся задача')} size={13} />
                    )}
                  </strong>
                  <span>
                    {link && meetingName(link, ru) + ' · '}
                    {label}
                  </span>
                  {after && (
                    <span className="selection-after">
                      <span aria-hidden="true">→ </span>
                      {after}
                    </span>
                  )}
                </div>
                {deselect && (
                  <IconButton
                    className="selection-remove"
                    label={t('Deselect', 'Снять выделение') + ' · ' + title + ' · ' + label}
                    onClick={() => {
                      restore.current = index
                      deselect(o.key)
                    }}
                  >
                    <X size={15} />
                  </IconButton>
                )}
              </div>
            )
          })}
          {rows.length > limit && (
            <button
              type="button"
              className="plain"
              onClick={() => {
                restore.current = limit
                setLimit(limit + step)
              }}
            >
              {t('Show more', 'Показать ещё')} · {rows.length - limit}
            </button>
          )}
        </div>
      )}
    </details>
  )
}
