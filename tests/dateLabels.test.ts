import { expect, it } from 'vitest'
import { dateLabel } from '../src/dateLabels'
import { asDate } from '../src/model'

it('separates cached dates by language, timezone and format across both year and DST boundaries', () => {
  const formats: Intl.DateTimeFormatOptions[] = [
    { dateStyle: 'full' },
    { dateStyle: 'long', timeZone: 'Pacific/Kiritimati' },
    { dateStyle: 'long', timeZone: 'Pacific/Honolulu' },
    { weekday: 'short' },
    { month: 'long', year: 'numeric' },
  ]
  for (const date of ['2028-02-29', '2028-03-26', '2028-11-05', '2028-12-31', '2029-01-01']) {
    for (const lang of ['ru-RU', 'en-GB']) {
      for (const options of formats) {
        expect(dateLabel(date, lang, options)).toBe(asDate(date).toLocaleDateString(lang, options))
      }
    }
  }
})

it('does not throw or show March for invalid imported calendar labels', () => {
  for (const language of ['ru-RU', 'en-GB']) {
    for (const input of ['2031-02-29', '02-29', '2030-04-31', '']) {
      expect(dateLabel(input, language, { dateStyle: 'long' })).toBe('—')
    }
  }
})
