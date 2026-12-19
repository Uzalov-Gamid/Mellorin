import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
  type ComponentPropsWithRef,
} from 'react'
import { X, Check, CalendarDays, Clock3, FileText } from 'lucide-react'
import { macWindow } from './windowChrome'
import { dateLabel } from './dateLabels'
import { listColor } from './colors'
import { displayTitle } from './meeting'
import {
  type Prefs,
  displayTime,
  type Mark,
  type Occurrence,
  type Day,
  type List,
  today,
  sumDays,
} from './model'

export type PopupPoint = { x: number; y: number; column?: Element }
export const PopupOrigin = createContext<PopupPoint | null>(null)
export const UiPreferences = createContext<Partial<Prefs>>({})
export const Language = createContext(false)
export function useText() {
  const ru = useContext(Language)
  const t = (en: string, r: string) => (ru ? r : en)
  const lang = ru ? 'ru-RU' : 'en-GB'
  const format = (day: Day, opts: Intl.DateTimeFormatOptions) => dateLabel(day, lang, opts)
  const when = (date: Day | null) =>
    date === null
      ? t('Unscheduled', 'Без даты')
      : date === today()
        ? t('Today', 'Сегодня')
        : date === sumDays(today(), 1)
          ? t('Tomorrow', 'Завтра')
          : format(date, {
              day: 'numeric',
              month: 'short',
              ...(date.slice(0, 4) !== today().slice(0, 4) ? { year: 'numeric' } : {}),
            })
  const prefs = useContext(UiPreferences)
  const time = (minutes: number, brief = false) => displayTime(minutes, prefs.hourFormat, brief)
  return { t, ru, lang, format, when, time, prefs }
}
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
export function IconButton({
  label,
  children,
  className,
  ...props
}: ComponentPropsWithRef<'button'> & { label: string }) {
  return (
    <button
      type="button"
      className={'icon ' + (className || '')}
      title={label}
      aria-label={label}
      {...props}
    >
      {children}
    </button>
  )
}
export function Sheet({
  title,
  close,
  children,
  onOutside,
  editorPosition,
  headerAction,
  wide = false,
  small = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  onOutside?: () => void
  editorPosition?: 'popover' | 'panel'
  headerAction?: ReactNode
  wide?: boolean
  small?: boolean
}) {
  const r = useRef<HTMLDialogElement>(null)
  const origin = useContext(PopupOrigin)
  const { t } = useText()
  // A menu restores its trigger in a layout effect. Capture that focus before
  // the modal makes the rest of the window inert, then position it in the same turn.
  useEffect(() => {
    const dialog = r.current!
    const prev = document.activeElement
    dialog.showModal()
    const first = dialog.querySelector<HTMLElement>('[data-focus]')
    if (first) {
      first.focus()
      if (first instanceof HTMLInputElement && first.type === 'text') first.select()
    }
    return () => {
      dialog.close()
      if (prev instanceof HTMLElement && prev.isConnected) prev.focus({ preventScroll: true })
    }
  }, [])
  useEffect(() => {
    const dialog = r.current!
    if (editorPosition === 'panel') {
      // The demo and error banners stay above both halves of the workspace.
      const workspace = dialog.parentElement?.querySelector<HTMLElement>(':scope > .workspace')
      if (!workspace) return
      const place = () => {
        dialog.style.setProperty('--editor-top', workspace.getBoundingClientRect().top + 'px')
      }
      place()
      const observer = new ResizeObserver(place)
      observer.observe(workspace)
      return () => {
        observer.disconnect()
        dialog.style.removeProperty('--editor-top')
      }
    }
    if (!origin || !dialog.querySelector(':scope > .editor-sheet')) return
    const resize = () => {
      if (innerWidth < 740) {
        dialog.style.cssText = ''
        delete dialog.dataset.from
        return
      }
      const { width: w, height: h } = dialog.getBoundingClientRect()
      if (!w || !h) return
      let x = origin.x + w + 28 < innerWidth ? origin.x + 14 : origin.x - w - 14
      if (origin.column?.isConnected) {
        const { left, right } = origin.column.getBoundingClientRect()
        if (right + w + 24 <= innerWidth) x = right + 12
        else if (left >= w + 24) x = left - w - 12
      }
      const top = Math.max(macWindow ? 44 : 12, Math.min(innerHeight - h - 12, origin.y - 58))
      const left = Math.max(12, Math.min(x, innerWidth - w - 12))
      dialog.dataset.from = left >= origin.x ? 'left' : left + w <= origin.x ? 'right' : 'below'
      Object.assign(dialog.style, {
        margin: '0',
        left: left + 'px',
        top: top + 'px',
        right: 'auto',
        bottom: 'auto',
      })
    }
    // Resolve the anchor before the first frame, even when the editor opens beside a card.
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(dialog)
    window.addEventListener('resize', resize)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', resize)
      dialog.style.cssText = ''
      delete dialog.dataset.from
    }
  }, [origin, editorPosition])
  return (
    <dialog
      ref={r}
      data-editor-position={editorPosition}
      className={wide ? 'wide' : small ? 'small' : ''}
      aria-label={title}
      onCancel={(e) => {
        // React propagates cancel from a nested dialog to its containing sheet.
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === r.current) {
          const rect = r.current!.getBoundingClientRect()
          if (
            e.clientX < rect.left ||
            e.clientX > rect.right ||
            e.clientY < rect.top ||
            e.clientY > rect.bottom
          )
            (onOutside || close)()
        }
      }}
    >
      <div className="dialog-head">
        <h2>{title}</h2>
        {headerAction}
        <IconButton label={t('Close', 'Закрыть')} onClick={close}>
          <X size={18} />
        </IconButton>
      </div>
      {children}
    </dialog>
  )
}
export function MarkSample({ mark }: { mark: Mark }) {
  return <span aria-hidden="true" className="mark-sample" data-mark={mark} />
}
export function Row({
  item,
  title = displayTitle(item),
  list,
  open,
  check,
  drag = false,
  info,
}: {
  item: Occurrence
  title?: string
  list?: List
  open: () => void
  check: () => void
  drag?: boolean
  info?: ReactNode
}) {
  const { t, when, time } = useText()
  return (
    <div
      className={'task-line' + (item.done ? ' completed' : '')}
      draggable={drag}
      onDragStart={(e) => {
        if (!drag) return
        e.currentTarget.dataset.dragTask = item.id
        e.dataTransfer.setData('application/x-mellorin', item.id)
        e.dataTransfer.effectAllowed = 'move'
      }}
      onDragEnd={(e) => {
        delete e.currentTarget.dataset.dragTask
      }}
    >
      {item.kind === 'task' ? (
        <button
          className={'tick' + (item.done ? ' done' : '')}
          style={{ '--list-color': listColor(list) } as React.CSSProperties}
          data-mark={list?.mark}
          aria-label={t('Complete', 'Завершить') + ' ' + title}
          aria-pressed={item.done}
          onClick={check}
        >
          {item.done && <Check size={12} />}
        </button>
      ) : item.kind === 'note' ? (
        <FileText size={15} />
      ) : (
        <CalendarDays size={15} />
      )}
      <button className="row-body" onClick={open}>
        <b>{title}</b>
        <small>
          {list && (
            <>
              <MarkSample mark={list.mark} />
              {list.title}
            </>
          )}
          {item.date && (
            <>
              {' '}
              · {when(item.date)} {item.start != null && time(item.start)}
            </>
          )}
          {info}
        </small>
      </button>
      {item.priority > 0 && <b className="flag">{'!'.repeat(item.priority)}</b>}
    </div>
  )
}
export function TaskTime({ item, absoluteDate = false }: { item: Occurrence; absoluteDate?: boolean }) {
  const { when, t, time, format } = useText()
  return (
    <span className="meta">
      <Clock3 size={14} />
      {absoluteDate && item.date
        ? format(item.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
        : when(item.date)}
      {item.date &&
        (item.start == null
          ? ' · ' + t('All day', 'Весь день')
          : ' · ' + time(item.start) + (item.duration ? '–' + time(item.start + item.duration) : ''))}
    </span>
  )
}
