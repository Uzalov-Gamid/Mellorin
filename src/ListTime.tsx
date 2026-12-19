import { useLayoutEffect, useRef, useState } from 'react'
import { CalendarClock } from 'lucide-react'
import { DateField } from './DateField'
import { TimeInput } from './TimeInput'
import { ScopeEditor } from './Editors'
import { IconButton, Sheet, useText } from './ui'
import { maxDuration } from './editorModel'
import { meetingFor } from './meeting'
import { MeetingIcon } from './meetingIcon'
import type { TaskActions } from './taskActions'
import { sameRecord } from './storage'
import {
  clock,
  nextHour,
  mins,
  today,
  sumDays,
  validDay,
  deviceToZone,
  UnsupportedShift,
  type Snapshot,
  type Occurrence,
  type Day,
  type Scope,
} from './model'
import { applyBulk, applyScopedEdit, BulkError, permittedScopes, type BulkAction } from './toolsBulk'

export type TimeTarget = { item: Occurrence; anchor: HTMLButtonElement }
export type Schedule = (target: TimeTarget) => void

export function ScheduleButton({
  item,
  title,
  schedule,
}: {
  item: Occurrence
  title: string
  schedule: Schedule
}) {
  const { t } = useText()
  return (
    <IconButton
      className="card-schedule"
      aria-haspopup="dialog"
      label={t('Schedule', 'Назначить время') + ' · ' + title}
      onClick={(e) => {
        const anchor = e.currentTarget
        anchor.focus({ preventScroll: true })
        schedule({ item, anchor })
      }}
    >
      <CalendarClock aria-hidden="true" />
    </IconButton>
  )
}

export function ListTime({
  data,
  actions,
  item,
  anchor,
  day,
  close,
}: TimeTarget & { data: Snapshot; actions: TaskActions; day?: Day; close: () => void }) {
  const { t, ru, time, when } = useText()
  const row = data.tasks.find((v) => v.id === item.id)
  const [original] = useState(row)
  const stale =
    !row || !sameRecord(row, original) || !data.lists.some((l) => l.id === item.list && !l.archived)
  const [date, setDate] = useState(item.date || day || today())
  const [value, setValue] = useState(() => clock(item.start ?? nextHour()))
  const [duration, setDuration] = useState(String(item.duration))
  const [error, setError] = useState('')
  const [confirm, showScope] = useState(false)
  const start = mins(value)
  const finish = start + Number(duration)
  const validLength =
    duration !== '' && Number.isInteger(+duration) && +duration >= 0 && +duration <= maxDuration
  const endDay = validDay(date) && validLength ? sumDays(date, Math.floor(finish / 1440)) : undefined
  const valid = !stale && !!value && validDay(endDay)
  const meet = meetingFor(item, false, ru)
  const box = useRef<HTMLFormElement>(null)
  useLayoutEffect(() => {
    const sheet = box.current?.closest('dialog')
    if (!sheet) return
    const place = () => {
      if (innerWidth < 540 || !anchor.isConnected) {
        sheet.style.removeProperty('--time-left')
        sheet.style.removeProperty('--time-top')
        return
      }
      const rect = anchor.getBoundingClientRect()
      const left = Math.max(
        10,
        Math.min(innerWidth - sheet.offsetWidth - 10, rect.right - sheet.offsetWidth),
      )
      const y =
        rect.bottom + sheet.offsetHeight + 14 > innerHeight && rect.top > innerHeight - rect.bottom
          ? rect.top - sheet.offsetHeight - 5
          : rect.bottom + 5
      sheet.style.setProperty('--time-left', left + 'px')
      sheet.style.setProperty(
        '--time-top',
        Math.max(10, Math.min(innerHeight - sheet.offsetHeight - 10, y)) + 'px',
      )
    }
    const observer = new ResizeObserver(place)
    observer.observe(sheet)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [anchor])
  const action: BulkAction = { kind: 'schedule', changes: { from: date, start } }
  const choices = permittedScopes(data, item, action)
  const warning = stale
    ? t(
        'This task changed. Close and schedule it again.',
        'Задача изменилась. Закройте окно и назначьте время заново.',
      )
    : error
  function apply(scope: Scope) {
    if (!valid || !row) return
    try {
      const nextDuration = Number(duration)
      // A move of a whole series must preserve previously moved exceptions.
      // This is the same path used by the calendar's drag and resize actions.
      const edits = {
        date,
        start,
        ...(nextDuration !== item.duration ? { duration: nextDuration } : {}),
      }
      const next = item.recurring
        ? applyScopedEdit(data, { occ: item, patch: edits, single: scope === 'one' }, scope)
        : applyBulk(data, [item], {
            kind: 'schedule',
            changes: changesForTask(row.timeZone, nextDuration),
          })
      if (next !== data) actions.commit(next, t('Task scheduled', 'Время назначено'))
      close()
    } catch (e) {
      setError(
        e instanceof BulkError
          ? t(e.en, e.ru)
          : e instanceof UnsupportedShift
            ? t(
                'This pattern cannot move to that date. Move this occurrence only.',
                'Серия не переносится на эту дату. Перенесите один повтор.',
              )
            : t('Check the date and time.', 'Проверьте дату и время.'),
      )
    }
  }
  function changesForTask(zone: string | undefined, length: number) {
    const slot = zone ? deviceToZone(date, start, zone) : { date, start }
    return {
      from: slot.date,
      start: slot.start,
      zone,
      duration: length,
    }
  }
  return (
    <Sheet title={t('Schedule', 'Назначить время')} close={close} small>
      <form
        ref={box}
        className="list-time"
        onSubmit={(e) => {
          e.preventDefault()
          if (!valid) return
          if (date === item.date && start === item.start && Number(duration) === item.duration)
            return close()
          if (choices.length > 1) showScope(true)
          else apply('one')
        }}
        onChange={() => setError('')}
      >
        <div className="dialog-content">
          <strong>
            {meet && <MeetingIcon provider={meet.links[0].provider} />}
            {meet?.title || item.title}
          </strong>
          <div className="list-time-days">
            {[...new Set([today(), sumDays(today(), 1), ...(day ? [day] : [])])].map((d) => (
              <button
                type="button"
                className="plain"
                key={d}
                aria-pressed={date === d}
                onClick={() => setDate(d)}
              >
                {when(d)}
              </button>
            ))}
          </div>
          <label className="field-pair">
            <span>{t('Date', 'Дата')}</span>
            <DateField required aria-label={t('Date', 'Дата')} value={date} onDateChange={setDate} />
          </label>
          <label className="field-pair">
            <span>{t('Start', 'Начало')}</span>
            <TimeInput
              data-focus
              required
              aria-label={t('Start', 'Начало')}
              value={value}
              onTimeChange={setValue}
              onIncomplete={() => setValue('')}
            />
          </label>
          <label className="field-pair">
            <span>{t('Minutes', 'Минуты')}</span>
            <input
              type="number"
              step={1}
              required
              min={0}
              max={maxDuration}
              value={duration}
              aria-label={t('Duration in minutes', 'Длительность в минутах')}
              onChange={(e) => setDuration(e.target.value)}
            />
          </label>
          {valid && (
            <p className="hint" role="status">
              {when(date)} · {time(start)}
              {+duration === 0
                ? ' · ' + t('No end time', 'Без окончания')
                : ' – ' + (endDay !== date ? when(endDay!) + ' · ' : '') + time(finish % 1440)}
            </p>
          )}
          {warning && (
            <p className="warning" role="alert">
              {warning}
            </p>
          )}
        </div>
        <footer>
          <button type="button" className="plain" onClick={close}>
            {t('Cancel', 'Отмена')}
          </button>
          <button type="submit" className="primary" disabled={!valid}>
            {t('Apply', 'Применить')}
          </button>
        </footer>
      </form>
      {confirm && (
        <ScopeEditor
          title={t('Change repeating entry', 'Изменение серии')}
          item={item}
          choices={stale ? [] : choices}
          detail={when(date) + ' · ' + time(start)}
          warning={warning}
          apply={apply}
          close={() => {
            showScope(false)
            setError('')
          }}
        />
      )}
    </Sheet>
  )
}
