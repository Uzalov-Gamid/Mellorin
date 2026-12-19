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
import { Check, ChevronDown, ChevronRight, Search } from 'lucide-react'
import { macWindow } from './windowChrome'
import './choiceColumns.css'

type Item = { value: string; label: string; disabled?: boolean; color?: string; group?: string }
type Submenu = {
  label: string
  options: Map<string, Item[]>
  selected?: string
  choose: (parent: string, value: string) => void
}
// A single empty value represents the implicit default, chosen directly.
function branches(sub: Submenu | undefined, id: string) {
  const rows = sub?.options.get(id)
  return rows && (rows.length > 1 || !!rows[0]?.value)
}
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
  const pane = row.parentElement!
  if (row.offsetTop < pane.scrollTop + 4) pane.scrollTop = row.offsetTop - 4
  else if (row.offsetTop + row.offsetHeight > pane.scrollTop + pane.clientHeight - 4)
    pane.scrollTop = row.offsetTop + row.offsetHeight - pane.clientHeight + 4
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

type Pane = {
  rows: Item[]
  id: string
  current: number
  active: number
  pick: (index: number) => void
  point: (index: number) => void
}
type OptionFilter = {
  label: string
  query: string
  empty: string
  filter: (text: string) => void
  keys: (e: KeyboardEvent<HTMLElement>) => void
}
type MenuProps = Pane & {
  search?: OptionFilter
  anchor: RefObject<HTMLElement | null>
  submenu?: Submenu
  sub?: Pane
  close: () => void
}
function ChoicePopup({ anchor, close, sub, submenu, search, ...main }: MenuProps) {
  const box = useRef<HTMLDivElement>(null)
  const target = anchor.current!
  const pointer = useRef<{ x: number; y: number }>(null)
  // Keep the hovered row in place even when a longer group opens above the trigger.
  const rows = submenu
    ? Math.min(
        9,
        Math.max(main.rows.length, ...Array.from(submenu.options.values(), (group) => group.length)),
      )
    : 0
  useAnchoredPopup(box, target, close, position)
  useLayoutEffect(() => {
    keepActiveVisible(box.current!)
  }, [main.active, sub?.active])
  const label = target.getAttribute('aria-label') || target.title || target.textContent || undefined
  const render = ({ rows, id, current, active, pick, point }: Pane) =>
    rows.map((row, i) => (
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
          data-current={active === i && (id !== main.id || !sub || sub.active < 0)}
          data-parent={id === main.id && !!sub && active === i ? true : undefined}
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
          {id === main.id && branches(submenu, row.value) && (
            <ChevronRight className="choice-next" size={14} aria-hidden="true" />
          )}
        </div>
      </Fragment>
    ))
  const choices = (
    <div
      ref={search ? undefined : box}
      id={main.id}
      role="listbox"
      className={'choice-popup' + (sub ? ' choice-columns' : '')}
      style={sub ? { height: 36 + rows * 30 } : undefined}
      popover={search ? undefined : 'manual'}
      aria-label={label}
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
      {sub ? (
        <>
          <strong aria-hidden="true">{label}</strong>
          <strong aria-hidden="true">{submenu?.label}</strong>
          <div role="group" aria-label={label}>
            {render(main)}
          </div>
          <div role="group" aria-label={submenu?.label} key={main.active}>
            {render(sub)}
          </div>
        </>
      ) : (
        render(main)
      )}
    </div>
  )
  const popup = search ? (
    <div
      ref={box}
      className="filtered-menu"
      popover="manual"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <label className="filter-choices">
        <Search aria-hidden size={14} />
        <input
          type="search"
          aria-label={search.label}
          placeholder={search.label}
          autoComplete="off"
          value={search.query}
          onChange={(e) => search.filter(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Escape' || e.key === 'Tab') {
              e.stopPropagation()
              if (e.key === 'Escape') e.preventDefault()
              close()
              target.focus({ preventScroll: true })
            } else if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Enter'].includes(e.key)) {
              e.stopPropagation()
              if (!main.rows.length) {
                e.preventDefault()
                return
              }
              search.keys(e)
            }
          }}
        />
      </label>
      {choices}
      {!main.rows.length && <div role="status">{search.empty}</div>}
    </div>
  ) : (
    choices
  )
  return createPortal(popup, target.closest('dialog') ?? document.body)
}

const fold = (str: string) => str.toLocaleLowerCase().replace(/^[^\p{L}\p{N}]+/u, '')
function useMenu(
  anchor: RefObject<HTMLElement | null>,
  source: Item[],
  value: string,
  change: (v: string) => void,
  editable = false,
  submenu?: Submenu,
  search?: [string, string],
) {
  const id = useId()
  const [query, filter] = useState('')
  const term = query.trim().toLocaleLowerCase()
  const entries =
    search && term ? source.filter((item) => item.label.toLocaleLowerCase().includes(term)) : source
  const [cursor, setMain] = useState<number | null>(null)
  const [child, setChild] = useState(-1)
  const typed = useRef({ at: 0, text: '' })
  const selected = entries.findIndex((r) => r.value === value)
  const first = entries.findIndex((r) => !r.disabled)
  // A free-form field must not replace the typed value with the first match on Enter.
  const parent =
    cursor === -1 && editable
      ? -1
      : cursor !== null && entries[cursor] && !entries[cursor].disabled
        ? cursor
        : first
  const open = cursor !== null && (first >= 0 || (!!search && !!term))
  const group = entries[parent]?.value
  const children = submenu?.options.get(group)
  const chosen =
    children && selected === parent
      ? children.findIndex((r) => r.value === (submenu?.selected ?? ''))
      : -1
  const inside = !!children?.[child]
  function point(index: number) {
    setMain(index)
    setChild(-1)
  }
  function show() {
    if (editable) point(-1)
    else if (first >= 0) point(selected >= 0 && !entries[selected].disabled ? selected : first)
  }
  function close() {
    filter('')
    setMain(null)
    setChild(-1)
    typed.current = { at: 0, text: '' }
  }
  function pickParent(i: number) {
    const row = entries[i]
    if (!row || row.disabled) return
    if (branches(submenu, row.value)) {
      setMain(i)
      setChild(i === parent ? Math.max(0, chosen) : 0)
      typed.current = { at: 0, text: '' }
      return
    }
    close()
    anchor.current?.focus({ preventScroll: true })
    if (row.value !== value || editable) change(row.value)
  }
  function pickChild(i: number) {
    if (!children?.[i]) return
    close()
    anchor.current?.focus({ preventScroll: true })
    submenu?.choose(group, children[i].value)
  }
  const rows = inside ? children : entries
  const active = inside ? child : parent
  const current = inside ? chosen : selected
  const setCursor = inside ? setChild : point
  function keydown(e: KeyboardEvent<HTMLElement>) {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey) return
    const key = e.key
    if (open && search && !inside && key === '/') {
      e.preventDefault()
      e.stopPropagation()
      document.getElementById(id)?.parentElement?.querySelector('input')?.focus()
      return
    }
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
    if (inside && (key === 'ArrowLeft' || key === 'Escape')) {
      setChild(-1)
      typed.current = { at: 0, text: '' }
    } else if (open && !inside && key === 'ArrowRight' && branches(submenu, group)) pickParent(parent)
    else if (key === 'Escape' || (key === 'ArrowUp' && e.altKey && open)) close()
    else if (key === 'Enter' || key === ' ' || key === 'F4') {
      if (!e.repeat) {
        if (inside) pickChild(child)
        else if (open) pickParent(parent)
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
    'aria-activedescendant': open && active >= 0 ? id + (inside ? '-sub-' : '-') + active : undefined,
    'aria-haspopup': 'listbox' as const,
    onKeyDown: keydown,
  }
  const popup = open && (
    <ChoicePopup
      anchor={anchor}
      id={id}
      rows={entries}
      search={
        search
          ? {
              label: search[0],
              empty: search[1],
              query,
              filter: (value) => {
                filter(value)
                point(0)
              },
              keys: keydown,
            }
          : undefined
      }
      current={chosen >= 0 ? -1 : selected}
      active={parent}
      pick={pickParent}
      point={point}
      submenu={submenu}
      sub={
        children && {
          rows: children,
          id: id + '-sub',
          current: chosen,
          active: child,
          pick: pickChild,
          point: setChild,
        }
      }
      close={close}
    />
  )
  return { attributes, popup, open, show, close, current: selected }
}

type SelectProps = Omit<ComponentPropsWithRef<'button'>, 'type' | 'onChange' | 'value'> & {
  value: string | number
  onValueChange: (v: string) => void
  submenu?: Submenu
  searchLabels?: [string, string]
  leading?: ReactNode
  suffix?: string
}

export function AppSelect({
  value,
  children,
  onValueChange,
  submenu,
  searchLabels,
  leading,
  suffix,
  className = '',
  ref,
  disabled,
  ...props
}: SelectProps) {
  const anchor = useRef<HTMLButtonElement>(null)
  useImperativeHandle(ref, () => anchor.current!, [])
  const rows = choices(children)
  const menu = useMenu(anchor, rows, String(value), onValueChange, false, submenu, searchLabels)
  const selected = rows.find((row) => row.value === String(value)) ?? rows[0]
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
        {leading}
        <span className="choice-label">{selected?.label}</span>
        {suffix && <span className="choice-suffix">› {suffix}</span>}
        <ChevronDown className="choice-arrow" size={14} aria-hidden="true" />
      </button>
      {!disabled && menu.popup}
    </>
  )
}

// Unlike a free-form suggestion, selecting a row returns its stable ID.
// The same menu handles keyboard navigation, popup placement and focus.
export function ChoiceSearch({
  id,
  current = '',
  blur,
  rows,
  label,
  query,
  filter,
  choose,
  dismiss,
}: {
  id?: string
  current?: string
  blur?: () => void
  rows: Item[]
  label: string
  query: string
  filter: (value: string) => void
  choose: (id: string) => void
  dismiss: () => void
}) {
  const anchor = useRef<HTMLInputElement>(null)
  const menu = useMenu(anchor, rows, current, choose, true)
  useLayoutEffect(() => {
    anchor.current?.focus()
    menu.show()
  }, [])
  return (
    <>
      <input
        id={id}
        type="search"
        autoComplete="off"
        ref={anchor}
        {...menu.attributes}
        aria-label={label}
        placeholder={label}
        aria-autocomplete="list"
        value={query}
        onBlur={() => {
          menu.close()
          blur?.()
        }}
        onClick={menu.show}
        onChange={(e) => {
          filter(e.target.value)
          menu.show()
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            dismiss()
          } else if (
            e.key === 'Enter' &&
            (!menu.attributes['aria-activedescendant'] || e.ctrlKey || e.metaKey)
          ) {
            e.preventDefault()
            e.stopPropagation()
            if (!e.repeat && !e.ctrlKey && !e.metaKey && rows.length === 1 && !rows[0].disabled)
              choose(rows[0].value)
            else menu.show()
          } else menu.attributes.onKeyDown(e)
        }}
      />
      {menu.popup}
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
