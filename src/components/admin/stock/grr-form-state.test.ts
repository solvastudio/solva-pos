import { describe, expect, it } from 'vitest'
import { copyGrrToDraft, emptyGrrForm, grrLinesFromNetStates, toGrrDraftInput } from './grr-form-state'
import type { GrLineNetViewRow, GrrDetailView } from './stock-doc-types'

const LINE_1: GrLineNetViewRow = {
  grLineId: 'grl-1',
  lineNo: 1,
  skuId: 'sku-1',
  uomId: 'uom-1',
  uomCode: 'dus',
  baseUomCode: 'pcs',
  conversionFactor: '12',
  taxable: true,
  qty: '10',
  qtyBonus: '0',
  qtyBase: '120',
  netQtyBase: '120',
  netCostValue: 100000,
  netPpn: 11000,
}

const LINE_2: GrLineNetViewRow = {
  grLineId: 'grl-2',
  lineNo: 2,
  skuId: 'sku-2',
  uomId: 'uom-2',
  uomCode: 'pcs',
  baseUomCode: 'pcs',
  conversionFactor: '1',
  taxable: false,
  qty: '5',
  qtyBonus: '0',
  qtyBase: '5',
  netQtyBase: '5',
  netCostValue: 50000,
  netPpn: 0,
}

describe('grr-form-state', () => {
  it('omits empty lines and sends null ppnAmount until ppnEdited is true', () => {
    const state = emptyGrrForm('gr-1')
    state.lines = grrLinesFromNetStates([LINE_1, LINE_2])
    state.lines[0]!.qty = '2'
    state.ppnAmount = 2200

    const first = toGrrDraftInput(state)
    expect(first.lines).toEqual([{ grLineId: 'grl-1', qty: '2' }])
    expect(first.ppnAmount).toBeNull()

    state.ppnEdited = true
    state.ppnAmount = 2000
    const second = toGrrDraftInput(state)
    expect(second.ppnAmount).toBe(2000)
  })

  it('copyGrrToDraft clears id, note, and resets ppnEdited for automatic recalculation', () => {
    const detail: GrrDetailView = {
      id: 'grr-1',
      docNo: 'DRAFT-1',
      status: 'CANCELED',
      cancelReason: 'salah',
      outletId: 'out-1',
      businessDate: '2026-12-01',
      goodsReceiptId: 'gr-1',
      grDocNo: 'GR-1',
      supplierId: 'sup-1',
      isPkp: true,
      ppnAmount: 1100,
      note: 'retur lama',
      totalValue: 0,
      lines: [
        {
          id: 'l1',
          lineNo: 1,
          grLineId: 'grl-1',
          skuId: 'sku-1',
          skuCode: 'SKU-1',
          productName: 'Item',
          uomId: 'uom-1',
          qty: '2',
          qtyBase: '24',
          ppnAlloc: 1100,
          costValue: null,
          stockValueDelta: null,
          cogsDelta: null,
        },
      ],
    }
    const res = copyGrrToDraft(detail, [LINE_1, LINE_2])
    expect(res.skippedLines).toBe(0)
    expect(res.state.id).toBeNull()
    expect(res.state.note).toBe('')
    expect(res.state.ppnEdited).toBe(false)
    expect(res.state.lines[0]?.qty).toBe('2')
  })
})
