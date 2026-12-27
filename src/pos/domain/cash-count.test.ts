import { describe, expect, it } from 'vitest'
import { sumDenominations } from './cash-count'

describe('pos/domain/cash-count (BR-SHF-017)', () => {
  it('sums rupiah notes and coins', () => {
    expect(sumDenominations({ 100_000: 5, 50_000: 9, 500: 1 })).toBe(950_500)
    expect(sumDenominations({})).toBe(0)
  })
})
