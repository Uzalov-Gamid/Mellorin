import { DateField } from './DateField'
import { SuggestInput, AppSelect } from './AppSelect'
import { listColor } from './colors'
import { TimeInput } from './TimeInput'
import { useMemo, useReducer, useRef, useState, useLayoutEffect } from 'react'
import {
  CalendarClock,
  CalendarDays,
  ChartNoAxesCombined,
  ChevronLeft,
  ChevronRight,
  Plus,
  Upload,
} from 'lucide-react'
import {
  type Day,
  type Occurrence,
  type Scope,
  type Task,
  UnsupportedShift,
  firstOpen,
  isSingle,
  asDate,
  distance,
  monday,
  clock,
  mins,
  range,
  sumDays,
  today,
  validDay,
  weekday,
} from './model'
import { displayTitle } from './meeting'
import { IconButton, Sheet, useText } from './ui'
import { ScopeEditor } from './Editors'
import { sameRecord } from './storage'
import {
  type Base,
  asDuration,
  ConfirmButtons,
  useClock,
  SnapshotInput,
  useDraft,
  useTimeRange,
} from './deskShared'
import { readJournal, mergeJournal } from './deskHistory'
import { MarkerPanel } from './deskMarkers'
import { markerTitle } from './deskLogic'
import {
  activityRecords,
  planFrom,
  estimate,
  durationKey,
  book,
  dayPlan,
  fitTask,
  freeWindows,
  journalRow,
  writeJournal,
} from './deskPlan'
import { DailyLog } from './deskJournal'
import { useDateNavigation } from './dateNavigation'

type Booking = {
  item: Occurrence
  original: Task
  target: NonNullable<ReturnType<typeof fitTask>>
  parent?: string
  estimate?: number
}

function BookingPreview({
  timed,
  title,
  target,
}: {
  timed: ReturnType<typeof dayPlan>['timed']
  title: string
  target: Booking['target']
}) {
  const { t } = useText()
  const spanLabel = useTimeRange()
  // Compare the actual ends: an earlier start can outlast several overlapping entries.
  let previous: (typeof timed)[number] | undefined
  let next: (typeof timed)[number] | undefined
  const inside: typeof timed = []
  for (const item of timed) {
    if (item.start === item.end && item.start >= target.start && item.start < target.end) {
      inside.push(item)
      continue
    }
    if (item.end <= target.start && (!previous || previous.end < item.end)) previous = item
    if (item.start >= target.end && (!next || next.start > item.start)) next = item
  }
  const neighbor = (item: (typeof timed)[number]) => (
    <li key={item.occ.key}>
      <span>{spanLabel(item.start, item.end)}</span>
      <span className="ellipsis">{displayTitle(item.occ)}</span>
    </li>
  )
  return (
    <ol className="desk-preview" aria-label={t('Schedule preview', 'Предпросмотр плана')}>
      {previous && neighbor(previous)}
      <li className="desk-proposal">
        <b>{spanLabel(target.start, target.end)}</b>
        <strong>{title}</strong>
      </li>
      {inside.map(neighbor)}
      {next && neighbor(next)}
    </ol>
  )
}

function TaskPlan({
  data,
  actions,
  day,
  plan,
  slot,
  earliest,
  changeStart,
  refreshPlan,
}: Base & {
  day: Day
  plan: ReturnType<typeof dayPlan>
  slot?: number
  earliest: number
  changeStart: (v: number) => void
  refreshPlan: () => void
}) {
  const { t, ru, time, prefs } = useText()
  const spanLabel = useTimeRange()
  const { gaps, candidates } = plan
  const [picked, setPicked] = useState<{ at: number; parent?: string }>(() => {
    // The grid includes the current minute. The planner starts at the next
    // minute, so keep the clicked interval by its end as its start advances.
    if (slot === undefined) return { at: -1 }
    const at = Math.max(slot, planFrom(day, earliest))
    const gap = gaps.find((g) => !g.parent && g.start <= at && g.end > at)
    return { at: gap ? gap.end - 1 : at }
  })
  const [choice, choose] = useState('')
  const [pending, confirmBooking] = useState<Booking | null>(null)
  const [remind, setRemind] = useState(true)
  const [error, setError] = useState('')
  const pref = journalRow(data, 'preferences')
  const labels = new Map(data.lists.map((l) => [l.id, l.title]))
  const current =
    gaps.find((g) => g.parent === picked.parent && g.start <= picked.at && g.end > picked.at) ||
    gaps.find((g) => candidates.some((o) => fitTask(o, g, estimate(pref, o)))) ||
    gaps.find((g) => g.end - g.start >= 15) ||
    gaps[0]
  const fit = (o: Occurrence) => (current ? fitTask(o, current, estimate(pref, o)) : null)
  const selection = candidates.find((o) => o.key === choice)
  const selectionTitle = selection ? displayTitle(selection) : ''
  const [editing, setEditing, stale] = useDraft<'duration'>(
    () => selection && { key: durationKey(selection), value: estimate(pref, selection) },
  )
  const target = selection && fit(selection)
  const available = candidates.filter((o) => !!fit(o))
  const taskNames = useMemo(() => {
    const parents = new Set(gaps.map((gap) => gap.parent))
    return new Map(
      data.tasks.filter((item) => parents.has(item.id)).map((item) => [item.id, displayTitle(item)]),
    )
  }, [data.tasks, gaps])
  function schedule(item: Occurrence) {
    const original = data.tasks.find((t) => t.id === item.id)
    if (!target || !current || !original) return
    const request = { item, original, target, parent: current.parent, estimate: estimate(pref, item) }
    if (item.recurring && !isSingle(data, item)) confirmBooking(request)
    else saveBooking(request, 'one')
  }
  function saveBooking(request: Booking, scope: Scope) {
    // The chosen occurrence and interval must stay fixed while the user picks a
    // scope, even when the clock advances or another window changes the plan.
    const { item, original, target, parent } = request
    confirmBooking(null)
    if (
      !sameRecord(
        original,
        data.tasks.find((t) => t.id === item.id),
      ) ||
      estimate(pref, item) !== request.estimate
    ) {
      setError(t('The task changed. Choose it again.', 'Задача изменилась. Выберите её заново.'))
      choose('')
      return
    }
    const remindAtStart = !item.recurring && !item.reminder && remind
    try {
      const next = book(data, day, item.key, target, parent, planFrom(day, earliest), {
        scope,
        remindAtStart,
      })
      if (!next) {
        // Refresh the proposed interval immediately after resume from sleep,
        // before the next minute tick reaches the day view.
        refreshPlan()
        setError(
          t('The slot has changed. Choose another time.', 'Это окно изменилось. Выберите время заново.'),
        )
        choose('')
        return
      }
      // In compact windows Arrange sits over the grid and would cover the new card.
      const ui = next.settings[0]
      const overlay = ui.drawer && window.matchMedia('(max-width: 1150px)').matches
      actions.commit(
        overlay ? { ...next, settings: [{ ...ui, drawer: false }] } : next,
        t('Task scheduled', 'Время назначено'),
      )
      if (remindAtStart) actions.notifyPermission?.()
      choose('')
      setError('')
    } catch (e) {
      if (!(e instanceof UnsupportedShift)) throw e
      setError(
        t(
          'This rule cannot include that date. Move this occurrence only.',
          'Правило не включает эту дату. Перенесите только этот повтор.',
        ),
      )
    }
  }
  return (
    <section className="desk-box desk-planning">
      <div className="desk-heading">
        <h2>
          <CalendarClock />
          {t('Free time', 'Свободное время')}
        </h2>
        <IconButton
          label={t('New task without a date', 'Новая задача без даты')}
          onClick={() => actions.compose({ date: null, start: null })}
        >
          <Plus />
        </IconButton>
      </div>
      <div className="desk-time-strip" aria-hidden="true">
        {data.settings[0].showMarkers !== false &&
          data.markers
            .filter((m) => m.date === day)
            .map((m) => (
              <span
                key={m.id}
                title={markerTitle(m, ru) + ' ' + time(m.minute)}
                style={{ left: m.minute / 14.4 + '%' }}
              />
            ))}
        {gaps
          .filter((g) => !g.parent)
          .map((g) => (
            <i
              key={g.start}
              style={{ left: g.start / 14.4 + '%', width: (g.end - g.start) / 14.4 + '%' }}
            />
          ))}
        {current && (
          <b
            style={{
              left: (target || current).start / 14.4 + '%',
              width: ((target || current).end - (target || current).start) / 14.4 + '%',
            }}
          />
        )}
      </div>
      <div className="desk-hours" aria-hidden="true">
        {[0, 6, 12, 18, 24].map((hour) => (
          <span key={hour}>
            {prefs.hourFormat === '12' ? time(hour * 60, true) : String(hour).padStart(2, '0')}
          </span>
        ))}
      </div>
      {day >= today() && (
        <div className="desk-controls">
          <label className="desk-controls desk-plan-start">
            {t('From', 'С')}{' '}
            <TimeInput
              aria-label={t('Look for time from', 'Искать время с')}
              value={clock(earliest)}
              onTimeChange={(v) => {
                if (v) {
                  changeStart(mins(v))
                  choose('')
                  setError('')
                  setPicked({ at: -1 })
                }
              }}
            />
          </label>
          {current && (
            <>
              <AppSelect
                aria-label={t('Free time', 'Свободное время')}
                value={gaps.indexOf(current)}
                onValueChange={(next) => {
                  const gap = gaps[+next]
                  setPicked({ at: gap.end - 1, parent: gap.parent })
                  choose('')
                  setError('')
                }}
              >
                {gaps.map((gap, i) => (
                  <option value={i} key={i}>
                    {spanLabel(gap.start, gap.end)}
                    {gap.parent ? ' · ' + taskNames.get(gap.parent) : ''}
                  </option>
                ))}
              </AppSelect>
              <small>
                {asDuration(current.end - current.start, ru)} {t('available', 'свободно')}
              </small>
            </>
          )}
        </div>
      )}
      {current ? (
        <>
          {!!(current.before || current.after) && (
            <small>
              {t('Long sessions leave room for a break.', 'Между длинными занятиями оставим перерыв.')}
            </small>
          )}
          {!!available.length && (
            <small>
              {t('Fits this slot', 'Подходит по времени')} · {available.length}
            </small>
          )}
          {!!available.length ? (
            <div
              className="desk-candidates"
              role="group"
              aria-label={t('Tasks for this slot', 'Подходящие задачи')}
            >
              {available.map((o) => (
                <button
                  key={o.key}
                  tabIndex={0}
                  aria-pressed={choice === o.key}
                  onClick={() => {
                    choose(choice === o.key ? '' : o.key)
                    setError('')
                  }}
                >
                  <span className="ellipsis">{displayTitle(o)}</span>
                  <small>
                    {labels.get(o.list)} · {asDuration(fit(o)!.duration, ru)}
                  </small>
                </button>
              ))}
            </div>
          ) : (
            <p className="hint">
              {t(
                'No tasks fit this window. Add a task without a date, or choose another time.',
                'Подходящих дел нет. Добавьте задачу без даты или выберите другое окно.',
              )}
            </p>
          )}
          {selection && (
            <div className="desk-booking">
              {target ? (
                <>
                  <BookingPreview timed={plan.timed} title={selectionTitle} target={target} />
                  <small>
                    {t('Time left', 'Останется')} · {asDuration(current.end - target.end, ru)}
                  </small>
                  {selection.recurring ? (
                    !isSingle(data, selection) && (
                      <small>
                        {t(
                          'You can choose which repeats to change.',
                          'Дальше можно выбрать, какие повторы изменить.',
                        )}
                      </small>
                    )
                  ) : !selection.reminder ? (
                    <label className="toggle desk-reminder">
                      <input
                        type="checkbox"
                        checked={remind}
                        onChange={(e) => setRemind(e.target.checked)}
                      />
                      {t(
                        'Remind at the start while Mellorin is open',
                        'Напомнить в начале, пока Mellorin открыт',
                      )}
                    </label>
                  ) : null}
                </>
              ) : (
                <>
                  <strong>{selectionTitle}</strong>
                  <p>{t('Choose a longer window.', 'Выберите окно подлиннее.')}</p>
                </>
              )}
              <div className="desk-controls">
                {target && (
                  <button tabIndex={0} className="primary" onClick={() => schedule(selection)}>
                    {t('Schedule here', 'Запланировать')}
                  </button>
                )}
                <button tabIndex={0} className="plain" onClick={() => setEditing('duration')}>
                  {t('Duration', 'Длительность')}
                </button>
                <button tabIndex={0} className="plain" onClick={() => actions.open(selection)}>
                  {t('Task details', 'Открыть задачу')}
                </button>
                <button tabIndex={0} className="plain" onClick={() => choose('')}>
                  {t('Deselect', 'Снять выбор')}
                </button>
              </div>
              {editing && (
                <Sheet small title={t('Duration', 'Длительность')} close={() => setEditing(null)}>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (stale) return
                      const value = Number(new FormData(e.currentTarget).get('duration'))
                      const updated = {
                        ...pref,
                        durations: { ...pref.durations, [durationKey(selection)]: value },
                      }
                      actions.commit(
                        writeJournal(data, updated),
                        t('Duration saved', 'Длительность сохранена'),
                      )
                      setEditing(null)
                    }}
                  >
                    <div className="dialog-content">
                      <strong>{selectionTitle}</strong>
                      <label>
                        {t('Duration in minutes', 'Длительность в минутах')}
                        <SuggestInput
                          data-focus
                          name="duration"
                          type="number"
                          step={1}
                          min={1}
                          max={1440}
                          required
                          items={[15, 30, 60, 90, 120]}
                          defaultValue={estimate(pref, selection) || target?.duration || 30}
                        />
                      </label>
                      <small>
                        {t(
                          'Remember for tasks with this title in the same list.',
                          'Для всех задач с таким названием в этом списке.',
                        )}
                      </small>
                    </div>
                    <ConfirmButtons cancel={() => setEditing(null)} stale={stale} />
                  </form>
                </Sheet>
              )}
            </div>
          )}
        </>
      ) : (
        <p className="hint">
          {day < today()
            ? t(
                'Choose today or a future date to schedule a task.',
                'Для планирования выберите сегодняшний или будущий день.',
              )
            : t('No free windows left.', 'Свободных окон больше нет.')}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {pending && (
        <ScopeEditor
          first={firstOpen(pending.original, pending.item.original)}
          close={() => confirmBooking(null)}
          edit={{
            occ: {
              ...pending.item,
              date: day,
              start: pending.target.start,
              duration: pending.target.duration,
            },
            patch: { date: day, start: pending.target.start, duration: pending.target.duration },
          }}
          apply={(scope) => saveBooking(pending, scope)}
        />
      )}
    </section>
  )
}

function Activity({ data, actions, day }: Base & { day: Day }) {
  const { t, format, lang } = useText()
  const [filter, setFilter] = useState('')
  const list = filter.startsWith('list:') ? filter.slice(5) : ''
  const area = filter.startsWith('area:') ? filter.slice(5) : ''
  const [selected, select] = useState<Day>()
  const latest = day < today() ? day : today()
  const start = new Date(Date.UTC(+latest.slice(0, 4), +latest.slice(5, 7) - 12, 1))
    .toISOString()
    .slice(0, 10)
  const first = monday(start)
  const dates = useMemo(() => range(first, distance(first, latest) + 1), [first, latest])
  // Moving focus should not reformat a year of tooltips with every arrow key.
  const labels = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(lang, { dateStyle: 'long' })
    return dates.map((d) => formatter.format(asDate(d)))
  }, [dates, lang])
  const { records, areas } = useMemo(
    () => activityRecords(data, start, latest, list, area),
    [data.tasks, data.journal, start, latest, list, area],
  )
  const activeDays = useMemo(() => Array.from(records.keys()).sort(), [records])
  const {
    group,
    button: dateButton,
    setCursor,
  } = useDateNavigation({
    days: activeDays,
    selected,
    initial: selected && records.has(selected) ? selected : activeDays.at(-1),
    choose: (d) => select(d === selected ? undefined : d),
  })
  const scroller = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = scroller.current
    if (el) el.scrollLeft = el.scrollWidth
  }, [latest])
  const entries = selected && records.get(selected)
  return (
    <section className="desk-box desk-activity">
      <div className="desk-heading">
        <h2>
          <ChartNoAxesCombined />
          {t('Activity map', 'Карта активности')}
        </h2>
        <AppSelect
          aria-label={t('Activity list', 'Список для карты')}
          value={filter}
          onValueChange={(next) => {
            setFilter(next)
            select(undefined)
            setCursor(undefined)
          }}
        >
          <option value="">{t('All lists', 'Все списки')}</option>
          {data.lists.map((l) => (
            <option key={l.id} value={'list:' + l.id} data-color={listColor(l)}>
              {l.title}
            </option>
          ))}
          {!!areas.length && (
            <optgroup label={t('Imported groups', 'Импортированные группы')}>
              {areas.map((v) => (
                <option key={v} value={'area:' + v}>
                  {v}
                </option>
              ))}
            </optgroup>
          )}
        </AppSelect>
      </div>
      <small>
        {t('Active days', 'Активных дней')} · {records.size} · {format(start, { dateStyle: 'medium' })} –{' '}
        {format(latest, { dateStyle: 'medium' })}
      </small>
      <div className="desk-map-scroll" ref={scroller} tabIndex={-1}>
        <div
          className="desk-map"
          ref={group}
          role="group"
          aria-label={t('Active days', 'Активные дни')}
          aria-description={t(
            'Up and down move between active days. Left and right move between weeks. Press Enter or Space to show or hide entries.',
            'Вверх и вниз — по активным дням, влево и вправо — по неделям. Чтобы показать или скрыть записи, нажмите Enter или пробел.',
          )}
        >
          {[0, 2, 4, 6].map((i) => (
            <small key={i} style={{ gridColumn: 1, gridRow: i + 2 }}>
              {format(sumDays(first, i), { weekday: 'short' })}
            </small>
          ))}
          {dates.map((d, i) => {
            const count = records.get(d)?.length || 0
            const style = { gridColumn: Math.floor(i / 7) + 2, gridRow: weekday(d) + 2 }
            const label = labels[i] + ' · ' + count
            return count ? (
              <button
                key={d}
                {...dateButton(d, count)}
                title={label}
                className="desk-map-cell"
                style={style}
                data-level={Math.min(count, 4)}
              />
            ) : (
              <span
                key={d}
                className="desk-map-cell"
                title={label}
                style={style}
                data-level={d < start ? 'outside' : 0}
              />
            )
          })}
          {dates.map((d, i) =>
            d.endsWith('-01') && d >= start ? (
              <small
                className="desk-month"
                key={'month' + d}
                style={{ gridColumn: Math.floor(i / 7) + 2, gridRow: 1 }}
              >
                {format(d, { month: 'short' })}
              </small>
            ) : null,
          )}
        </div>
      </div>
      <div className="desk-legend">
        <small>0</small>
        {[0, 1, 2, 3, 4].map((v) => (
          <i key={v} className="desk-map-cell" data-level={v} />
        ))}
        <small>4+</small>
      </div>
      {entries && selected && (
        <>
          <b>{format(selected, { dateStyle: 'long' })}</b>
          <div>
            {entries.map(({ occ, title, area }, i) =>
              occ ? (
                <button
                  key={occ.key}
                  tabIndex={0}
                  className="side-btn"
                  onClick={() => actions.open(occ)}
                >
                  <span className="ellipsis">{displayTitle({ ...occ, title })}</span>
                </button>
              ) : (
                <p key={i} className="desk-old-entry">
                  {area} · {displayTitle({ kind: 'task', title, notes: '' })}
                </p>
              ),
            )}
          </div>
        </>
      )}
    </section>
  )
}

export function DayPlanner({ data, actions, anchor, slot }: Base & { anchor: Day; slot?: number }) {
  const { t, format } = useText()
  const [chosen, setChosen] = useState(anchor)
  const [file, setFile] = useState(false)
  const [start, setStart] = useState<number>()
  const earliest = start ?? (chosen === anchor && slot != null ? Math.min(slot, 480) : 480)
  useClock(60_000)
  const [, refreshPlan] = useReducer((n) => n + 1, 0)
  const day = validDay(chosen) ? chosen : today()
  const from = planFrom(day, earliest)
  const plan = useMemo(
    () => dayPlan(data, day, from),
    [day, from, data.tasks, data.lists, data.blocks, data.settings[0].showDone],
  )
  const free = freeWindows(plan.timed, plan.zones)
  const common = { data, actions, day }
  return (
    <section className="desk-day">
      <div className="desk-controls desk-date-nav">
        <IconButton
          label={t('Previous day', 'Предыдущий день')}
          disabled={day === '1900-01-01'}
          onClick={() => setChosen(sumDays(day, -1))}
        >
          <ChevronLeft />
        </IconButton>
        <DateField
          aria-label={t('Planner date', 'Дата плана')}
          value={day}
          min="1900-01-01"
          max="2200-12-31"
          required
          onDateChange={setChosen}
        />
        <IconButton
          label={t('Next day', 'Следующий день')}
          disabled={day === '2200-12-31'}
          onClick={() => setChosen(sumDays(day, 1))}
        >
          <ChevronRight />
        </IconButton>
        <button className="secondary" onClick={() => setChosen(today())}>
          {t('Today', 'Сегодня')}
        </button>
        <IconButton label={t('Import day history', 'Импорт истории дней')} onClick={() => setFile(true)}>
          <Upload />
        </IconButton>
        <span className="spacer" />
        <button className="plain" onClick={() => actions.selectDate(day)}>
          <CalendarDays />
          {t('View day', 'К этому дню')} · {format(day, { weekday: 'long' })}
        </button>
      </div>
      <div className="desk-day-grid">
        <TaskPlan
          {...common}
          key={'schedule' + day}
          plan={plan}
          earliest={earliest}
          changeStart={setStart}
          refreshPlan={refreshPlan}
          slot={day === anchor ? slot : undefined}
        />
        <MarkerPanel {...common} key={'marks' + day} free={free} go={setChosen} />
        <DailyLog {...common} key={'journal' + day} />
        <Activity {...common} />
      </div>
      {file && (
        <SnapshotInput
          title={t('Import day history', 'Импорт истории дней')}
          hint={t(
            'Choose calendar-journal.json or a local calendar snapshot. Meals, durations, recorded sleep and activity are added without replacing current entries.',
            'Выберите calendar-journal.json или локальный снимок календаря. Добавятся питание, длительности, записи сна и активности. Текущие записи сохранятся.',
          )}
          existing={data.journal}
          read={(value) => readJournal(value, data.journal)}
          preview={(v) => (
            <>
              {v.id === 'preferences'
                ? t('Durations', 'Длительности') + ' · ' + Object.keys(v.durations || {}).length
                : format(v.id, { dateStyle: 'medium' })}
              {v.meals ? ' · ' + t('Meals', 'Питание') : ''}
              {v.sleepSpans?.length ? ' · ' + t('Sleep', 'Сон') : ''}
              {v.activity?.length ? ' · ' + t('Activity', 'Активность') + ' × ' + v.activity.length : ''}
            </>
          )}
          accept={(rows) => {
            actions.commit(mergeJournal(data, rows), t('Day history added', 'История дней добавлена'))
            const date = rows
              .map((v) => v.id)
              .filter(validDay)
              .sort()
              .at(-1)
            if (date) setChosen(date)
          }}
          close={() => setFile(false)}
        />
      )}
    </section>
  )
}
