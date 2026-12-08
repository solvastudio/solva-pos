import { describe, expect, it } from 'vitest'
import { addMenuLines, emptyAdjForm, setReason, toAdjDraftInput } from './adj-form-state'

const SKUS = [{ skuId: 'sku-1', baseUomId: 'uom-1' }]

describe('adj-form-state', () => {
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
})
