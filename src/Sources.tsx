import { useMemo, useRef, useState } from 'react'
import { ArrowRight, CalendarCheck2, Download, FileText, FolderOpen, Globe2 } from 'lucide-react'
import { type Snapshot, clock } from './model'
import { type ImportPreview, importSource, readSource, restore, feed, exportFile } from './imports'
import { native } from './storage'
import { Sheet, useText } from './ui'

type Shared = { data: Snapshot; close: () => void }
export default function Sources({
  data,
  close,
  save,
}: Shared & { save: (data: Snapshot, replace: boolean) => void }) {
  const { t } = useText()
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [recovery, setRecovery] = useState<Snapshot | null>(null)
  const [url, setUrl] = useState(''),
    [msg, setMsg] = useState(''),
    [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const plan = useMemo(() => (preview ? importSource(data, preview) : null), [data, preview])
  async function file(f: File) {
    setMsg('')
    setBusy(true)
    try {
      if (f.size > 60 * 1024 * 1024) throw Error('too big')
      const body = await f.text()
      if (f.name.endsWith('.json')) setRecovery(restore(body))
      else setPreview(readSource(body, f.name))
    } catch {
      setMsg(
        t(
          'Cannot read this file. Check the format and size.',
          'Не удалось открыть файл. Проверьте формат и размер.',
        ),
      )
    } finally {
      setBusy(false)
    }
  }
  async function getFeed() {
    setBusy(true)
    setMsg('')
    try {
      setPreview(await feed(url))
      setUrl('')
    } catch {
      setMsg(
        t(
          'Could not read the calendar. Use a direct HTTPS iCalendar link or select a file.',
          'Календарь недоступен. Укажите прямую HTTPS-ссылку на iCalendar или выберите файл.',
        ),
      )
    } finally {
      setBusy(false)
    }
  }
  async function share(kind: 'json' | 'ics') {
    setMsg('')
    setBusy(true)
    try {
      const ok = await exportFile(kind, data)
      if (ok) setMsg(t('Export ready.', 'Файл сохранён.'))
    } catch {
      setMsg(
        t('Export failed. Try another location.', 'Не удалось сохранить файл. Выберите другую папку.'),
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet title={t('Sources and backups', 'Источники и копии')} close={close}>
      <div className="dialog-content">
        {!preview && !recovery && (
          <>
            <p className="hint">
              {t(
                'Bring calendar events and checklists into one place. Imports are local copies. Your originals stay untouched.',
                'Объедините расписания и списки дел. Импорт создаёт локальные копии и сохраняет оригиналы без изменений.',
              )}
            </p>
            <input
              ref={picker}
              type="file"
              accept=".ics,.md,.txt,.json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void file(f)
                e.target.value = ''
              }}
            />
            <button className="source-card" disabled={busy} onClick={() => picker.current?.click()}>
              <FolderOpen />
              <span>
                <b>{t('Choose a file', 'Выбрать файл')}</b>
                <small>
                  {t(
                    'iCalendar (.ics), Markdown tasks or a Mellorin backup',
                    'iCalendar (.ics), задачи Markdown или резервная копия Mellorin',
                  )}
                </small>
              </span>
              <ArrowRight />
            </button>
            {native && (
              <details>
                <summary>{t('Import from a calendar link', 'Импорт по ссылке на календарь')}</summary>
                <p className="hint">
                  {t(
                    'Fetch once from a direct HTTPS or webcal link. Private links are not stored.',
                    'Разовая загрузка по прямой ссылке HTTPS или webcal. Адрес не сохраняется.',
                  )}
                </p>
                <input
                  value={url}
                  type="url"
                  placeholder="https://…"
                  aria-label={t('Feed URL', 'Ссылка на календарь')}
                  onChange={(e) => setUrl(e.target.value)}
                />
                <button className="secondary" disabled={busy || !url.trim()} onClick={getFeed}>
                  <Globe2 />
                  {t('Preview', 'Посмотреть')}
                </button>
              </details>
            )}
            {data.sources.length > 0 && (
              <div className="imported">
                <strong>{t('Imported sources', 'Добавленные источники')}</strong>
                {data.sources.map((s) => (
                  <div key={s.id}>
                    <FileText size={16} />
                    <span className="ellipsis">{s.title}</span>
                    <small>{new Date(s.updated).toLocaleDateString()}</small>
                  </div>
                ))}
              </div>
            )}
            <hr />
            <strong>{t('Export your calendar', 'Экспорт календаря')}</strong>
            <button className="secondary" disabled={busy} onClick={() => share('json')}>
              <Download />
              {t('Full backup (.json)', 'Полная копия (.json)')}
            </button>
            <button className="secondary" disabled={busy} onClick={() => share('ics')}>
              <CalendarCheck2 />
              {t('Events and tasks (.ics)', 'События и задачи (.ics)')}
            </button>
          </>
        )}
        {busy && <p role="status">{t('Working…', 'Подождите…')}</p>}
        {msg && <p role="status">{msg}</p>}
        {preview && plan && (
          <>
            <h3>{preview.name}</h3>
            <p>
              {t('To add', 'К добавлению')} {plan.added} · {t('Already imported', 'Уже добавлено')}{' '}
              {plan.existing} · {t('Skipped', 'Пропущено')} {preview.skipped}
            </p>
            <p className="hint">
              {t(
                'Only new entries will be added. Existing schedules will be preserved.',
                'Добавятся только новые записи. Текущее расписание не изменится.',
              )}
            </p>
            <div className="members">
              {preview.items.slice(0, 50).map((v) => (
                <div key={v.id} className="preview-row">
                  <b>{v.title}</b>
                  <small>
                    {v.date} {v.start != null && clock(v.start)}
                  </small>
                </div>
              ))}
            </div>
            {!preview.items.length && (
              <p className="warning">
                {t(
                  'No supported events or Markdown checkboxes found.',
                  'Не удалось найти события или задачи с флажками.',
                )}
              </p>
            )}
          </>
        )}
        {recovery && (
          <>
            <strong>{t('Restore backup', 'Восстановить копию')}</strong>
            <p>
              {recovery.tasks.length} {t('entries', 'записей')} · {recovery.lists.length}{' '}
              {t('calendars', 'календарей')} · {recovery.blocks.length} {t('blocks', 'блоков')}
            </p>
            <p className="warning">
              {t(
                'Restoring replaces this calendar. Export your current data first.',
                'Восстановление заменит текущий календарь. Сначала сохраните его копию.',
              )}
            </p>
            <button className="secondary" onClick={() => share('json')}>
              {t('Save current backup', 'Сохранить текущие данные')}
            </button>
          </>
        )}
      </div>
      <footer>
        <button
          className="plain"
          onClick={() => {
            if (preview || recovery) {
              setPreview(null)
              setRecovery(null)
              setMsg('')
            } else close()
          }}
        >
          {preview || recovery ? t('Back', 'Назад') : t('Close', 'Закрыть')}
        </button>
        {preview && plan && (
          <button className="primary" disabled={!plan.added} onClick={() => save(plan.data, false)}>
            {t('Import', 'Добавить')} {plan.added}
          </button>
        )}
        {recovery && (
          <button className="danger" onClick={() => save(recovery, true)}>
            {t('Replace and restore', 'Заменить и восстановить')}
          </button>
        )}
      </footer>
    </Sheet>
  )
}
