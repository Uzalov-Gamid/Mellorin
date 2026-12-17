import { Check, Flag } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import { AppSelect } from './AppSelect'
import { priorityLabels } from './lists'
import { useText } from './ui'
import './priorityPicker.css'

const levels = [3, 2, 1, 0]
const colors = ['var(--muted)', '#7dbbff', '#ffbe5c', 'var(--danger)']

function flag(level: number) {
  return (
    <Flag
      aria-hidden="true"
      data-priority={level}
      style={{ color: colors[level] }}
      fill={level ? 'currentColor' : 'none'}
    />
  )
}

type Props = {
  variant?: 'menu' | 'editor' | 'bulk'
  value: number
  onChange: (value: number) => void
}

export function PriorityPicker({ variant = 'editor', value, onChange }: Props) {
  const { t } = useText()
  const menu = variant === 'menu'
  const title = t('Priority', 'Приоритет')

  if (variant === 'editor') {
    const label = t(...priorityLabels[value])
    return (
      <AppSelect
        className="editor-priority"
        leading={flag(value)}
        aria-label={title}
        aria-description={label}
        title={title + ' · ' + label}
        value={value}
        onValueChange={(next) => onChange(Number(next))}
      >
        {levels.map((level) => (
          <option key={level} value={level} data-color={colors[level]}>
            {t(...priorityLabels[level])}
          </option>
        ))}
      </AppSelect>
    )
  }

  // The task menu owns its arrow keys. Form controls behave as one tab stop.
  function navigate(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    let target: number
    switch (e.key) {
      case 'ArrowLeft':
      case 'ArrowUp':
        target = (index + levels.length - 1) % levels.length
        break
      case 'ArrowRight':
      case 'ArrowDown':
        target = (index + 1) % levels.length
        break
      case 'Home':
        target = 0
        break
      case 'End':
        target = levels.length - 1
        break
      default:
        return
    }
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.parentElement?.querySelectorAll('button')[target].focus()
    onChange(levels[target])
  }

  return (
    <div
      className={'priority-picker priority-' + variant}
      role={menu ? 'group' : 'radiogroup'}
      aria-label={title}
    >
      {levels.map((level, index) => {
        const label = t(...priorityLabels[level])
        const selected = level === value
        return (
          <button
            type="button"
            key={level}
            role={menu ? 'menuitemradio' : 'radio'}
            data-priority={level}
            aria-checked={selected}
            aria-label={label}
            title={title + ' · ' + label}
            tabIndex={menu ? undefined : selected ? 0 : -1}
            onKeyDown={menu ? undefined : (e) => navigate(e, index)}
            onClick={() => onChange(level)}
          >
            {flag(level)}
            {!menu && <span>{label}</span>}
            {selected && <Check aria-hidden="true" className="priority-check" />}
          </button>
        )
      })}
    </div>
  )
}
