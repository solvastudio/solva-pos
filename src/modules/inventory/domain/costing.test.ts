import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { parseQty, toMoney, QtyError } from '~/lib/kernel'
import {
  applyAdjustment,
  applyIn,
  applyInAtReference,
  applyOut,
  applyOutAtValue,
  applyRevaluation,
  averageCostForDisplay,
  emptyBalance,
  type StockBalance,
} from './costing'

const q = (s: string) => parseQty(s)
const m = (n: number) => toMoney(n)

function bal(qty: string, value: number, refValue?: number, refQty?: string): StockBalance {
  return {
    qty: q(qty),
    inventoryValue: m(value),
    refValue: m(refValue ?? value),
    refQty: q(refQty ?? qty),
    rev: 0,
    costUnknown: false,
    uncostedOutQty: q('0'),
    estimated: false,
  }
}

describe('inventory/costing V-12 (BR-HPP-003 table in sequence)', () => {
  it('GR 100@8000, jual 30 → HPP 240000; GR 50=425000; jual 7 → 57458; jual 113 → 927542 (habis)', () => {
    const r1 = applyIn(emptyBalance(), q('100'), m(800000), 'DECLARED')
    expect(r1.next.qty).toBe('100')
    expect(r1.next.inventoryValue).toBe(800000)

    const r2 = applyOut(r1.next, q('30'))
    expect(-r2.valueDelta).toBe(240000)
    expect(r2.next.qty).toBe('70')
    expect(r2.next.inventoryValue).toBe(560000)
    expect(r2.costBasis).toBe('AVERAGE')
    expect(averageCostForDisplay(r2.next)).toBe('8000.00')

    const r3 = applyIn(r2.next, q('50'), m(425000), 'DECLARED')
    expect(r3.next.qty).toBe('120')
    expect(r3.next.inventoryValue).toBe(985000)
    expect(averageCostForDisplay(r3.next)).toBe('8208.33')

    const r4 = applyOut(r3.next, q('7'))
    expect(-r4.valueDelta).toBe(57458)
    expect(r4.next.qty).toBe('113')
    expect(r4.next.inventoryValue).toBe(927542)
    expect(averageCostForDisplay(r4.next)).toBe('8208.34')

    const r5 = applyOut(r4.next, q('113'))
    expect(-r5.valueDelta).toBe(927542)
    expect(r5.next.qty).toBe('0')
    expect(r5.next.inventoryValue).toBe(0)
    expect(averageCostForDisplay(r5.next)).toBeNull()
  })
})

describe('inventory/costing V-13 (HPP telat, BR-HPP-004)', () => {
  it('balance 70/560000 → GR 50=425000 → 120/985000 → sell 10 → COGS 82083 → 110/902917', () => {
    const b = bal('70', 560000)
    const g = applyIn(b, q('50'), m(425000), 'DECLARED')
    const s = applyOut(g.next, q('10'))
    expect(-s.valueDelta).toBe(82083)
    expect(s.next.qty).toBe('110')
    expect(s.next.inventoryValue).toBe(902917)
  })
})

describe('inventory/costing V-14 (negative stock, BR-HPP-005)', () => {
  it('balance 3/24000 sell 5 → COGS 40000, balance −2/−16000 MIXED negative; GR 20@9000 → 18/162000', () => {
    const b = applyIn(emptyBalance(), q('3'), m(24000), 'DECLARED').next
    const s = applyOut(b, q('5'))
    expect(-s.valueDelta).toBe(40000)
    expect(s.next.qty).toBe('-2')
    expect(s.next.inventoryValue).toBe(-16000)
    expect(s.costBasis).toBe('MIXED')
    expect(s.isNegativeResult).toBe(true)
    expect(s.noReference).toBe(false)

    const g = applyIn(s.next, q('20'), m(180000), 'DECLARED')
    expect(g.next.qty).toBe('18')
    expect(g.next.inventoryValue).toBe(162000)
    expect(g.residual).toBe(2000)
    expect(g.isNegativeResult).toBe(false)
  })
})

describe('inventory/costing V-15 (bagian costing transfer)', () => {
  it('send 40 from 120/985000 → 80/656667; receive 38 at destination → 48/401916 (TRANSFER basis)', () => {
    const a = applyOut(bal('120', 985000), q('40'))
    expect(-a.valueDelta).toBe(328333)
    expect(a.next.qty).toBe('80')
    expect(a.next.inventoryValue).toBe(656667)

    const dest = applyIn(bal('10', 90000), q('38'), m(311916), 'TRANSFER')
    expect(dest.next.qty).toBe('48')
    expect(dest.next.inventoryValue).toBe(401916)
    expect(dest.costBasis).toBe('TRANSFER')
  })
})

describe('inventory/costing V-16 (penyesuaian opname, BR-STK-030/032)', () => {
  it('delta −3 and +5 on 80/656667; balance −2/−16000 physical 0 → +16000; physical 5 → 5/40000', () => {
    const minus = applyAdjustment(bal('80', 656667), q('-3'))
    expect(-minus.valueDelta).toBe(24625)
    expect(minus.next.qty).toBe('77')
    expect(minus.next.inventoryValue).toBe(632042)

    const plus = applyAdjustment(bal('80', 656667), q('5'))
    expect(plus.valueDelta).toBe(41042)
    expect(plus.next.qty).toBe('85')
    expect(plus.next.inventoryValue).toBe(697709)

    const neg = bal('-2', -16000, 24000, '3')
    const toZero = applyAdjustment(neg, q('2'))
    expect(toZero.next.qty).toBe('0')
    expect(toZero.next.inventoryValue).toBe(0)
    expect(toZero.valueDelta).toBe(16000)

    const toFive = applyAdjustment(neg, q('7'))
    expect(toFive.next.qty).toBe('5')
    expect(toFive.next.inventoryValue).toBe(40000)
  })
})

describe('inventory/costing return (BR-HPP-007) and edge cases', () => {
  it('return 1 on 113/927542 with snapshot 8208 → 114/935750 (SNAPSHOT basis)', () => {
    const r = applyIn(bal('113', 927542), q('1'), m(8208), 'SNAPSHOT')
    expect(r.next.qty).toBe('114')
    expect(r.next.inventoryValue).toBe(935750)
    expect(r.costBasis).toBe('SNAPSHOT')
  })

  it('outflow from balance 0 without a reference: COGS 0, negative balance, noReference', () => {
    const r = applyOut(emptyBalance(), q('1'))
    expect(r.valueDelta).toBe(0)
    expect(r.next.qty).toBe('-1')
    expect(r.next.inventoryValue).toBe(0)
    expect(r.noReference).toBe(true)
    expect(r.isNegativeResult).toBe(true)
  })

  it('qtyOut must be > 0 and a zero denominator is rejected', () => {
    expect(() => applyOut(bal('10', 1000), q('0'))).toThrow(QtyError)
    expect(() => applyInAtReference(emptyBalance(), q('0'))).toThrow(QtyError)
  })

  it('applyInAtReference uses the reference cost on a negative balance', () => {
    const r = applyInAtReference(bal('-2', -16000, 24000, '3'), q('2'))
    expect(r.next.qty).toBe('0')
    expect(r.next.inventoryValue).toBe(0)
    expect(r.valueDelta).toBe(16000)
  })

  it('4-decimal quantity scale is preserved', () => {
    const r = applyIn(emptyBalance(), q('0.3333'), m(1000), 'DECLARED')
    expect(r.next.qty).toBe('0.3333')
    const s = applyOut(r.next, q('0.1111'))
    expect(s.next.qty).toBe('0.2222')
  })
})

describe('inventory/costing revaluation and out-at-value (BR-HPP-011)', () => {
  it('V-58 stock part: 110/120000 revalued +6000 → 110/126000, residual 0', () => {
    const r = applyRevaluation(bal('110', 120000), m(6000))
    expect(r.valueDelta).toBe(6000)
    expect(r.valueAfter).toBe(126000)
    expect(r.qtyAfter).toBe(q('110'))
    expect(r.residual).toBe(0)
  })

  it('negative revaluation is clamped at value 0; the rest is residual', () => {
    const r = applyRevaluation(bal('10', 3000), m(-5000))
    expect(r.valueDelta).toBe(-3000)
    expect(r.valueAfter).toBe(0)
    expect(r.residual).toBe(-2000)
  })

  it('V-62: balance ≤ 0 absorbs nothing; the whole value is residual', () => {
    const r = applyRevaluation(bal('-5', -5000, 10000, '10'), m(2000))
    expect(r.valueDelta).toBe(0)
    expect(r.valueAfter).toBe(-5000)
    expect(r.residual).toBe(2000)
  })

  it('V-61: out 20 at 22000 from 60/66000 → 40/44000, residual 0', () => {
    const r = applyOutAtValue(bal('60', 66000), q('20'), m(22000))
    expect(r.valueDelta).toBe(-22000)
    expect(r.qtyAfter).toBe(q('40'))
    expect(r.valueAfter).toBe(44000)
    expect(r.residual).toBe(0)
  })

  it('out at value larger than the stock value is clamped; residual is negative', () => {
    const r = applyOutAtValue(bal('10', 5000), q('4'), m(8000))
    expect(r.valueDelta).toBe(-5000)
    expect(r.valueAfter).toBe(0)
    expect(r.residual).toBe(-3000)
  })

  it('out of the whole balance forces value 0 and puts the difference in residual', () => {
    const r = applyOutAtValue(bal('5', 7000), q('5'), m(5000))
    expect(r.valueDelta).toBe(-7000)
    expect(r.valueAfter).toBe(0)
    expect(r.residual).toBe(2000)
  })

  it('out at value rejects qty above the balance', () => {
    expect(() => applyOutAtValue(bal('3', 3000), q('4'), m(4000))).toThrow(RangeError)
  })

  it('property: applied + residual always equals the requested value, and value stays ≥ 0 while qty > 0', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1000 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: -2_000_000, max: 2_000_000 }),
        (qtyInt, value, v) => {
          const r = applyRevaluation(bal(String(qtyInt), value), m(v))
          expect(r.valueDelta + r.residual).toBe(v)
          expect(r.valueAfter).toBeGreaterThanOrEqual(0)
        },
      ),
    )
  })
})

describe('inventory/costing inbound onto a negative balance (BR-HPP-013)', () => {
  it('V-66: −10/−30000 + GR 12 = 24000 → 2/4000, movement +34000, residual −10000; next sale of 1 costs 2000', () => {
    const r = applyIn(bal('-10', -30000, 30000, '10'), q('12'), m(24000), 'DECLARED')
    expect(r.qtyAfter).toBe(q('2'))
    expect(r.valueAfter).toBe(4000)
    expect(r.valueDelta).toBe(34000)
    expect(r.residual).toBe(-10000)
    expect(-applyOut(r.next, q('1')).valueDelta).toBe(2000)
  })

  it('V-67: units still short keep their old value; reaching qty 0 puts the difference in residual', () => {
    const r1 = applyIn(bal('-10', -30000, 30000, '10'), q('5'), m(40000), 'DECLARED')
    expect(r1.qtyAfter).toBe(q('-5'))
    expect(r1.valueAfter).toBe(-15000)
    expect(r1.valueDelta).toBe(15000)
    expect(r1.residual).toBe(25000)
    const r2 = applyIn(r1.next, q('5'), m(40000), 'DECLARED')
    expect(r2.qtyAfter).toBe(q('0'))
    expect(r2.valueAfter).toBe(0)
    expect(r2.valueDelta).toBe(15000)
    expect(r2.residual).toBe(25000)
  })

  it('V-14: −2/−16000 + GR 20 = 180000 → 18/162000, residual +2000', () => {
    const r = applyIn(bal('-2', -16000, 24000, '3'), q('20'), m(180000), 'DECLARED')
    expect(r.valueAfter).toBe(162000)
    expect(r.valueDelta).toBe(178000)
    expect(r.residual).toBe(2000)
  })

  it('a positive adjustment on a negative balance follows the same rule', () => {
    // Reference cost 1000 but the negative value is −30000 for −10 units: +12 at 12000 would leave 2 / −18000.
    const r = applyAdjustment(bal('-10', -30000, 1000, '1'), q('12'))
    expect(r.valueAfter).toBe(2000)
    expect(r.valueDelta).toBe(32000)
    expect(r.residual).toBe(-20000)
  })

  it('property: inbound never contradicts the qty sign, valueDelta ≥ 0, and valueDelta + residual = valueIn', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1000, max: 1000 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: 1, max: 1000 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        (qtyBefore, absValue, qtyIn, valueIn) => {
          const value = qtyBefore > 0 ? absValue : qtyBefore < 0 ? -absValue : 0
          const r = applyIn(bal(String(qtyBefore), value, 1000, '1'), q(String(qtyIn)), m(valueIn), 'DECLARED')
          const after = qtyBefore + qtyIn
          if (after > 0) expect(r.valueAfter).toBeGreaterThanOrEqual(0)
          if (after < 0) expect(r.valueAfter).toBeLessThanOrEqual(0)
          if (after === 0) expect(r.valueAfter).toBe(0)
          expect(r.valueDelta).toBeGreaterThanOrEqual(0)
          expect(r.valueDelta + r.residual).toBe(valueIn)
        },
      ),
    )
  })
})
