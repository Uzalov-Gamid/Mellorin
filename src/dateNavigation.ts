import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { asDate, monday, monthAt, sumDays, today, validDay, weekday, type Day } from './model'
import { useText } from './ui'

function calendarMove(day: Day, key: string, first: Day) {
  switch (key) {
    case 'ArrowLeft':
      return sumDays(day, -1)
    case 'ArrowRight':
      return sumDays(day, 1)
    case 'ArrowUp':
      return sumDays(day, -7)
    case 'ArrowDown':
      return sumDays(day, 7)
    case 'Home':
      return sumDays(day, -((weekday(day) - weekday(first) + 7) % 7))
    case 'End':
      return sumDays(day, 6 - ((weekday(day) - weekday(first) + 7) % 7))
  }
}

// Weeks are columns on the activity map. Walk vertically in date order,
// skipping empty days. For a horizontal move, prefer the same weekday
// in the next populated column, falling back to its nearest active day.
function activityMove(days: Day[], day: Day, key: string) {
  const index = days.indexOf(day)
  switch (key) {
    case 'ArrowUp':
      return days[index - 1]
    case 'ArrowDown':
      return days[index + 1]
    case 'Home':
      return days[0]
    case 'End':
      return days.at(-1)
    case 'ArrowLeft':
    case 'ArrowRight': {
      const direction = key === 'ArrowLeft' ? -1 : 1
      const column = monday(day)
      let best: Day | undefined
      for (let i = index + direction; days[i]; i += direction) {
        const d = days[i]
        if (monday(d) === column) continue
        if (best && monday(d) !== monday(best)) break
        if (!best || Math.abs(weekday(d) - weekday(day)) < Math.abs(weekday(best) - weekday(day)))
          best = d
      }
      return best
    }
  }
}

type Options = {
  days: Day[]
  selected?: Day
  initial?: Day
  choose: (day: Day) => void
  month?: Day
  changeMonth?: (month: Day) => void
}

export function useDateNavigation({ days, selected, initial, choose, month, changeMonth }: Options) {
  const { t, lang } = useText()
  const dates = useMemo(() => new Intl.DateTimeFormat(lang, { dateStyle: 'full' }), [lang])
  const now = today()
  const [cursor, setCursor] = useState<Day>()
  const active = cursor && days.includes(cursor) ? cursor : initial
  const group = useRef<HTMLDivElement>(null)
  const moving = useRef(false)
  useLayoutEffect(() => {
    // Moving past a month edge can replace the focused button. Only an
    // explicit keyboard move is allowed to take focus after rendering.
    if (!moving.current) return
    moving.current = false
    group.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]')?.focus()
  })
  function press(event: KeyboardEvent<HTMLButtonElement>, day: Day) {
    if (event.key === 'Tab' || event.key === 'Escape') return
    event.stopPropagation()
    // Native buttons handle Enter and Space exactly once, like a pointer click.
    if (
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    )
      return
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const next = month ? calendarMove(day, event.key, days[0]) : activityMove(days, day, event.key)
    if (!next || next === day || (month && !validDay(next))) return
    moving.current = true
    setCursor(next)
    if (month && month.slice(0, 7) !== next.slice(0, 7)) changeMonth?.(monthAt(next, 0))
  }
  function button(day: Day, count?: number) {
    return {
      type: 'button' as const,
      tabIndex: day === active ? 0 : -1,
      'aria-current': day === now ? ('date' as const) : undefined,
      'aria-pressed': day === selected,
      'aria-label': [
        dates.format(asDate(day)),
        day === now && t('Today', 'Сегодня'),
        day === selected && t('Selected', 'Выбрано'),
        count !== undefined && t('Entries', 'Записей') + ' ' + count,
      ]
        .filter(Boolean)
        .join(' · '),
      onFocus: () => setCursor(day),
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => press(event, day),
      onClick: () => {
        setCursor(day)
        choose(day)
      },
    }
  }
  return { group, button, setCursor }
}
