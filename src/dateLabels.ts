import { asDate, type Day } from './model'

// A calendar day has no time of its own. Use a fixed zone for these labels,
// so a change of device zone cannot invalidate a cached calendar formatter.
// Keep the original device-local noon when conversion to another zone is requested.
const labels = new Map<string, Intl.DateTimeFormat>()
export function dateLabel(day: Day, lang: string, options: Intl.DateTimeFormatOptions) {
  const utc = new Date(day + 'T12:00:00Z')
  // A malformed imported date must neither crash the view nor roll into the next month.
  if (!Number.isFinite(utc.getTime()) || utc.toISOString().slice(0, 10) !== day) return '—'
  const format = { ...options, timeZone: options.timeZone ?? 'UTC' }
  const key = lang + JSON.stringify(format)
  let formatter = labels.get(key)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(lang, format)
    labels.set(key, formatter)
  }
  return formatter.format(options.timeZone ? asDate(day) : utc)
}
