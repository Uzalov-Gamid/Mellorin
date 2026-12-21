import { useId, useState } from 'react'
import { Plus } from 'lucide-react'
import { clock, mins, nextHour, today, sumDays, validDay, type Task, type Patch } from './model'
import type { Session } from './deskData'
import { DateField } from './DateField'
import { Sheet, useText } from './ui'
import { asDuration, useClock } from './deskShared'
import { elapsed, overlaps, timedSlot, workedSlots } from './workLog'
import { displayTitle } from './meeting'
import './workSessions.css'

type Props = {
  task: Task
  sessions: Session[]
  stale: boolean
  close: () => void
  save: (work: Patch, done: boolean) => void
}

export function WorkSessions({ task, sessions, stale, close, save }: Props) {
  const { t, ru, time, format } = useText()
  const formId = useId()
  const now = useClock(60_000)
  const [mark, setMark] = useState(false)
  const [schedule, setSchedule] = useState(false)
  const [date, setDate] = useState(sumDays(today(), 1))
  const [start, setStart] = useState(clock(task.start ?? nextHour()))
  const [duration, setDuration] = useState('30')
  const current = timedSlot(task)
  const workHistory = mark && current ? [...(task.workHistory ?? []), current] : (task.workHistory ?? [])
  const history = workedSlots({ ...task, workHistory }, sessions)
  const worked = history.reduce((sum, row) => sum + row.duration, 0)
  const planned =
    current && (!elapsed(current, now) || !history.some((row) => overlaps(row, current)))
      ? current
      : undefined
  const canMark = planned && elapsed(planned, now) && workHistory.length < 5000
  const next = { date, start: mins(start), duration: Number(duration) }
  const valid =
    validDay(date) &&
    date >= today() &&
    start !== '' &&
    Number.isInteger(next.duration) &&
    next.duration >= 1 &&
    next.duration <= 1440 &&
    !elapsed(next, now) &&
    !history.some((row) => overlaps(row, next))
  const dirty = mark || schedule
  return (
    <Sheet title={displayTitle(task)} close={close} small>
      <div className="dialog-content work-sessions">
        <div className="work-summary">
          {t('Open', 'Открыта')}　·　{asDuration(worked, ru)} {t('worked', 'отработано')}　·　
          {asDuration(planned?.duration ?? 0, ru)} {t('planned', 'в плане')}
        </div>
        {(!!history.length || planned) && (
          <div className="work-rows">
            {[...history, ...(planned ? [planned] : [])].map((row, i) => (
              <div className="work-row" key={i}>
                <span>
                  {format(row.date, {
                    weekday: 'short',
                    day: 'numeric',
                    month: 'short',
                    ...(row.date.slice(0, 4) !== today().slice(0, 4) ? { year: 'numeric' } : {}),
                  })}
                </span>
                <span>
                  {time(row.start)}–{time(row.start + Math.max(1, Math.round(row.duration)))}
                </span>
                {row === planned ? (
                  canMark ? (
                    <button className="plain" onClick={() => setMark(true)}>
                      {t('Mark worked', 'Отработано')}
                    </button>
                  ) : (
                    <span className="muted">{t('Planned', 'В плане')}</span>
                  )
                ) : (
                  <span className="worked">{t('Worked', 'Отработано')}</span>
                )}
              </div>
            ))}
          </div>
        )}
        {!schedule ? (
          <button
            type="button"
            className="plain add-session"
            disabled={!!planned}
            onClick={() => setSchedule(true)}
          >
            <Plus size={14} />
            {t('Schedule another session', 'Запланировать ещё сессию')}
          </button>
        ) : (
          <form
            id={formId}
            className="work-plan"
            onSubmit={(e) => {
              e.preventDefault()
              if (valid && !stale && !planned) save({ workHistory, ...next }, false)
            }}
          >
            <label>
              {t('Date', 'Дата')}
              <DateField
                required
                aria-label={t('Session date', 'Дата сессии')}
                value={date}
                onDateChange={setDate}
                min={today()}
              />
            </label>
            <label>
              {t('Start', 'Начало')}
              <input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
            </label>
            <label>
              {t('Minutes', 'Минуты')}
              <input
                type="number"
                min={1}
                max={1440}
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
              />
            </label>
          </form>
        )}
        <p className="hint">
          {stale
            ? t('This task changed. Return to the card.', 'Задача изменилась. Вернитесь в карточку.')
            : schedule && !valid
              ? t(
                  'Choose a valid time that does not overlap a worked session.',
                  'Выберите время без пересечений с отработанными сессиями.',
                )
              : planned && !canMark
                ? t(
                    'Finish the planned session before scheduling the next one.',
                    'Сначала завершите запланированную сессию.',
                  )
                : t('Ending a session keeps the task open.', 'После сессии задача останется открытой.')}
        </p>
      </div>
      <footer>
        <button className="plain" onClick={close}>
          {dirty ? t('Cancel', 'Отмена') : t('Close', 'Закрыть')}
        </button>
        {dirty ? (
          <button
            className="primary"
            disabled={stale || (schedule && (!valid || !!planned))}
            form={schedule ? formId : undefined}
            type={schedule ? 'submit' : 'button'}
            onClick={schedule ? undefined : () => save({ workHistory }, false)}
          >
            {t('Save', 'Сохранить')}
          </button>
        ) : (
          <button className="primary" disabled={stale} onClick={() => save({}, true)}>
            {t('Complete task', 'Завершить задачу')}
          </button>
        )}
      </footer>
    </Sheet>
  )
}
