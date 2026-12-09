import { describe, expect, it } from 'vitest'
import {
  formatBusinessDate,
  formatDateTime,
  formatMoney,
  formatPercent,
  formatQty,
  formatQtyText,
  parseDateInput,
  parseMoneyInput,
  parseQtyLocale,
} from './format'
import { toMoney } from './money'
import { parseQty } from './qty'

describe('kernel/format (V-26)', () => {
  it('satisfies V-26 for formatting and parsing money/quantity per locale', () => {
    expect(formatMoney(toMoney(112476), 'id-ID')).toBe('Rp112.476')
    expect(formatMoney(toMoney(112476), 'en-US')).toBe('Rp112,476')
    expect(formatMoney(toMoney(-2100), 'id-ID')).toBe('\u2212Rp2.100')
    expect(formatMoney(toMoney(-2100), 'en-US')).toBe('\u2212Rp2,100')

    expect(parseMoneyInput('1.500', 'id-ID')).toBe(1500)
    expect(parseMoneyInput('Rp112.476', 'id-ID')).toBe(112476)
    expect(parseMoneyInput('1,500', 'en-US')).toBe(1500)
    expect(parseMoneyInput('1.500', 'en-US')).toBeNull()

    expect(parseQtyLocale('1.500', 'id-ID')).toEqual({ ok: true, qty: '1500' })
    expect(parseQtyLocale('1.500', 'en-US')).toEqual({ ok: true, qty: '1.5' })
    expect(parseQtyLocale('1,5', 'id-ID')).toEqual({ ok: true, qty: '1.5' })
    expect(parseQtyLocale('1.12345', 'en-US').ok).toBe(false)
    expect(parseQtyLocale('1.5', 'id-ID').ok).toBe(false)

    expect(formatQty(parseQty('1500.5'), 'id-ID')).toBe('1.500,5')
    expect(formatQty(parseQty('1500.5'), 'en-US')).toBe('1,500.5')
  })

  it('formats percentages and date-times according to outlet timezone', () => {
    expect(formatPercent('10.0000', 'id-ID')).toBe('10%')
    expect(formatPercent('10.0000', 'en-US')).toBe('10%')
    expect(formatPercent('5.5000', 'id-ID')).toBe('5,5%')
    expect(formatPercent('5.5000', 'en-US')).toBe('5.5%')

    const iso = '2026-11-17T07:05:00.000Z' // 14:05 WIB
    expect(formatDateTime(iso, 'Asia/Jakarta', 'id-ID')).toBe('17/11/2026 14.05')
    expect(formatDateTime(iso, 'Asia/Jakarta', 'en-US')).toBe('11/17/2026 2:05 PM')
  })
})

describe('formatBusinessDate', () => {
  it('formats YYYY-MM-DD according to UI locale and rejects invalid format', () => {
    expect(formatBusinessDate('2026-11-17', 'id-ID')).toBe('17/11/2026')
    expect(formatBusinessDate('2026-11-17', 'en-US')).toBe('11/17/2026')
    expect(() => formatBusinessDate('2026-1-7', 'id-ID')).toThrow(RangeError)
  })
})

describe('parseDateInput', () => {
  it.each([
    ['17/11/2026', 'id-ID', '2026-11-17'],
    ['5/2/2026', 'id-ID', '2026-02-05'],
    ['11/17/2026', 'en-US', '2026-11-17'],
    ['17/11/2026', 'en-US', null],
    ['31/02/2026', 'id-ID', null],
    ['29/02/2028', 'id-ID', '2028-02-29'],
    ['29/02/2026', 'id-ID', null],
    ['2026-11-17', 'id-ID', null],
    ['', 'id-ID', null],
  ] as const)('%s (%s) -> %s', (text, locale, expected) => {
    expect(parseDateInput(text, locale)).toBe(expected)
  })
})

describe('parseQtyLocale (V-72)', () => {
  it.each([
    ['1,5', 'id-ID', '1.5'],
    ['1.500', 'id-ID', '1500'],
    ['1.500,25', 'id-ID', '1500.25'],
    ['12', 'id-ID', '12'],
    ['0,25', 'id-ID', '0.25'],
    ['-2,5', 'id-ID', '-2.5'],
    ['\u22122,5', 'id-ID', '-2.5'],
    ['1.5', 'en-US', '1.5'],
    ['1,500.5', 'en-US', '1500.5'],
    ['1,500', 'en-US', '1500'],
  ] as const)('%s (%s) -> %s', (text, locale, qty) => {
    expect(parseQtyLocale(text, locale)).toEqual({ ok: true, qty })
  })

  it.each([
    ['1.5', 'id-ID', 'DOT_DECIMAL'],
    ['12.34', 'id-ID', 'DOT_DECIMAL'],
    ['1,5', 'en-US', 'DOT_DECIMAL'],
    ['', 'id-ID', 'INVALID'],
    ['abc', 'id-ID', 'INVALID'],
    ['1,12345', 'id-ID', 'INVALID'],
    ['1..500', 'id-ID', 'INVALID'],
    ['1.50.000', 'id-ID', 'INVALID'],
    ['1,5,5', 'id-ID', 'INVALID'],
  ] as const)('%s (%s) -> %s', (text, locale, error) => {
    expect(parseQtyLocale(text, locale)).toEqual({ ok: false, error })
  })
})

describe('formatQtyText', () => {
  it('formats canonical strings per locale and returns non-quantities unchanged', () => {
    expect(formatQtyText('10.0000', 'id-ID')).toBe('10')
    expect(formatQtyText('1500.5', 'id-ID')).toBe('1.500,5')
    expect(formatQtyText('-2.5', 'en-US')).toBe('\u22122.5')
    expect(formatQtyText('abc', 'id-ID')).toBe('abc')
  })
})
