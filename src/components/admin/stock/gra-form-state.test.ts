import { describe, expect, it } from 'vitest'
import { autoSplit, copyGraToDraft, emptyGraForm, fromGraDetail, linesFromNetStates, toGraDraftInput } from './gra-form-state'
import type { GraDetailView, GrLineNetViewRow } from './stock-doc-types'

const LINE_1: GrLineNetViewRow = {
  grLineId: 'grl-1',
  lineNo: 1,
  skuId: 'sku-1',
  uomId: 'uom-1',
  conversionFactor: '1',
  taxable: true,
  qty: '10',
  qtyBonus: '0',
  qtyBase: '10',
  netQtyBase: '10',
  netCostValue: 100000,
  netPpn: 11000,
}

const LINE_2: GrLineNetViewRow = {
  grLineId: 'grl-2',
  lineNo: 2,
  skuId: 'sku-2',
  uomId: 'uom-1',
  conversionFactor: '1',
  taxable: false,
  qty: '5',
  qtyBonus: '0',
  qtyBase: '5',
  netQtyBase: '5',
  netCostValue: 50000,
  netPpn: 0,
}

describe('gra-form-state', () => {
  it('forces negative valueDelta for REBATE and omits qty fields', () => {
    const base = emptyGraForm('gr-1')
    base.reason = 'REBATE'
    base.lines = linesFromNetStates([LINE_1, LINE_2], 'REBATE')
    base.lines[0]!.valueAbs = 5000

    const payload = toGraDraftInput(base)
    expect(payload.lines).toEqual([{ grLineId: 'grl-1', valueDelta: -5000 }])
    expect(payload.lines[0]).not.toHaveProperty('qtyDelta')
  })

  it('sends qtyDelta, qtyBonusDelta, and qtyMode for KOREKSI_QTY', () => {
    const base = emptyGraForm('gr-1')
    base.reason = 'KOREKSI_QTY'
    base.lines = linesFromNetStates([LINE_1], 'KOREKSI_QTY')
    base.lines[0]!.qtyDelta = '2'
    base.lines[0]!.qtyMode = 'UNIT_PRICE'

    const payload = toGraDraftInput(base)
    expect(payload.lines).toEqual([
      { grLineId: 'grl-1', qtyDelta: '2', qtyBonusDelta: '0', qtyMode: 'UNIT_PRICE' },
    ])
  })

  it('omits unchanged lines from payload', () => {
    const base = emptyGraForm('gr-1')
    base.reason = 'BIAYA_SUSULAN'
    base.lines = linesFromNetStates([LINE_1, LINE_2], 'BIAYA_SUSULAN')
    base.lines[1]!.valueAbs = 3000

    const payload = toGraDraftInput(base)
    expect(payload.lines).toEqual([{ grLineId: 'grl-2', valueDelta: 3000 }])
  })

  it('splits amounts using largest-remainder and handles negatives and zero weights', () => {
    expect(autoSplit(10000, [100000, 0, 50000])).toEqual([6667, 0, 3333])
    expect(autoSplit(-10000, [1, 1])).toEqual([-5000, -5000])
    expect(autoSplit(100, [0, 0])).toEqual([0, 0])
  })

  it('restores negative signs and quantities from GraDetailView', () => {
    const detail: GraDetailView = {
      id: 'gra-1',
      docNo: 'DRAFT-1',
      status: 'DRAFT',
      cancelReason: null,
      outletId: 'out-1',
      businessDate: '2026-12-01',
      goodsReceiptId: 'gr-1',
      grDocNo: 'GR-OUT01-1226-0001',
      reason: 'KOREKSI_HARGA',
      isPkp: false,
      note: 'koreksi faktur',
      totalCostDelta: null,
      totalPpnDelta: 0,
      lines: [
        {
          id: 'gral-1',
          lineNo: 1,
          grLineId: 'grl-1',
          skuId: 'sku-1',
          skuCode: 'SKU-1',
          productName: 'Item',
          uomId: 'uom-1',
          qtyDelta: '0',
          qtyBonusDelta: '0',
          qtyMode: null,
          valueDelta: -7500,
          ppnDelta: 0,
          costDelta: null,
          stockValueDelta: null,
          cogsDelta: null,
        },
      ],
    }
    const restored = fromGraDetail(detail, [LINE_1, LINE_2])
    expect(restored.lines[0]?.valueAbs).toBe(7500)
    expect(restored.lines[0]?.valueNegative).toBe(true)
    expect(restored.lines[1]?.valueAbs).toBeNull()
  })

  it('copyGraToDraft clears id and note while keeping lines', () => {
    const detail: GraDetailView = {
      id: 'gra-1',
      docNo: 'DRAFT-1',
      status: 'CANCELED',
      cancelReason: 'err',
      outletId: 'out-1',
      businessDate: '2026-12-01',
      goodsReceiptId: 'gr-1',
      grDocNo: 'GR-OUT01-1226-0001',
      reason: 'BIAYA_SUSULAN',
      isPkp: false,
      note: 'catatan lama',
      totalCostDelta: null,
      totalPpnDelta: 0,
      lines: [
        {
          id: 'gral-1',
          lineNo: 1,
          grLineId: 'grl-1',
          skuId: 'sku-1',
          skuCode: 'SKU-1',
          productName: 'Item',
          uomId: 'uom-1',
          qtyDelta: '0',
          qtyBonusDelta: '0',
          qtyMode: null,
          valueDelta: 5000,
          ppnDelta: 0,
          costDelta: null,
          stockValueDelta: null,
          cogsDelta: null,
        },
      ],
    }
    const res = copyGraToDraft(detail, [LINE_1, LINE_2])
    expect(res.skippedLines).toBe(0)
    expect(res.state.id).toBeNull()
    expect(res.state.note).toBe('')
    expect(res.state.lines[0]?.valueAbs).toBe(5000)
  })
})
