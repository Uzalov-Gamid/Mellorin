import { Mail, ArrowUpRight } from 'lucide-react'
import { DateField } from './DateField'
import { SuggestInput, AppSelect, choiceOpen } from './AppSelect'
import { TIME_BLOCKS_ENABLED } from './features'
import { useState, useRef, useMemo, useLayoutEffect, type RefObject, type FormEvent } from 'react'
import {
  CalendarDays,
  CircleCheck,
  ListTodo,
  ChevronDown,
  ChevronLeft,
  Link2,
  Unlink,
  ChevronRight,
  SlidersHorizontal,
  Circle,
  FileText,
  ListEnd,
  PanelRightOpen,
  PanelRightClose,
  Repeat2,
  Trash2,
} from 'lucide-react'
import {
  type Block,
  type Occurrence,
  type Task,
  type Snapshot,
  type List,
  type Layer,
  type Fields,
  type Edit,
  type Patch,
  type Scope,
  type Mark,
  MARKS,
  clock,
  timeLabel,
  mins,
  difference,
  distance,
  sumDays,
  today,
  iso,
  validDay,
  parseRule,
  firstOpen,
  UnsupportedShift,
} from './model'
import { type Zone } from './layout'
import { completion, closed, representative } from './lists'
import { useText, IconButton, Sheet, MarkSample, TaskTime } from './ui'
import { WorkSessions } from './WorkSessions'
import { EditorActions } from './editorActions'
import { EditorSchedule } from './editorSchedule'
import { ColorPicker } from './ColorPicker'
import { TaskLocation } from './TaskLocation'
import { listColor } from './colors'
import { TemplateLibrary } from './editorTemplates'
import { EditorDetails } from './editorDetails'
import { EditorChecklist } from './editorChecklist'
import { EditorSubtasks } from './editorSubtasks'
import type { ChildAction } from './editorSubtaskMenu'
import { MeetingText, useMeetingEditor } from './meetingEditor'
import { displayTitle } from './meeting'
import { position as windowPosition } from './windows'
import { useSubtasks, type SubtaskDraft } from './useSubtasks'
import {
  type CardChanges,
  applyCardEdit,
  needsScope,
  withCardChanges,
  copyCardChanges,
  validCardLinks,
} from './editorChanges'
import { BulkError } from './toolsBulk'
import {
  withChecklist,
  initialFields,
  applyTemplate,
  timedFields,
  cleanFields,
  duplicateTask,
  validLocation,
  listLabel,
  emptyContent,
  changedTask,
  endDate,
} from './editorModel'
import { changedBlock, previewBlock, zonesForDay } from './editorBlocks'
import { sameRecord } from './storage'
import { listContents, listDestinations } from './listRemoval'
import './editor.css'
import './editorPanel.css'
import './editorCard.css'

type Basic = { data: Snapshot; close: () => void }

// Older desktop WebViews need a fallback for field-sizing. The dialog is
// initially hidden, so measure again when it opens or its text reflows.
function fitDescription(field: HTMLTextAreaElement) {
  if (!field.clientWidth) return
  const top = field.scrollTop
  field.style.height = 'auto'
  field.style.height = field.scrollHeight + (field.offsetHeight - field.clientHeight) + 'px'
  field.scrollTop = top
}

function useDescription(notes: string, active: boolean) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    if (!active || CSS.supports('field-sizing', 'content')) return
    const field = ref.current!
    let width = 0
    let frame = 0
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return
      width = entry.contentRect.width
      // Avoid resizing the observed textarea during observer delivery.
      cancelAnimationFrame(frame)
      if (width) frame = requestAnimationFrame(() => fitDescription(field))
    })
    observer.observe(field)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [active])
  useLayoutEffect(() => {
    if (active && !CSS.supports('field-sizing', 'content')) fitDescription(ref.current!)
  }, [notes, active])
  return ref
}

export type DraftSlot = Pick<Fields, 'date' | 'start' | 'duration' | 'list' | 'color' | 'kind'>
export type EditorState = {
  task: Task
  instance?: Occurrence
  expanded?: boolean
  sourceDraft?: string
  draft?: SubtaskDraft & { step: string; tags: string; fields?: Fields; rule?: string }
}
type EditorProps = Basic & {
  state: EditorState
  sourceMail?: { title: string; open: () => void }
  initialPanel?: boolean
  add: (t: Task, related?: CardChanges) => void
  change: (edit: Edit, related?: CardChanges) => void
  clone: (t: Task, sourceDraft?: string, related?: CardChanges) => void
  canNotify: boolean
  open: (o: Occurrence) => void
  update: (s: Snapshot) => void
  remember: (d: EditorState | null, key?: string) => void
  recalled: (key: string) => EditorState | undefined
  previewSlot?: (slot: DraftSlot) => void
}

type CardWindow = {
  dock?: () => void
  title: (value: string) => void
  stored: (id: string) => boolean
  handlers: RefObject<{ close: () => void; outside: () => void }>
}

// Keep one native dialog, its anchor and its focus trap through every level.
// Only the active form is mounted, so field IDs and keyboard targets stay unique.
export function TaskEditor(props: EditorProps) {
  const handlers = useRef({ close: props.close, outside: props.close })
  const [title, setTitle] = useState('')
  const { t } = useText()
  // Keep the requested position while the window is too small to dock.
  // A standalone task window has no second workspace to place beside it.
  const [media] = useState(() => matchMedia('(min-width: 820px)'))
  const [wide, setWide] = useState(media.matches)
  const [preferPanel, setPreferPanel] = useState(!!props.initialPanel)
  const canDock = wide && !windowPosition?.task
  const docked = canDock && preferPanel
  useLayoutEffect(() => {
    const resize = () => setWide(media.matches)
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [media])
  return (
    <Sheet
      title={title}
      editorPosition={docked ? 'panel' : 'popover'}
      headerAction={
        canDock && (
          <IconButton
            tabIndex={0}
            className="editor-position"
            label={
              docked ? t('Open in popover', 'Открыть в окне') : t('Open in panel', 'Открыть в панели')
            }
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setPreferPanel(!docked)}
          >
            {docked ? <PanelRightClose /> : <PanelRightOpen />}
          </IconButton>
        )
      }
      close={() => handlers.current.close()}
      onOutside={() => handlers.current.outside()}
    >
      <TaskForm
        {...props}
        host={{
          title: setTitle,
          handlers,
          dock: canDock && !docked ? () => setPreferPanel(true) : undefined,
          stored: (id) => props.data.tasks.some((t) => t.id === id),
        }}
      />
    </Sheet>
  )
}

function TaskForm({
  sourceMail,
  data,
  state,
  close,
  add,
  change,
  clone,
  canNotify,
  open,
  update,
  remember,
  recalled,
  previewSlot,
  nested,
  host,
}: EditorProps & {
  host: CardWindow
  nested?: {
    title: string
    action?: ChildAction
    done: (next: Snapshot, used?: CardChanges['usedDrafts']) => void
  }
}) {
  const { t } = useText()
  const { task, instance, draft } = state
  const keepDraft = (value: EditorState | null) => remember(value, instance?.key)
  const prefs = data.settings[0]
  const [fields, set] = useState<Fields>(() => {
    const initial = draft?.fields ?? initialFields(task, instance)
    return nested?.action === 'detach' ? { ...initial, parent: undefined } : initial
  })
  // Keep the grid out of the typing path. Only changes to the occupied time
  // or its visual treatment should redraw the temporary selection.
  const previous = useRef(fields)
  useLayoutEffect(() => {
    if (!previewSlot || fields === previous.current) return
    const old = previous.current
    previous.current = fields
    const { date, start, duration, list, color, kind } = fields
    if (
      date !== old.date ||
      start !== old.start ||
      duration !== old.duration ||
      list !== old.list ||
      color !== old.color ||
      kind !== old.kind
    )
      previewSlot({ date, start, duration, list, color, kind })
  }, [fields, previewSlot])
  const subtasks = useSubtasks(data, task, fields, !!instance, draft)
  function patch(p: Partial<Fields>) {
    subtasks.move(p)
    setError('')
    set((old) => ({ ...old, ...p }))
  }
  const [schedule, setSchedule] = useState(false)
  const [more, setMore] = useState(state.expanded ?? !!(fields.checks.length && fields.tags.length))
  const [repeat, setRepeat] = useState(draft?.rule ?? task.rule)
  const [showSessions, setShowSessions] = useState(false)
  const [removeDraft, setRemoveDraft] = useState(
    () => nested?.action === 'remove' && !!instance && !host.stored(instance.id),
  )
  const [templates, setTemplates] = useState(false)
  const [step, setStep] = useState(draft?.step || '')
  const [tags, setTags] = useState(draft?.tags ?? fields.tags.join(', '))
  const { pending, changes, hasChildren } = subtasks
  const unsavedChildren = !!changes || !!pending?.trim()
  const childrenHint = t('Only tasks can have subtasks.', 'Подзадачи могут быть только у задач.')
  const saveChildrenHint = t(
    'Save or discard the subtask changes before deleting this task.',
    'Сначала сохраните или отмените изменения в подзадачах.',
  )
  const [error, setError] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  const [child, showChild] = useState<EditorState>()
  const [childAction, setChildAction] = useState<ChildAction>()
  const [unlinked, setUnlinked] = useState<Task | undefined>(() =>
    nested?.action === 'detach'
      ? data.tasks.find((row) => row.id === (draft?.fields ?? instance)?.parent)
      : undefined,
  )
  const [detachedChild, setDetachedChild] = useState<string>()
  const [scope, setScope] = useState<{ edit: Edit; related?: CardChanges } | undefined>(() => {
    if (nested?.action === 'remove' && instance && host.stored(instance.id))
      return { edit: { occ: instance, patch: null } }
  })
  const [discard, setDiscard] = useState(false)
  const description = useDescription(fields.notes, !child)
  const room = useMeetingEditor(fields, patch, ref, description)
  const focusTitle = !instance && !task.title
  const form = useRef<HTMLFormElement>(null)
  const position = useRef<{ top: number; notes: number; id: string } | null>(null)
  const inParent = !!nested
  useLayoutEffect(() => {
    if (child) return
    const saved = position.current
    const content = form.current?.querySelector<HTMLElement>('.dialog-content')
    if (!content) return
    if (saved) {
      position.current = null
      const trigger = content.querySelector<HTMLElement>('[data-child="' + CSS.escape(saved.id) + '"]')
      const target = trigger || content
      target.focus({ preventScroll: true })
      content.scrollTop = saved.top
      if (description.current) description.current.scrollTop = saved.notes
    } else if (nested?.action === 'rename') {
      ref.current?.focus({ preventScroll: true })
      ref.current?.select()
    } else if (inParent) content.focus({ preventScroll: true })
  }, [child, description, inParent, nested?.action])
  const list = data.lists.find((l) => l.id === fields.list)
  const stale =
    useMemo(() => !!instance && changedTask(task, data), [instance, task, data]) || subtasks.conflict
  const parent = useMemo(
    () => (fields.parent ? subtasks.view.tasks.find((row) => row.id === fields.parent) : undefined),
    [fields.parent, subtasks.view.tasks],
  )
  const parentTitle = nested?.title ?? (parent && displayTitle(parent))
  const detached = useMemo(
    () =>
      detachedChild
        ? subtasks.view.tasks.find(
            (row) =>
              row.id === detachedChild && !row.parent && row.list === fields.list && row.kind === 'task',
          )
        : undefined,
    [detachedChild, subtasks.view.tasks, fields.list],
  )
  const restore =
    !fields.parent && unlinked?.list === fields.list && fields.kind === 'task' ? unlinked : undefined
  const note = fields.kind === 'note'
  const rule = !fields.date || note ? '' : repeat
  const label = instance ? t('Edit', 'Изменить') : t('New', 'Добавить')
  const suffix =
    fields.kind === 'task' ? t('task', 'задачу') : note ? t('note', 'заметку') : t('event', 'событие')
  useLayoutEffect(() => {
    if (child) return
    host.title(label + ' ' + suffix)
    host.handlers.current = { close: instance ? outside : requestCancel, outside }
  })
  const actions = fields.kind === 'task' && !!instance
  const result = () => cleanFields(withChecklist(fields, step, tags))
  function openChild(item: Occurrence, action?: ChildAction) {
    const row = subtasks.view.tasks.find((v) => v.id === item.id)
    if (!row || stale) return
    const invalid = form.current?.querySelector<HTMLInputElement>('.editor-schedule input:invalid')
    if (invalid) {
      invalid.reportValidity()
      return
    }
    const staged = changes?.rows.has(item.id) || changes?.usedDrafts?.has(item.key)
    const stashed = staged ? undefined : recalled(item.key)
    if (action === 'remove' && host.stored(item.id)) {
      if (stashed?.draft?.changes || stashed?.draft?.pending?.trim()) {
        setError(saveChildrenHint)
        return
      }
      const edit = { occ: item, patch: null }
      const workspace = subtasks.workspace()
      if (!needsScope(workspace, edit)) {
        // Keep removal in the parent draft, just like edits made inside a child card.
        subtasks.stage(
          applyCardEdit(workspace, edit),
          stashed ? new Map([[item.key, stashed]]) : undefined,
        )
        return
      }
    }
    position.current = {
      top: form.current?.querySelector('.dialog-content')?.scrollTop ?? 0,
      notes: description.current?.scrollTop ?? 0,
      id: item.id,
    }
    if (action === 'panel') host.dock?.()
    setChildAction(action)
    showChild(stashed ?? { task: row, instance: item })
  }
  function requestCancel() {
    if (
      unsavedChildren ||
      (nested &&
        instance &&
        (Object.keys(difference(instance, result())).length || repeat !== task.rule))
    ) {
      setDiscard(true)
      return
    }
    cancel()
  }
  function cancel() {
    if (draft) keepDraft(null)
    close()
  }
  function stash() {
    if (instance) {
      if (
        Object.keys(difference(instance, result())).length ||
        repeat !== task.rule ||
        step.trim() ||
        changes ||
        pending?.trim()
      ) {
        keepDraft({
          task,
          instance,
          expanded: more,
          draft: { step, tags, changes, pending, fields, rule: repeat },
        })
      } else if (draft) keepDraft(null)
      return
    }
    if (
      !emptyContent(withChecklist(fields, step, tags)) ||
      fields.section ||
      changes ||
      pending?.trim()
    ) {
      keepDraft({
        sourceDraft: state.sourceDraft,
        task: { ...task, ...fields, rule: repeat },
        expanded: more,
        draft: { step, tags, changes, pending },
      })
    } else if (draft) keepDraft(null)
  }
  function outside() {
    if (nested) return requestCancel()
    stash()
    close()
  }
  function removeEntry() {
    if (!instance || stale) return
    if (unsavedChildren) {
      setError(saveChildrenHint)
      return
    }
    if (!host.stored(instance.id)) return setRemoveDraft(true)
    saveEdit({ occ: instance, patch: null })
  }
  function saveEdit(edit: Edit, related?: CardChanges, chosen?: Scope) {
    if (!nested) return change(edit, related)
    if (stale) return
    if (!chosen && needsScope(data, edit)) {
      setScope({ edit, related })
      return
    }
    try {
      const next = applyCardEdit(
        withCardChanges(data, related),
        chosen ? { ...edit, single: chosen === 'one' } : edit,
        chosen,
      )
      nested.done(next, related?.usedDrafts)
    } catch (e) {
      if (e instanceof BulkError) setError(t(e.en, e.ru))
      else if (e instanceof UnsupportedShift)
        setError(
          t(
            'Move just this occurrence or change the repeat pattern.',
            'Перенесите один повтор или измените правило серии.',
          ),
        )
      else throw e
    }
  }
  function valid(result: Fields) {
    if (room.invalid) {
      form.current?.querySelector<HTMLInputElement>('.meeting-address input')?.focus()
      return false
    }
    if (!result.title.trim()) {
      ref.current?.focus()
      return false
    }
    if (stale) return false
    if (
      !validLocation(result, subtasks.view, instance) ||
      !validCardLinks(subtasks.view, task.id, result, changes)
    ) {
      setError(
        t(
          'The list, section or parent has changed. Choose a current location.',
          'Список, секция или родительская задача изменились. Выберите актуальные значения.',
        ),
      )
      return false
    }
    if (!note && (result.checks.some((c) => !c.title.trim()) || result.checks.length > 500)) {
      setMore(true)
      setError(
        t(
          'Name every checklist item. A checklist holds up to 500 items.',
          'Заполните все пункты чек-листа. Допускается до 500 пунктов.',
        ),
      )
      return false
    }
    if (result.tags.length > 250) {
      setMore(true)
      setError(t('Use at most 250 tags.', 'Можно добавить до 250 тегов.'))
      return false
    }
    if (result.kind !== 'task' && hasChildren) {
      setError(childrenHint)
      return false
    }
    if (result.date && (!validDay(result.date) || !validDay(endDate(result)))) {
      setError(t('Choose a valid date.', 'Выберите корректную дату.'))
      return false
    }
    // A moved occurrence or an RDATE can legitimately lie after the RRULE's UNTIL.
    // Revalidate the pattern when it is created or edited, not on a title-only edit.
    if (result.date && rule && (!instance || rule !== task.rule)) {
      try {
        const pattern = parseRule(result.date, rule)
        // Splitting a series at a later occurrence imposes its own upper bound.
        const shift =
          instance?.original && result.date !== instance.date
            ? distance(instance.original, result.date)
            : 0
        const cutoff = task.until && sumDays(task.until, shift)
        // A skipped date moves along with the series. Do not let an excluded
        // occurrence count as the only matching day in a new repeat pattern.
        let first = pattern.after(new Date(result.date), true)
        while (first && task.skip[sumDays(iso(first), -shift)] === null) {
          first = pattern.after(first)
        }
        const firstDay = first && iso(first)
        if (!validDay(firstDay) || (cutoff && firstDay > cutoff)) {
          setError(
            t(
              'No repeat falls within these dates. Change the start, repeat pattern or end date.',
              'В этом диапазоне нет ни одного повтора. Измените дату начала, правило или дату окончания.',
            ),
          )
          return false
        }
      } catch {
        setError(t('Choose a valid repeat rule and end date.', 'Проверьте повтор и дату окончания.'))
        return false
      }
    }
    return true
  }
  function submit(e?: FormEvent, status?: 'done' | 'open' | 'abandoned', work?: Patch) {
    e?.preventDefault()
    const value = { ...result(), ...work }
    if (!valid(value)) return
    const related = subtasks.append()
    if (instance) {
      const diff = difference(instance, value)
      if (work?.workHistory) diff.workHistory = work.workHistory
      if (rule !== task.rule) diff.rule = rule
      if (status) Object.assign(diff, completion({ ...instance, ...value }, status))
      if (!Object.keys(diff).length && !related) {
        cancel()
        return
      }
      // A repeat may need a second decision. Keep edits until it is applied.
      if (instance.recurring && !nested) stash()
      saveEdit({ occ: instance, patch: diff }, related)
    } else {
      const next = { ...task, ...value, rule }
      add(next, related)
    }
  }
  function leave(action: () => void) {
    stash()
    action()
  }
  function useTemplate(template: Task) {
    if (hasChildren && template.kind !== 'task') {
      setTemplates(false)
      setError(childrenHint)
      return
    }
    const value = applyTemplate(fields, template)
    if (value.kind === 'event' && !value.date) Object.assign(value, timedFields(value, prefs, template))
    room.reset()
    set(value)
    setTags(value.tags.join(', '))
    setStep('')
    setTemplates(false)
    setMore(!!value.notes || !!value.checks.length || !!value.tags.length)
    setError('')
    requestAnimationFrame(() => ref.current?.focus())
  }
  if (child) {
    const workspace = subtasks.workspace()
    const back = () => showChild(undefined)
    return (
      <TaskForm
        host={host}
        key={child.task.id}
        data={workspace}
        state={child}
        canNotify={canNotify}
        close={back}
        add={add}
        change={change}
        clone={(copy, _key, related) => {
          subtasks.stage(withCardChanges({ ...workspace, tasks: [...workspace.tasks, copy] }, related))
          back()
        }}
        open={back}
        update={(next) => update({ ...data, templates: next.templates })}
        remember={remember}
        recalled={recalled}
        nested={{
          action: childAction,
          title: displayTitle(fields).trim() || t('New task', 'Новая задача'),
          done: (next, used) => {
            const drafts = new Map(used)
            if (child.draft && child.instance) drafts.set(child.instance.key, child)
            subtasks.stage(next, drafts)
            const row = next.tasks.find((v) => v.id === child.task.id)
            if (row && !row.parent) setDetachedChild(row.id)
            back()
          },
        }}
      />
    )
  }
  return (
    <>
      <form
        className="editor-form editor-sheet"
        data-has-room={room.meeting ? '' : undefined}
        ref={form}
        onSubmit={submit}
        onChange={() => setError('')}
        onKeyDown={(e) => {
          if (
            e.key === 'Enter' &&
            !e.defaultPrevented &&
            !choiceOpen() &&
            (e.ctrlKey || e.metaKey) &&
            !e.shiftKey &&
            !e.altKey &&
            !e.nativeEvent.isComposing
          ) {
            e.preventDefault()
            e.stopPropagation()
            if (!e.repeat) e.currentTarget.requestSubmit()
          }
        }}
      >
        <EditorSchedule
          expanded={schedule}
          setExpanded={setSchedule}
          focusContent={!focusTitle}
          meetingAction={room.action}
          fields={fields}
          patch={patch}
          rule={repeat}
          setRule={(value) => {
            setError('')
            setRepeat(value)
          }}
          basis={prefs.recurrence}
          canNotify={canNotify}
          leading={
            actions && (
              <IconButton
                className="editor-completion"
                label={closed(fields) ? t('Reopen', 'Вернуть') : t('Complete', 'Завершить')}
                aria-pressed={closed(fields)}
                disabled={stale || !fields.title.trim()}
                onClick={() => {
                  if (form.current?.reportValidity()) submit(undefined, closed(fields) ? 'open' : 'done')
                }}
              >
                {closed(fields) ? <CircleCheck /> : <Circle />}
              </IconButton>
            )
          }
          entry={
            <>
              {(nested || parent || restore) && (
                <div className="editor-relation">
                  {nested || parent ? (
                    <button
                      type="button"
                      tabIndex={0}
                      className="text-button editor-back"
                      aria-label={t('Open parent task', 'Открыть родительскую задачу')}
                      aria-description={parentTitle}
                      onClick={() => {
                        if (nested) form.current?.requestSubmit()
                        else if (parent) leave(() => open(representative(parent)))
                      }}
                    >
                      <ChevronLeft aria-hidden="true" />
                      <span>{parentTitle}</span>
                    </button>
                  ) : (
                    <span className="hint">{t('Independent task', 'Самостоятельная задача')}</span>
                  )}
                  {parent && fields.kind === 'task' ? (
                    <button
                      type="button"
                      tabIndex={0}
                      className="text-button editor-detach"
                      disabled={stale}
                      aria-description={t(
                        'Keep the task and remove its parent link',
                        'Оставить задачу и убрать связь с родителем',
                      )}
                      onClick={() => {
                        setUnlinked(parent)
                        patch({ parent: undefined })
                      }}
                    >
                      <Unlink aria-hidden="true" />
                      {t('Detach', 'Отделить')}
                    </button>
                  ) : (
                    restore && (
                      <button
                        type="button"
                        tabIndex={0}
                        className="text-button editor-detach"
                        disabled={stale}
                        onClick={() => {
                          patch({ parent: restore.id })
                          setUnlinked(undefined)
                        }}
                      >
                        <Link2 aria-hidden="true" />
                        {t('Restore link', 'Вернуть связь')}
                      </button>
                    )
                  )}
                </div>
              )}
              {instance && draft && !stale && (
                <p className="hint" role="status">
                  {t(
                    'Unsaved draft restored. Cancel to discard it.',
                    'Открыт черновик. «Отмена» сбросит изменения.',
                  )}
                </p>
              )}
              <MeetingText text={fields.title} preview={room.meeting?.title}>
                <input
                  ref={ref}
                  required
                  data-focus={focusTitle ? '' : undefined}
                  aria-label={t('Title', 'Название')}
                  className="title-input"
                  maxLength={500}
                  placeholder={
                    fields.kind === 'task'
                      ? t('What needs doing?', 'Что нужно сделать?')
                      : note
                        ? t('Note title', 'Название заметки')
                        : t('Event name', 'Название события')
                  }
                  value={fields.title}
                  onChange={(e) => patch({ title: e.target.value })}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      !e.nativeEvent.isComposing &&
                      !e.ctrlKey &&
                      !e.metaKey &&
                      !e.shiftKey &&
                      !e.altKey
                    ) {
                      e.preventDefault()
                      if (!e.repeat) form.current?.requestSubmit()
                    }
                  }}
                />
              </MeetingText>
              {sourceMail && !nested && (
                <button
                  type="button"
                  className="editor-origin"
                  onClick={() => {
                    stash()
                    sourceMail.open()
                  }}
                >
                  <Mail size={14} />
                  <span className="ellipsis">
                    {t('Source', 'Источник')} · {sourceMail.title}
                  </span>
                  <ArrowUpRight size={14} />
                </button>
              )}
              <MeetingText
                text={fields.notes}
                preview={room.meeting?.preview}
                placeholder={t('Edit description', 'Изменить описание')}
              >
                <textarea
                  ref={description}
                  className="editor-description"
                  value={fields.notes}
                  maxLength={100000}
                  rows={1}
                  aria-label={note ? t('Note text', 'Текст заметки') : t('Notes', 'Заметки')}
                  placeholder={
                    note
                      ? t('Note text', 'Текст заметки')
                      : room.meeting
                        ? t('Add an agenda', 'Добавить повестку')
                        : t('Description', 'Описание')
                  }
                  onChange={(e) => patch({ notes: e.target.value })}
                />
              </MeetingText>
              {room.controls}
              {!note && (more || !!fields.checks.length || !!step) && (
                <EditorChecklist
                  checks={fields.checks}
                  change={(checks) => {
                    // Keep the add field mounted when the last item is removed.
                    if (!checks.length) setMore(true)
                    patch({ checks })
                  }}
                  step={step}
                  setStep={setStep}
                  convert={
                    fields.kind === 'task' && !task.rule && !repeat ? subtasks.convert : undefined
                  }
                  disabled={stale}
                />
              )}
              {fields.kind === 'task' && (
                <EditorSubtasks
                  date={fields.date}
                  tasks={subtasks.view.tasks}
                  owner={task.id}
                  parent={fields.parent}
                  list={instance && task.rule ? task.list : fields.list}
                  link={subtasks.link}
                  items={subtasks.items}
                  pending={pending}
                  setPending={subtasks.setPending}
                  accept={subtasks.accept}
                  toggle={subtasks.toggle}
                  open={openChild}
                  canDock={!!host.dock}
                  stored={host.stored}
                  disabled={stale}
                />
              )}
              {detached && (
                <div className="editor-detached" role="status">
                  <span>
                    {t(
                      '“' + displayTitle(detached) + '” will be a separate task.',
                      '«' + displayTitle(detached) + '» станет самостоятельной задачей.',
                    )}
                  </span>
                  <button
                    type="button"
                    tabIndex={0}
                    className="text-button"
                    disabled={stale}
                    onClick={() => {
                      subtasks.link(detached.id)
                      setDetachedChild(undefined)
                    }}
                  >
                    {t('Restore link', 'Вернуть связь')}
                  </button>
                </div>
              )}
            </>
          }
          actions={
            <>
              <button
                type="button"
                tabIndex={0}
                className="editor-more"
                aria-description={
                  more
                    ? t('Fewer details', 'Свернуть подробности')
                    : note
                      ? t('Tags', 'Теги')
                      : t('Checklist, tags and more', 'Чек-лист, теги и другое')
                }
                aria-expanded={more}
                onClick={() => setMore(!more)}
              >
                <SlidersHorizontal aria-hidden="true" />
                {t('Details', 'Детали')}
                <ChevronDown aria-hidden="true" />
              </button>
              <div className="editor-kind">
                <div className="kinds" role="group" aria-label={t('Entry type', 'Тип записи')}>
                  {(['task', 'note', 'event'] as const).map((v, i) => {
                    const name = [t('Task', 'Задача'), t('Note', 'Заметка'), t('Event', 'Событие')][i]
                    return (
                      <button
                        key={v}
                        type="button"
                        tabIndex={0}
                        aria-label={name}
                        className={fields.kind === v ? 'on' : ''}
                        aria-pressed={fields.kind === v}
                        disabled={(v !== 'task' && hasChildren) || (room.invalid && v === 'note')}
                        aria-description={v !== 'task' && hasChildren ? childrenHint : undefined}
                        onClick={() => {
                          const next = { ...fields, kind: v }
                          if (v === 'note') room.reset()
                          if (v === 'event' && !fields.date)
                            Object.assign(next, timedFields(next, prefs))
                          set(next)
                          ref.current?.focus()
                        }}
                      >
                        {v === 'task' ? <ListTodo /> : v === 'note' ? <FileText /> : <CalendarDays />}
                        <span>{name}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </>
          }
        >
          {' '}
          {more && (
            <EditorDetails
              data={subtasks.view}
              fields={fields}
              patch={patch}
              task={task}
              tags={tags}
              setTags={setTags}
            />
          )}
          {actions && more && (
            <label className="field-pair">
              <span>{t('Status', 'Статус')}</span>
              <AppSelect
                aria-label={t('Status', 'Статус')}
                value={fields.done ? 'done' : fields.abandoned ? 'abandoned' : 'open'}
                onValueChange={(next) =>
                  patch(completion({ ...instance, ...fields }, next as 'done' | 'open' | 'abandoned'))
                }
              >
                <option value="open">{t('Open', 'Открыта')}</option>
                <option value="done">{t('Completed', 'Выполнена')}</option>
                <option value="abandoned">{t('Won’t do', 'Не буду делать')}</option>
              </AppSelect>
            </label>
          )}
        </EditorSchedule>
        {stale && (
          <p role="alert" className="warning editor-message">
            {subtasks.conflict
              ? t(
                  'A subtask changed in another window. Keep this draft and its edits as new entries.',
                  'Подзадача изменилась в другом окне. Черновик и правки можно сохранить отдельными копиями.',
                )
              : t(
                  'This entry changed in another window. Save your draft as a separate entry.',
                  'Запись изменилась в другом окне. Черновик можно сохранить отдельно.',
                )}{' '}
            <button
              type="button"
              tabIndex={0}
              className="text-button"
              onClick={() => {
                if (room.invalid) return
                const draft = result()
                const copy = duplicateTask(draft)
                copy.checks = copy.checks.map((item, i) => ({ ...item, done: draft.checks[i].done }))
                if (!validLocation(copy, data)) {
                  copy.parent = undefined
                  if (!list?.sections?.some((s) => s.id === copy.section)) copy.section = undefined
                }
                clone(
                  { ...copy, rule },
                  instance?.key,
                  copyCardChanges(subtasks.view, task.id, copy, changes, pending),
                )
              }}
            >
              {t('Save as copy', 'Сохранить как копию')}
            </button>
          </p>
        )}
        {error && (
          <p role="alert" className="error editor-message">
            {error}
          </p>
        )}
        {nested && (
          <p className="hint editor-message">
            {t(
              'Changes will be saved with the main task.',
              'Изменения сохранятся вместе с основной задачей.',
            )}
          </p>
        )}
        <footer>
          <ColorPicker
            label={
              note
                ? t('Note color', 'Цвет заметки')
                : fields.kind === 'event'
                  ? t('Event color', 'Цвет события')
                  : t('Task color', 'Цвет задачи')
            }
            fallback={listColor(list)}
            value={fields.color}
            change={(color) => patch({ color })}
          />
          <TaskLocation lists={data.lists} original={instance?.list} fields={fields} patch={patch} />
          <EditorActions
            invalid={room.invalid}
            stale={stale}
            templates={() => setTemplates(true)}
            sessions={
              actions && !instance.recurring && !rule && !task.source && !nested && !closed(fields)
                ? () => {
                    if (form.current?.reportValidity() && valid(result())) setShowSessions(true)
                  }
                : undefined
            }
            duplicate={instance ? () => leave(() => clone(duplicateTask(result()))) : undefined}
            remove={instance ? removeEntry : undefined}
          />
          <button type="button" tabIndex={0} className="plain editor-cancel" onClick={requestCancel}>
            {t('Cancel', 'Отмена')}
          </button>
          <button
            type="submit"
            tabIndex={0}
            className="primary"
            disabled={stale || !fields.title.trim() || room.invalid}
          >
            {nested ? t('Done', 'Готово') : instance ? t('Save', 'Сохранить') : t('Create', 'Создать')}
          </button>
        </footer>
      </form>
      {showSessions && (
        <WorkSessions
          task={{ ...task, ...result() }}
          sessions={data.sessions}
          stale={stale}
          close={() => setShowSessions(false)}
          save={(work, done) => {
            setShowSessions(false)
            submit(undefined, done ? 'done' : undefined, work)
          }}
        />
      )}
      {scope && (
        <ScopeEditor
          edit={scope.edit}
          warning={
            stale
              ? t('This task changed. Return to the card.', 'Задача изменилась. Вернитесь в карточку.')
              : error
          }
          first={firstOpen(task, scope.edit.occ.original)}
          close={() => {
            setScope(undefined)
            setError('')
          }}
          apply={(choice) => saveEdit(scope.edit, scope.related, choice)}
        />
      )}
      {discard && (
        <Sheet
          small
          title={t('Discard changes?', 'Отменить изменения?')}
          close={() => setDiscard(false)}
        >
          <div className="dialog-content">
            <p className="hint">
              {nested
                ? t(
                    'The parent draft will stay open.',
                    'Черновик родительской задачи останется открытым.',
                  )
                : t(
                    'Unsaved changes to this task and its subtasks will be lost.',
                    'Несохранённые правки задачи и её подзадач пропадут.',
                  )}
            </p>
          </div>
          <footer>
            <button
              type="button"
              tabIndex={0}
              data-focus
              className="plain"
              onClick={() => setDiscard(false)}
            >
              {t('Keep editing', 'Продолжить правку')}
            </button>
            <button type="button" tabIndex={0} className="danger" onClick={cancel}>
              {t('Discard', 'Не сохранять')}
            </button>
          </footer>
        </Sheet>
      )}
      {templates && (
        <TemplateLibrary
          data={data}
          content={result()}
          close={() => setTemplates(false)}
          update={update}
          use={instance ? undefined : useTemplate}
        />
      )}
      {removeDraft && instance && (
        <Sheet small title={t('Remove draft?', 'Удалить черновик?')} close={() => setRemoveDraft(false)}>
          <div className="dialog-content">
            <b className="editor-wrap">{displayTitle(instance)}</b>
            <p className="hint">
              {t(
                'This new subtask has not been saved. Removing it will not put it in Trash.',
                'Новая подзадача ещё не сохранена. При удалении она не попадёт в корзину.',
              )}
            </p>
          </div>
          <footer>
            <button type="button" tabIndex={0} className="plain" onClick={() => setRemoveDraft(false)}>
              {t('Keep', 'Оставить')}
            </button>
            <button
              type="button"
              tabIndex={0}
              className="danger"
              disabled={stale || unsavedChildren}
              onClick={() => saveEdit({ occ: instance, patch: null })}
            >
              {t('Delete entry', 'Удалить запись')}
            </button>
          </footer>
        </Sheet>
      )}
    </>
  )
}

type ScopeRequest =
  { edit: Edit; first: boolean } | { item: Occurrence; choices: Scope[]; title: string; detail?: string }

function ScopeTimes({ occ, patch }: Edit) {
  const { t, format, time, when } = useText()
  const next = patch && { ...occ, ...patch }
  if (!next || (occ.date === next.date && occ.start === next.start && occ.duration === next.duration))
    return <TaskTime item={occ} />

  const year = today().slice(0, 4)
  const date = (day: string) =>
    format(day, {
      day: 'numeric',
      month: 'short',
      ...(day.slice(0, 4) !== year ? { year: 'numeric' } : {}),
    })
  function interval(fields: Fields) {
    const { date: day, start, duration } = fields
    if (!day) return when(null)
    const last = endDate(fields)!
    if (start === null)
      return date(day) + (day === last ? '' : ' – ' + date(last)) + ' · ' + t('All day', 'Весь день')
    const from = date(day) + ' · ' + time(start)
    if (!duration) return from
    const to = time(start + duration)
    return day === last ? (
      from + '–' + to
    ) : (
      <>
        <span>{from}</span> –{' '}
        <span>
          {date(last)} · {to}
        </span>
      </>
    )
  }
  return (
    <dl className="scope-times">
      <dt>{t('Before', 'Было')}</dt>
      <dd>{interval(occ)}</dd>
      <dt>{t('After', 'Стало')}</dt>
      <dd>{interval(next)}</dd>
    </dl>
  )
}

export function ScopeEditor({
  warning,
  apply,
  close,
  ...request
}: ScopeRequest & {
  warning?: string
  apply: (scope: Scope) => void
  close: () => void
}) {
  const { t } = useText()
  const quick = 'choices' in request
  const item = quick ? request.item : request.edit.occ
  const choices: [Scope, typeof Circle, string][] = [
    ['one', Circle, t('Only this occurrence', 'Только этот повтор')],
    ['following', ListEnd, t('This and following', 'Этот и следующие')],
    ['all', Repeat2, t('Entire series', 'Вся серия')],
  ]
  const available = choices.filter(([scope]) => {
    if (quick) return request.choices.includes(scope)
    if (scope === 'following') return !request.first
    if (scope === 'one')
      return request.edit.patch?.rule === undefined || request.edit.patch.date === null
    return true
  })
  return (
    <Sheet
      title={
        quick
          ? request.title
          : request.edit.patch === null
            ? t('Which occurrences should be deleted?', 'Какие повторы удалить?')
            : t('Change repeating entry', 'Изменение серии')
      }
      close={close}
      small
    >
      <div className="dialog-content editor-scope editor-sheet">
        <b className="editor-wrap">{displayTitle(item)}</b>
        {quick ? <TaskTime item={item} absoluteDate /> : <ScopeTimes {...request.edit} />}
        {quick && request.detail && <span className="editor-wrap">{request.detail}</span>}
        {warning && (
          <p role="alert" className="warning">
            {warning}
          </p>
        )}
        {available.map(([scope, Icon, label], index) => (
          <button
            key={scope}
            className="secondary"
            data-focus={quick && index === 0 ? '' : undefined}
            onClick={() => apply(scope)}
          >
            <Icon />
            {label}
            <ChevronRight />
          </button>
        ))}
      </div>
      <footer>
        <button className="plain" onClick={close}>
          {t('Cancel', 'Отмена')}
        </button>
      </footer>
    </Sheet>
  )
}
function MarkPicker({ value, choose }: { value: Mark; choose: (m: Mark) => void }) {
  const { t } = useText()
  const labels = [
    t('Solid', 'Сплошная'),
    t('Double', 'Двойная'),
    t('Dashes', 'Штрихи'),
    t('Dots', 'Точки'),
    t('Hatching', 'Штриховка'),
  ]
  return (
    <div className="marks" role="group" aria-label={t('Marker style', 'Вид метки')}>
      {MARKS.map((m, i) => (
        <button
          type="button"
          key={m}
          aria-label={labels[i]}
          aria-pressed={value === m}
          onClick={() => choose(m)}
        >
          <MarkSample mark={m} />
        </button>
      ))}
    </div>
  )
}
type RemoveListProps = Basic & { list: List; remove: (destination: string) => void }

function ConfirmListRemoval({ data, list, close, remove }: RemoveListProps) {
  const { t } = useText()
  const targets = listDestinations(data, list.id)
  const [destination, select] = useState(targets[0]?.id)
  const target = targets.find((l) => l.id === destination)
  const contents = useMemo(() => listContents(data, list.id), [data, list.id])
  const [initial] = useState(contents)
  const stale =
    !target ||
    !sameRecord(
      list,
      data.lists.find((l) => l.id === list.id),
    ) ||
    !sameRecord(contents, initial)
  const transfer =
    contents.count ||
    contents.linked ||
    list.sections?.length ||
    data.settings[0].defaultListId === list.id
  return (
    <Sheet title={t('Delete list?', 'Удалить список?')} close={close} small>
      <div className="editor-controls editor-list editor-sheet list-removal-sheet">
        <div className="dialog-content list-removal">
          <strong>{listLabel(list)}</strong>
          {stale ? (
            <p className="warning" role="alert">
              {t(
                'The lists changed in another window. Reopen this list.',
                'Списки изменились в другом окне. Откройте список заново.',
              )}
            </p>
          ) : transfer ? (
            <>
              <p>
                {contents.count > 0 &&
                  t(
                    `Entries to move — ${contents.count}. `,
                    `Записей для переноса — ${contents.count}. `,
                  )}
                {t(
                  'Sections and all tasks will be kept, including completed ones.',
                  'Секции и все задачи сохранятся, включая выполненные.',
                )}
              </p>
              <label>
                {t('Move to', 'Перенести в')}
                <AppSelect
                  aria-label={t('Move to', 'Перенести в')}
                  value={destination}
                  onValueChange={select}
                >
                  {targets.map((l) => (
                    <option key={l.id} value={l.id} data-color={listColor(l)}>
                      {listLabel(l)}
                    </option>
                  ))}
                </AppSelect>
              </label>
              {contents.sources && (
                <p className="hint">
                  {t(
                    'Linked sources will use the selected list.',
                    'Связанные источники перейдут в выбранный список.',
                  )}
                </p>
              )}
              {data.settings[0].defaultListId === list.id && (
                <p className="hint">
                  {t(
                    'The selected list will become the default.',
                    'Выбранный список станет основным для новых задач.',
                  )}
                </p>
              )}
            </>
          ) : (
            <p>{t('This list is empty.', 'Этот список пуст.')}</p>
          )}
        </div>
        <footer>
          <button type="button" className="plain" data-focus onClick={close}>
            {t('Cancel', 'Отмена')}
          </button>
          <button
            type="button"
            className="primary confirm-list-removal"
            disabled={stale}
            onClick={() => remove(destination)}
          >
            {t('Delete list', 'Удалить список')}
          </button>
        </footer>
      </div>
    </Sheet>
  )
}

export function ListEditor({
  data,
  list,
  close,
  save,
  remove,
}: RemoveListProps & { save: (item: List) => void }) {
  const { t } = useText()
  const [item, setItem] = useState(list)
  const [confirm, setConfirm] = useState(false)
  const [editing] = useState(() => data.lists.some((l) => l.id === item.id))
  const current = data.lists.find((l) => l.id === item.id)
  const stale = editing && (!current || !sameRecord(list, current))
  const lastActive = !!item.archived && !data.lists.some((l) => !l.archived && l.id !== item.id)
  const canSave = !stale && !lastActive && !!item.title.trim()
  const canRemove = editing && listDestinations(data, list.id).length > 0
  if (confirm)
    return <ConfirmListRemoval data={data} list={list} remove={remove} close={() => setConfirm(false)} />
  return (
    <Sheet
      title={editing ? t('List settings', 'Настройки списка') : t('New list', 'Новый список')}
      close={close}
      small
    >
      <form
        className="editor-controls editor-list editor-sheet"
        onSubmit={(e) => {
          e.preventDefault()
          if (canSave)
            save({ ...item, title: item.title.trim(), folder: item.folder?.trim() || undefined })
        }}
      >
        <div className="dialog-content">
          <input
            data-focus
            className="title-input"
            aria-label={t('Name', 'Название')}
            required
            maxLength={160}
            placeholder={t('List name', 'Название списка')}
            value={item.title}
            onChange={(e) => setItem({ ...item, title: e.target.value })}
          />
          <div className="field-pair">
            <span>
              <span
                className="editor-sample"
                role="img"
                aria-label={t('Color', 'Цвет') + ' ' + listColor(item)}
                style={{ backgroundColor: listColor(item) }}
              />
              {t('Color', 'Цвет')}
            </span>
            <ColorPicker
              inline
              label={t('List color', 'Цвет списка')}
              fallback={listColor({ ...item, color: undefined })}
              value={item.color}
              change={(color) => setItem({ ...item, color })}
            />
          </div>
          <label className="field-pair">
            <span>{t('Folder', 'Папка')}</span>
            <SuggestInput
              items={Array.from(
                new Set([
                  ...(data.settings[0].savedFolders || []),
                  ...data.lists.flatMap((l) => (l.folder ? [l.folder] : [])),
                ]),
              )}
              aria-label={t('Folder', 'Папка')}
              maxLength={120}
              value={item.folder || ''}
              placeholder={t('Optional', 'Необязательно')}
              onValueChange={(next) => setItem({ ...item, folder: next })}
            />
          </label>
          <div className="field-pair">
            <span>{t('Marker', 'Метка')}</span>
            <MarkPicker value={item.mark} choose={(mark) => setItem({ ...item, mark })} />
          </div>
          {TIME_BLOCKS_ENABLED && (
            <details>
              <summary>{t('Automatic blocks', 'Автоматические блоки')}</summary>
              <p className="hint">
                {t(
                  'Group adjacent entries using a preset. Individual times stay unchanged.',
                  'Группировка по правилу сохраняет время отдельных записей.',
                )}
              </p>
              <AppSelect
                aria-label={t('Automatic blocks', 'Автоматические блоки')}
                value={item.role}
                onValueChange={(next) => setItem({ ...item, role: next as List['role'] })}
              >
                <option value="regular">{t('No automatic blocks', 'Без группировки')}</option>
                <option value="english">
                  {t('English · adjacent lessons', 'Английский · соседние уроки')}
                </option>
                <option value="college">
                  {t('College · classes and breaks', 'Колледж · занятия и перемены')}
                </option>
                <option value="sport">{t('Gym · workouts', 'Зал · тренировки')}</option>
                <option value="routine">
                  {t('Gym · travel and preparation', 'Зал · дорога и сборы')}
                </option>
              </AppSelect>
            </details>
          )}
          {editing && (item.archived || data.lists.some((l) => !l.archived && l.id !== item.id)) && (
            <label className="toggle">
              <input
                type="checkbox"
                checked={!!item.archived}
                onChange={(e) => setItem({ ...item, archived: e.target.checked, hidden: false })}
              />
              {t('Archive this list', 'Отправить список в архив')}
            </label>
          )}
          {item.archived && (
            <p className="hint">
              {t(
                'Clear the checkbox to restore this list. Completed entries stay in the calendar history.',
                'Снимите отметку, чтобы вернуть список из архива. Выполненные дела останутся в истории календаря.',
              )}
            </p>
          )}
          {stale && (
            <p className="warning" role="alert">
              {t(
                'This list has changed in another window. Reopen it before saving.',
                'Список изменился в другом окне. Откройте его заново перед сохранением.',
              )}
            </p>
          )}
          {editing && !canRemove && !stale && (
            <p className="hint">
              {list.id === 'inbox'
                ? t(
                    'This built-in list can be renamed or hidden.',
                    'Этот встроенный список можно переименовать или скрыть.',
                  )
                : t(
                    'Add another active list before deleting this one.',
                    'Чтобы удалить этот список, сначала добавьте другой.',
                  )}
            </p>
          )}
          {lastActive && (
            <p className="warning" role="alert">
              {t('Keep at least one active list.', 'Оставьте хотя бы один открытый список.')}
            </p>
          )}
        </div>
        <footer>
          {canRemove && (
            <button
              type="button"
              className="plain remove-list"
              aria-label={t('Delete list', 'Удалить список')}
              disabled={stale}
              onClick={() => setConfirm(true)}
            >
              <Trash2 aria-hidden />
              {t('Delete', 'Удалить')}
            </button>
          )}
          <button className="plain" type="button" onClick={close}>
            {t('Cancel', 'Отмена')}
          </button>
          <button className="primary" disabled={!canSave}>
            {t('Save', 'Сохранить')}
          </button>
        </footer>
      </form>
    </Sheet>
  )
}

export function BlockEditor({
  data,
  zone,
  initial,
  items,
  edit,
  close,
  save,
  remove,
}: Basic & {
  zone: Zone | null
  initial: Block
  items: Occurrence[]
  save: (v: Block, move: boolean, visible: Occurrence[]) => void
  edit: (zone: Zone) => void
  remove: () => void
}) {
  const { t, when } = useText()
  const [block, set] = useState(initial)
  const [move, setMove] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const changed = !!zone && (zone.start !== block.start || zone.date !== block.date)
  const remembered = useRef<string[] | null>(initial.members)
  const preview = useMemo(
    () => previewBlock(data, zone, block, items, move),
    [data, zone, block, items, move],
  )
  const existing = useMemo(() => (zone ? [] : zonesForDay(data, block.date)), [data, zone, block.date])
  const stale = useMemo(() => changedBlock(data, zone, initial), [data, zone, initial])
  const list = data.lists.find((l) => l.id === block.list && !l.archived)
  const { selected, outside, unavailable, rows: all, moved, unselected } = preview
  const patch = (p: Partial<Block>) => set((old) => ({ ...old, ...p }))
  const isValid =
    !!block.title.trim() && preview.safe && !!list && !stale && !(preview.shift && unavailable.length)
  function label(o: Occurrence) {
    const from = o.date !== block.date && o.date ? when(o.date) + ' · ' : ''
    return from + timeLabel(o.start!, o.duration)
  }
  return (
    <Sheet
      title={zone ? t('Edit time block', 'Изменить блок') : t('New time block', 'Новый блок')}
      close={close}
    >
      <form
        className="editor-controls editor-block editor-sheet"
        onSubmit={(e) => {
          e.preventDefault()
          if (isValid) save({ ...block, title: block.title.trim() }, preview.shift, all)
        }}
      >
        <div className="editor-bar">
          <ColorPicker
            label={t('Block color', 'Цвет блока')}
            value={block.color}
            fallback={listColor(list)}
            change={(color) => patch({ color })}
          />
          <AppSelect
            className="editor-list-choice"
            aria-label={t('List', 'Список')}
            aria-description={list ? listLabel(list) : t('Choose a list', 'Выберите список')}
            value={block.list}
            onValueChange={(next) => patch({ list: next })}
          >
            {data.lists
              .filter((l) => !l.archived)
              .map((l) => (
                <option key={l.id} value={l.id} data-color={listColor(l)}>
                  {listLabel(l)}
                </option>
              ))}
          </AppSelect>
          <AppSelect
            className="editor-layer-choice"
            aria-label={t('Layer', 'Слой')}
            value={block.layer}
            onValueChange={(next) => patch({ layer: Number(next) as Layer })}
          >
            {data.settings[0].names.map((l, i) => (
              <option key={i} value={i + 1}>
                {l}
              </option>
            ))}
          </AppSelect>
        </div>
        <div className="dialog-content">
          <input
            className="title-input"
            required
            data-focus
            placeholder={t('Block name', 'Название блока')}
            aria-label={t('Block name', 'Название блока')}
            maxLength={160}
            value={block.title}
            onChange={(e) => patch({ title: e.target.value })}
          />
          {existing.length > 0 && (
            <details className="editor-saved-blocks">
              <summary>
                {t('Edit a block on this day', 'Изменить блок за этот день')} · {existing.length}
              </summary>
              {existing.map((b) => (
                <button type="button" className="editor-child" key={b.id} onClick={() => edit(b)}>
                  <span>{b.title}</span>
                  <small>
                    {clock(b.start)}–{clock(b.end)}
                  </small>
                </button>
              ))}
            </details>
          )}
          <div className="control-row editor-block-time">
            <DateField
              aria-label={t('Block date', 'Дата блока')}
              value={block.date}
              min="1900-01-01"
              max="2200-12-31"
              required
              onDateChange={(date) => patch({ date })}
            />
            <input
              type="time"
              aria-label={t('Block start', 'Начало блока')}
              required
              value={clock(block.start)}
              onChange={(e) => {
                if (e.target.value) patch({ start: mins(e.target.value) })
              }}
            />
            <span>–</span>
            <input
              type="time"
              aria-label={t('Block end', 'Конец блока')}
              required
              value={clock(block.end)}
              onChange={(e) => {
                if (e.target.value) patch({ end: mins(e.target.value) || 1440 })
              }}
            />
          </div>
          {block.end <= block.start && (
            <p className="error">
              {t(
                'Choose an end later on the same day.',
                'Конец должен быть позже начала в тот же день.',
              )}
            </p>
          )}
          <details>
            <summary>
              <MarkSample mark={block.mark || list?.mark || MARKS[0]} />{' '}
              {t('Block marker', 'Метка блока')}
            </summary>
            <MarkPicker
              value={block.mark || list?.mark || MARKS[0]}
              choose={(mark) => patch({ mark })}
            />
            <button type="button" className="text-button" onClick={() => patch({ mark: undefined })}>
              {t('Use list marker', 'Использовать метку списка')}
            </button>
          </details>
          <strong>
            {t('Included tasks', 'Задачи в блоке')} · {selected.size}
          </strong>
          <label className="toggle">
            <input
              type="checkbox"
              checked={block.members === null}
              onChange={(e) => {
                if (e.target.checked) remembered.current = block.members
                patch({ members: e.target.checked ? null : (remembered.current ?? preview.auto) })
              }}
            />
            {t(
              'Automatically include tasks within these hours',
              'Подбирать дела в границах блока автоматически',
            )}
          </label>
          {block.members === null && (
            <>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={!block.allLists}
                  onChange={(e) => patch({ allLists: !e.target.checked })}
                />
                {t('Only include tasks from the selected list', 'Только из выбранного списка')}
              </label>
              {!!selected.size && (
                <div className="members editor-members">
                  {moved
                    .filter((o) => selected.has(o.key))
                    .map((o) => (
                      <div key={o.key}>
                        {label(o)} · {displayTitle(o)}
                      </div>
                    ))}
                </div>
              )}
              {!selected.size && (
                <p className="hint">
                  {t(
                    'Nothing fits this block on the chosen layer yet.',
                    'На выбранном слое пока нет подходящих дел.',
                  )}
                </p>
              )}
            </>
          )}
          {block.members !== null && (
            <div className="members editor-members">
              {all.map((o, index) => (
                <label className="toggle" key={o.key}>
                  <input
                    type="checkbox"
                    checked={selected.has(o.key)}
                    onChange={(e) =>
                      patch({
                        members: e.target.checked
                          ? [...selected, o.key]
                          : [...selected].filter((k) => k !== o.key),
                      })
                    }
                  />
                  <span>
                    {label(o)}
                    {preview.shift && selected.has(o.key) ? ' → ' + label(moved[index]) : ''} ·{' '}
                    {displayTitle(o)}
                  </span>
                </label>
              ))}
              {!all.length && (
                <p className="hint">
                  {t('No timed entries on this day yet.', 'Пока нет записей со временем.')}
                </p>
              )}
            </div>
          )}
          {zone && changed && (
            <label className="toggle">
              <input type="checkbox" checked={move} onChange={(e) => setMove(e.target.checked)} />
              {t('Move the included entries with the block', 'Перенести содержимое вместе с блоком')}
            </label>
          )}
          <p className="hint">
            {move && changed
              ? t(
                  'Moves the selected entries by the same amount. Durations stay unchanged.',
                  'Время сдвинется у выбранных записей. Длительность сохранится.',
                )
              : t(
                  'Only the block changes. Entry times will stay the same.',
                  'Изменится только блок. Время записей останется прежним.',
                )}
          </p>
          {outside.length > 0 && (
            <p className="warning">
              {t('Outside these hours — ', 'За границами блока — ')}
              {outside.map(displayTitle).join(', ')}
            </p>
          )}
          {!!unselected.length && (
            <p className="warning">
              {t('No longer included — ', 'Больше не входят в блок — ')}
              {unselected.map(displayTitle).join(', ')}
            </p>
          )}
          {!!unavailable.length && (
            <div className="warning">
              {t(
                'Some entries are no longer available. Review the selection before moving this block.',
                'Часть записей недоступна. Перед переносом проверьте состав блока.',
              )}
              <button
                type="button"
                className="text-button"
                onClick={() =>
                  patch({ members: [...selected].filter((key) => !unavailable.includes(key)) })
                }
              >
                {t('Exclude missing entries', 'Исключить недоступные записи')}
              </button>
            </div>
          )}
          {stale && (
            <p className="warning" role="alert">
              {t(
                'This block changed elsewhere. Reopen it to edit.',
                'Блок изменился в другом окне. Откройте его заново.',
              )}
            </p>
          )}
          {!list && (
            <p className="warning" role="alert">
              {t('Choose an active list.', 'Выберите доступный список.')}
            </p>
          )}
          {confirm && (
            <div className="danger-box">
              {t('Keep the tasks and remove the block?', 'Убрать блок и оставить все задачи?')}{' '}
              <button type="button" className="danger" disabled={stale} onClick={remove}>
                {t('Remove block', 'Убрать блок')}
              </button>
            </div>
          )}
        </div>
        <footer>
          {zone && (
            <IconButton
              label={t('Remove block', 'Убрать блок')}
              className="remove"
              onClick={() => setConfirm(true)}
            >
              <Trash2 />
            </IconButton>
          )}
          <span className="spacer" />
          <button type="button" className="plain" onClick={close}>
            {t('Cancel', 'Отмена')}
          </button>
          <button className="primary" disabled={!isValid}>
            {t('Save block', 'Сохранить блок')}
          </button>
        </footer>
      </form>
    </Sheet>
  )
}
