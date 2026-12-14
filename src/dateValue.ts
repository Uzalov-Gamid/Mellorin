import { monthAt, sumDays, type Day } from './model'

// Journal and countdown dates can predate the range of the main calendar.
export const firstDate = '0001-01-01'
export const lastDate = '9999-12-31'

export function dateValue(raw: string, min = firstDate, max = lastDate): Day | undefined {
  const text = raw.trim()
  const dayFirst = /^(\d{1,2})([./])(\d{1,2})\2(\d{4})$/.exec(text)
  const day = dayFirst
    ? dayFirst[4] + '-' + dayFirst[3].padStart(2, '0') + '-' + dayFirst[1].padStart(2, '0')
    : text
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || day < min || day > max) return
  const stamp = Date.parse(day)
  if (Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === day) return day
}

// Take the same day in another month, clamping the 29th–31st to a real day.
export function datePage(day: Day, offset: number, min: Day, max: Day): Day {
  const total = +day.slice(0, 4) * 12 + +day.slice(5, 7) - 1 + offset
  if (total < 12) return min
  if (total >= 10000 * 12) return max
  const month = monthAt(day, offset)
  const end = month === '9999-12-01' ? lastDate : sumDays(monthAt(month, 1), -1)
  const same = month.slice(0, 8) + day.slice(8)
  const target = same > end ? end : same
  return target < min ? min : target > max ? max : target
}
