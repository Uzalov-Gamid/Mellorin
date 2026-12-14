import { describe, expect, it } from 'vitest'
import { datePage, dateValue, firstDate, lastDate } from '../src/dateValue'

describe('local date input', () => {
  it('accepts ISO and day-first dates without timezone conversion', () => {
    expect(dateValue(' 2032-02-29 ')).toBe('2032-02-29')
    expect(dateValue('29.2.2032')).toBe('2032-02-29')
    expect(dateValue('1/12/2030')).toBe('2030-12-01')
    expect(dateValue('1896-02-29')).toBe('1896-02-29')
    expect(dateValue(firstDate)).toBe(firstDate)
    expect(dateValue(lastDate)).toBe(lastDate)
  })
  it('rejects incomplete dates, impossible days and values outside the field limits', () => {
    for (const text of [
      '2030-04-',
      '',
      '2030-04-31',
      '30/04.2030',
      '29.02.1900',
      '0000-01-01',
      '2030-01-01T10:00',
    ])
      expect(dateValue(text)).toBeUndefined()
    expect(dateValue('2030-04-11', '2030-04-12')).toBeUndefined()
    expect(dateValue('2030-04-13', '2030-04-12', '2030-04-12')).toBeUndefined()
    expect(dateValue('2030-04-12', '2030-04-12', '2030-04-12')).toBe('2030-04-12')
  })
  it('keeps the cursor in bounds when paging across a short month or a year boundary', () => {
    expect(datePage('2032-01-31', 1, firstDate, lastDate)).toBe('2032-02-29')
    expect(datePage('2032-02-29', 12, firstDate, lastDate)).toBe('2033-02-28')
    expect(datePage('2030-04-15', -1, '2030-03-22', lastDate)).toBe('2030-03-22')
    expect(datePage(firstDate, -1, firstDate, lastDate)).toBe(firstDate)
    expect(datePage(lastDate, 1, firstDate, lastDate)).toBe(lastDate)
  })
})
