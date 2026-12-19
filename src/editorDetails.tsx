import { AppSelect } from './AppSelect'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Plus } from 'lucide-react'
import { TaskSearch, taskChoiceLimit } from './editorSubtasks'
import { type Task, type Snapshot, type Fields } from './model'
import { parseTags } from './editorModel'
import { parentsFor, searchKey } from './lists'
import { displayTitle } from './meeting'
import { useText } from './ui'

type Details = {
  data: Snapshot
  fields: Fields
  patch: (v: Partial<Fields>) => void
  task: Task
  tags: string
  setTags: (s: string) => void
}
export function EditorDetails({ data, fields, patch, task, tags, setTags }: Details) {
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
  return (
    <section className="editor-stack editor-details">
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
                searchLabels={[
                  t('Find a parent task', 'Найти родительскую задачу'),
                  t('No matching tasks', 'Задачи не найдены'),
                ]}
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
