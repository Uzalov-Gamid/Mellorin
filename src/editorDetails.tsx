import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronRight, Layers3, ListTree, Plus, X } from 'lucide-react'
import {
  type Task,
  type Check,
  type Snapshot,
  type Fields,
  type Layer,
  id,
  type Occurrence,
} from './model'
import { parseTags, reordered } from './editorModel'
import { parentsFor, representative, searchKey } from './lists'
import { IconButton, useText } from './ui'

type Details = {
  data: Snapshot
  fields: Fields
  patch: (v: Partial<Fields>) => void
  task: Task
  instance?: Occurrence
  step: string
  setStep: (s: string) => void
  tags: string
  setTags: (s: string) => void
  children: string[]
  setChildren: (v: string[]) => void
  open: (o: Occurrence) => void
  compose: (v: Partial<Task>) => void
}
export function EditorDetails({
  data,
  fields,
  patch,
  task,
  instance,
  step,
  setStep,
  tags,
  setTags,
  children,
  setChildren,
  open,
  compose,
}: Details) {
  const { t } = useText()
  const [search, filter] = useState('')
  const [showTags, toggleTags] = useState(false)
  const current = parseTags(tags)
  const existing = useMemo(
    () =>
      Array.from(
        new Set([...(data.settings[0].savedTags || []), ...data.tasks.flatMap((o) => o.tags)]),
      ).sort((a, b) => a.localeCompare(b)),
    [data.tasks, data.settings[0].savedTags],
  )
  const requested = searchKey(search)
  const choices = [...new Set([...existing, ...current])]
    .filter((v) => searchKey(v).includes(requested))
    .slice(0, 40)
  const parents = useMemo(
    () => parentsFor(data.tasks, [task.id], fields.list),
    [data.tasks, fields.list, task.id],
  )
  const subtasks = useMemo(
    () =>
      data.tasks
        .filter((v) => v.parent === task.id)
        .sort((a, b) => (a.rank ?? a.created) - (b.rank ?? b.created)),
    [data.tasks, task.id],
  )
  const parent = parents.find((v) => v.id === fields.parent)
  const toggle = (s: string) => {
    const seen = current.some((v) => searchKey(v) === searchKey(s))
    setTags(
      (seen ? current.filter((v) => searchKey(v) !== searchKey(s)) : [...current, s.trim()]).join(', '),
    )
  }
  function changeCheck(item: Check, v: Partial<Check>) {
    patch({ checks: fields.checks.map((c) => (c.id === item.id ? { ...c, ...v } : c)) })
  }
  function saveItem() {
    if (!step.trim() || fields.checks.length >= 500) return
    patch({ checks: [...fields.checks, { id: id(), title: step.trim(), done: false }] })
    setStep('')
  }
  return (
    <section className="editor-stack editor-details">
      {fields.kind !== 'note' && (
        <>
          <textarea
            maxLength={100000}
            aria-label={t('Notes', 'Заметки')}
            rows={3}
            value={fields.notes}
            placeholder={t('Add notes', 'Добавьте заметку')}
            onChange={(e) => patch({ notes: e.target.value })}
          />
          <div className="editor-checks">
            {fields.checks.map((c, i) => (
              <div className="check-input" key={c.id}>
                <input
                  type="checkbox"
                  checked={c.done}
                  aria-label={c.title || t('Complete item', 'Отметить пункт')}
                  onChange={() => changeCheck(c, { done: !c.done })}
                />
                <input
                  type="text"
                  required
                  value={c.title}
                  aria-label={t('Checklist item', 'Пункт чек-листа')}
                  onChange={(e) => changeCheck(c, { title: e.target.value })}
                />
                {fields.checks.length > 1 && (
                  <>
                    <IconButton
                      label={t('Move item up', 'Переместить выше')}
                      disabled={!i}
                      onClick={() => patch({ checks: reordered(fields.checks, i, -1) })}
                    >
                      <ArrowUp />
                    </IconButton>
                    <IconButton
                      label={t('Move item down', 'Переместить ниже')}
                      disabled={i === fields.checks.length - 1}
                      onClick={() => patch({ checks: reordered(fields.checks, i, 1) })}
                    >
                      <ArrowDown />
                    </IconButton>
                  </>
                )}
                <IconButton
                  label={t('Remove item', 'Убрать пункт')}
                  onClick={() => patch({ checks: fields.checks.filter((row) => row.id !== c.id) })}
                >
                  <X />
                </IconButton>
              </div>
            ))}
            {fields.checks.length < 500 && (
              <div className="check-input">
                <input
                  aria-label={t('Add a checklist item', 'Добавить пункт в чек-лист')}
                  placeholder={t('Add a checklist item', 'Добавить пункт в чек-лист')}
                  value={step}
                  onChange={(e) => setStep(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.metaKey && !e.ctrlKey) {
                      e.preventDefault()
                      saveItem()
                    }
                  }}
                />
                <IconButton
                  label={t('Add item', 'Добавить пункт')}
                  disabled={!step.trim()}
                  onClick={saveItem}
                >
                  <Plus />
                </IconButton>
              </div>
            )}
          </div>
        </>
      )}
      <label className="field-pair">
        <span>
          <Layers3 />
          {t('Layer', 'Слой')}
        </span>
        <select
          aria-label={t('Layer', 'Слой')}
          value={fields.layer}
          onChange={(e) => patch({ layer: Number(e.target.value) as Layer })}
        >
          {data.settings[0].names.map((n, i) => (
            <option key={i} value={i + 1}>
              {n}
            </option>
          ))}
        </select>
      </label>
      {fields.kind !== 'note' && (
        <label className="field-pair">
          <span>{t('Priority', 'Приоритет')}</span>
          <select
            aria-label={t('Priority', 'Приоритет')}
            value={fields.priority}
            onChange={(e) => patch({ priority: Number(e.target.value) })}
          >
            {[t('None', 'Нет'), t('Low', 'Низкий'), t('Medium', 'Средний'), t('High', 'Высокий')].map(
              (n, i) => (
                <option key={i} value={i}>
                  {n}
                </option>
              ),
            )}
          </select>
        </label>
      )}
      <label className="field-pair">
        <span>{t('Tags', 'Теги')}</span>
        <input
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          placeholder={t('Use commas', 'Через запятую')}
        />
      </label>
      {existing.length > 0 && (
        <div className="editor-tag-picker editor-indent">
          <button
            type="button"
            className="text-button"
            aria-expanded={showTags}
            onClick={() => toggleTags(!showTags)}
          >
            {t('Choose tags', 'Выбрать теги')}
          </button>
          {showTags && (
            <>
              <input
                type="search"
                aria-label={t('Find or add a tag', 'Найти или создать тег')}
                value={search}
                onChange={(e) => filter(e.target.value)}
                placeholder={t('Find or add a tag', 'Найти или создать тег')}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    e.stopPropagation()
                    toggleTags(false)
                  } else if (
                    e.key === 'Enter' &&
                    !e.nativeEvent.isComposing &&
                    !e.metaKey &&
                    !e.ctrlKey
                  ) {
                    e.preventDefault()
                    if (requested) {
                      toggle(choices.find((tag) => searchKey(tag) === requested) || search)
                      filter('')
                    }
                  }
                }}
              />
              <div className="editor-tags">
                {choices.map((tag) => (
                  <button
                    type="button"
                    key={tag}
                    aria-pressed={current.some((v) => searchKey(v) === searchKey(tag))}
                    onClick={() => toggle(tag)}
                  >
                    #{tag}
                  </button>
                ))}
                {!!requested && !choices.some((v) => searchKey(v) === requested) && (
                  <button
                    type="button"
                    onClick={() => {
                      toggle(search)
                      filter('')
                    }}
                  >
                    <Plus />
                    {search}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}
      {fields.kind === 'task' && (
        <>
          {(parents.length > 0 || !!fields.parent) && (
            <div className="field-pair">
              <label htmlFor="parent-task">{t('Parent task', 'Родительская задача')}</label>
              <div className="editor-parent">
                <select
                  id="parent-task"
                  value={fields.parent || ''}
                  onChange={(e) => {
                    const parent = parents.find((p) => p.id === e.target.value)
                    patch({ parent: parent?.id, ...(parent ? { section: parent.section } : {}) })
                  }}
                >
                  <option value="">{t('None', 'Нет')}</option>
                  {fields.parent && !parent && (
                    <option value={fields.parent} disabled>
                      {t('Unavailable parent', 'Недоступная задача')}
                    </option>
                  )}
                  {parents.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}
                    </option>
                  ))}
                </select>
                {parent && (
                  <IconButton
                    label={t('Open parent task', 'Открыть родительскую задачу')}
                    onClick={() => open(representative(parent))}
                  >
                    <ChevronRight />
                  </IconButton>
                )}
              </div>
            </div>
          )}
          <section className="editor-subtasks" aria-label={t('Subtasks', 'Подзадачи')}>
            <div className="editor-tree-head">
              <ListTree size={16} />
              <b>{t('Subtasks', 'Подзадачи')}</b>
              <span className="spacer" />
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  if (instance)
                    compose({
                      list: instance.list,
                      section: instance.section,
                      parent: task.id,
                      layer: instance.layer,
                      kind: 'task',
                      date: null,
                      start: null,
                    })
                  else setChildren([...children, ''])
                }}
              >
                <Plus />
                {t('Add subtask', 'Добавить подзадачу')}
              </button>
            </div>
            {instance
              ? subtasks.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    className="editor-child"
                    onClick={() => open(representative(v))}
                  >
                    <span className={v.done ? 'editor-finished' : ''}>{v.title}</span>
                    <ChevronRight />
                  </button>
                ))
              : children.map((title, i) => (
                  <div className="check-input" key={i}>
                    <input
                      type="text"
                      aria-label={t('Subtask title', 'Название подзадачи')}
                      autoFocus
                      required
                      maxLength={500}
                      placeholder={t('Subtask title', 'Название подзадачи')}
                      value={title}
                      onChange={(e) =>
                        setChildren(children.map((v, j) => (i === j ? e.target.value : v)))
                      }
                      onKeyDown={(e) => {
                        if (
                          e.key === 'Enter' &&
                          !e.nativeEvent.isComposing &&
                          !e.metaKey &&
                          !e.ctrlKey
                        ) {
                          e.preventDefault()
                          if (title.trim()) setChildren([...children, ''])
                        }
                      }}
                    />
                    <IconButton
                      label={t('Remove subtask', 'Убрать подзадачу')}
                      onClick={() => setChildren(children.filter((_, j) => i !== j))}
                    >
                      <X />
                    </IconButton>
                  </div>
                ))}
          </section>
        </>
      )}
    </section>
  )
}
