import { TIME_BLOCKS_ENABLED } from './features'
import { useMemo, useRef, useState } from 'react'
import { ArrowRight, CalendarCheck2, Download, FileText, FolderOpen, Globe2 } from 'lucide-react'
import { type Snapshot } from './model'
import { type ImportPreview, importSource, readSource, restore, feed, exportFile } from './imports'
import { native } from './storage'
import { previewLegacy, type LegacyPreview } from './toolsLegacy'
import { priorityLabels } from './lists'
import { displayTitle, meetingFor } from './meeting'
import { templateCaption } from './editorTemplates'
import { Sheet, useText } from './ui'
import './tools.css'

type Shared = { data: Snapshot; close: () => void }
export default function Sources({
  data,
  close,
  save,
}: Shared & { save: (data: Snapshot, replace: boolean) => void }) {
  const { t, time } = useText()
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [recovery, setRecovery] = useState<Snapshot | null>(null)
  const [legacy, setLegacy] = useState<LegacyPreview | null>(null)
  const [sourceText, setText] = useState('')
  const baseline = useRef(data)
  const changed = !!(legacy || recovery) && baseline.current !== data
  function inspect(text: string) {
    // A damaged backup must not accidentally be treated as an additive import.
    const raw = JSON.parse(text)
    if (raw && 'version' in Object(raw) && 'data' in Object(raw)) setRecovery(restore(text))
    else {
      const view = previewLegacy(data, text, { includeBlocks: TIME_BLOCKS_ENABLED })
      if (!view) throw Error('format')
      setLegacy(view)
    }
    setText(text)
    baseline.current = data
  }
  const [url, setUrl] = useState(''),
    [msg, setMsg] = useState(''),
    [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const plan = useMemo(() => (preview ? importSource(data, preview) : null), [data, preview])
  async function file(files: File[]) {
    setMsg('')
    setBusy(true)
    try {
      if (files.length > 1) {
        if (
          files.some((f) => !/\.json$/i.test(f.name)) ||
          files.reduce((total, f) => total + f.size, 0) > 60 * 1024 * 1024
        )
          throw Error('Choose only templates')
        const templates = []
        for (const f of files) {
          const sample = JSON.parse((await f.text()).replace(/^\uFEFF/, ''))
          if (sample?.schema !== 1 || !sample?.content) throw Error('Choose only templates')
          templates.push(sample)
        }
        inspect(JSON.stringify(templates))
        return
      }
      const [f] = files
      if (f.size > (/\.json$/i.test(f.name) ? 256 : 12) * 1024 * 1024) throw Error('too big')
      const body = await f.text()
      if (/\.json$/i.test(f.name)) inspect(body.replace(/^\uFEFF/, ''))
      else setPreview(readSource(body, f.name))
    } catch {
      setMsg(
        files.length > 1
          ? t(
              'Choose only Obsidian template files together. Open other files one at a time.',
              'Вместе можно выбрать только файлы шаблонов Obsidian. Остальные файлы открывайте по одному.',
            )
          : t(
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
        {!preview && !legacy && !recovery && (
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
              multiple
              accept=".ics,.md,.txt,.json"
              hidden
              onChange={(e) => {
                const files = Array.from(e.target.files || [])
                if (files.length) void file(files)
                e.target.value = ''
              }}
            />
            <button className="source-card" disabled={busy} onClick={() => picker.current?.click()}>
              <FolderOpen />
              <span>
                <b>{t('Choose a file', 'Выбрать файл')}</b>
                <small>
                  {t(
                    'iCalendar, Markdown, an Obsidian snapshot or templates, or a Mellorin backup',
                    'iCalendar, Markdown, снимок или шаблоны Obsidian, резервная копия Mellorin',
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
                  <b>{displayTitle(v)}</b>
                  <small>
                    {v.date} {v.start != null && time(v.start)}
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
        {changed && (
          <div role="alert" className="warning">
            {t(
              'Calendar data has changed since your preview.',
              'Пока вы смотрели файл, данные изменились.',
            )}
            <button className="secondary" onClick={() => inspect(sourceText)}>
              {t('Update preview', 'Обновить просмотр')}
            </button>
          </div>
        )}
        {legacy && (
          <>
            <strong>{t('Import from Obsidian', 'Перенос из Obsidian')}</strong>
            {!legacy.templates && (
              <p>
                {t('New entries', 'Новые записи')} {legacy.added} · {t('Lists', 'Списки')} {legacy.lists}{' '}
                {TIME_BLOCKS_ENABLED && (
                  <>
                    · {t('Blocks', 'Блоки')} {legacy.blocks}
                  </>
                )}
              </p>
            )}
            {!!legacy.templates && (
              <section
                role="group"
                aria-label={t('New templates', 'Новые шаблоны')}
                className="tools-template-preview"
              >
                <b>
                  {t('New templates', 'Новые шаблоны')} · {legacy.templates}
                </b>
                <p className="hint">
                  {t(
                    'These will appear in the template library. No tasks will be created.',
                    'Шаблоны появятся в библиотеке. Задачи не создаются.',
                  )}
                </p>
                {legacy.data.templates.slice(-legacy.templates).map((v) => {
                  const meeting = meetingFor(v, true)
                  const notes = meeting?.preview ?? v.notes
                  return (
                    <details key={v.id} open={legacy.templates === 1}>
                      <summary>
                        {templateCaption(v)} ·{' '}
                        {v.kind === 'note' ? t('Note', 'Заметка') : t('Task', 'Задача')}
                      </summary>
                      <b>{meeting?.title ?? v.title}</b>
                      {v.kind === 'task' && (
                        <p>
                          {t('Priority', 'Приоритет')} · {t(...priorityLabels[v.priority])}
                        </p>
                      )}
                      {notes && <p>{notes}</p>}
                      {!!v.tags.length && <p>{v.tags.map((tag) => '#' + tag).join(' ')}</p>}
                      {!!v.checks.length && (
                        <ol>
                          {v.checks.map((c) => (
                            <li key={c.id}>{templateCaption(v, c.title)}</li>
                          ))}
                        </ol>
                      )}
                    </details>
                  )
                })}
              </section>
            )}
            {!!legacy.savedFolders.length && (
              <details className="tools-directory-preview">
                <summary>
                  {t('Empty folders', 'Пустые папки')} · {legacy.savedFolders.length}
                </summary>
                <p>{legacy.savedFolders.join(', ')}</p>
              </details>
            )}
            {!!legacy.savedTags.length && (
              <details className="tools-directory-preview">
                <summary>
                  {t('Saved tags', 'Сохранённые теги')} · {legacy.savedTags.length}
                </summary>
                <p>{legacy.savedTags.map((tag) => '#' + tag).join(' ')}</p>
              </details>
            )}
            {!!(legacy.countdowns + legacy.sessions + legacy.journal) && (
              <p>
                {t('Countdowns', 'Отсчёты')} {legacy.countdowns} · {t('Focus sessions', 'Сеансы фокуса')}{' '}
                {legacy.sessions} · {t('Days', 'Дни')} {legacy.journal}
              </p>
            )}
            <p>
              {t('Already imported', 'Уже добавлено')} {legacy.existing} · {t('Skipped', 'Пропущено')}{' '}
              {legacy.skipped}
            </p>
            {legacy.listUpdates.length ? (
              <>
                <strong>
                  {t('Lists to update', 'Обновления списков')} · {legacy.listUpdates.length}
                </strong>
                <p className="hint">
                  {t(
                    'This import can replace temporary names and add missing sections once. Your local edits, existing sections and archive settings will be preserved.',
                    'При этом импорте можно один раз уточнить временные названия и добавить недостающие секции. Ваши правки, существующие секции и статус архива сохранятся.',
                  )}
                </p>
                <div
                  className="members"
                  role="group"
                  aria-label={t('List updates', 'Изменения списков')}
                >
                  {legacy.listUpdates.map(({ id, previousTitle, title, sections }) => (
                    <div key={id}>
                      <div className="preview-row">
                        <b>{previousTitle === title ? title : previousTitle + ' → ' + title}</b>
                        {previousTitle === title && (
                          <small>{t('Name kept', 'Название сохранится')}</small>
                        )}
                      </div>
                      {!!sections.length && (
                        <div className="preview-row">
                          <b>
                            {t('New sections', 'Новые секции')} ({sections.length}) ·{' '}
                            {sections.join(', ')}
                          </b>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="hint">
                {t(
                  'Only missing entries will be added to this device. The original files stay untouched.',
                  'На этом устройстве добавятся только недостающие записи. Исходные файлы останутся без изменений.',
                )}
              </p>
            )}
            {legacy.warnings.map((w) => (
              <p key={w} className="warning">
                {w}
              </p>
            ))}
            <div className="members" hidden={!legacy.lists && !legacy.added && !legacy.blocks}>
              {!!legacy.lists &&
                legacy.data.lists
                  .slice(-legacy.lists)
                  .slice(0, 20)
                  .map((l) => (
                    <div key={'list:' + l.id} className="preview-row">
                      <b>{l.title}</b>
                      <small>{t('List', 'Список')}</small>
                    </div>
                  ))}
              {!!legacy.added &&
                legacy.data.tasks
                  .slice(-legacy.added)
                  .slice(0, 50)
                  .map((o) => (
                    <div key={o.id} className="preview-row">
                      <b>{displayTitle(o)}</b>
                      <small>
                        {o.date} {o.start !== null && time(o.start)}
                      </small>
                    </div>
                  ))}
              {!!legacy.blocks &&
                legacy.data.blocks
                  .slice(-legacy.blocks)
                  .slice(0, 20)
                  .map((b) => (
                    <div key={'block:' + b.id} className="preview-row">
                      <b>{b.title}</b>
                      <small>
                        {b.date} {time(b.start)}
                      </small>
                    </div>
                  ))}
            </div>
          </>
        )}
        {recovery && (
          <>
            <strong>{t('Restore backup', 'Восстановить копию')}</strong>
            <p>
              {t('Entries', 'Записи')} {recovery.tasks.length} · {t('Lists', 'Списки')}{' '}
              {recovery.lists.length}{' '}
              {TIME_BLOCKS_ENABLED && (
                <>
                  · {t('Blocks', 'Блоки')} {recovery.blocks.length}
                </>
              )}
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
            if (preview || recovery || legacy) {
              setLegacy(null)
              setText('')
              setPreview(null)
              setRecovery(null)
              setMsg('')
            } else close()
          }}
        >
          {preview || recovery || legacy ? t('Back', 'Назад') : t('Close', 'Закрыть')}
        </button>
        {preview && plan && (
          <button className="primary" disabled={!plan.added} onClick={() => save(plan.data, false)}>
            {t('Import', 'Добавить')} {plan.added}
          </button>
        )}
        {legacy && (
          <button
            className="primary"
            disabled={
              changed ||
              !(
                legacy.added +
                legacy.lists +
                legacy.listUpdates.length +
                legacy.blocks +
                legacy.templates +
                legacy.savedTags.length +
                legacy.savedFolders.length +
                legacy.countdowns +
                legacy.sessions +
                legacy.journal
              )
            }
            onClick={() => save(legacy.data, false)}
          >
            {legacy.listUpdates.length
              ? t('Apply import', 'Применить импорт')
              : t('Import new records', 'Добавить новые записи')}
          </button>
        )}
        {recovery && (
          <button className="danger" disabled={changed || busy} onClick={() => save(recovery, true)}>
            {t('Replace and restore', 'Заменить и восстановить')}
          </button>
        )}
      </footer>
    </Sheet>
  )
}
