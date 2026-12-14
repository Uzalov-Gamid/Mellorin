import { useState } from 'react'
import { Bookmark, Check, Pencil, Trash2 } from 'lucide-react'
import { type Snapshot, type Fields, type Task } from './model'
import { createTemplate, emptyContent } from './editorModel'
import { searchKey, searchable, priorityLabels } from './lists'
import { IconButton, Sheet, useText } from './ui'
import { sameRecord } from './storage'

type Mode = 'view' | 'replace' | 'rename' | 'remove' | 'new' | 'save'
export function TemplateLibrary({
  data,
  content,
  close,
  update,
  use,
}: {
  data: Snapshot
  content: Fields
  close: () => void
  update: (s: Snapshot) => void
  use?: (task: Task) => void
}) {
  const { t } = useText()
  const [query, filter] = useState('')
  const [name, setName] = useState(content.title.trim().slice(0, 160))
  const [selected, select] = useState('')
  const [mode, setMode] = useState<Mode>('view')
  const [status, setStatus] = useState('')
  const [target, setTarget] = useState<Task>()
  const templates = data.templates
    .filter(
      (s) =>
        searchKey(s.templateName || s.title).includes(searchKey(query)) ||
        searchable(s).includes(searchKey(query)),
    )
    .sort((a, b) => (a.templateName || a.title).localeCompare(b.templateName || b.title))
  const active = templates.find((s) => s.id === selected) || templates[0]
  const valid =
    !!content.title.trim() &&
    content.checks.every((c) => c.title.trim()) &&
    content.tags.length <= 250 &&
    content.checks.length <= 500
  const naming = mode === 'new' || mode === 'rename'
  const stale = mode !== 'new' && mode !== 'view' && !sameRecord(active, target)
  function action(mode: Mode) {
    setTarget(active)
    setMode(mode)
    setStatus('')
  }
  function reset() {
    setMode('view')
    setStatus('')
    setTarget(undefined)
  }
  function save() {
    if (stale || !name.trim() || (!valid && mode === 'new')) return
    const fresh =
      mode === 'new' ? createTemplate(name, content) : { ...active, templateName: name.trim() }
    update({
      ...data,
      templates:
        mode === 'new'
          ? [...data.templates, fresh]
          : data.templates.map((v) => (v.id === fresh.id ? fresh : v)),
    })
    select(fresh.id)
    filter('')
    setMode('view')
    setStatus(t('Template saved on this device.', 'Шаблон сохранён на устройстве.'))
  }
  function replace() {
    if (!active || !valid || stale) return
    update({
      ...data,
      templates: data.templates.map((v) =>
        v.id === active.id
          ? {
              ...createTemplate(active.templateName || active.title, content),
              id: active.id,
              created: active.created,
            }
          : v,
      ),
    })
    setMode('view')
    setStatus(t('Template updated.', 'Шаблон обновлён.'))
  }
  function remove() {
    if (!active || stale) return
    update({ ...data, templates: data.templates.filter((v) => v.id !== active.id) })
    setMode('view')
    select('')
    setStatus(
      t('Template removed. Your entries are unchanged.', 'Шаблон убран. Созданные записи сохранены.'),
    )
  }
  function apply() {
    if (!use || !active || stale) return
    if (!emptyContent(content) && mode !== 'replace') {
      action('replace')
      return
    }
    use(active)
  }
  return (
    <Sheet title={t('Templates', 'Шаблоны')} close={close} wide>
      <div className="dialog-content editor-templates">
        <input
          data-focus
          type="search"
          aria-label={t('Search templates', 'Найти шаблон')}
          placeholder={t('Search templates', 'Найти шаблон')}
          value={query}
          onChange={(e) => {
            filter(e.target.value)
            reset()
          }}
        />
        <div className="editor-shelf">
          {!active ? (
            <p className="hint">
              {query
                ? t('No matching templates.', 'Совпадений нет.')
                : t(
                    'Save the current entry as a template to use it again.',
                    'Сохраните текущую запись как шаблон, чтобы использовать её снова.',
                  )}
            </p>
          ) : (
            <>
              <div
                className="editor-library"
                role="group"
                aria-label={t('Saved templates', 'Сохранённые шаблоны')}
              >
                {templates.map((template) => (
                  <button
                    type="button"
                    aria-pressed={template.id === active.id}
                    key={template.id}
                    onClick={() => {
                      select(template.id)
                      reset()
                    }}
                  >
                    <Bookmark />
                    <span>{template.templateName || template.title}</span>
                  </button>
                ))}
              </div>
              <article
                className="editor-preview"
                aria-label={t('Template preview', 'Предпросмотр шаблона')}
              >
                <header>
                  {active.color && (
                    <span
                      className="editor-sample"
                      title={active.color}
                      style={{ backgroundColor: active.color }}
                    />
                  )}
                  <span>
                    {active.kind === 'note'
                      ? t('Note', 'Заметка')
                      : active.kind === 'event'
                        ? t('Event', 'Событие')
                        : t('Task', 'Задача')}
                  </span>
                  {!!active.priority && <small>· {t(...priorityLabels[active.priority])}</small>}
                  <span className="spacer" />
                  <IconButton
                    label={t('Rename template', 'Переименовать шаблон')}
                    onClick={() => {
                      action('rename')
                      setName((active.templateName || active.title).slice(0, 160))
                    }}
                  >
                    <Pencil />
                  </IconButton>
                  <IconButton
                    label={t('Remove template', 'Убрать шаблон')}
                    onClick={() => action('remove')}
                  >
                    <Trash2 />
                  </IconButton>
                </header>
                <strong>{active.title}</strong>
                {active.notes && <p>{active.notes}</p>}
                {active.checks.map((item) => (
                  <div key={item.id}>
                    <Check size={12} /> {item.title}
                  </div>
                ))}
                {!!active.tags.length && <small>{active.tags.map((t) => '#' + t).join(' · ')}</small>}
                {valid && (
                  <button type="button" className="text-button" onClick={() => action('save')}>
                    {t('Update from current entry', 'Обновить из текущей записи')}
                  </button>
                )}
              </article>
            </>
          )}
        </div>
        {stale && (
          <div className="warning" role="alert">
            {t(
              'The template changed in another window. Select it again.',
              'Шаблон изменился в другом окне. Выберите его заново.',
            )}
            <button type="button" className="text-button" onClick={reset}>
              {t('Back to templates', 'К шаблонам')}
            </button>
          </div>
        )}
        {naming && !stale && (
          <form
            className="editor-name"
            onSubmit={(e) => {
              e.preventDefault()
              save()
            }}
          >
            <input
              aria-label={t('Template name', 'Название шаблона')}
              autoFocus
              required
              maxLength={160}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('Template name', 'Название шаблона')}
            />
            <button type="button" className="plain" onClick={reset}>
              {t('Cancel', 'Отмена')}
            </button>
            <button
              type="submit"
              className="primary"
              disabled={!name.trim() || (mode === 'new' && !valid)}
            >
              {t('Save template', 'Сохранить шаблон')}
            </button>
          </form>
        )}
        {!stale && (mode === 'replace' || mode === 'save' || mode === 'remove') && (
          <div className="editor-confirm">
            <p>
              {mode === 'replace'
                ? active.color
                  ? t(
                      'Replace the title, text, color, priority, tags and checklist? Your list and schedule will be kept.',
                      'Заменить название, текст, цвет, приоритет, теги и чек-лист? Список и расписание останутся прежними.',
                    )
                  : t(
                      'Replace the title, text, priority, tags and checklist? Your list and schedule will be kept.',
                      'Заменить название, текст, приоритет, теги и чек-лист? Список и расписание останутся прежними.',
                    )
                : mode === 'save'
                  ? t(
                      'Replace this template with the current entry?',
                      'Заменить шаблон текущей записью?',
                    )
                  : t(
                      'Remove this template? Existing entries will be kept.',
                      'Убрать этот шаблон? Созданные записи сохранятся.',
                    )}
            </p>
            <button type="button" className="plain" onClick={reset}>
              {t('Cancel', 'Отмена')}
            </button>
            <button
              type="button"
              className="primary"
              onClick={mode === 'replace' ? apply : mode === 'save' ? replace : remove}
            >
              {mode === 'replace'
                ? t('Replace draft', 'Заменить черновик')
                : mode === 'save'
                  ? t('Replace template', 'Заменить шаблон')
                  : t('Confirm removal', 'Убрать')}
            </button>
          </div>
        )}
        {!valid && mode === 'view' && (
          <p className="hint">
            {t(
              'Enter a title and fill all checklist items to save a template.',
              'Чтобы сохранить шаблон, введите название записи и заполните все пункты чек-листа.',
            )}
          </p>
        )}
        <p className="hint" role="status">
          {status}
        </p>
      </div>
      <footer>
        <button
          type="button"
          className="text-button"
          disabled={!valid || data.templates.length >= 2000}
          onClick={() => {
            setName(content.title.trim().slice(0, 160))
            setMode('new')
            setStatus('')
          }}
        >
          <Bookmark />
          {t('Save as template', 'Сохранить как шаблон')}
        </button>
        <span className="spacer" />
        <button type="button" className="plain" onClick={close}>
          {t('Back', 'Назад')}
        </button>
        {!!active && !!use && (
          <button type="button" className="primary" disabled={mode !== 'view'} onClick={apply}>
            {t('Use template', 'Использовать шаблон')}
          </button>
        )}
      </footer>
    </Sheet>
  )
}
