import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { sameRecord } from './storage'
import { FileUp } from 'lucide-react'
import type { Snapshot } from './model'
import type { TaskActions } from './taskActions'
import { Sheet, useText } from './ui'
import { spanLabel } from './deskPlan'

export type Base = { data: Snapshot; actions: TaskActions }
export function useClock(period: number | null) {
  const [stamp, setStamp] = useState(Date.now)
  useEffect(() => {
    const update = () => setStamp(Date.now())
    update()
    if (period === null) return
    let token: number
    function step() {
      update()
      token = window.setTimeout(step, period! - (Date.now() % period!))
    }
    token = window.setTimeout(step, period - (Date.now() % period))
    document.addEventListener('visibilitychange', update)
    window.addEventListener('focus', update)
    return () => {
      clearTimeout(token)
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('focus', update)
    }
  }, [period])
  return stamp
}

// Preserve the end-of-day boundary ("24:00") in 24-hour mode. In 12-hour
// mode show both meridiems so a range crossing noon stays unambiguous.
export function useTimeRange() {
  const { prefs, time } = useText()
  return (start: number, end: number, brief = false) => {
    if (prefs.hourFormat !== '12') return spanLabel(start, end)
    return time(start, brief) + (start === end ? '' : '–' + time(end, brief))
  }
}

export function asDuration(minutes: number, ru: boolean) {
  if (minutes > 0 && minutes < 1) return ru ? '< 1 мин' : '< 1 min'
  const h = Math.floor(minutes / 60),
    m = Math.floor(minutes) % 60
  return [h ? h + (ru ? ' ч' : ' h') : '', m || !h ? m + (ru ? ' мин' : ' min') : '']
    .filter(Boolean)
    .join(' ')
}

// A revision in a sibling window can arrive while a sheet is open. Keep the
// original field, so a change elsewhere on the same day does not lock the form.
export function useDraft<K extends string>(read: (key: K) => unknown) {
  const [draft, setDraft] = useState<{ key: K; original: unknown } | null>(null)
  const open = (key: K | null) => setDraft(key === null ? null : { key, original: read(key) })
  const stale = draft !== null && !sameRecord(draft.original, read(draft.key))
  return [draft?.key ?? null, open, stale] as const
}

export function useChanged(value: unknown) {
  const [original] = useState(() => value)
  return !sameRecord(original, value)
}

export function DraftWarning() {
  const { t } = useText()
  return (
    <p className="warning" role="alert">
      {t(
        'This entry changed in another window. Reopen it before saving.',
        'В другом окне запись изменилась. Откройте её заново перед сохранением.',
      )}
    </p>
  )
}

export function ConfirmButtons({
  cancel,
  disabled,
  stale,
  children,
}: {
  cancel: () => void
  disabled?: boolean
  stale?: boolean
  children?: ReactNode
}) {
  const { t } = useText()
  return (
    <>
      {stale && (
        <div style={{ paddingInline: 20 }}>
          <DraftWarning />
        </div>
      )}
      <footer>
        <button className="plain" type="button" onClick={cancel}>
          {t('Cancel', 'Отмена')}
        </button>
        <button className="primary" type="submit" disabled={disabled || stale}>
          {children || t('Save', 'Сохранить')}
        </button>
      </footer>
    </>
  )
}

export function SnapshotInput<T extends { id: string }>({
  title,
  hint,
  existing,
  read,
  preview,
  accept,
  multiple,
  close,
}: {
  title: string
  hint: string
  existing?: T[]
  read: (v: string, additional: string[]) => T[]
  multiple?: boolean
  preview: (v: T) => ReactNode
  accept: (rows: T[]) => void
  close: () => void
}) {
  const { t } = useText()
  const [value, setValue] = useState('')
  const [rows, setRows] = useState<T[] | null>(null)
  const [error, setError] = useState('')
  const version = useRef(0)
  const [baseline, setBaseline] = useState<T[]>()
  const stale = useMemo(() => {
    if (!rows || !existing || !baseline || existing === baseline) return false
    const before = new Map(baseline.map((v) => [v.id, v]))
    const current = new Map(existing.map((v) => [v.id, v]))
    return rows.some((v) => !sameRecord(before.get(v.id), current.get(v.id)))
  }, [baseline, existing, rows])
  async function load(input: FileList | null) {
    const files = Array.from(input ?? [])
    const token = ++version.current
    setRows(null)
    setBaseline(existing)
    setError('')
    setValue(files.map((f) => f.name).join(', '))
    if (!files.length) return
    const invalid = t('Choose a valid JSON file up to 8 MB.', 'Выберите подходящий файл JSON до 8 МБ.')
    if (files.reduce((sum, f) => sum + f.size, 0) > 8 * 1024 * 1024 || files.length > 10) {
      setError(invalid)
      return
    }
    try {
      const [content, ...additional] = await Promise.all(files.map((f) => f.text()))
      if (version.current !== token) return
      const result = read(content, additional)
      if (result.length > 50_000) throw Error('limit')
      setRows(result)
    } catch {
      if (version.current === token) setError(invalid)
    }
  }
  return (
    <Sheet title={title} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!stale && rows?.length) {
            accept(rows)
            close()
          }
        }}
      >
        <div className="dialog-content">
          <p className="hint">{hint}</p>
          <label className="desk-file">
            <FileUp size={18} />
            {value || t('Choose a JSON file', 'Выбрать файл JSON')}
            <input
              data-focus
              type="file"
              accept=".json,application/json"
              aria-label={t('JSON file', 'Файл JSON')}
              multiple={multiple}
              onChange={(e) => void load(e.target.files)}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          {rows && rows.length === 0 && (
            <p role="status">{t('Nothing new to add.', 'Новых записей нет.')}</p>
          )}
          {!!rows?.length && (
            <>
              <strong>
                {t('Entries', 'Записи')} · {rows.length}
              </strong>
              {rows.slice(0, 20).map((row) => (
                <div key={row.id} className="desk-import-row">
                  {preview(row)}
                </div>
              ))}
              {rows.length > 20 && <p>{t('First 20 entries shown.', 'Показаны первые 20 записей.')}</p>}
            </>
          )}
        </div>
        <ConfirmButtons cancel={close} stale={stale} disabled={!rows?.length}>
          {t('Import', 'Импортировать')}
        </ConfirmButtons>
      </form>
    </Sheet>
  )
}
