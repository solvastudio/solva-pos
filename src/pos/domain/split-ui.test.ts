import { describe, expect, it } from 'vitest'
import type { BillItemRecord, BillRecord } from '../db/types'
import {
  previewEqualSplit,
  buildSplitChildren,
  resizeSplit,
  stepQtyRow,
} from './split-ui'

function makeItem(id: string, productId: string, price: number, taxable: boolean): BillItemRecord {
  return {
    id,
    bill_id: 'b1',
    tenant_id: 't1',
    line_no: 1,
    product_id: productId,
    sku_id: `sku-${id}`,
    uom_id: 'uom-1',
    sku_code: `SKU-${id}`,
    item_name: `Item ${id}`,
    uom_code: 'pcs',
    qty: '1',
    conversion_factor: '1',
    unit_price: price,
    price_source: 'OUTLET',
    is_open_price: false,
    taxable,
    discount_type: null,
    discount_pct: null,
    discount_input: null,
    discount_approved_by: null,
    note: null,
    status: 'ACTIVE',
    created_event_id: 'evt-1',
    created_at_device: '2026-11-20T10:00:00.000Z',
    updated_at: '2026-11-20T10:00:00.000Z',
    deleted_at: null,
  }
}

describe('pos/domain/split-ui', () => {
  it('previewEqualSplit computes V-83 shares (13067, 13067, 13066) under PPN_PB1', () => {
    const bill = {
      id: 'b1',
      bill_ref: 'B-001',
      bill_discount_type: null,
      bill_discount_pct: null,
      bill_discount_input: null,
    } as unknown as BillRecord

    const items = [
      makeItem('1', 'p-pb1', 20000, true),
      makeItem('2', 'p-ppn', 10000, true),
      makeItem('3', 'p-ex', 5000, false),
    ]
    const lookup = (id: string | null | undefined) =>
      id === 'p-pb1' ? 'PB1' : id === 'p-ppn' ? 'PPN' : id === 'p-ex' ? 'EXEMPT' : 'UNRESOLVED'

    const previews = previewEqualSplit({
      bill,
      activeItems: items,
      shareCount: 3,
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN_PB1',
        taxRate: '0',
        ppnRate: '11.0000',
        pb1Rate: '10.0000',
        serviceChargeEnabled: true,
        serviceChargeRate: '5.0000',
        serviceChargeTaxable: true,
      },
      cashRoundingUnit: 0,
      taxLookup: lookup,
    })

    expect(previews.map((p) => p.grandTotal)).toEqual([13067, 13067, 13066])
  })
})

describe('split screen rules', () => {
  const items = [
    { id: 'a', qty: '2' },
    { id: 'b', qty: '1' },
  ]

  it('steps a quantity cell without passing the line quantity', () => {
    expect(stepQtyRow(['1', '0'], 1, 1, '2')).toEqual(['1', '1'])
    expect(stepQtyRow(['1', '1'], 1, 1, '2')).toBeNull()
    expect(stepQtyRow(['1', '0'], 1, -1, '2')).toBeNull()
  })

  it('keeps assignments inside the new number of parts', () => {
    const next = resizeSplit(['a'], new Map([['a', 3]]), new Map([['a', ['1', '0', '1', '0']]]), 1)
    expect(next.groupCount).toBe(2)
    expect(next.itemAssign.get('a')).toBe(1)
    expect(next.qtyMatrix.get('a')).toEqual(['1', '0'])
  })

  it('builds child bills per mode', () => {
    const assign = new Map([['a', 0], ['b', 1]])
    const matrix = new Map([['a', ['1', '1']], ['b', ['0', '1']]])
    expect(buildSplitChildren('EQUAL', items, assign, matrix, 2)).toEqual([
      { shareIndex: 1, shareCount: 2, items: [] },
      { shareIndex: 2, shareCount: 2, items: [] },
    ])
    expect(buildSplitChildren('ITEM', items, assign, matrix, 2)[1]).toEqual({
      items: [{ sourceBillItemId: 'b', lineNo: 1, qty: '1' }],
    })
    expect(buildSplitChildren('QTY', items, assign, matrix, 2)[1]).toEqual({
      items: [
        { sourceBillItemId: 'a', lineNo: 1, qty: '1' },
        { sourceBillItemId: 'b', lineNo: 2, qty: '1' },
      ],
    })
  })
})
