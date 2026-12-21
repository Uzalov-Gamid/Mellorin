import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  ArrowLeft,
  CalendarDays,
  CalendarX2,
  CalendarSearch,
  Check,
  CircleCheck,
  ChevronRight,
  Copy,
  CopyPlus,
  ExternalLink,
  FileText,
  Hash,
  Link2,
  List as ListIcon,
  ListTodo,
  ListTree,
  Sun,
  Sunrise,
  Trash2,
} from 'lucide-react'
import { type Snapshot, type Occurrence, sumDays, today } from './model'
import { closed, taskRef } from './lists'
import type { TaskActions } from './taskActions'
import { useText } from './ui'
import { applyBulk, BulkError, type BulkAction } from './toolsBulk'
import { BulkEditor } from './toolsEditor'
import { copyText } from './clipboard'
import { PriorityPicker } from './PriorityPicker'
import { isSingle } from './model'
import { MenuScope, type MenuAction } from './MenuScope'
import { TaskMoveMenu } from './TaskMoveMenu'
import { TaskTags, type TagAction } from './TaskTags'

type MenuPage = 'main' | 'tags' | 'move'
const emptyTags: TagAction = { kind: 'tags', add: [], remove: [] }
type Shared = { data: Snapshot; actions: TaskActions; close: () => void }

export function TaskMenu({
  item,
  x,
  y,
  data,
  actions: a,
  close,
}: Shared & { item: Occurrence; x: number; y: number }) {
  const { t, ru } = useText()
  const ref = useRef<HTMLDivElement>(null)
  const [page, setPage] = useState<MenuPage>('main')
  const [failed, setFailed] = useState('')
  const [bulk, setBulk] = useState<BulkAction | null>(null)
  const [moveList, setMoveList] = useState<string>()
  const [tags, setTags] = useState(emptyTags)
  const [pending, setPending] = useState<MenuAction>()
  const focus = useRef(document.activeElement)
  const names: Record<MenuPage, string> = {
    main:
      item.kind === 'note'
        ? t('Note actions', 'Действия с заметкой')
        : t('Task actions', 'Действия с задачей'),
    tags: t('Tags', 'Теги'),
    move: t('Move to list', 'Перенести в список'),
  }
  function restore() {
    const prev = focus.current
    if (prev instanceof HTMLElement && prev.isConnected) prev.focus({ preventScroll: true })
  }
  function leave() {
    close()
    restore()
  }
  function go(fn: () => void) {
    leave()
    fn()
  }
  function back() {
    if (page === 'main') {
      leave()
      return
    }
    setFailed('')
    if (moveList) {
      const previous = moveList
      setMoveList(undefined)
      requestAnimationFrame(() => {
        const lists = ref.current?.querySelectorAll<HTMLButtonElement>('[data-move-list]')
        if (lists)
          Array.from(lists)
            .find((b) => b.dataset.moveList === previous)
            ?.focus()
      })
      return
    }
    setTags(emptyTags)
    setPage('main')
    requestAnimationFrame(() =>
      ref.current?.querySelector<HTMLButtonElement>('[data-branch="' + page + '"]')?.focus(),
    )
  }
  useLayoutEffect(() => {
    // Sheet remembers the active element before it opens a modal dialog.
    if (pending || bulk) return restore()
    const el = ref.current
    if (!el) return
    const position = () => {
      const box = el.getBoundingClientRect()
      el.style.left = Math.max(6, Math.min(x, window.innerWidth - box.width - 6)) + 'px'
      el.style.top = Math.max(6, Math.min(y, window.innerHeight - box.height - 6)) + 'px'
    }
    position()
    const first =
      page === 'main'
        ? '[data-open]'
        : page === 'tags'
          ? 'input'
          : moveList
            ? '[aria-checked="true"]'
            : '[aria-current="true"]'
    el.scrollTop = 0
    const entry =
      el.querySelector<HTMLElement>(first) ||
      el.querySelector<HTMLElement>('[data-move-list], [data-move-section], [data-open]') ||
      el.querySelector('button')
    entry?.focus({ preventScroll: true })
    entry?.scrollIntoView({ block: 'nearest' })
    const observer = new ResizeObserver(position)
    observer.observe(el)
    window.addEventListener('resize', position)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
    }
  }, [page, moveList, x, y, pending, bulk])
  useEffect(() => {
    if (bulk || pending) return
    const dismiss = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close()
    }
    window.addEventListener('pointerdown', dismiss, true)
    return () => window.removeEventListener('pointerdown', dismiss, true)
  }, [bulk, pending, close])
  function keys(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing || e.defaultPrevented) return
    const active = e.target as HTMLElement
    if (active instanceof HTMLInputElement && !['ArrowUp', 'ArrowDown', 'Escape', 'Tab'].includes(e.key))
      return
    if (e.key === 'Tab' && page !== 'tags') {
      close()
      return
    }
    if (
      !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape', 'Home', 'End', 'Tab'].includes(
        e.key,
      )
    )
      return
    e.preventDefault()
    e.stopPropagation()
    const group = active.closest('.quick-dates, .priority-menu')
    if (group && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const row = Array.from(group.querySelectorAll<HTMLElement>('button:enabled'))
      const i = row.indexOf(active) + (e.key === 'ArrowLeft' ? -1 : 1)
      row[(i + row.length) % row.length]?.focus()
      return
    }
    if (e.key === 'Escape' || e.key === 'ArrowLeft') return back()
    if (e.key === 'ArrowRight') {
      if (active.dataset.branch) active.click()
      return
    }
    // Up and down visit each row once. Sideways arrows explore the quick actions.
    const options = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input'))
    const rows = options.filter((button) => {
      const strip = button.closest('.quick-dates, .priority-menu')
      if (!strip) return true
      if (strip === group) return button === active
      return button === (strip.querySelector('[aria-checked="true"]') || strip.querySelector('button'))
    })
    const step = e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey) ? -1 : 1
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : rows.indexOf(active) + step
    rows[(next + rows.length) % rows.length]?.focus()
  }
  async function copy(value: string) {
    if (await copyText(value)) leave()
    else
      setFailed(
        t(
          'Copy unavailable. Select text in the editor.',
          'Не удалось скопировать. Выделите текст в редакторе.',
        ),
      )
  }
  function commit(op: MenuAction) {
    if (
      (op.kind === 'priority' && op.value === item.priority) ||
      (op.kind === 'date' && op.date === item.date)
    )
      return leave()
    if (item.recurring && !isSingle(data, item)) {
      setPending(op)
      return
    }
    try {
      const next = applyBulk(data, [item], op)
      a.commit(
        next,
        op.kind === 'remove'
          ? t('Moved to Trash', 'Перемещено в корзину')
          : op.kind === 'duplicate'
            ? t('Duplicated', 'Копия создана')
            : t('Changes saved', 'Изменения сохранены'),
      )
      leave()
    } catch (error) {
      setFailed(
        error instanceof BulkError
          ? ru
            ? error.ru
            : error.en
          : t('Could not save.', 'Не удалось сохранить.'),
      )
    }
  }
  if (pending) return <MenuScope data={data} item={item} action={pending} actions={a} close={leave} />
  if (bulk) return <BulkEditor data={data} actions={a} items={[item]} close={leave} initial={bulk} />
  const hasChildren = data.tasks.some((task) => task.parent === item.id)
  const destination = moveList && data.lists.find((l) => l.id === moveList)?.title
  const dates = [
    { label: t('Today', 'Сегодня'), icon: <Sun />, run: () => commit({ kind: 'date', date: today() }) },
    {
      label: t('Tomorrow', 'Завтра'),
      icon: <Sunrise />,
      run: () => commit({ kind: 'date', date: sumDays(today(), 1) }),
    },
    {
      label: t('In 7 days', 'Через 7 дней'),
      icon: <b>+7</b>,
      run: () => commit({ kind: 'date', date: sumDays(today(), 7) }),
    },
    {
      label: t('Date and time', 'Дата и время'),
      icon: <CalendarDays />,
      run: () => setBulk({ kind: 'date', date: item.date || today() }),
    },
    {
      label: t('Clear date', 'Убрать дату'),
      icon: <CalendarX2 />,
      run: () => setBulk({ kind: 'clear' }),
      disabled: !item.date,
    },
  ]
  return (
    <div
      className="tools-menu"
      role="menu"
      aria-label={destination || names[page]}
      ref={ref}
      onKeyDown={keys}
      onContextMenu={(e) => e.preventDefault()}
    >
      {page !== 'main' && (
        <button role="menuitem" aria-label={t('Back', 'Назад')} onClick={back}>
          <ArrowLeft />
          <span className="ellipsis">{destination || names[page]}</span>
        </button>
      )}
      {page === 'move' ? (
        <TaskMoveMenu data={data} item={item} listId={moveList} openList={setMoveList} commit={commit} />
      ) : page === 'tags' ? (
        <>
          <TaskTags data={data} items={[item]} action={tags} change={setTags} menu />
          <button
            role="menuitem"
            className="apply-tags"
            disabled={!tags.add.length && !tags.remove.length}
            onClick={() => commit(tags)}
          >
            <Check />
            {t('Apply tags', 'Применить теги')}
          </button>
        </>
      ) : (
        <>
          <div className="quick-dates" role="group" aria-label={t('Schedule', 'Расписание')}>
            {dates.map(({ label, icon, run, disabled }) => (
              <button
                key={label}
                role="menuitem"
                aria-label={label}
                title={label}
                onClick={run}
                disabled={disabled}
              >
                {icon}
              </button>
            ))}
          </div>
          <PriorityPicker
            variant="menu"
            value={item.priority}
            onChange={(value) => commit({ kind: 'priority', value })}
          />
          <hr />
          <button role="menuitem" data-open onClick={() => go(() => a.open(item))}>
            <FileText />
            {t('Open', 'Открыть')}
          </button>
          <button role="menuitem" onClick={() => go(() => a.inspect(item))}>
            <ExternalLink />
            {t('Open in new window', 'Открыть в новом окне')}
          </button>
          {item.date && (
            <button role="menuitem" onClick={() => go(() => a.jump(item))}>
              <CalendarSearch />
              {t('Show on calendar', 'Показать в календаре')}
            </button>
          )}
          <hr />
          {item.kind === 'task' && (
            <button role="menuitem" onClick={() => go(() => a.complete(item))}>
              <CircleCheck />
              {closed(item) ? t('Reopen', 'Вернуть') : t('Complete', 'Завершить')}
            </button>
          )}
          <button
            role="menuitem"
            data-branch="tags"
            aria-haspopup="menu"
            onClick={() => setPage('tags')}
          >
            <Hash />
            {names.tags}
            <ChevronRight />
          </button>
          {data.lists.some(
            (l) => !l.archived && (l.id !== item.list || (l.sections?.length || 0) > 1),
          ) && (
            <button
              role="menuitem"
              data-branch="move"
              aria-haspopup="menu"
              onClick={() => setPage('move')}
            >
              <ListIcon />
              {names.move}
              <ChevronRight />
            </button>
          )}
          {item.kind === 'task' && (
            <button
              role="menuitem"
              onClick={() =>
                go(() =>
                  a.compose({
                    list: item.list,
                    section: item.section,
                    parent: item.id,
                    kind: 'task',
                    date: null,
                    start: null,
                  }),
                )
              }
            >
              <ListTree />
              {t('Add subtask', 'Добавить подзадачу')}
            </button>
          )}
          <button role="menuitem" onClick={() => go(() => a.bulk([item]))}>
            <ListTodo />
            {t('More actions', 'Другие действия')}
          </button>
          <hr />
          <button role="menuitem" onClick={() => commit({ kind: 'duplicate' })}>
            <CopyPlus />
            {t('Duplicate', 'Дублировать')}
          </button>
          <button role="menuitem" onClick={() => void copy(item.title)}>
            <Copy />
            {t('Copy title', 'Копировать название')}
          </button>
          <button role="menuitem" onClick={() => void copy(taskRef(item))}>
            <Link2 />
            {t('Copy link', 'Копировать ссылку')}
          </button>
          <hr />
          {hasChildren && !item.recurring && (
            <button
              role="menuitem"
              className="menu-delete"
              onClick={() => commit({ kind: 'remove', children: true })}
            >
              <Trash2 />
              {t('Delete with subtasks', 'Удалить с подзадачами')}
            </button>
          )}
          <button
            role="menuitem"
            className="menu-delete"
            onClick={() =>
              hasChildren && item.recurring && !isSingle(data, item)
                ? setBulk({ kind: 'remove' })
                : commit({ kind: 'remove' })
            }
          >
            <Trash2 />
            {t('Delete', 'Удалить')}
          </button>
        </>
      )}
      {failed && <p role="alert">{failed}</p>}
    </div>
  )
}
