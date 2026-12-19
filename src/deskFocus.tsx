import { useEffect, useMemo, useState } from 'react'
import {
  ChevronDown,
  Check,
  Pause,
  Play,
  SlidersHorizontal,
  Square,
  Timer as TimerIcon,
  TimerReset,
  Upload,
} from 'lucide-react'
import { ymd } from './model'
import { listColor } from './colors'
import './deskFocus.css'
import { displayTitle } from './meeting'
import { IconButton, Sheet, useText } from './ui'
import {
  type Base,
  asDuration,
  useClock,
  SnapshotInput,
  ConfirmButtons,
  useDraft,
  DraftWarning,
} from './deskShared'
import type { Timer } from './deskData'
import {
  advanceTimer,
  deadline,
  initialTimer,
  liveTotals,
  measured,
  overview,
  readSessions,
  timerLabel,
} from './deskLogic'

function sessionTitle(task: Timer['task'], meetingUrl?: string) {
  return task && displayTitle({ kind: 'task', title: task.title, notes: '', meetingUrl })
}

function useCurrentTitle(tasks: Base['data']['tasks'], task: Timer['task']) {
  // Timers store a title snapshot. Keep that title even if the linked task
  // has changed, using its explicit room only to hide an embedded URL.
  return useMemo(() => {
    if (!task || !/https:\/\//i.test(task.title)) return task?.title
    return sessionTitle(task, tasks.find((item) => item.id === task.id)?.meetingUrl)
  }, [tasks, task])
}

function useSession({ data, actions }: Base, settle: boolean) {
  const timer = data.settings[0].timer ?? initialTimer()
  const a = timer.active
  const now = useClock(a && a.since !== null ? 1000 : 60_000)
  const due = a && deadline(a)
  const expired = due !== null && due <= now
  useEffect(() => {
    if (settle && a && expired) {
      const updated = advanceTimer(data, { type: 'settle', id: a.id }, Date.now())
      if (updated !== data) actions.update(updated)
    }
  }, [settle, expired, a, data, actions])
  return { timer, now }
}

export function TimerStatus({ data, actions, show }: Base & { show: () => void }) {
  const { t } = useText()
  const { timer, now } = useSession({ data, actions }, data.settings[0].area !== 'focus')
  const active = timer.active
  const title = useCurrentTitle(data.tasks, active?.task ?? null)
  if (!active) return null
  return (
    <button className="side-btn desk-status" onClick={show}>
      {active.since === null ? <Pause /> : <TimerIcon />}
      <span className="ellipsis">{title || t('Focus', 'Фокус')}</span>
      <time>{timerLabel({ ...timer, mode: active.mode }, now)}</time>
    </button>
  )
}

function TimerTask({
  data,
  close,
  choose,
  current,
  stale,
}: Pick<Base, 'data'> & {
  close: () => void
  choose: (task: Timer['task']) => void
  current: Timer['task']
  stale: boolean
}) {
  const { t } = useText()
  const [query, filter] = useState('')
  const [limit, setLimit] = useState(200)
  const lookup = new Map(data.lists.filter((l) => !l.archived).map((l) => [l.id, l.title]))
  const q = query.toLocaleLowerCase().trim()
  const rows = data.tasks
    .filter(
      (v) =>
        v.kind === 'task' &&
        !v.done &&
        !v.abandoned &&
        lookup.has(v.list) &&
        (v.title + ' ' + lookup.get(v.list)).toLocaleLowerCase().includes(q),
    )
    .sort((a, b) => a.title.localeCompare(b.title))
  return (
    <Sheet title={t('Choose a task', 'Выбор задачи')} close={close} small>
      <div className="dialog-content">
        <input
          data-focus
          type="search"
          aria-label={t('Find a task', 'Найти задачу')}
          placeholder={t('Find a task', 'Найти задачу')}
          value={query}
          onChange={(e) => {
            filter(e.target.value)
            setLimit(200)
          }}
        />
        {stale && <DraftWarning />}
        <div className="desk-task-options">
          <button tabIndex={0} className="side-btn" disabled={stale} onClick={() => choose(null)}>
            {t('Focus without a task', 'Без задачи')}
            {!current && <Check />}
          </button>
          {rows.slice(0, limit).map((task) => (
            <button
              key={task.id}
              tabIndex={0}
              className="side-btn"
              disabled={stale}
              onClick={() => choose({ id: task.id, list: task.list, title: task.title })}
            >
              <span>
                {displayTitle(task)}
                <small>{lookup.get(task.list)}</small>
              </span>
              {task.id === current?.id && <Check />}
            </button>
          ))}
          {rows.length > limit && (
            <button
              tabIndex={0}
              type="button"
              className="secondary"
              onClick={(event) => {
                const last = event.currentTarget.previousElementSibling
                if (event.detail === 0 && last instanceof HTMLElement) {
                  last.focus({ preventScroll: true })
                }
                setLimit((n) => n + 200)
              }}
            >
              {t('Show more tasks', 'Показать ещё задачи')} · {limit} / {rows.length}
            </button>
          )}
        </div>
        {!rows.length && (
          <p className="hint">{t('No matching open tasks.', 'Нет подходящих открытых задач.')}</p>
        )}
      </div>
    </Sheet>
  )
}

export function FocusDesk({ data, actions }: Base) {
  const { t, format, lang, ru, time } = useText()
  const { timer, now } = useSession({ data, actions }, true)
  const { active, mode, minutes } = timer
  const [form, setForm, stale] = useDraft((key: 'minutes' | 'task' | 'history') =>
    key === 'history' ? null : { active: active?.id, value: key === 'task' ? timer.task : minutes },
  )
  const day = ymd(new Date(now))
  const history = useMemo(
    () =>
      data.sessions
        .slice()
        .sort((a, b) => b.startedAt - a.startedAt || b.endedAt - a.endedAt || a.id.localeCompare(b.id)),
    [data.sessions],
  )
  const base = useMemo(() => overview(history, day), [history, day])
  const stats = liveTotals(base, active, now)
  const duration = (n: number) => asDuration(n / 60_000, ru)
  const localTime = (stamp: number) => {
    const date = new Date(stamp)
    return time(date.getHours() * 60 + date.getMinutes())
  }
  const [limit, setLimit] = useState(60)
  function apply(action: Parameters<typeof advanceTimer>[1]) {
    if (stale && (action.type === 'duration' || action.type === 'task')) return
    const next = advanceTimer(data, action, Date.now())
    if (next !== data) actions.update(next)
    setForm(null)
  }
  const match = !!active && active.mode === mode
  const current = active?.task || timer.task
  const list = current?.list && data.lists.find((item) => item.id === current.list)
  const clock = timerLabel(timer, now)
  const rooms = useMemo(
    () => new Map(data.tasks.filter((v) => v.meetingUrl).map((v) => [v.id, v.meetingUrl])),
    [data.tasks],
  )
  const taskTitle = (task: Timer['task']) => task && sessionTitle(task, rooms.get(task.id))
  const label = !active
    ? t('Start', 'Начать')
    : !match
      ? t('Return to timer', 'К таймеру')
      : active.since === null
        ? t('Resume', 'Продолжить')
        : t('Pause', 'Пауза')
  const status =
    active && active.since === null
      ? t('Paused', 'На паузе')
      : !match && active
        ? t('Another timer is running', 'Работает другой таймер')
        : ''
  const ratio = match && active.targetMs ? Math.min(measured(active, now) / active.targetMs, 1) : 0
  return (
    <div className="desk-focus">
      <section className="desk-clock">
        <div className="desk-clock-options">
          <div className="segmented" role="group" aria-label={t('Focus mode', 'Режим работы')}>
            {(['pomo', 'stopwatch'] as const).map((key) => (
              <button
                key={key}
                className={key === mode ? 'on' : ''}
                aria-pressed={key === mode}
                onClick={() => apply({ type: 'mode', mode: key })}
              >
                {key === 'pomo' ? t('Pomodoro', 'Помодоро') : t('Stopwatch', 'Секундомер')}
              </button>
            ))}
          </div>
          {mode === 'pomo' && (
            <IconButton
              disabled={!!active}
              label={t('Pomodoro duration', 'Длительность таймера')}
              onClick={() => setForm('minutes')}
            >
              <SlidersHorizontal />
            </IconButton>
          )}
        </div>
        <div className="focus-target">
          {list && (
            <span className="focus-list">
              <i style={{ backgroundColor: listColor(list) }} aria-hidden="true" />
              <span className="ellipsis">{list.title}</span>
            </span>
          )}
          <button
            className="desk-current-task"
            disabled={!!active}
            aria-label={t('Choose a task', 'Выбрать задачу')}
            onClick={() => setForm('task')}
          >
            <span className="ellipsis">
              {taskTitle(current) || t('Focus without a task', 'Без задачи')}
            </span>
            {!active && <ChevronDown />}
          </button>
        </div>
        <div className="desk-clock-face">
          <svg viewBox="0 0 200 200" aria-hidden="true">
            <circle cx="100" cy="100" r="96" fill="none" stroke="var(--border)" strokeWidth="1.25" />
            <circle
              cx="100"
              cy="100"
              r="96"
              fill="none"
              stroke="var(--desk-highlight)"
              strokeWidth="2"
              strokeLinecap={ratio ? 'round' : 'butt'}
              pathLength="1"
              strokeDasharray={String(ratio) + ' 1'}
              transform="rotate(-90 100 100)"
            />
          </svg>
          <time
            role="timer"
            data-long={clock.length > 6 || undefined}
            aria-label={t('Focus timer', 'Таймер фокуса')}
          >
            {clock}
          </time>
          <small role="status">{status}</small>
        </div>
        <div className="desk-clock-options">
          <button
            className="primary"
            onClick={() => {
              if (!active) apply({ type: 'start', mode })
              else if (!match) apply({ type: 'mode', mode: active.mode })
              else apply({ type: active.since === null ? 'resume' : 'pause', id: active.id })
            }}
          >
            {active && !match ? <TimerIcon /> : match && active.since !== null ? <Pause /> : <Play />}
            {label}
          </button>
          {match && (
            <button className="plain" onClick={() => apply({ type: 'finish', id: active.id })}>
              <Square />
              {t('Finish', 'Завершить')}
            </button>
          )}
        </div>
        {!active && (
          <p className="hint">
            {t(
              'Only sessions you start here are timed.',
              'Здесь учитываются только запущенные вами сеансы.',
            )}
          </p>
        )}
      </section>
      <section className="desk-history">
        <div className="desk-heading">
          <h2>{t('Overview', 'Обзор')}</h2>
          <IconButton
            label={t('Import focus history', 'Импорт истории фокуса')}
            onClick={() => setForm('history')}
          >
            <Upload />
          </IconButton>
        </div>
        <dl className="desk-stats">
          <div>
            <dt>{t('Focus today', 'Сегодня в фокусе')}</dt>
            <dd>{duration(stats.todayMs)}</dd>
          </div>
          <div>
            <dt>{t('Pomodoros today', 'Помодоро сегодня')}</dt>
            <dd>{stats.todayPomos}</dd>
          </div>
          <div>
            <dt>{t('Total focus time', 'Общее время')}</dt>
            <dd>{duration(stats.totalMs)}</dd>
          </div>
          <div>
            <dt>{t('Total Pomodoros', 'Всего помодоро')}</dt>
            <dd>{stats.totalPomos}</dd>
          </div>
        </dl>
        <h3>{t('Sessions', 'Сеансы')}</h3>
        {!history.length && (
          <p className="hint">{t('No sessions yet.', 'Пока нет завершённых сеансов.')}</p>
        )}
        {history.slice(0, limit).map((r, i) => {
          const date = ymd(new Date(r.startedAt))
          const type = r.mode === 'pomo' ? t('Pomodoro', 'Помодоро') : t('Stopwatch', 'Секундомер')
          return (
            <div key={r.id}>
              {(i === 0 || ymd(new Date(history[i - 1].startedAt)) !== date) && (
                <h4>{format(date, { day: 'numeric', month: 'long', year: 'numeric' })}</h4>
              )}
              <div className="desk-session">
                {r.mode === 'pomo' ? (
                  <TimerIcon size={17} aria-label={type} />
                ) : (
                  <TimerReset size={17} aria-label={type} />
                )}
                <div>
                  <b>{taskTitle(r.task) || type}</b>
                  <small>
                    {localTime(r.startedAt)}–{localTime(r.endedAt)}
                  </small>
                </div>
                <span>{duration(r.durationMs)}</span>
              </div>
            </div>
          )
        })}
        {history.length > limit && (
          <button className="plain" onClick={() => setLimit((n) => n + 60)}>
            {t('Show more', 'Показать ещё')}
          </button>
        )}
      </section>
      {form === 'minutes' && (
        <Sheet small title={t('Pomodoro duration', 'Длительность таймера')} close={() => setForm(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              apply({ type: 'duration', minutes: Number(new FormData(e.currentTarget).get('length')) })
            }}
          >
            <div className="dialog-content">
              <label>
                {t('Duration in minutes', 'Длительность в минутах')}
                <input
                  data-focus
                  name="length"
                  type="number"
                  min={1}
                  max={525600}
                  step={1}
                  defaultValue={minutes}
                  required
                />
              </label>
            </div>
            <ConfirmButtons cancel={() => setForm(null)} stale={stale} />
          </form>
        </Sheet>
      )}
      {form === 'task' && (
        <TimerTask
          data={data}
          current={timer.task}
          stale={stale}
          choose={(task) => apply({ type: 'task', task })}
          close={() => setForm(null)}
        />
      )}
      {form === 'history' && (
        <SnapshotInput
          title={t('Import focus history', 'Импорт истории фокуса')}
          hint={t(
            'Select a local JSON file with focus sessions. Existing entries are preserved.',
            'Выберите локальный файл JSON с сеансами. Текущие записи сохранятся.',
          )}
          existing={data.sessions}
          read={(value) => readSessions(value, data.sessions)}
          preview={(item) => (
            <>
              {taskTitle(item.task) || t('Focus', 'Фокус')} ·{' '}
              {new Date(item.startedAt).toLocaleDateString(lang)} · {duration(item.durationMs)}
            </>
          )}
          accept={(rows) => {
            const existing = new Set(data.sessions.map((v) => v.id))
            actions.commit(
              {
                ...data,
                sessions: [...data.sessions, ...rows.filter((v) => !existing.has(v.id))],
              },
              t('Sessions added', 'Сеансы добавлены'),
            )
          }}
          close={() => setForm(null)}
        />
      )}
    </div>
  )
}
