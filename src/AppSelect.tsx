import { useAnchoredPopup } from './useAnchoredPopup'
import {
  Children,
  Fragment,
  isValidElement,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useImperativeHandle,
  type ComponentPropsWithRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'
import { macWindow } from './windowChrome'

type Item = { value: string; label: string; disabled?: boolean; color?: string; group?: string }
type OptionProps = {
  value?: string | number
  children?: ReactNode
  label?: string
  disabled?: boolean
  'data-color'?: string
}

export function choiceOpen() {
  return !!document.querySelector('.choice-popup,.date-popup,.app-select[aria-expanded="true"]')
}

// Keep the options next to their data in each form. No native picker is mounted.
function choices(children: ReactNode) {
  const rows: Item[] = []
  function read(nodes: ReactNode, group?: string, disabled?: boolean) {
    Children.forEach(nodes, (child) => {
      if (!isValidElement<OptionProps>(child)) return
      const p = child.props
      if (child.type === Fragment) read(p.children, group, disabled)
      else if (child.type === 'optgroup') read(p.children, p.label, p.disabled)
      else if (child.type === 'option') {
        const label = p.label ?? Children.toArray(p.children).join('')
        rows.push({
          value: String(p.value ?? label),
          label,
          group,
          disabled: disabled || p.disabled,
          color: p['data-color'],
        })
      }
    })
  }
  read(children)
  return rows
}

function keepActiveVisible(el: HTMLDivElement) {
  const row = el.querySelector<HTMLElement>('[data-current="true"]')
  if (!row) return
  if (row.offsetTop < el.scrollTop + 4) el.scrollTop = row.offsetTop - 4
  else if (row.offsetTop + row.offsetHeight > el.scrollTop + el.clientHeight - 4)
    el.scrollTop = row.offsetTop + row.offsetHeight - el.clientHeight + 4
}

function position(el: HTMLDivElement, target: HTMLElement) {
  const anchor = target.getBoundingClientRect()
  const top = macWindow ? 40 : 8
  const side = 8
  const above = anchor.top - top - 5,
    below = innerHeight - anchor.bottom - 5 - side
  const up = below < Math.min(el.scrollHeight + 2, 312) && above > below
  el.style.minWidth = Math.min(innerWidth - side * 2, Math.max(164, anchor.width)) + 'px'
  el.style.maxHeight = Math.max(32, Math.min(312, up ? above : below)) + 'px'
  const left = Math.max(side, Math.min(anchor.left, innerWidth - side - el.offsetWidth))
  el.style.left = left + 'px'
  el.style.top =
    Math.max(
      top,
      Math.min(
        innerHeight - side - el.offsetHeight,
        up ? anchor.top - el.offsetHeight - 5 : anchor.bottom + 5,
      ),
    ) + 'px'
  keepActiveVisible(el)
}

type MenuProps = {
  anchor: RefObject<HTMLElement | null>
  rows: Item[]
  id: string
  current: number
  active: number
  pick: (index: number) => void
  point: (index: number) => void
  close: () => void
}
function ChoicePopup({ anchor, rows, id, current, active, pick, point, close }: MenuProps) {
  const box = useRef<HTMLDivElement>(null)
  const target = anchor.current!
  const pointer = useRef<{ x: number; y: number }>(null)
  useAnchoredPopup(box, target, close, position)
  useLayoutEffect(() => {
    keepActiveVisible(box.current!)
  }, [active])
  return createPortal(
    <div
      ref={box}
      id={id}
      role="listbox"
      className="choice-popup"
      popover="manual"
      aria-label={target.getAttribute('aria-label') || target.title || target.textContent || undefined}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      {rows.map((row, i) => (
        <Fragment key={row.value + '-' + i}>
          {row.group && row.group !== rows[i - 1]?.group && (
            <div className="choice-group" role="presentation">
              {row.group}
            </div>
          )}
          <div
            role="option"
            id={id + '-' + i}
            data-value={row.value}
            aria-selected={current === i}
            data-current={active === i}
            aria-disabled={!!row.disabled}
            title={row.label}
            aria-label={row.group ? row.group + ' · ' + row.label : undefined}
            onPointerMove={(e) => {
              // WebKit can dispatch a stationary pointer move after keyboard scrolling.
              if (
                e.pointerType === 'touch' ||
                (pointer.current?.x === e.clientX && pointer.current.y === e.clientY)
              )
                return
              pointer.current = { x: e.clientX, y: e.clientY }
              if (!row.disabled) point(i)
            }}
            onClick={() => {
              if (!row.disabled) pick(i)
            }}
          >
            {row.color && <i className="choice-dot" style={{ backgroundColor: row.color }} />}
            <span>{row.label}</span>
            {current === i && <Check size={15} strokeWidth={2.25} aria-hidden="true" />}
          </div>
        </Fragment>
      ))}
    </div>,
    target.closest('dialog') ?? document.body,
  )
}

const fold = (str: string) => str.toLocaleLowerCase().replace(/^[^\p{L}\p{N}]+/u, '')
function useMenu(
  anchor: RefObject<HTMLElement | null>,
  rows: Item[],
  value: string,
  change: (v: string) => void,
  editable = false,
) {
  const id = useId()
  const [cursor, setCursor] = useState<number | null>(null)
  const typed = useRef({ at: 0, text: '' })
  const current = rows.findIndex((r) => r.value === value)
  const first = rows.findIndex((r) => !r.disabled)
  // A free-form field must not replace the typed value with the first match on Enter.
  const active =
    cursor === -1 && editable
      ? -1
      : cursor !== null && rows[cursor] && !rows[cursor].disabled
        ? cursor
        : first
  const open = cursor !== null && first >= 0
  function show() {
    if (editable) setCursor(-1)
    else if (first >= 0) setCursor(current >= 0 && !rows[current].disabled ? current : first)
  }
  function close() {
    setCursor(null)
    typed.current = { at: 0, text: '' }
  }
  function pick(i: number) {
    const row = rows[i]
    if (!row || row.disabled) return
    close()
    anchor.current?.focus({ preventScroll: true })
    if (row.value !== value || editable) change(row.value)
  }
  function keydown(e: KeyboardEvent<HTMLElement>) {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey) return
    const key = e.key
    if (key === 'Tab') {
      close()
      return
    }
    if (key === 'Escape' && !open) return
    if (editable && key === 'Enter' && active < 0) {
      close()
      return
    }
    if (
      editable &&
      !(key === 'ArrowDown' || key === 'ArrowUp' || (open && (key === 'Escape' || key === 'Enter')))
    )
      return
    if (key === 'Escape' || (key === 'ArrowUp' && e.altKey && open)) close()
    else if (key === 'Enter' || key === ' ' || key === 'F4') {
      if (!e.repeat) {
        if (open) pick(active)
        else show()
      }
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'].includes(key)) {
      const down = key === 'ArrowDown' || key === 'Home' || key === 'PageDown'
      const direction = down ? 1 : -1
      if (editable && (!open || active === -1)) {
        if (first < 0) return
        setCursor(down ? first : rows.length - 1)
      } else if (!open && key.startsWith('Arrow')) show()
      else {
        let i =
          key === 'Home'
            ? 0
            : key === 'End'
              ? rows.length - 1
              : Math.max(
                  0,
                  Math.min(rows.length - 1, active + direction * (key.startsWith('Page') ? 8 : 1)),
                )
        while (rows[i]?.disabled) i += direction
        if (rows[i]) setCursor(i)
      }
    } else if (!editable && key.length === 1 && !e.altKey) {
      const now = Date.now(),
        letter = key.toLocaleLowerCase()
      const prev = now - typed.current.at < 650 ? typed.current.text : ''
      const query = prev === letter ? letter : prev + letter
      typed.current = { at: now, text: query }
      const start = query.length === 1 ? (open ? active : current) + 1 : Math.max(0, active)
      for (let j = 0; j < rows.length; j++) {
        const i = (start + j) % rows.length,
          row = rows[i]
        if (
          !row.disabled &&
          (fold(row.label).startsWith(query) || row.label.toLocaleLowerCase().startsWith(query))
        ) {
          setCursor(i)
          break
        }
      }
    } else return
    e.preventDefault()
    e.stopPropagation()
  }
  const attributes = {
    role: 'combobox',
    'aria-expanded': open,
    'aria-controls': open ? id : undefined,
    'aria-activedescendant': open && active >= 0 ? id + '-' + active : undefined,
    'aria-haspopup': 'listbox' as const,
    onKeyDown: keydown,
  }
  const popup = open && (
    <ChoicePopup
      anchor={anchor}
      id={id}
      rows={rows}
      current={current}
      active={active}
      pick={pick}
      point={setCursor}
      close={close}
    />
  )
  return { attributes, popup, open, show, close, current }
}

type SelectProps = Omit<ComponentPropsWithRef<'button'>, 'type' | 'onChange' | 'value'> & {
  value: string | number
  onValueChange: (v: string) => void
}

export function AppSelect({
  value,
  children,
  onValueChange,
  className = '',
  ref,
  disabled,
  ...props
}: SelectProps) {
  const anchor = useRef<HTMLButtonElement>(null)
  useImperativeHandle(ref, () => anchor.current!, [])
  const rows = choices(children)
  const menu = useMenu(anchor, rows, String(value), onValueChange)
  const selected = rows[menu.current] ?? rows[0]
  return (
    <>
      <button
        {...props}
        type="button"
        tabIndex={props.tabIndex ?? 0}
        ref={anchor}
        value={value}
        className={'app-select ' + className}
        disabled={disabled || !rows.length}
        {...menu.attributes}
        onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true })
          if (menu.open) menu.close()
          else menu.show()
        }}
      >
        <span className="choice-label">{selected?.label}</span>
        <ChevronDown className="choice-arrow" size={14} aria-hidden="true" />
      </button>
      {!disabled && menu.popup}
    </>
  )
}

type SuggestProps = Omit<
  ComponentPropsWithRef<'input'>,
  'list' | 'onChange' | 'value' | 'defaultValue'
> & {
  items: (string | number)[]
  value?: string
  defaultValue?: string | number
  onValueChange?: (value: string) => void
}
export function SuggestInput({ items, value, defaultValue, onValueChange, ...props }: SuggestProps) {
  const anchor = useRef<HTMLInputElement>(null)
  const [local, setLocal] = useState(String(defaultValue ?? ''))
  const raw = value ?? local
  const [filter, setFilter] = useState(false)
  const rows = items
    .map(String)
    .filter((v) => !filter || v.toLowerCase().includes(raw.trim().toLowerCase()))
    .map((value) => ({ value, label: value }))
  function change(s: string) {
    setLocal(s)
    onValueChange?.(s)
  }
  const menu = useMenu(
    anchor,
    rows,
    raw,
    (v) => {
      setFilter(false)
      change(v)
    },
    true,
  )
  return (
    <>
      <input
        {...props}
        {...menu.attributes}
        className={items.length ? 'suggest-field' : undefined}
        onBlur={menu.close}
        ref={anchor}
        autoComplete="off"
        value={raw}
        aria-autocomplete="list"
        onClick={() => {
          setFilter(false)
          menu.show()
        }}
        onChange={(e) => {
          change(e.target.value)
          setFilter(true)
          menu.show()
        }}
      />
      {menu.popup}
    </>
  )
}
