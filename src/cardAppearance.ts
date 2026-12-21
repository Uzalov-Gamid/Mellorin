import type { CSSProperties } from 'react'
import type { Prefs } from './model'

export const cardViews = ['calendar', 'month', 'day', 'arrange'] as const
export type CardView = (typeof cardViews)[number]
export type CardOptions = {
  fill: 'solid' | 'muted' | 'outline'
  opacity: number
  stripe: boolean
  completion: 'fit' | 'hover' | 'hidden'
  time: 'range' | 'start' | 'duration' | 'hidden'
  planned: 'solid' | 'striped'
  suggested: 'solid' | 'dotted' | 'striped'
  completed: 'solid' | 'striped'
  font: 'system' | 'helvetica' | 'arial' | 'mono'
  weight: 'regular' | 'medium' | 'semibold' | 'bold'
  size: number
  lines: 1 | 2
  spacing: 'compact' | 'relaxed'
}
export type CardPreferences = Partial<Record<CardView, Partial<CardOptions>>>

export function defaultCards(view: CardView): CardOptions {
  return {
    fill: 'solid',
    opacity: 100,
    stripe: false,
    completion: view === 'arrange' ? 'hover' : 'fit',
    time: view === 'month' ? 'start' : 'range',
    planned: 'solid',
    suggested: 'dotted',
    completed: 'striped',
    font: 'system',
    weight: 'medium',
    size: view === 'day' || view === 'month' ? 12 : 13,
    lines: view === 'calendar' ? 2 : 1,
    spacing: 'compact',
  }
}

// Old databases only specify the shared muted-fill flag. Keep it as a
// fallback until a particular view has its own saved style.
export function cardsFor(
  prefs: Pick<Prefs, 'softCards' | 'cardAppearance'>,
  view: CardView,
): CardOptions {
  return {
    ...defaultCards(view),
    ...(view !== 'arrange' && prefs.softCards !== false ? { fill: 'muted' as const } : {}),
    ...prefs.cardAppearance?.[view],
  }
}
export function changeCards(
  prefs: Pick<Prefs, 'softCards' | 'cardAppearance'>,
  view: CardView,
  patch: Partial<CardOptions>,
  targets: CardView[] = [view],
): Partial<Prefs> {
  const next = { ...prefs.cardAppearance }
  const options = { ...cardsFor(prefs, view), ...patch }
  for (const target of targets) next[target] = options
  return { cardAppearance: next }
}

const fonts = {
  system: 'inherit',
  helvetica: '"Helvetica Neue", Helvetica, Arial, sans-serif',
  arial: 'Arial, sans-serif',
  mono: 'ui-monospace, Menlo, monospace',
}
const weights = { regular: 400, medium: 500, semibold: 600, bold: 700 }

export function cardScope(c: CardOptions) {
  return {
    'data-card-style': c.fill,
    'data-card-dim': c.opacity < 100 || undefined,
    'data-card-stripe': c.stripe || undefined,
    'data-card-check': c.completion,
    'data-card-spacing': c.spacing,
    'data-card-lines': c.lines,
    style: {
      '--task-opacity': c.opacity + '%',
      '--task-font': fonts[c.font],
      '--task-weight': weights[c.weight],
      '--task-size': c.size + 'px',
    } as CSSProperties,
  }
}

// A partial fill changes contrast, not the opacity of text and controls.
// On the dark canvas choose ink against the actual blended list colour.
export function cardPaint(c: CardOptions, fill: string) {
  if (c.fill !== 'solid' || c.opacity === 100) return {}
  const alpha = c.opacity / 100
  const luminance = [1, 3, 5].reduce((value, i, channel) => {
    const n = (parseInt(fill.slice(i, i + 2), 16) * alpha + [19, 19, 20][channel] * (1 - alpha)) / 255
    return (
      value +
      [0.2126, 0.7152, 0.0722][channel] * (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
    )
  }, 0)
  return { '--task-ink': luminance < 0.18 ? '#fff' : '#060609' } as CSSProperties
}
