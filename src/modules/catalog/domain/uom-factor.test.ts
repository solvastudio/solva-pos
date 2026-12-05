import { describe, expect, it } from 'vitest'
import { normalizePositiveFactor } from './uom-factor'

describe('normalizePositiveFactor', () => {
  it('returns the canonical factor for plain positive decimals', () => {
    expect(normalizePositiveFactor(' 24 ')).toBe('24')
    expect(normalizePositiveFactor('1.5000')).toBe('1.5')
    expect(normalizePositiveFactor('0.25')).toBe('0.25')
  })

  it('rejects zero, negatives, grouping, and too many decimals', () => {
    for (const raw of ['', '0', '0.0000', '-2', '1,5', '1.23456', '1e3', 'abc']) {
      expect(normalizePositiveFactor(raw)).toBeNull()
    }
  })
})
