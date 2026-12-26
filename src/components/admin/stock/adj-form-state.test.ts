import { describe, expect, it } from 'vitest'
import {
  addMenuLines,
  addPickedLines,
  addScannedLine,
  copyAdjToDraft,
  emptyAdjForm,
  emptyAdjLine,
  setReason,
  toAdjDraftInput,
} from './adj-form-state'
import type { AdjDetailView } from './stock-doc-types'

const SKUS = [{ skuId: 'sku-1', baseUomId: 'uom-1' }]

describe('adj-form-state', () => {
  it('starts a new form as damaged goods, which the "record damaged goods" button relies on', () => {
    expect(emptyAdjForm().reason).toBe('RUSAK')
  })

  it('clears line direction when switching to/from LAINNYA and sends null direction for fixed reasons', () => {
    let state = emptyAdjForm()
    state.outletId = 'out-1'
    state.lines[0]!.skuId = 'sku-1'
    state.lines[0]!.qty = '3'
    state = setReason(state, 'LAINNYA')
    state.lines[0]!.direction = 'OUT'
    expect(toAdjDraftInput(state, SKUS).lines[0]?.direction).toBe('OUT')

    state = setReason(state, 'DITEMUKAN')
    expect(state.lines[0]?.direction).toBe('')
    expect(toAdjDraftInput(state, SKUS).lines[0]?.direction).toBeNull()
  })

  it('keeps the production order only for KOREKSI_PRODUKSI, which drops menu lines', () => {
    let state = addMenuLines(emptyAdjForm(), 'menu-1', '1', [{ skuId: 'ing-1', uomId: 'uom-g', uomCode: 'g', qty: '40' }])
    state = setReason(state, 'KOREKSI_PRODUKSI')
    expect(state.lines).toHaveLength(1)
    expect(state.lines[0]).toMatchObject({ skuId: '', direction: '' })

    state.productionOrderId = 'po-1'
    state.lines[0]!.skuId = 'sku-1'
    state.lines[0]!.qty = '2'
    state.lines[0]!.direction = 'IN'
    const input = toAdjDraftInput(state, SKUS)
    expect(input.productionOrderId).toBe('po-1')
    expect(input.lines[0]?.direction).toBe('IN')

    state = setReason(state, 'DITEMUKAN')
    expect(state.productionOrderId).toBeNull()
    expect(toAdjDraftInput(state, SKUS).productionOrderId).toBeNull()
  })

  it('adds menu waste lines with fromMenuSkuId and OUT direction', () => {
    const state = addMenuLines(emptyAdjForm(), 'menu-1', '2', [
      { skuId: 'ing-1', uomId: 'uom-g', uomCode: 'g', qty: '40' },
      { skuId: 'ing-2', uomId: 'uom-ml', uomCode: 'ml', qty: '300' },
    ])
    expect(state.lines).toHaveLength(2)
    expect(state.lines[0]).toMatchObject({
      skuId: 'ing-1',
      direction: 'OUT',
      fromMenuSkuId: 'menu-1',
      fromMenuPortions: '2',
      qty: '40',
    })
  })

  it('copyAdjToDraft splits plain lines and deduplicated menu waste groups', () => {
    const detail: AdjDetailView = {
      id: 'adj-1',
      docNo: 'ADJ-1',
      status: 'CANCELED',
      cancelReason: 'salah',
      outletId: 'out-1',
      businessDate: '2026-12-01',
      reason: 'RUSAK',
      productionOrderId: null,
      productionDocNo: null,
      note: 'catatan',
      totalValueDelta: null,
      lines: [
        {
          id: 'l1',
          lineNo: 1,
          skuId: 'sku-1',
          skuCode: 'SKU-1',
          productName: 'Item sku-1',
          uomId: 'uom-1',
          uomCode: 'pcs',
          direction: 'OUT',
          qty: '2',
          qtyBase: '2',
          fromMenuSkuId: null,
          fromMenuPortions: null,
          valueDelta: null,
        },
        {
          id: 'l2',
          lineNo: 2,
          skuId: 'ing-1',
          skuCode: 'ING-1',
          productName: 'Item ing-1',
          uomId: 'uom-g',
          uomCode: 'g',
          direction: 'OUT',
          qty: '40',
          qtyBase: '40',
          fromMenuSkuId: 'menu-1',
          fromMenuPortions: '2',
          valueDelta: null,
        },
        {
          id: 'l3',
          lineNo: 3,
          skuId: 'ing-2',
          skuCode: 'ING-2',
          productName: 'Item ing-2',
          uomId: 'uom-ml',
          uomCode: 'ml',
          direction: 'OUT',
          qty: '100',
          qtyBase: '100',
          fromMenuSkuId: 'menu-1',
          fromMenuPortions: '2',
          valueDelta: null,
        },
      ],
    }
    const res = copyAdjToDraft(detail, new Set(['sku-1']))
    expect(res.skippedLines).toBe(0)
    expect(res.state.id).toBeNull()
    expect(res.state.note).toBe('')
    expect(res.state.lines.map((l) => l.skuId)).toEqual(['sku-1'])
    expect(res.menuGroups).toEqual([{ menuSkuId: 'menu-1', portions: '2' }])
  })

  it('addPickedLines fills the empty line first and appends the rest', () => {
    const state = { ...emptyAdjForm(), lines: [emptyAdjLine(), { ...emptyAdjLine(), skuId: 'x', qty: '2' }] }
    const next = addPickedLines(state, [{ skuId: 'a' }, { skuId: 'b' }])
    expect(next.lines.map((l) => l.skuId)).toEqual(['a', 'x', 'b'])
    expect(next.lines[0]!.key).toBe(state.lines[0]!.key)
  })

  it('addPickedLines leaves a form without empty lines unchanged except for the appended ones', () => {
    const state = { ...emptyAdjForm(), lines: [{ ...emptyAdjLine(), skuId: 'x', qty: '1' }] }
    expect(addPickedLines(state, []).lines).toHaveLength(1)
    expect(addPickedLines(state, [{ skuId: 'a' }]).lines.map((l) => l.skuId)).toEqual(['x', 'a'])
  })
})

describe('addScannedLine', () => {
  const match = { skuId: 'sku-a', uomId: 'uom-pcs', uomCode: 'pcs', isBase: true }

  it('fills the empty line first, then adds one to the same line', () => {
    const first = addScannedLine(emptyAdjForm(), match)
    if (first === 'QTY_INVALID') throw new Error('unexpected')
    expect(first.lines).toMatchObject([{ skuId: 'sku-a', qty: '1' }])

    const second = addScannedLine(first, match)
    if (second === 'QTY_INVALID') throw new Error('unexpected')
    expect(second.lines).toMatchObject([{ skuId: 'sku-a', qty: '2' }])
  })
})
