import { DateField } from './DateField'
import { useMemo, useRef, useState } from 'react'
import { Cake, CalendarHeart, Check, Pin, PinOff, Plus, Upload } from 'lucide-react'
import { id, pad, ymd, type Day } from './model'
import { Sheet, IconButton, useText } from './ui'
import { countdownSchema, type Countdown } from './deskData'
import { recordsOnDay, upcoming, readCountdowns } from './deskLogic'
import { type Base, ConfirmButtons, SnapshotInput, useClock, useChanged } from './deskShared'

function EventEditor({ data, actions, row, close }: Base & { row: Countdown; close: () => void }) {
  const { t } = useText()
  const current = data.countdowns.find((v) => v.id === row.id)
  const [editing] = useState(!!current)
  const stale = useChanged(current)
  const [title, setTitle] = useState(row.title)
  const [kind, change] = useState(row.kind)
  const [date, setDate] = useState(
    row.date.length === 10 ? row.date : new Date().getFullYear() + '-' + row.date,
  )
  const [year, setYear] = useState(
    editing && row.kind === 'birthday' && row.date.length === 10 ? row.date.slice(0, 4) : '',
  )
  const [month, setMonth] = useState(row.date.slice(-5, -3))
  const [day, setDay] = useState(row.date.slice(-2))
  const [age, setAge] = useState(row.showAge !== false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const birthday = kind === 'birthday'
  const heading = birthday
    ? editing
      ? t('Edit birthday', 'Изменить день рождения')
      : t('Add birthday', 'Добавить день рождения')
    : editing
      ? t('Edit countdown', 'Изменить отсчёт')
      : t('Add countdown', 'Добавить отсчёт')
  function save() {
    if (stale) return
    const next = countdownSchema.safeParse({
      ...row,
      modified: editing || undefined,
      title,
      kind,
      date: birthday
        ? (year ? String(Number(year)).padStart(4, '0') + '-' : '') + pad(+month) + '-' + pad(+day)
        : date,
      showAge: birthday && year ? age : undefined,
    })
    if (!next.success) {
      setError(t('Enter a title and a valid date.', 'Укажите название и существующую дату.'))
      return
    }
    const countdowns = editing
      ? data.countdowns.map((v) => (v.id === row.id ? next.data : v))
      : [...data.countdowns, next.data]
    actions.commit({ ...data, countdowns }, t('Event saved', 'Дата сохранена'))
    close()
  }
  return (
    <Sheet title={heading} close={close} small>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <div className="dialog-content">
          {!editing && (
            <div className="segmented">
              <button
                type="button"
                className={!birthday ? 'on' : ''}
                aria-pressed={!birthday}
                onClick={() => change('countdown')}
              >
                {t('Countdown', 'Отсчёт')}
              </button>
              <button
                type="button"
                className={birthday ? 'on' : ''}
                aria-pressed={birthday}
                onClick={() => change('birthday')}
              >
                {t('Birthday', 'День рождения')}
              </button>
            </div>
          )}
          <label>
            {t('Title', 'Название')}
            <input
              data-focus
              required
              maxLength={500}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={birthday ? t('Name', 'Имя') : t('Event name', 'Название события')}
            />
          </label>
          {birthday ? (
            <>
              <div className="desk-birth">
                <label>
                  {t('Day', 'День')}
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={31}
                    required
                    value={day}
                    onChange={(e) => setDay(e.target.value)}
                  />
                </label>
                <label>
                  {t('Month', 'Месяц')}
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={12}
                    required
                    value={month}
                    onChange={(e) => setMonth(e.target.value)}
                  />
                </label>
                <label>
                  {t('Year (optional)', 'Год (необязательно)')}
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={9999}
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                  />
                </label>
              </div>
              {!!year && (
                <label className="toggle">
                  <input type="checkbox" checked={age} onChange={(e) => setAge(e.target.checked)} />
                  {t('Show age', 'Показать возраст')}
                </label>
              )}
            </>
          ) : (
            <div className="date-label">
              <label htmlFor="countdown-day">{t('Date', 'Дата')}</label>
              <DateField
                id="countdown-day"
                aria-label={t('Date', 'Дата')}
                required
                value={date}
                onDateChange={setDate}
              />
            </div>
          )}
          {error && <p role="alert">{error}</p>}
          {editing &&
            (confirm ? (
              <div className="danger-box">
                <p>{t('Remove this event?', 'Убрать эту дату?')}</p>
                <button className="plain" type="button" onClick={() => setConfirm(false)}>
                  {t('Keep', 'Оставить')}
                </button>
                <button
                  className="danger"
                  disabled={stale}
                  type="button"
                  onClick={() => {
                    if (stale) return
                    actions.commit(
                      { ...data, countdowns: data.countdowns.filter((v) => v.id !== row.id) },
                      t('Event removed', 'Дата убрана'),
                    )
                    close()
                  }}
                >
                  {t('Remove', 'Убрать')}
                </button>
              </div>
            ) : (
              <button className="plain" type="button" disabled={stale} onClick={() => setConfirm(true)}>
                {t('Remove event', 'Убрать дату')}
              </button>
            ))}
        </div>
        <ConfirmButtons cancel={close} stale={stale} disabled={!title.trim()}>
          {editing ? t('Save', 'Сохранить') : t('Create', 'Создать')}
        </ConfirmButtons>
      </form>
    </Sheet>
  )
}

export function CountdownLine({
  data,
  actions,
  day,
  excludedIds,
}: Base & { day: Day; excludedIds?: ReadonlySet<string> }) {
  const { t } = useText()
  const [open, setOpen] = useState<Countdown | null>(null)
  const rows = recordsOnDay(data, day, excludedIds)
  if (!rows.length && !open) return null
  return (
    <div
      className="desk-all-events"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {rows.map((v) => {
        const label =
          (v.kind === 'birthday' ? t('Birthday', 'День рождения') : t('Countdown', 'Отсчёт')) +
          ' · ' +
          v.title
        return (
          <button
            key={v.id}
            className="desk-all-event"
            title={label}
            aria-label={label}
            onClick={() => setOpen(v)}
          >
            {v.kind === 'birthday' ? <Cake /> : <CalendarHeart />}
            <span className="ellipsis">{v.title}</span>
          </button>
        )
      })}
      {open && <EventEditor data={data} row={open} actions={actions} close={() => setOpen(null)} />}
    </div>
  )
}

const filters = ['all', 'countdown', 'birthday'] as const
export function CountdownDesk({ data, actions }: Base) {
  const { t, format, ru } = useText()
  const [category, setCategory] = useState<(typeof filters)[number]>('all')
  const [editor, setEditor] = useState<Countdown | null>(null)
  const [file, setFile] = useState(false)
  const stamp = useClock(60_000)
  const day = ymd(new Date(stamp))
  const rows = useMemo(
    () => upcoming(data.countdowns, day).filter((row) => category === 'all' || category === row.kind),
    [data.countdowns, category, day],
  )
  const originals = new Map(data.countdowns.map((v) => [v.id, v]))
  const tabs = useRef<HTMLDivElement>(null)
  const prefs = data.settings[0]
  return (
    <section className="desk-countdowns">
      <div className="desk-controls">
        <div className="segmented" role="tablist" aria-label={t('Event type', 'Тип даты')} ref={tabs}>
          {filters.map((v, i) => (
            <button
              role="tab"
              id={'desk-tab-' + v}
              key={v}
              aria-selected={v === category}
              tabIndex={v === category ? 0 : -1}
              className={v === category ? 'on' : ''}
              onClick={() => setCategory(v)}
              onKeyDown={(e) => {
                const index = (
                  { ArrowLeft: (i + 2) % 3, ArrowRight: (i + 1) % 3, Home: 0, End: 2 } as Record<
                    string,
                    number
                  >
                )[e.key]
                if (index === undefined) return
                e.preventDefault()
                e.stopPropagation()
                setCategory(filters[index])
                tabs.current?.querySelectorAll('button')[index].focus()
              }}
            >
              {[t('All', 'Все'), t('Countdowns', 'Отсчёты'), t('Birthdays', 'Дни рождения')][i]}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <IconButton label={t('Import dates', 'Импорт дат')} onClick={() => setFile(true)}>
          <Upload />
        </IconButton>
        <button
          className="primary"
          aria-label={t('Add countdown or birthday', 'Добавить отсчёт или день рождения')}
          onClick={() =>
            setEditor({
              id: id(),
              date: day,
              title: '',
              kind: category === 'birthday' ? 'birthday' : 'countdown',
            })
          }
        >
          <Plus />
          {t('Add date', 'Добавить дату')}
        </button>
      </div>
      <label className="toggle desk-grid-switch">
        <input
          type="checkbox"
          checked={!!prefs.showCountdowns}
          onChange={(e) =>
            actions.update({ ...data, settings: [{ ...prefs, showCountdowns: e.target.checked }] })
          }
        />
        {t('Show in the all-day row', 'Показывать в строке «Весь день»')}
      </label>
      <div role="tabpanel" aria-labelledby={'desk-tab-' + category} className="desk-event-list">
        {!rows.length && (
          <div className="desk-empty">
            <CalendarHeart size={30} />
            <h3>{t('No dates yet', 'Пока нет дат')}</h3>
            <p>
              {t(
                'Choose a birthday or an event to see how many days are left.',
                'Добавьте день рождения или событие, чтобы видеть, сколько дней осталось.',
              )}
            </p>
          </div>
        )}
        {rows.map((v) => {
          const item = originals.get(v.id)!
          const age = v.age !== null && v.showAge !== false && v.age > 0 ? ' · ' + v.age : ''
          const when =
            v.days === 0
              ? t('Today', 'Сегодня')
              : v.days > 0
                ? t('Days left', 'Осталось дней')
                : t('Days since', 'Прошло дней')
          const pin = v.pinned ? t('Unpin', 'Открепить') : t('Pin', 'Закрепить')
          const date = format(v.on, { day: 'numeric', month: 'long', year: 'numeric' })
          return (
            <article className="desk-date" data-pinned={!!v.pinned} key={v.id}>
              <div className="desk-date-header">
                {v.kind === 'birthday' ? <Cake size={17} /> : <CalendarHeart size={17} />}
                <span className="ellipsis">
                  {v.kind === 'birthday' ? t('Birthday', 'День рождения') : t('Countdown', 'Отсчёт')}
                </span>
                <span className="spacer" />
                <IconButton
                  aria-pressed={!!v.pinned}
                  label={pin + ' · ' + v.title}
                  onClick={() =>
                    actions.commit(
                      {
                        ...data,
                        countdowns: data.countdowns.map((o) =>
                          o.id === item.id ? { ...o, pinned: !v.pinned, modified: true } : o,
                        ),
                      },
                      v.pinned ? t('Unpinned', 'Дата откреплена') : t('Pinned', 'Дата закреплена'),
                    )
                  }
                >
                  {v.pinned ? <PinOff /> : <Pin />}
                </IconButton>
              </div>
              <button
                className="desk-date-main"
                title={t('Edit', 'Изменить') + ' · ' + v.title}
                onClick={() => setEditor(item)}
              >
                <b>
                  {v.title}
                  {age}
                </b>
                <span>
                  {v.days === 0 ? (
                    <Check />
                  ) : (
                    <strong>{Math.abs(v.days).toLocaleString(ru ? 'ru' : 'en')}</strong>
                  )}
                  {when}
                </span>
                <small>{date}</small>
              </button>
            </article>
          )
        })}
      </div>
      {editor && (
        <EventEditor row={editor} data={data} actions={actions} close={() => setEditor(null)} />
      )}
      {file && (
        <SnapshotInput
          title={t('Import dates', 'Импорт дат')}
          hint={t(
            'Choose a JSON file with dates. To include edits, select the old snapshot and countdown-local.json together. Existing dates are preserved.',
            'Выберите JSON с датами. Для переноса правок отметьте вместе старый снимок и countdown-local.json. Текущие даты сохранятся.',
          )}
          multiple
          existing={data.countdowns}
          read={(value, additional) => readCountdowns(value, data.countdowns, additional)}
          preview={(item) => (
            <>
              {item.title} · {item.date}
            </>
          )}
          accept={(rows) =>
            actions.commit(
              {
                ...data,
                countdowns: [
                  ...new Map(
                    [...data.countdowns, ...rows.filter((v) => !originals.get(v.id)?.modified)].map(
                      (v) => [v.id, v],
                    ),
                  ).values(),
                ],
              },
              t('Dates added', 'Даты добавлены'),
            )
          }
          close={() => setFile(false)}
        />
      )}
    </section>
  )
}
