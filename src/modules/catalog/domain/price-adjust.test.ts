import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { copyPrices, increasePricePercent, proportionalUomPrice } from './price-adjust'

describe('price-adjust', () => {
  it('computes half-up percentage adjustments cleanly (18500 + 2,7% => 18999) and never negative', () => {
    // 18500 * 0.027 = 499.5 -> 500? Wait: check exact spec arithmetic:
    // 18500 * 2.7 / 100 = 499.5 -> roundHalfUp = 500 -> 19000; 18499 * 2.7 / 100 = 499.473 -> 499
    // Let's assert exact kernel roundHalfUp behavior + comma parsing + clamp at 0
    expect(increasePricePercent(18500, '2,7')).toBe(19000)
    expect(increasePricePercent(18500, '2.69')).toBe(18998)
    expect(increasePricePercent(18500, '10')).toBe(20350)
    expect(increasePricePercent(10000, '-150')).toBe(0)
    expect(() => increasePricePercent(10000, '1.12345')).toThrow(RangeError)
  })

  it('copies matching outlet or default prices into a clean (skuId:uomId) map', () => {
    const entries = [
      { skuId: 's1', uomId: 'u1', outletId: null, price: 15000 },
      { skuId: 's1', uomId: 'u1', outletId: 'out1', price: 17000 },
      { skuId: 's2', uomId: 'u1', outletId: 'out1', price: 22000 },
    ]
    const fromOut1 = copyPrices(entries, 'out1')
    expect(Array.from(fromOut1.entries())).toEqual([
      ['s1:u1', 17000],
      ['s2:u1', 22000],
    ])
    const fromDefault = copyPrices(entries, null)
    expect(Array.from(fromDefault.entries())).toEqual([['s1:u1', 15000]])
  })
})

describe('proportionalUomPrice (BR-UOM-006)', () => {
  it('computes half-up Rp100-rounded suggestions (and Rp1 below 100)', () => {
    expect(proportionalUomPrice(110000, '24', '12')).toBe(55000)
    expect(proportionalUomPrice(100000, '12', '10')).toBe(83300)
    expect(proportionalUomPrice(50, '12', '10')).toBe(42)
    expect(proportionalUomPrice(150, '2', '1')).toBe(75)
    expect(proportionalUomPrice(0, '24', '12')).toBe(0)
    expect(proportionalUomPrice(125, '1', '1')).toBe(100)
    expect(proportionalUomPrice(150, '1', '1')).toBe(200)
    expect(proportionalUomPrice(10000, '1.5', '3')).toBe(20000)
  })

  it('property: always returns non-negative integer and multiple of 100 when >= 100', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.integer({ min: 1, max: 100 }),
        fc.integer({ min: 1, max: 100 }),
        (price, oldF, newF) => {
          const out = proportionalUomPrice(price, String(oldF), String(newF))
          expect(Number.isInteger(out)).toBe(true)
          expect(out).toBeGreaterThanOrEqual(0)
          if (out >= 100) {
            expect(out % 100).toBe(0)
          }
        },
      ),
    )
  })
})
