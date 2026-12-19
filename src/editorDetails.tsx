import { AppSelect } from './AppSelect'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, Plus, X } from 'lucide-react'
import { TaskSearch, taskChoiceLimit } from './editorSubtasks'
import { type Task, type Check, type Snapshot, type Fields, id } from './model'
import { parseTags, reordered } from './editorModel'
import { parentsFor, searchKey } from './lists'
import { displayTitle } from './meeting'
import { IconButton, useText } from './ui'

type Details = {
  data: Snapshot
  fields: Fields
  patch: (v: Partial<Fields>) => void
  task: Task
  step: string
  setStep: (s: string) => void
  tags: string
  setTags: (s: string) => void
}
export function EditorDetails({ data, fields, patch, task, step, setStep, tags, setTags }: Details) {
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
  const parent = useMemo(() => parents.find((v) => v.id === fields.parent), [parents, fields.parent])
  function chooseParent(next: string) {
    const row = parents.find((p) => p.id === next)
    patch({ parent: row?.id, ...(row ? { section: row.section } : {}) })
  }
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
      {fields.kind === 'task' && (parents.length > 0 || !!fields.parent) && (
        <div className="field-pair">
          <label htmlFor="parent-task">{t('Parent task', 'Родительская задача')}</label>
          {parents.length > taskChoiceLimit ? (
            <ParentSearch
              key={fields.list}
              tasks={data.tasks}
              candidates={parents}
              value={fields.parent ?? ''}
              label={
                parent
                  ? displayTitle(parent)
                  : fields.parent
                    ? t('Unavailable parent', 'Недоступная задача')
                    : t('None', 'Нет')
              }
              choose={chooseParent}
            />
          ) : (
            <div className="editor-parent">
              <AppSelect
                id="parent-task"
                aria-label={t('Parent task', 'Родительская задача')}
                value={fields.parent || ''}
                onValueChange={chooseParent}
              >
                <option value="">{t('None', 'Нет')}</option>
                {fields.parent && !parent && (
                  <option value={fields.parent} disabled>
                    {t('Unavailable parent', 'Недоступная задача')}
                  </option>
                )}
                {parents.map((v) => (
                  <option key={v.id} value={v.id}>
                    {displayTitle(v)}
                  </option>
                ))}
              </AppSelect>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function ParentSearch({
  tasks,
  candidates,
  value,
  label,
  choose,
}: {
  tasks: Task[]
  candidates: Task[]
  value: string
  label: string
  choose: (value: string) => void
}) {
  const { t } = useText()
  const [search, setSearch] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const focus = useRef(false)
  useLayoutEffect(() => {
    if (!search && focus.current) trigger.current?.focus({ preventScroll: true })
    focus.current = false
  }, [search])
  function dismiss() {
    focus.current = true
    setSearch(false)
  }
  return search ? (
    <div className="editor-stack">
      <TaskSearch
        tasks={tasks}
        candidates={candidates}
        parentChoice={{ value, blur: () => setSearch(false) }}
        link={(id) => {
          choose(id)
          dismiss()
        }}
        dismiss={dismiss}
      />
    </div>
  ) : (
    <button
      id="parent-task"
      type="button"
      tabIndex={0}
      className="app-select"
      role="combobox"
      aria-expanded={false}
      aria-haspopup="listbox"
      aria-label={t('Parent task', 'Родительская задача')}
      value={value}
      ref={trigger}
      onClick={() => setSearch(true)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          setSearch(true)
        }
      }}
    >
      <span className="choice-label">{label}</span>
      <ChevronDown className="choice-arrow" size={14} aria-hidden="true" />
    </button>
  )
}
