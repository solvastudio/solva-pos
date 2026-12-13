import { describe, expect, it } from 'vitest'
import { allocateSplitDiscounts, type SplitSourceLine } from './split-discounts'

const line = (over: Partial<SplitSourceLine> = {}): SplitSourceLine => ({
  unitPrice: 100_000,
  discountType: null,
  discountPct: null,
  discountInput: null,
  ...over,
})
const piece = (source: string, id: string, qty = '1') => ({ source_bill_item_id: source, item_id: id, qty })

describe('allocateSplitDiscounts (BR-SPL-004)', () => {
  it('weights the bill discount by each child after its line discounts', () => {
    const sources = new Map([
      ['a', line({ discountType: 'PERCENT', discountPct: '50' })],
      ['b', line()],
    ])
    const res = allocateSplitDiscounts(sources, [{ items: [piece('a', 'a1')] }, { items: [piece('b', 'b1')] }], 30_000)
    expect(res.billDiscounts).toEqual([10_000, 20_000])
  })

  it('shares a nominal line discount by quantity and returns no bill shares without a bill discount', () => {
    const sources = new Map([['a', line({ discountType: 'NOMINAL', discountInput: 3000 })]])
    const res = allocateSplitDiscounts(
      sources,
      [{ items: [piece('a', 'a1', '1')] }, { items: [piece('a', 'a2', '2')] }],
      null,
    )
    expect([res.lineDiscounts.get('a1'), res.lineDiscounts.get('a2')]).toEqual([1000, 2000])
    expect(res.billDiscounts).toBeNull()
  })
})
