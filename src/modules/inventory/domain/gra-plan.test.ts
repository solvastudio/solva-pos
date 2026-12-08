import { describe, expect, it } from 'vitest'
import { parseQty, toMoney } from '~/lib/kernel'
import { isNegativeState, planGraLine, type GraPlanInput } from './gra-plan'

// GR line of V-59/V-60: 10 pcs at 10,000, net 100,000.
const base: GraPlanInput = {
  state: { netQtyBase: parseQty('10'), netCostValue: toMoney(100000), netPpn: toMoney(0) },
  conversionFactor: parseQty('1'),
  grQtyBase: parseQty('10'),
  lineNet: toMoney(100000),
  docDiscountAlloc: toMoney(0),
  qtyDelta: parseQty('0'),
  qtyBonusDelta: parseQty('0'),
  qtyDeltaBase: parseQty('0'),
  qtyMode: null,
  valueDelta: toMoney(0),
  ppnDelta: toMoney(0),
}

describe('planGraLine (BR-STK-039/040)', () => {
  it('V-59: +10 TOTAL keeps the line value and moves the qty at the effective cost', () => {
    const plan = planGraLine({ ...base, qtyDelta: parseQty('10'), qtyDeltaBase: parseQty('10'), qtyMode: 'TOTAL' }, false)
    expect(plan).toEqual({
      qtyValue: 0,
      costDelta: 0,
      next: { netQtyBase: '20', netCostValue: 100000, netPpn: 0 },
      movementValue: 100000,
    })
  })

  it('V-60: +2 UNIT_PRICE adds the unit price only', () => {
    const plan = planGraLine({ ...base, qtyDelta: parseQty('2'), qtyDeltaBase: parseQty('2'), qtyMode: 'UNIT_PRICE' }, false)
    expect(plan.qtyValue).toBe(20000)
    expect(plan.costDelta).toBe(20000)
    expect(plan.movementValue).toBe(20000)
  })

  it('adds VAT to cost only for a non-PKP outlet', () => {
    const input = { ...base, ppnDelta: toMoney(1100) }
    expect(planGraLine(input, false).costDelta).toBe(1100)
    expect(planGraLine(input, true).costDelta).toBe(0)
  })

  it('flags a rebate larger than the line cost as negative', () => {
    const plan = planGraLine({ ...base, valueDelta: toMoney(-100001) }, false)
    expect(plan.movementValue).toBe(0)
    expect(isNegativeState(plan.next)).toBe(true)
  })
})
