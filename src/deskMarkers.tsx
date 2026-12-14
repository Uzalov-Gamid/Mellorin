import { useState } from 'react'
import { MapPin, Pencil, Plus, Upload } from 'lucide-react'
import { clock, id, mins, type Day } from './model'
import { IconButton, Sheet, useText } from './ui'
import { type Marker } from './deskData'
import { type Gap, firstWindow, markerTitle, mergeMarkers, prayerNames, readPrayers } from './deskLogic'
import {
  type Base,
  asDuration,
  ConfirmButtons,
  SnapshotInput,
  useChanged,
  useTimeRange,
} from './deskShared'

function MarkerEditor({
  row,
  data,
  actions,
  close,
  free,
}: Base & { row: Marker; close: () => void; free?: Gap[] }) {
  const { t, ru, format, time: displayTime } = useText()
  const spanLabel = useTimeRange()
  const [title, setTitle] = useState(row.title)
  const [time, setTime] = useState(clock(row.minute))
  const [remove, setRemove] = useState(false)
  const current = data.markers.find((m) => m.id === row.id)
  const [editing] = useState(!!current)
  const stale = useChanged(current)
  const original = markerTitle(row, ru)
  const available = time && free ? firstWindow(free, mins(time)) : undefined
  return (
    <Sheet
      title={
        editing
          ? original + ' · ' + displayTime(row.minute)
          : t('New time marker', 'Новая метка времени')
      }
      close={close}
      small
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (stale || !time || !title.trim()) return
          const next = { ...row, title: title.trim(), minute: mins(time) }
          actions.commit(
            { ...data, markers: mergeMarkers(data, [next]) },
            t('Time marker saved', 'Метка сохранена'),
          )
          close()
        }}
      >
        <div className="dialog-content">
          <p className="hint">
            {format(row.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
          {free && time && (
            <div className="desk-next-gap">
              <small>{t('First free window', 'Первое свободное окно')}</small>
              <strong>
                {available
                  ? spanLabel(...available) + ' · ' + asDuration(available[1] - available[0], ru)
                  : t('No free time before midnight', 'До полуночи нет свободного времени')}
              </strong>
            </div>
          )}
          {row.kind === 'marker' && (
            <label>
              {t('Title', 'Название')}
              <input
                required
                data-focus
                maxLength={500}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
          )}
          <label>
            {t('Time', 'Время')}
            <input type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
          {editing &&
            (remove ? (
              <div className="danger-box">
                <p>{t('Remove this marker?', 'Убрать метку?')}</p>
                <button type="button" className="plain" onClick={() => setRemove(false)}>
                  {t('Keep', 'Оставить')}
                </button>
                <button
                  type="button"
                  className="danger"
                  disabled={stale}
                  onClick={() => {
                    if (stale) return
                    actions.commit(
                      { ...data, markers: data.markers.filter((m) => m.id !== row.id) },
                      t('Time marker removed', 'Метка убрана'),
                    )
                    close()
                  }}
                >
                  {t('Remove', 'Убрать')}
                </button>
              </div>
            ) : (
              <button className="plain" type="button" disabled={stale} onClick={() => setRemove(true)}>
                {t('Remove marker', 'Убрать метку')}
              </button>
            ))}
        </div>
        <ConfirmButtons cancel={close} stale={stale} disabled={!time || !title.trim()} />
      </form>
    </Sheet>
  )
}

export function DayMarkers({ data, actions, day, free }: Base & { day: Day; free: Gap[] }) {
  const { ru, time } = useText()
  const [open, setOpen] = useState<Marker | null>(null)
  if (!open && (data.settings[0].showMarkers === false || !data.markers.length)) return null
  const rows = data.markers
    .filter((m) => m.date === day)
    .sort((a, b) => a.minute - b.minute || a.id.localeCompare(b.id))
  if (!rows.length && !open) return null
  // Neighboring dots alternate lanes at dense zoom to preserve hit targets.
  const ends: number[] = []
  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {rows.map((m) => {
        const minute = m.minute
        const x = (minute * data.settings[0].zoom) / 60
        let col = ends.findIndex((v) => v <= x)
        if (col < 0) col = ends.length
        ends[col] = x + 16
        const label = markerTitle(m, ru) + ' ' + time(minute)
        return (
          <button
            key={m.id}
            title={label}
            aria-label={label}
            aria-expanded={m.id === open?.id}
            className="desk-marker-dot"
            data-kind={m.kind}
            style={{
              top: (minute / 1440) * 100 + '%',
              right: 'min(' + col * 15 + 'px, calc(100% - 14px))',
            }}
            onClick={() => setOpen(m)}
          >
            <span>{label}</span>
          </button>
        )
      })}
      {open && (
        <MarkerEditor data={data} row={open} free={free} actions={actions} close={() => setOpen(null)} />
      )}
    </div>
  )
}

function PrayerEditor({ data, day, actions, close }: Base & { day: Day; close: () => void }) {
  const { t, format, ru } = useText()
  const rows = data.markers
    .filter((m) => m.date === day && m.kind === 'prayer')
    .sort((a, b) => a.id.localeCompare(b.id))
  const stale = useChanged(rows)
  const [times, setTimes] = useState(() =>
    prayerNames.map(([en, r]) => {
      const row = rows.find((v) => v.title === r || v.title === en)
      return row ? clock(row.minute) : ''
    }),
  )
  const [error, setError] = useState('')
  return (
    <Sheet title={t('Prayer times', 'Время намазов')} close={close} small>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (stale) return
          const values = Object.fromEntries(prayerNames.map(([, r], i) => [r, times[i]]))
          let marks: Marker[]
          try {
            marks = readPrayers(JSON.stringify({ date: day, times: values }))
          } catch {
            setError(
              t('Check the date and all five times.', 'Проверьте дату и время всех пяти намазов.'),
            )
            return
          }
          actions.commit(
            { ...data, markers: mergeMarkers(data, marks) },
            t('Prayer times saved', 'Время намазов сохранено'),
          )
          close()
        }}
      >
        <div className="dialog-content">
          <p className="hint">
            {format(day, { day: 'numeric', month: 'long', year: 'numeric' })} ·{' '}
            {t('Enter local times for this date only.', 'Укажите местное время только для этого дня.')}
          </p>
          {prayerNames.map(([en, r], i) => (
            <label className="field-pair" key={en}>
              <span>{ru ? r : en}</span>
              <input
                data-focus={i === 0 ? 'yes' : undefined}
                type="time"
                required
                value={times[i]}
                onChange={(e) => {
                  const next = [...times]
                  next[i] = e.target.value
                  setTimes(next)
                }}
              />
            </label>
          ))}
          {error && <p role="alert">{error}</p>}
        </div>
        <ConfirmButtons cancel={close} stale={stale} />
      </form>
    </Sheet>
  )
}

export function MarkerPanel({
  data,
  actions,
  day,
  free,
  go,
}: Base & { day: Day; free: Gap[]; go: (date: Day) => void }) {
  const { t, ru, time } = useText()
  const [form, setForm] = useState<Marker | 'prayer' | 'file' | null>(null)
  const prefs = data.settings[0]
  const rows = data.markers.filter((m) => m.date === day).sort((a, b) => a.minute - b.minute)
  return (
    <section className="desk-box desk-markers">
      <div className="desk-heading">
        <h2>
          <MapPin />
          {t('Time markers', 'Метки времени')}
        </h2>
        <IconButton
          label={t('Add time marker', 'Добавить метку времени')}
          onClick={() => setForm({ id: id(), date: day, title: '', kind: 'marker', minute: 720 })}
        >
          <Plus />
        </IconButton>
      </div>
      {!!rows.length && (
        <div className="desk-mark-list">
          {rows.map((row) => (
            <button key={row.id} className="side-btn" onClick={() => setForm(row)}>
              <b>{time(row.minute)}</b>
              <span className="ellipsis">{markerTitle(row, ru)}</span>
              <Pencil />
            </button>
          ))}
        </div>
      )}
      {!rows.length && (
        <p className="hint">
          {t(
            'A marker is a point in time. Open the dot in the calendar to see the next free window.',
            'Метка указывает время. Нажмите на точку в календаре, чтобы увидеть ближайшее свободное окно.',
          )}
        </p>
      )}
      <div className="desk-controls">
        <button className="secondary" onClick={() => setForm('prayer')}>
          {t('Prayer times', 'Время намазов')}
        </button>
        <button className="plain" onClick={() => setForm('file')}>
          <Upload />
          {t('Import times', 'Импорт времени')}
        </button>
      </div>
      {!!data.markers.length && (
        <label className="toggle">
          <input
            type="checkbox"
            checked={prefs.showMarkers !== false}
            onChange={(e) =>
              actions.update({ ...data, settings: [{ ...prefs, showMarkers: e.target.checked }] })
            }
          />
          {t('Show time markers in the calendar', 'Показывать метки в календаре')}
        </label>
      )}
      {form === 'prayer' && (
        <PrayerEditor actions={actions} data={data} day={day} close={() => setForm(null)} />
      )}
      {form === 'file' && (
        <SnapshotInput
          title={t('Import prayer times', 'Импорт времени намазов')}
          hint={t(
            'Choose a local JSON file with date and times. This replaces only the five prayer times on the date shown.',
            'Выберите локальный файл JSON с полями date и times. Обновятся только пять намазов на указанную в файле дату.',
          )}
          existing={data.markers}
          read={readPrayers}
          preview={(v) => (
            <>
              {v.date} · {markerTitle(v, ru)} · {time(v.minute)}
            </>
          )}
          accept={(rows) => {
            actions.commit(
              { ...data, markers: mergeMarkers(data, rows) },
              t('Prayer times saved', 'Время намазов сохранено'),
            )
            go(rows[0].date)
          }}
          close={() => setForm(null)}
        />
      )}
      {form && typeof form === 'object' && (
        <MarkerEditor data={data} actions={actions} row={form} close={() => setForm(null)} free={free} />
      )}
    </section>
  )
}
