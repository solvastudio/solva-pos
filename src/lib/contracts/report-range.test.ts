import { describe, expect, it } from 'vitest'
import {
  defaultRangeEndingAt,
  explicitRanges,
  rangeBounds,
  shiftYmd,
  summarizeRanges,
} from './report-range'

describe('shiftYmd', () => {
  it('moves across month and year boundaries', () => {
    expect(shiftYmd('2026-03-01', -1)).toBe('2026-02-28')
    expect(shiftYmd('2026-01-01', -1)).toBe('2025-12-31')
    expect(shiftYmd('2026-12-31', 1)).toBe('2027-01-01')
  })

  it('handles leap years', () => {
    expect(shiftYmd('2028-03-01', -1)).toBe('2028-02-29')
  })

  it('rejects malformed or impossible dates', () => {
    expect(() => shiftYmd('2026-2-1', 1)).toThrow(RangeError)
    expect(() => shiftYmd('2026-02-31', 1)).toThrow(RangeError)
  })
})

describe('defaultRangeEndingAt', () => {
  it('covers 7 business days ending on the given date', () => {
    expect(defaultRangeEndingAt('2026-11-17')).toEqual({ from: '2026-11-11', to: '2026-11-17' })
  })

  it('supports another length', () => {
    expect(defaultRangeEndingAt('2026-11-17', 1)).toEqual({ from: '2026-11-17', to: '2026-11-17' })
  })

  it('rejects a non-positive length', () => {
    expect(() => defaultRangeEndingAt('2026-11-17', 0)).toThrow(RangeError)
  })
})

describe('explicitRanges', () => {
  it('applies the same range to each outlet', () => {
    expect(explicitRanges(['a', 'b'], '2026-11-01', '2026-11-07')).toEqual([
      { outletId: 'a', from: '2026-11-01', to: '2026-11-07' },
      { outletId: 'b', from: '2026-11-01', to: '2026-11-07' },
    ])
  })
})

describe('summarizeRanges', () => {
  it('is single when every outlet has the same range', () => {
    expect(summarizeRanges(explicitRanges(['a', 'b'], '2026-11-01', '2026-11-07'))).toEqual({
      kind: 'single',
      from: '2026-11-01',
      to: '2026-11-07',
    })
  })

  it('is perOutlet when ranges differ', () => {
    const ranges = [
      { outletId: 'a', from: '2026-11-10', to: '2026-11-16' },
      { outletId: 'b', from: '2026-11-11', to: '2026-11-17' },
    ]
    expect(summarizeRanges(ranges)).toEqual({ kind: 'perOutlet', items: ranges })
  })

  it('is an empty perOutlet without outlets', () => {
    expect(summarizeRanges([])).toEqual({ kind: 'perOutlet', items: [] })
  })
})

describe('rangeBounds', () => {
  it('returns a single range as is', () => {
    expect(rangeBounds({ kind: 'single', from: '2026-11-01', to: '2026-11-07' })).toEqual({
      from: '2026-11-01',
      to: '2026-11-07',
    })
  })

  it('returns the widest span of per-outlet ranges', () => {
    expect(
      rangeBounds({
        kind: 'perOutlet',
        items: [
          { outletId: 'a', from: '2026-11-10', to: '2026-11-16' },
          { outletId: 'b', from: '2026-11-11', to: '2026-11-17' },
        ],
      }),
    ).toEqual({ from: '2026-11-10', to: '2026-11-17' })
  })

  it('is null without outlets', () => {
    expect(rangeBounds({ kind: 'perOutlet', items: [] })).toBeNull()
  })
})
