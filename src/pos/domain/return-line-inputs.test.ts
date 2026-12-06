import { describe, expect, it } from 'vitest'
import { parseQty, toMoney } from '~/lib/kernel'
import { buildReturnLineInputs } from './return-line-inputs'
import type { NormalizedLine } from './return-source'

function line(saleLineId: string, remainingQty: string): NormalizedLine {
  return {
    saleLineId,
    itemName: 'Item',
    uomCode: 'PCS',
    soldQty: '3',
    returnedQty: '1',
    remainingQty,
    returnedNet: 1000,
    returnedSc: 50,
    returnedTax: 110,
    originalNet: 3000,
    serviceAlloc: 150,
    taxAlloc: 330,
    defaultDisposition: 'KEMBALI_STOK',
  }
}

describe('buildReturnLineInputs', () => {
  it('builds inputs only for valid drafts within the remaining quantity', () => {
    const lines = [line('a', '2'), line('b', '2'), line('c', '2'), line('d', '2'), line('e', '2')]
    const result = buildReturnLineInputs(lines, {
      a: '1',
      b: '0',
      c: '3',
      d: 'abc',
    })

    expect(result).toHaveLength(1)
    expect(result[0]).toEqual({
      qtySold: parseQty('3'),
      qtyAlreadyReturned: parseQty('1'),
      qtyReturn: parseQty('1'),
      originalNet: toMoney(3000),
      originalScAlloc: toMoney(150),
      originalTaxAlloc: toMoney(330),
      returnedSoFar: { net: toMoney(1000), sc: toMoney(50), tax: toMoney(110) },
    })
  })

  it('returns an empty list when nothing is selected', () => {
    expect(buildReturnLineInputs([line('a', '2')], {})).toEqual([])
  })
})
