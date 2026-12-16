import { describe, expect, it } from 'vitest'
import { parseQty, toMoney } from '~/lib/kernel'
import { planRefund } from './return-refund'

const line = {
  qtySold: parseQty('3'),
  qtyAlreadyReturned: parseQty('0'),
  qtyReturn: parseQty('1'),
  originalNet: toMoney(48_330),
  originalScAlloc: toMoney(0),
  originalTaxAlloc: toMoney(5_316),
  returnedSoFar: { net: toMoney(0), sc: toMoney(0), tax: toMoney(0) },
}
const cash = { id: 'cash', code: 'CASH', name: 'Tunai', kind: 'CASH' as const }
const plan = (tenders: { id: string; code: string; name: string; available: number }[]) =>
  planRefund({
    lines: [line],
    priceTaxMode: 'EXCLUSIVE',
    cashRoundingUnit: 100,
    method: cash,
    nonCashTenders: tenders,
  })
const summary = (p: ReturnType<typeof plan>) => p.rows.map((r) => [r.method_id, r.amount_applied])

describe('planRefund (BR-RTR-007, V-85)', () => {
  it('uses cash for what the non-cash payment cannot cover', () => {
    const p = plan([{ id: 'qris', code: 'QRIS', name: 'QRIS', available: 10_000 }])
    expect(summary(p)).toEqual([['qris', 10_000], ['cash', 7_900]])
    expect(p.total).toBe(17_900)
    expect(p.calc.rounding).toBe(18)
  })

  it('fills two non-cash methods in order', () => {
    const p = plan([
      { id: 'a', code: 'A', name: 'A', available: 5_000 },
      { id: 'b', code: 'B', name: 'B', available: 20_000 },
    ])
    expect(summary(p)).toEqual([['a', 5_000], ['b', 12_882]])
    expect(p.total).toBe(17_882)
  })

  it('refunds all cash when nothing non-cash is left', () => {
    const p = plan([{ id: 'qris', code: 'QRIS', name: 'QRIS', available: 0 }])
    expect(summary(p)).toEqual([['cash', 17_900]])
  })
})
