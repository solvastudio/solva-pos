import { describe, expect, it } from 'vitest'
import {
  addIngredientLines,
  applyBom,
  clearBom,
  copyFromProductionDetail,
  emptyProductionForm,
  fromProductionDetail,
  setLineQty,
  setOutputQty,
  toProductionDraftInput,
  varianceText,
  formatVariance,
} from './production-form-state'
import type { ProductionDetailView } from './stock-doc-types'

const BOM = {
  id: 'bom-1',
  outputSkuId: 'sku-dough',
  outputSkuCode: 'ADON',
  outputName: 'Adonan Roti',
  baseUomCode: 'pcs',
  stdYieldQty: '10',
  items: [
    { ingredientSkuId: 'sku-flour', skuCode: 'TPG', productName: 'Tepung', baseUomCode: 'g', qty: '1000' },
    { ingredientSkuId: 'sku-sugar', skuCode: 'GLA', productName: 'Gula', baseUomCode: 'g', qty: '200' },
    { ingredientSkuId: 'sku-butter', skuCode: 'MTG', productName: 'Mentega', baseUomCode: 'g', qty: '100' },
  ],
}

describe('production-form-state', () => {
  it('applies BOM and scales unedited lines when actual yield changes', () => {
    let s = applyBom(emptyProductionForm(), BOM)
    expect(s.outputSkuId).toBe('sku-dough')
    expect(s.outputQty).toBe('10')
    expect(s.lines.every((l) => !l.edited)).toBe(true)

    s = setOutputQty(s, '8')
    expect(s.lines.map((l) => l.qty)).toEqual(['800', '160', '80'])

    s = setLineQty(s, s.lines[1]!.key, '170')
    s = setOutputQty(s, '5')
    expect(s.lines.map((l) => l.qty)).toEqual(['500', '170', '50'])

    const invalid = setOutputQty(s, 'abc')
    expect(invalid.outputQty).toBe('abc')
    expect(invalid.lines.map((l) => l.qty)).toEqual(['500', '170', '50'])
  })

  it('clears BOM reference and keeps lines', () => {
    const s = clearBom(applyBom(emptyProductionForm(), BOM))
    expect(s.bomId).toBeNull()
    expect(s.stdYieldQty).toBeNull()
    expect(s.lines.every((l) => l.bomQty === null)).toBe(true)
  })

  it('skips duplicates and output SKU when adding ingredients', () => {
    const s = addIngredientLines(applyBom(emptyProductionForm(), BOM), [
      { skuId: 'sku-flour', skuCode: 'TPG', productName: 'Tepung', baseUomCode: 'g' },
      { skuId: 'sku-dough', skuCode: 'ADON', productName: 'Adonan Roti', baseUomCode: 'pcs' },
      { skuId: 'sku-salt', skuCode: 'GRM', productName: 'Garam', baseUomCode: 'g' },
    ])
    expect(s.lines.map((l) => l.skuId)).toEqual(['sku-flour', 'sku-sugar', 'sku-butter', 'sku-salt'])
  })

  it('formats signed variance text', () => {
    expect(varianceText('10', '8')).toBe('-2')
    expect(varianceText('10', '10.5')).toBe('+0.5')
    expect(varianceText('10', '10')).toBe('0')
    expect(varianceText(null, '1')).toBeNull()
    expect(varianceText('x', '1')).toBeNull()
    expect(formatVariance('+1.125', 'id-ID')).toBe('+1,125')
    expect(formatVariance('0', 'id-ID')).toBe('0')
  })

  it('scales stdQty in draft input and round-trips detail/copy', () => {
    let s = applyBom(emptyProductionForm(), BOM)
    s.outletId = 'out-1'
    s = setOutputQty(s, '8')
    const draft = toProductionDraftInput(s)
    expect(draft.lines.map((l) => l.stdQty)).toEqual(['800', '160', '80'])

    const detail: ProductionDetailView = {
      id: 'po-1',
      docNo: 'PRD-OUT-1226-0001',
      status: 'POSTED',
      cancelReason: null,
      outletId: 'out-1',
      businessDate: '2026-12-19',
      bomId: 'bom-1',
      outputSkuId: 'sku-dough',
      outputSkuCode: 'ADON',
      outputName: 'Adonan Roti',
      baseUomCode: 'pcs',
      outputQty: '8',
      stdYieldQty: '10',
      note: null,
      totalInputValue: 24000,
      unitCost: 3000,
      lines: [
        { id: 'l1', lineNo: 1, skuId: 'sku-flour', skuCode: 'TPG', productName: 'Tepung', baseUomCode: 'g', qty: '800', stdQty: '800', recipeQty: null, valueDelta: -9600 },
      ],
    }
    expect(fromProductionDetail(detail).id).toBe('po-1')
    const copy = copyFromProductionDetail(detail)
    expect(copy.id).toBeNull()
    expect(toProductionDraftInput(copy).lines[0]?.stdQty).toBe('800')
  })

  it('reopens a draft without drifting from the recipe quantity', () => {
    const detail = {
      id: 'po-2',
      docNo: 'DRAFT',
      status: 'DRAFT',
      cancelReason: null,
      outletId: 'o1',
      businessDate: '2026-12-01',
      bomId: 'bom-2',
      outputSkuId: 'sku-dough',
      outputSkuCode: 'ADON',
      outputName: 'Adonan Roti',
      baseUomCode: 'pcs',
      outputQty: '1',
      stdYieldQty: '3',
      note: null,
      totalInputValue: null,
      unitCost: null,
      lines: [
        { id: 'l1', lineNo: 1, skuId: 'sku-flour', skuCode: 'TPG', productName: 'Tepung', baseUomCode: 'g', qty: '0.3333', stdQty: '0.3333', recipeQty: '1', valueDelta: null },
      ],
    } satisfies ProductionDetailView
    expect(setOutputQty(fromProductionDetail(detail), '3').lines[0]?.qty).toBe('1')
  })
})
