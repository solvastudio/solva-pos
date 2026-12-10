import { describe, expect, it } from 'vitest'
import { parseQty, toMoney } from '~/lib/kernel'
import { applyFirstCost, applyIn, applyInUnknown, applyOutUnknown, emptyBalance, type StockBalance } from './costing'
import { planBorrowedCorrection } from './fifo-semu'

const q = (s: string) => parseQty(s)
const m = (n: number) => toMoney(n)
const unknown = (qty: string, used = '0'): StockBalance => ({ ...emptyBalance(), qty: q(qty), uncostedOutQty: q(used) })

describe('inventory/costing unknown cost (BR-HPP-014)', () => {
  it('using goods moves no value and remembers the used units', () => {
    const r = applyOutUnknown(unknown('100'), q('20'), true)
    expect(r.next.qty).toBe('80')
    expect(r.next.uncostedOutQty).toBe('20')
    expect(r.valueDelta).toBe(0)
    expect(r.costBasis).toBe('UNKNOWN')
  })

  it('goods that only move away are not remembered', () => {
    expect(applyOutUnknown(unknown('100'), q('20'), false).next.uncostedOutQty).toBe('0')
  })

  it('only the part taken from stock counts; the short part is already visible as negative qty', () => {
    const r = applyOutUnknown(unknown('3'), q('5'), true)
    expect(r.next.qty).toBe('-2')
    expect(r.next.uncostedOutQty).toBe('3')
  })

  it('new goods covering a short balance turn the covered units into used units', () => {
    const r = applyInUnknown(unknown('-10'), q('4'), false)
    expect(r.next.qty).toBe('-6')
    expect(r.next.uncostedOutQty).toBe('4')
  })

  it('a void or return undoes the use', () => {
    expect(applyInUnknown(unknown('-10'), q('4'), true).next.uncostedOutQty).toBe('0')
    expect(applyInUnknown(unknown('80', '20'), q('5'), true).next.uncostedOutQty).toBe('15')
  })
})

describe('inventory/costing first price (BR-HPP-015)', () => {
  it('V-74: 80 on hand and 20 used, price 50 for 425000 → stock 680000, COGS 170000', () => {
    const r = applyFirstCost(unknown('80', '20'), m(425000), q('50'))
    expect(r.next.inventoryValue).toBe(680000)
    expect(r.cogs).toBe(170000)
    expect(r.borrowedValue).toBe(850000)
    expect(r.borrowedQtyStock).toBe('80')
    expect(r.borrowedQtyGone).toBe('20')
    expect(r.next.costUnknown).toBe(false)
    expect(r.next.uncostedOutQty).toBe('0')
    expect(applyIn(r.next, q('50'), m(425000), 'DECLARED').next.inventoryValue).toBe(1105000)
  })

  it('V-73: short 10, price 12 for 24000 → COGS 20000, then the receipt leaves 2 / 4000', () => {
    const r = applyFirstCost(unknown('-10'), m(24000), q('12'))
    expect(r.next.inventoryValue).toBe(-20000)
    expect(r.cogs).toBe(20000)
    expect(r.borrowedQtyGone).toBe('10')
    const after = applyIn(r.next, q('12'), m(24000), 'DECLARED')
    expect(after.next.qty).toBe('2')
    expect(after.next.inventoryValue).toBe(4000)
    expect(after.residual).toBe(0)
  })

  it('refuses a balance whose cost is already known', () => {
    expect(() => applyFirstCost({ ...unknown('1'), costUnknown: false }, m(1), q('1'))).toThrow()
  })
})

describe('inventory/fifo-semu borrowed price correction (BR-HPP-017)', () => {
  it('V-75: price 85000 corrected to 8500 → −6120000 on stock, −1530000 on COGS', () => {
    const r = planBorrowedCorrection({
      borrowedQty: q('100'),
      borrowedQtyStock: q('80'),
      recordedValue: m(8500000),
      newPriceValue: m(425000),
      newPriceQty: q('50'),
      balanceQty: q('130'),
      laterInQty: q('50'),
    })
    expect(r).toEqual({ diff: -7650000, inStock: -6120000, gone: -1530000 })
  })
})
