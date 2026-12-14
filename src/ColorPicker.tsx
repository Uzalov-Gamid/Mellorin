import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Check, CircleSlash, Hash } from 'lucide-react'
import { useText } from './ui'

const colors = [
  ['#F078A8', 'Pink', 'Розовый'],
  ['#ED635F', 'Red', 'Красный'],
  ['#FF9625', 'Orange', 'Оранжевый'],
  ['#BC793B', 'Ochre', 'Охра'],
  ['#EAB432', 'Yellow', 'Жёлтый'],
  ['#94BB40', 'Lime', 'Лаймовый'],
  ['#5EB581', 'Mint', 'Мятный'],
  ['#41C5C6', 'Turquoise', 'Бирюзовый'],
  ['#3888E3', 'Blue', 'Синий'],
  ['#7A79F0', 'Indigo', 'Индиго'],
  ['#AC52EE', 'Purple', 'Фиолетовый'],
  ['#B1AFB8', 'Gray', 'Серый'],
] as const
const size = colors.length + 2
const columns = 7

export function colorCode(text: string) {
  const raw = text.trim()
  return /^#?[a-f\d]{6}$/i.test(raw) ? '#' + raw.replace(/^#/, '').toUpperCase() : undefined
}

type Props = {
  label: string
  value?: string
  fallback: string
  change: (color?: string) => void
  inline?: boolean
}

export function ColorPicker({ label, value, fallback, change, inline = false }: Props) {
  const { t } = useText()
  const actual = value || fallback
  const match = colors.findIndex(([hex]) => hex === value?.toUpperCase())
  const selected = !value ? 0 : match === -1 ? size - 1 : match + 1
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState(false)
  const [code, setCode] = useState(actual)
  const [cursor, setCursor] = useState(selected)
  const previous = useRef(value)
  const trigger = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const group = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const id = useId()
  const hex = colorCode(code)
  const reset = t('Reset color', 'Сбросить цвет')
  const choose = t('Custom color', 'Свой цвет')
  const invalid = t(
    'Use six HEX digits, for example #7A79F0.',
    'Введите шесть знаков HEX, например #7A79F0.',
  )
  const swatch = (i: number) => group.current?.querySelectorAll('button')[i]
  function close() {
    setOpen(false)
    setCustom(false)
    if (inline) swatch(cursor)?.focus()
    else trigger.current?.focus()
  }
  function applyHex() {
    if (!hex) return
    change(hex)
    close()
  }
  function cancelHex() {
    if (custom) change(previous.current)
    close()
  }
  useEffect(() => {
    if (!open) return
    swatch(selected)?.focus({ preventScroll: true })
    function dismiss(event: Event) {
      if (!box.current?.contains(event.target as Node) && !field.current?.matches(':invalid')) {
        setOpen(false)
        setCustom(false)
      }
    }
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss)
    }
  }, [open])
  useEffect(() => {
    if (custom) field.current?.select()
  }, [custom])
  function navigate(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing) return
    const steps: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: columns,
      ArrowUp: -columns,
    }
    const at = e.key === 'Home' ? 0 : e.key === 'End' ? size - 1 : (cursor + steps[e.key] + size) % size
    if (Number.isNaN(at)) return
    e.preventDefault()
    e.stopPropagation()
    swatch(at)?.focus()
  }
  function select(index: number) {
    setCursor(index)
    if (index === size - 1) {
      if (custom) field.current?.select()
      else {
        previous.current = value
        setCode(actual)
        setCustom(true)
      }
      return
    }
    change(index ? colors[index - 1][0] : undefined)
    setCustom(false)
    if (!inline) close()
  }
  return (
    <div
      className={'editor-color' + (inline ? ' inline' : '')}
      ref={box}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.key !== 'Escape' || !(custom || open)) return
        e.preventDefault()
        e.stopPropagation()
        cancelHex()
      }}
    >
      {!inline && (
        <button
          type="button"
          ref={trigger}
          className="editor-color-trigger"
          title={label + ' · ' + actual}
          aria-label={label}
          aria-description={actual}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={() => {
            if (open) {
              if (custom && !hex) cancelHex()
              else close()
            } else {
              setCursor(selected)
              setOpen(true)
            }
          }}
        >
          {value && <span style={{ backgroundColor: fallback }} />}
          <span style={{ backgroundColor: actual }} />
        </button>
      )}
      {(open || inline) && (
        <div
          className="editor-palette"
          id={id}
          role="group"
          aria-label={inline ? label : t('Color options', 'Палитра')}
        >
          <div className="editor-colors" ref={group} onKeyDown={navigate}>
            {Array.from({ length: size }, (_, i) => {
              const entry = colors[i - 1]
              const name = i === 0 ? reset : i === size - 1 ? choose : t(entry[1], entry[2])
              return (
                <button
                  key={i}
                  type="button"
                  aria-label={name}
                  title={entry ? name + ' · ' + entry[0] : name}
                  aria-pressed={i === selected}
                  aria-expanded={i === size - 1 ? custom : undefined}
                  tabIndex={i === cursor ? 0 : -1}
                  onFocus={() => setCursor(i)}
                  onClick={() => select(i)}
                >
                  {!i ? (
                    <CircleSlash />
                  ) : entry ? (
                    <span style={{ backgroundColor: entry[0] }} />
                  ) : (
                    <Hash />
                  )}
                </button>
              )
            })}
          </div>
          {custom && (
            <div className="editor-hex">
              <span className="editor-hex-value" style={{ backgroundColor: hex || actual }} />
              <input
                ref={field}
                type="text"
                spellCheck={false}
                autoComplete="off"
                maxLength={32}
                aria-label={t('HEX color', 'Цвет HEX')}
                required
                pattern="#?[a-fA-F0-9]{6}"
                value={code}
                aria-invalid={!hex}
                aria-describedby={hex ? undefined : id + '-error'}
                onChange={(e) => {
                  const raw = e.target.value.trim()
                  setCode(raw)
                  const next = colorCode(raw)
                  if (next) change(next)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    e.stopPropagation()
                    applyHex()
                  }
                }}
              />
              <button
                type="button"
                disabled={!hex}
                aria-label={t('Apply color', 'Применить цвет')}
                onClick={applyHex}
              >
                <Check />
              </button>
              {!hex && (
                <small id={id + '-error'} role="status">
                  {invalid}
                </small>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
