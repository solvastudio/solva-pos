import { describe, expect, it } from 'vitest'
import { parseQty } from '~/lib/kernel'
import { chosenByProduct } from './chosen-products'

const line = (productId: string | null, lineId: string, uomKey: string, qty: string) => ({
  productId,
  lineId,
  uomKey,
  qty: parseQty(qty),
})

describe('chosenByProduct', () => {
  it('sums same-unit lines and offers removal only for a single line', () => {
    const chosen = chosenByProduct([
      line('p1', 'l1', 'pcs', '1'),
      line('p1', 'l2', 'pcs', '2'),
      line('p2', 'l3', 'pcs', '1'),
      line('p3', 'l4', 'box', '1'),
      line('p3', 'l5', 'pcs', '1'),
      line(null, 'l6', 'pcs', '1'),
    ])
    expect(chosen.get('p1')).toEqual({ qty: parseQty('3'), lineId: null })
    expect(chosen.get('p2')).toEqual({ qty: parseQty('1'), lineId: 'l3' })
    expect(chosen.get('p3')).toEqual({ qty: null, lineId: null })
    expect(chosen.size).toBe(3)
  })
})
