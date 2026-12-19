import { AppSelect, choiceOpen } from './AppSelect'
import { TimeInput } from './TimeInput'
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { CalendarDays, Clock3, Info, RotateCcw, X } from 'lucide-react'
import { clock, mins, range, today, weekday, type Day, type List } from './model'
import { listColor } from './colors'
import { displayTitle, meetingFor, meetingName } from './meeting'
import { MeetingIcon } from './meetingIcon'
import { Sheet, IconButton, useText } from './ui'
import { asDuration, ConfirmButtons, type Base, useTimeRange } from './deskShared'
import { sameRecord } from './storage'
import {
  applyPlannerPreview,
  moveProposal,
  plannerPreview,
  resetProposal,
  skipProposal,
  workingHours,
  type PlannerDraft,
  type PlannerPreview,
  type Proposal,
  type Unplaced,
  type PlannerSlot,
} from './plannerPreview'
import './plannerPanel.css'

type Props = Base & {
  anchor: Day
  draft: PlannerDraft
  preview: PlannerPreview
  change: (draft: PlannerDraft) => void
  close: () => void
  openDay: () => void
  openSettings: () => void
}

function reasonText(reason: Unplaced['reason'], t: ReturnType<typeof useText>['t']) {
  switch (reason) {
    case 'past':
      return t('Time has passed', 'Время уже прошло')
    case 'weekend':
      return t('Weekends excluded', 'Выходные исключены')
    case 'date':
      return t('Outside the allowed dates', 'За пределами доступных дат')
    case 'length':
      return t('Longer than the workday', 'Дольше рабочего дня')
    case 'hours':
      return t('Outside working hours', 'Вне рабочих часов')
    case 'busy':
      return t('No available time slot', 'Нет подходящего окна')
  }
}

function Slider({
  label,
  value,
  text,
  min,
  max,
  step,
  change,
}: {
  label: string
  value: number
  text: string
  min: number
  max: number
  step: number
  change: (n: number) => void
}) {
  return (
    <label className="planner-setting">
      <span>{label}</span>
      <span className="planner-value" aria-hidden="true">
        {text}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        aria-valuetext={text}
        title={text}
        style={{ '--progress': ((value - min) / (max - min)) * 100 + '%' } as CSSProperties}
        onChange={(e) => change(e.currentTarget.valueAsNumber)}
      />
    </label>
  )
}

type Row = Proposal | PlannerSlot | Unplaced
function AdjustTime({ item, props, close }: { item: Row; props: Props; close: () => void }) {
  const { t, format, ru } = useText()
  const spanLabel = useTimeRange()
  const { data, draft, change, anchor, preview } = props
  const { key, occ, duration } = item
  const move = draft.moves.find((m) => m.key === key)
  const slot = 'start' in item ? item : undefined
  const dates = occ.date ? [occ.date] : range(anchor, draft.days)
  const allowed = dates.filter((d) => d >= today() && (draft.weekends || weekday(d) < 5))
  const initial = move?.date ?? slot?.date
  const [date, setDate] = useState(
    initial && allowed.includes(initial) ? initial : (allowed[0] ?? dates[0]),
  )
  const [time, setTime] = useState(clock(move?.start ?? slot?.start ?? workingHours(data).start))
  const current = preview.slots.find((v) => v.key === key) ?? preview.unplaced.find((v) => v.key === key)
  const stale = !current || current.duration !== duration || !sameRecord(current.occ, occ)
  const candidate = moveProposal(draft, key, date, mins(time))
  const trial = !stale && time && allowed.includes(date) ? plannerPreview(data, anchor, candidate) : null
  const valid = trial?.slots.some((s) => s.key === key)
  const displaced =
    valid && trial?.unplaced.filter((u) => preview.slots.some((s) => s.key === u.key)).length
  const conflict = trial?.unplaced.find((s) => s.key === key)
  return (
    <Sheet title={t('Adjust time', 'Изменить время')} close={close} small>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) {
            change(candidate)
            close()
          }
        }}
      >
        <div className="dialog-content">
          <h3>{displayTitle(occ)}</h3>
          <label>
            {t('Day', 'День')}
            <AppSelect
              aria-label={t('Day', 'День')}
              value={date}
              disabled={!!occ.date}
              onValueChange={setDate}
            >
              {dates.map((d) => (
                <option key={d} value={d} disabled={!allowed.includes(d)}>
                  {format(d, { weekday: 'long', day: 'numeric', month: 'long' })}
                </option>
              ))}
            </AppSelect>
          </label>
          <label>
            {t('Start time', 'Время начала')}
            <TimeInput data-focus required value={time} onTimeChange={setTime} />
          </label>
          {time && (
            <p className="planner-move-preview">
              {slot && (slot.start !== mins(time) || slot.date !== date) && (
                <span>
                  {format(slot.date, { day: 'numeric', month: 'short' })} ·{' '}
                  {spanLabel(slot.start, slot.end)} →
                </span>
              )}
              <span>
                {format(date, { day: 'numeric', month: 'short' })} ·{' '}
                {spanLabel(mins(time), mins(time) + duration)} · {asDuration(duration, ru)}
              </span>
            </p>
          )}
          {occ.date && (
            <p className="hint">{t('The task keeps its date.', 'Дата задачи сохранится.')}</p>
          )}
          {!stale && !allowed.length && (
            <p role="alert">
              {t('No available dates in the preview.', 'В предпросмотре нет доступных дат.')}
            </p>
          )}
          {conflict && <p role="alert">{reasonText(conflict.reason, t)}</p>}
          {!!displaced && (
            <p role="status">
              {t('Other tasks that will no longer fit', 'Других задач, для которых не останется места')}{' '}
              · {displaced}
            </p>
          )}
          {move && !stale && (
            <button
              tabIndex={0}
              className="plain"
              type="button"
              onClick={() => {
                change(resetProposal(draft, key))
                close()
              }}
            >
              <RotateCcw /> {t('Choose time automatically', 'Подобрать время автоматически')}
            </button>
          )}
        </div>
        <ConfirmButtons cancel={close} stale={stale} disabled={!valid}>
          {t('Apply to preview', 'Применить к плану')}
        </ConfirmButtons>
      </form>
    </Sheet>
  )
}

function TaskGroup({
  label,
  rows,
  skipped,
  lists,
  update,
  inspect,
  edit,
}: {
  label: string
  rows: Row[]
  skipped?: boolean
  lists: Map<string, List>
  update: (key: string) => void
  inspect: (row: Row) => void
  edit: (row: Row) => void
}) {
  const { t, when, ru } = useText()
  const spanLabel = useTimeRange()
  const id = useId()
  const [limit, setLimit] = useState(8)
  if (!rows.length) return null
  return (
    <section className="planner-tasks" aria-label={label}>
      <h3>
        {label} · {rows.length}
      </h3>
      <ul>
        {rows.slice(0, limit).map((row, i) => {
          const description = id + '-' + i
          const overdue = !!row.occ.date && row.occ.date < today()
          const canAdjust =
            !skipped && !overdue && (!('reason' in row) || row.manual || row.reason === 'busy')
          const { key, occ, duration } = row
          const meeting = meetingFor(occ, false, ru)
          const link = meeting?.links[0]
          const title = meeting?.title || displayTitle(occ)
          const list = lists.get(occ.list)!
          const date = 'date' in row ? row.date : occ.date
          return (
            <li key={key} className="planner-item">
              <button
                tabIndex={0}
                type="button"
                className="planner-task"
                onClick={() => inspect(row)}
                aria-label={t('Open task', 'Открыть задачу') + ' ' + title}
                aria-describedby={description}
              >
                {link ? (
                  <MeetingIcon provider={link.provider} />
                ) : (
                  <span
                    className="planner-bullet"
                    style={{ backgroundColor: occ.color || listColor(list) }}
                  />
                )}
                <span className="planner-content">
                  <span className="planner-name">{title}</span>
                  <span className="planner-tags" id={description}>
                    {link && <span>{meetingName(link, ru)}</span>}
                    {date && (
                      <span>
                        <CalendarDays />
                        {when(date)}
                      </span>
                    )}
                    <span>
                      <Clock3 />
                      {'start' in row ? spanLabel(row.start, row.end) : asDuration(duration, ru)}
                    </span>
                    <span>
                      <span className="ellipsis">{list.title}</span>
                    </span>
                  </span>
                  {'reason' in row && (
                    <span className="planner-reason">
                      {overdue
                        ? t('Overdue · open to change the date', 'Срок прошёл · изменить дату в задаче')
                        : reasonText(row.reason, t)}
                    </span>
                  )}
                </span>
              </button>
              {canAdjust && (
                <IconButton
                  tabIndex={0}
                  label={t('Adjust time', 'Изменить время') + ' ' + title}
                  onClick={(event) => {
                    event.currentTarget.focus({ preventScroll: true })
                    edit(row)
                  }}
                >
                  <Clock3 />
                </IconButton>
              )}
              <IconButton
                tabIndex={0}
                label={(skipped ? t('Restore', 'Вернуть') : t('Skip', 'Пропустить')) + ' ' + title}
                onClick={() => update(key)}
              >
                {skipped ? <RotateCcw /> : <X />}
              </IconButton>
            </li>
          )
        })}
      </ul>
      {rows.length > limit && (
        <button tabIndex={0} className="planner-next" onClick={() => setLimit(limit + 24)}>
          {t('Show more', 'Показать ещё')}
        </button>
      )}
    </section>
  )
}

export function PlannerPanel(props: Props) {
  const { data, actions, anchor, draft, preview, close, openDay, openSettings } = props
  const { t, ru } = useText()
  const spanLabel = useTimeRange()
  const root = useRef<HTMLElement>(null)
  const [adjust, setAdjust] = useState<Row>()
  const [warning, setWarning] = useState(false)
  const [info, setInfo] = useState(false)
  const { slots, skipped, unplaced } = preview
  const conflict = unplaced.find((o) => o.manual)
  const hours = workingHours(data)
  const duration = draft.defaultMinutes ?? data.settings[0].defaultDuration ?? 60
  const durations = [...new Set([15, 30, 45, 60, 90, 120, duration])].sort((a, b) => a - b)
  const lists = new Map(data.lists.filter((l) => !l.hidden && !l.archived).map((l) => [l.id, l]))
  const label = t('Planner', 'Планировщик')
  useLayoutEffect(() => {
    const trigger = document.activeElement
    root.current?.focus({ preventScroll: true })
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [])
  function keys(e: KeyboardEvent<HTMLElement>) {
    if (e.defaultPrevented || e.nativeEvent.isComposing || document.querySelector('dialog[open]')) return
    if (e.key === 'Escape' && !choiceOpen()) {
      e.preventDefault()
      if (!e.repeat) close()
    }
    if (e.key !== 'Tab' || !matchMedia('(max-width: 979px)').matches) return
    const buttons = e.currentTarget.querySelectorAll<HTMLElement>('button:enabled,input:enabled')
    const first = buttons[0],
      last = buttons[buttons.length - 1]
    if (e.shiftKey ? e.target === first || e.target === root.current : e.target === last) {
      e.preventDefault()
      ;(e.shiftKey ? last : first).focus()
    }
  }
  function change(patch: Partial<PlannerDraft>) {
    setWarning(false)
    props.change({ ...draft, ...patch })
  }
  function apply() {
    const next = applyPlannerPreview(data, anchor, draft, preview)
    if (!next) {
      setWarning(true)
      props.change({ ...draft })
      return
    }
    actions.commit(next, t('Tasks scheduled', 'Задачи запланированы') + ' · ' + slots.length)
    close()
  }
  function update(key: string) {
    change(skipped.some((s) => s.key === key) ? resetProposal(draft, key) : skipProposal(draft, key))
    root.current?.focus({ preventScroll: true })
  }
  const group = { lists, update, inspect: (row: Row) => actions.open(row.occ), edit: setAdjust }
  return (
    <aside ref={root} className="planner-panel" aria-label={label} tabIndex={-1} onKeyDown={keys}>
      <div className="planner-top">
        <h2>{label}</h2>
        <button tabIndex={0} className="planner-day" onClick={openDay}>
          {t('Day planner', 'План дня')}
        </button>
        <IconButton tabIndex={0} label={t('Close planner', 'Закрыть планировщик')} onClick={close}>
          <X />
        </IconButton>
      </div>
      <div className="planner-scroll">
        <div className="planner-card">
          <h3>{t('Scheduling preview', 'Предпросмотр плана')}</h3>
          <p>
            {t(
              'Adjust times or skip tasks before adding them to your calendar.',
              'Измените время или пропустите задачи до добавления в календарь.',
            )}
          </p>
          <button
            tabIndex={0}
            className="primary planner-apply"
            disabled={!slots.length || !!conflict}
            onClick={apply}
          >
            {t('Schedule all', 'Запланировать всё')}
          </button>
          {warning && (
            <p role="alert">
              {t(
                'The schedule changed. Check the updated preview.',
                'Расписание изменилось. Проверьте обновлённый план.',
              )}
            </p>
          )}
          {conflict && (
            <p role="alert">
              {t('Adjust or skip', 'Измените время или пропустите')} «{displayTitle(conflict.occ)}».{' '}
              {reasonText(conflict.reason, t)}.
            </p>
          )}
          <div className="planner-options">
            <Slider
              label={t('Plan ahead', 'На сколько дней')}
              value={draft.days}
              min={1}
              max={4}
              step={1}
              text={draft.days + t(draft.days === 1 ? ' day' : ' days', ' дн.')}
              change={(days) => change({ days })}
            />
            <Slider
              label={t('Breaks', 'Паузы')}
              value={draft.breakMinutes}
              min={0}
              max={30}
              step={5}
              text={asDuration(draft.breakMinutes, ru)}
              change={(breakMinutes) => change({ breakMinutes })}
            />
            <div className="planner-setting">
              <span>{t('Default duration', 'Длительность')}</span>
              <IconButton
                tabIndex={0}
                label={t('About default duration', 'О длительности')}
                aria-expanded={info}
                onClick={() => setInfo(!info)}
              >
                <Info />
              </IconButton>
              <AppSelect
                aria-label={t('Default duration', 'Длительность по умолчанию')}
                value={duration}
                onValueChange={(next) => change({ defaultMinutes: +next })}
              >
                {durations.map((v) => (
                  <option key={v} value={v}>
                    {asDuration(v, ru)}
                  </option>
                ))}
              </AppSelect>
            </div>
            {info && (
              <p>
                {t(
                  'Used for tasks without an estimate. Dated tasks keep their day. Only the displayed repeats will change.',
                  'Для задач без оценки времени. Даты сохраняются. У повторяющихся задач изменятся только показанные повторы.',
                )}
              </p>
            )}
            <label className="planner-setting">
              <span>{t('Include weekends', 'По выходным')}</span>
              <input
                type="checkbox"
                role="switch"
                checked={draft.weekends}
                onChange={(e) => change({ weekends: e.currentTarget.checked })}
              />
            </label>
            <div className="planner-setting">
              <button tabIndex={0} type="button" onClick={openSettings}>
                {t('Open settings…', 'Открыть настройки…')}
              </button>
              <span className="planner-value">{spanLabel(hours.start, hours.end, true)}</span>
            </div>
          </div>
        </div>
        <div className="planner-summary">
          <span role="status">
            {t('Proposed', 'В плане')} · {slots.length} /{' '}
            {slots.length + unplaced.length + skipped.length}
          </span>
          <AppSelect
            aria-label={t('Task list', 'Список задач')}
            value={draft.list || ''}
            onValueChange={(next) => change({ list: next || undefined })}
          >
            <option value="">{t('All lists', 'Все списки')}</option>
            {!!draft.list && !lists.has(draft.list) && (
              <option value={draft.list} disabled>
                {t('Hidden list', 'Скрытый список')}
              </option>
            )}
            {Array.from(lists.values(), (l) => (
              <option key={l.id} value={l.id} data-color={listColor(l)}>
                {l.title}
              </option>
            ))}
          </AppSelect>
        </div>
        {!slots.length && !skipped.length && !unplaced.length && (
          <p className="planner-hint">
            {t(
              'No tasks to schedule. Add an undated task or one without a time for these days.',
              'Нет задач для плана. Добавьте задачу без даты или без времени на один из этих дней.',
            )}
          </p>
        )}
        <TaskGroup {...group} label={t('Not scheduled', 'Без времени')} rows={unplaced} />
        <TaskGroup {...group} label={t('Preview', 'Предпросмотр')} rows={slots} />
        <TaskGroup {...group} label={t('Skipped', 'Пропущено')} rows={skipped} skipped />
      </div>
      {adjust && (
        <AdjustTime item={adjust} props={{ ...props, change }} close={() => setAdjust(undefined)} />
      )}
    </aside>
  )
}
