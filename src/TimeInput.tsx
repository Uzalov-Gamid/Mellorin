import { useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react'
import { flushSync } from 'react-dom'
import { clock, mins, parseClock } from './model'
import { useText } from './ui'

type Props = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'defaultValue' | 'onChange'
> & {
  value?: string
  defaultValue?: string
  onTimeChange?: (canonical: string) => void
  onIncomplete?: () => void
}

// WebKit's native time field follows the system clock even when the app explicitly requests 24h.
export function TimeInput({ value, defaultValue, name, onTimeChange, onIncomplete, ...props }: Props) {
  const { t, prefs, time } = useText()
  const twelve = prefs.hourFormat === '12'
  const field = useRef<HTMLInputElement>(null)
  const [stored, setStored] = useState(defaultValue ?? '')
  const current = value ?? stored
  const [draft, setDraft] = useState<{ raw: string; base: string }>()
  const shown = draft?.base === current ? draft.raw : current ? time(mins(current)) : ''
  const parsed = parseClock(shown)
  const valid = !shown || !!parsed
  const hint = twelve
    ? t('Use 2:30 PM or 14:30.', 'Введите 2:30 PM или 14:30.')
    : t('Use 14:30 or 1430.', 'Введите 14:30 или 1430.')
  useLayoutEffect(() => {
    field.current?.setCustomValidity(valid ? '' : hint)
  }, [valid, hint])

  function publish(next: string) {
    if (value === undefined) setStored(next)
    onTimeChange?.(next)
  }
  function edit(raw: string) {
    const next = parseClock(raw)
    if (twelve && next && !/m$/i.test(raw.trim()) && mins(next) >= 60 && mins(next) < 780) {
      // Let the user finish typing “5:30 PM” before changing a same-day end to 05:30 tomorrow.
      setDraft({ raw, base: current })
    } else if (!raw || next) {
      setDraft({ raw, base: next ?? current })
      publish(next ?? '')
    } else {
      setDraft({ raw, base: onIncomplete ? '' : current })
      onIncomplete?.()
    }
  }

  function commit() {
    if (!valid || (!shown && props.required)) return
    if (parsed && parsed !== current) publish(parsed)
    setDraft(undefined)
  }

  return (
    <>
      <input
        {...props}
        ref={field}
        type="text"
        className="time-input"
        autoComplete="off"
        spellCheck={false}
        size={twelve ? 9 : 5}
        placeholder={twelve ? '2:30 PM' : '14:30'}
        aria-description={props['aria-description'] ?? hint}
        aria-invalid={!valid || props['aria-invalid']}
        value={shown}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => edit(e.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          // The parent can submit synchronously on Ctrl/Cmd+Enter.
          if (e.key === 'Enter' && parsed && parsed !== current) flushSync(commit)
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
          e.preventDefault()
          const step = e.shiftKey ? 15 : 1
          const base = mins(parsed ?? (current || '00:00'))
          setDraft(undefined)
          publish(clock(base + step * (e.key === 'ArrowUp' ? 1 : -1)))
        }}
      />
      {name && <input type="hidden" name={name} value={current} />}
    </>
  )
}
