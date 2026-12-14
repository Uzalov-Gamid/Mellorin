import { DateField } from './DateField'
import { TimeInput } from './TimeInput'
import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Moon, Plus, SlidersHorizontal, Utensils } from 'lucide-react'
import { type Day, clock, mins, sumDays, today } from './model'
import { Sheet, IconButton, useText } from './ui'
import { type Journal, journalSchema } from './deskData'
import { type Base, asDuration, ConfirmButtons, useDraft, useChanged } from './deskShared'
import { energyTarget, journalRow, sleepSummary, sleepWeek, writeJournal } from './deskPlan'

type Part = Base & { day: Day }
const foods = ['breakfast', 'lunch', 'dinner'] as const
type Meal = (typeof foods)[number]
function Sleep({ data, actions, day }: Part) {
  const { t, format, ru, time } = useText()
  const [date, setDate] = useState(day)
  const [error, setError] = useState('')
  const rows = useMemo(() => sleepWeek(data, date), [data.tasks, data.journal, date])
  const row = rows.find((v) => v.date === date)!
  const summary = sleepSummary(rows)
  const current = row.recorded.total ? row.recorded : row.planned
  const prefs = journalRow(data, 'preferences')
  const override = journalRow(data, date)
  const [form, setForm, stale] = useDraft((key: 'sleepGoal' | 'sleep') =>
    key === 'sleepGoal' ? prefs.sleepGoal : { date, sleep: override.sleep },
  )
  const editing = form === 'sleepGoal' ? prefs : override
  const value = form && editing[form]
  const duration = (n: number) => asDuration(n, ru)
  const close = () => {
    setForm(null)
    setError('')
  }
  function save(key: 'sleep' | 'sleepGoal', value: Journal['sleep']) {
    if (stale) return
    actions.commit(writeJournal(data, { ...editing, [key]: value }), t('Sleep saved', 'Сон сохранён'))
    close()
  }
  return (
    <section className="desk-box">
      <div className="desk-heading">
        <h2>
          <Moon />
          {t('Sleep', 'Сон')}
        </h2>
        <div className="desk-controls">
          <IconButton label={t('Sleep goal', 'Цель сна')} onClick={() => setForm('sleepGoal')}>
            <SlidersHorizontal />
          </IconButton>
          <IconButton
            label={t('Record sleep', 'Записать сон')}
            disabled={date > today()}
            onClick={() => setForm('sleep')}
          >
            <Plus />
          </IconButton>
        </div>
      </div>
      {prefs.sleepGoal && (
        <small>
          {t('Goal', 'Цель')} · {time(prefs.sleepGoal.bed)}–{time(prefs.sleepGoal.wake)}
        </small>
      )}
      <div className="desk-sleep-header">
        <IconButton
          label={t('Previous week of sleep', 'Предыдущая неделя сна')}
          disabled={date < '1900-01-08'}
          onClick={() => setDate(sumDays(date, -7))}
        >
          <ChevronLeft />
        </IconButton>
        <b>
          {format(rows[0].date, { day: 'numeric', month: 'short' })} –{' '}
          {format(rows[6].date, { day: 'numeric', month: 'short' })}
        </b>
        <IconButton
          label={t('Next week of sleep', 'Следующая неделя сна')}
          disabled={date > '2200-12-24'}
          onClick={() => setDate(sumDays(date, 7))}
        >
          <ChevronRight />
        </IconButton>
      </div>
      <div className="desk-sleep-week">
        {rows.map((v) => (
          <button
            key={v.date}
            aria-label={format(v.date, { dateStyle: 'long' })}
            aria-pressed={v.date === date}
            onClick={() => setDate(v.date)}
          >
            <small>{format(v.date, { weekday: 'short' })}</small>
            <b>{+v.date.slice(8)}</b>
            <i>
              <span style={{ width: Math.min(100, v.recorded.total / 4.8) + '%' }} />
            </i>
            <small>
              {v.recorded.total
                ? Math.floor(v.recorded.total / 60) +
                  ':' +
                  String(v.recorded.total % 60).padStart(2, '0')
                : v.planned.total
                  ? t('Plan', 'План')
                  : '—'}
            </small>
          </button>
        ))}
      </div>
      <b>
        {format(date, { day: 'numeric', month: 'long' })} ·{' '}
        {row.recorded.total
          ? t('Recorded', 'Факт')
          : row.planned.total
            ? t('Scheduled', 'План')
            : t('No entries', 'Нет записей')}
      </b>
      {!!current.total ? (
        <>
          <strong>{duration(current.total)}</strong>
          {current.bed !== undefined && current.wake !== undefined && (
            <small>
              {t('Bedtime', 'Отбой')} · {time(current.bed)} · {t('Wake-up', 'Подъём')} ·{' '}
              {time(current.wake)}
            </small>
          )}
          {(current.spans.length > 1 || current.bed === undefined) && (
            <small>{current.spans.map(([a, b]) => time(a) + '–' + time(b)).join(' · ')}</small>
          )}
        </>
      ) : (
        <p className="hint">
          {t(
            'Add a sleep entry for the wake-up day, or schedule a task named “Sleep”.',
            'Отметьте сон за день пробуждения или запланируйте задачу «Сон».',
          )}
        </p>
      )}
      {!!summary.count && (
        <small>
          {t('Week', 'За неделю')} · {duration(summary.total)} · {summary.count}/7
          <br />
          {t('Average', 'В среднем')} · {duration(summary.mean)}{' '}
          {summary.bed != null && summary.wake != null
            ? ' · ' + time(summary.bed) + '–' + time(summary.wake)
            : ''}
        </small>
      )}
      {form && (
        <Sheet
          small
          title={form === 'sleep' ? t('Record sleep', 'Записать сон') : t('Sleep goal', 'Цель сна')}
          close={close}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const inputs = new FormData(e.currentTarget)
              const bed = mins(String(inputs.get('bed'))),
                wake = mins(String(inputs.get('wake')))
              if (bed === wake) {
                setError(t('Choose different times.', 'Укажите разное время.'))
                return
              }
              save(form, { bed, wake })
            }}
          >
            <div className="dialog-content">
              {form === 'sleep' && (
                <small>
                  {t('Wake-up date', 'День пробуждения')} · {format(date, { dateStyle: 'long' })}
                </small>
              )}
              <label className="field-pair">
                <span>{t('Bedtime', 'Отбой')}</span>
                <TimeInput
                  data-focus
                  name="bed"
                  required
                  defaultValue={
                    value ? clock(value.bed) : current.bed !== undefined ? clock(current.bed) : ''
                  }
                />
              </label>
              <label className="field-pair">
                <span>{t('Wake-up time', 'Подъём')}</span>
                <TimeInput
                  name="wake"
                  required
                  defaultValue={
                    value ? clock(value.wake) : current.wake !== undefined ? clock(current.wake) : ''
                  }
                />
              </label>
              {value && (
                <button
                  type="button"
                  className="plain"
                  disabled={stale}
                  onClick={() => save(form, undefined)}
                >
                  {form === 'sleep'
                    ? t('Use schedule', 'Вернуть данные из расписания')
                    : t('Clear goal', 'Сбросить цель')}
                </button>
              )}
              {error && <p role="alert">{error}</p>}
            </div>
            <ConfirmButtons cancel={close} stale={stale} />
          </form>
        </Sheet>
      )}
    </section>
  )
}

function Energy({ data, day, actions, close }: Part & { close: () => void }) {
  const { t } = useText()
  const prefs = journalRow(data, 'preferences')
  const stale = useChanged({ energy: prefs.energy, calorieGoal: prefs.calorieGoal })
  const [profile, setProfile] = useState(!!prefs.energy)
  const [error, setError] = useState('')
  const v = prefs.energy
  return (
    <Sheet title={t('Daily calorie goal', 'Цель на день')} close={close} small>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (stale) return
          const fields = new FormData(e.currentTarget)
          const num = (key: string) => Number(fields.get(key))
          const energy = profile
            ? {
                birth: String(fields.get('birth')),
                effective: day,
                weight: num('weight'),
                height: num('height'),
                factor: num('factor'),
                extra: num('extra'),
              }
            : undefined
          const result = journalSchema.safeParse({
            ...prefs,
            calorieGoal: profile ? undefined : num('target'),
            energy,
          })
          if (!result.success || (energy && !energyTarget(energy, day))) {
            setError(
              t(
                'Check the values. The previous calendar’s estimate is for ages 19 and up.',
                'Проверьте значения. Расчёт из старой версии доступен с 19 лет.',
              ),
            )
            return
          }
          actions.commit(writeJournal(data, result.data), t('Goal saved', 'Цель сохранена'))
          close()
        }}
      >
        <div className="dialog-content">
          <label className="toggle">
            <input
              type="checkbox"
              checked={profile}
              onChange={(e) => {
                setProfile(e.target.checked)
                setError('')
              }}
            />
            {t('Use the previous calendar’s estimate', 'Расчёт из предыдущей версии')}
          </label>
          {profile ? (
            <>
              <div className="date-label">
                <label htmlFor="energy-birth">{t('Date of birth', 'Дата рождения')}</label>
                <DateField
                  id="energy-birth"
                  aria-label={t('Date of birth', 'Дата рождения')}
                  name="birth"
                  defaultValue={v?.birth}
                  max={day}
                  required
                />
              </div>
              <label>
                {t('Weight, kg', 'Вес, кг')}
                <input
                  type="number"
                  step="any"
                  name="weight"
                  min="0.1"
                  max="1000"
                  required
                  defaultValue={v?.weight}
                />
              </label>
              <label>
                {t('Height, cm', 'Рост, см')}
                <input
                  type="number"
                  step="any"
                  name="height"
                  min="0.1"
                  max="400"
                  required
                  defaultValue={v?.height}
                />
              </label>
              <label>
                {t('Activity factor', 'Коэффициент активности')}
                <input
                  type="number"
                  step="any"
                  name="factor"
                  min="0.01"
                  max="10"
                  required
                  defaultValue={v?.factor}
                />
              </label>
              <label>
                {t('Extra kcal', 'Дополнительно, ккал')}
                <input
                  type="number"
                  name="extra"
                  min="0"
                  max="100000"
                  required
                  defaultValue={v?.extra ?? 0}
                />
              </label>
              <p className="hint">
                {t(
                  'From the selected date, rounded to 50 kcal.',
                  'С выбранной даты, округление до 50 ккал.',
                )}{' '}
                (10 × kg + 6.25 × cm − 5 × {t('age', 'возраст')} + 5) × {t('factor', 'коэффициент')} +{' '}
                {t('extra', 'добавка')}
              </p>
            </>
          ) : (
            <label>
              {t('Daily goal, kcal', 'Цель на день, ккал')}
              <input
                name="target"
                data-focus
                type="number"
                min={0}
                step={1}
                max={1000000}
                defaultValue={prefs.calorieGoal || ''}
                placeholder={t('Optional', 'Необязательно')}
              />
            </label>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
        <ConfirmButtons cancel={close} stale={stale} />
      </form>
    </Sheet>
  )
}

function Meals({ data, actions, day }: Part) {
  const { t, format } = useText()
  const prefs = journalRow(data, 'preferences')
  const target = prefs.calorieGoal || energyTarget(prefs.energy, day)
  const active = journalRow(data, day)
  const meals = active.meals || {}
  const [form, setForm, stale] = useDraft((key: Meal | 'goal') =>
    key === 'goal' ? null : { day, value: meals[key] },
  )
  const label = {
    breakfast: t('Breakfast', 'Завтрак'),
    lunch: t('Lunch', 'Обед'),
    dinner: t('Dinner', 'Ужин'),
  }
  const logged = Object.values(meals)
  const known = logged.filter((n): n is number => typeof n === 'number')
  const total = known.reduce((n, k) => n + k, 0)
  const measure = (v: number) => v + ' ' + t('kcal', 'ккал')
  const close = () => setForm(null)
  function save(meal: Meal, value: number | null | undefined) {
    if (stale) return
    const changed = { ...meals }
    if (value === undefined) delete changed[meal]
    else changed[meal] = value
    actions.commit(
      writeJournal(data, { ...active, meals: changed }),
      t('Meal updated', 'Запись обновлена'),
    )
    close()
  }
  return (
    <section className="desk-box">
      <div className="desk-heading">
        <h2>
          <Utensils />
          {t('Nutrition', 'Питание')}
        </h2>
        <IconButton label={t('Daily calorie goal', 'Цель на день')} onClick={() => setForm('goal')}>
          <SlidersHorizontal />
        </IconButton>
      </div>
      <div className="desk-meals">
        {foods.map((name) => (
          <button
            className="side-btn"
            aria-label={label[name]}
            aria-pressed={name in meals}
            key={name}
            disabled={day > today()}
            onClick={() => setForm(name)}
          >
            <b>{label[name]}</b>
            <span>
              {name in meals
                ? meals[name] == null
                  ? t('Recorded', 'Записано')
                  : measure(meals[name])
                : '—'}
            </span>
          </button>
        ))}
      </div>
      <strong>
        {known.length ? measure(total) : t('No calories logged', 'Калории не записаны')}
        {target ? ' / ' + measure(target) : ''}
      </strong>
      {!!target && (
        <progress
          value={Math.min(total, target)}
          max={target}
          aria-label={t('Daily calories', 'Калории за день')}
        />
      )}
      {known.length < logged.length && (
        <small>
          {t('Meals without a calorie count', 'Без подсчёта калорий')} · {logged.length - known.length}
        </small>
      )}
      {form === 'goal' ? (
        <Energy data={data} day={day} actions={actions} close={close} />
      ) : (
        form && (
          <Sheet
            title={label[form] + ' · ' + format(day, { day: 'numeric', month: 'short' })}
            close={close}
            small
          >
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const value = new FormData(e.currentTarget).get('calories')
                save(form, value === '' ? null : Number(value))
              }}
            >
              <div className="dialog-content">
                <label>
                  {t('Calories', 'Калории')}
                  <input
                    data-focus
                    name="calories"
                    type="number"
                    step={1}
                    min={0}
                    max={1000000}
                    defaultValue={meals[form] ?? ''}
                    placeholder={t('Optional', 'Необязательно')}
                  />
                </label>
                {form in meals && (
                  <button
                    className="plain"
                    type="button"
                    disabled={stale}
                    onClick={() => save(form, undefined)}
                  >
                    {t('Uncheck', 'Снять отметку')}
                  </button>
                )}
              </div>
              <ConfirmButtons cancel={close} stale={stale} />
            </form>
          </Sheet>
        )
      )}
    </section>
  )
}

export function DailyLog(props: Part) {
  return (
    <>
      <Sleep {...props} />
      <Meals {...props} />
    </>
  )
}
