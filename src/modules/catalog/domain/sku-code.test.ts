import { describe, expect, it } from 'vitest'
import { planAttributeValueRename, planSkuPrefixRename } from './sku-code'

const skus = [
  { id: '1', skuCode: 'KAOS-S-MER' },
  { id: '2', skuCode: 'kaos-M-MER' },
  { id: '3', skuCode: 'SPESIAL-01' },
  { id: '4', skuCode: 'KAOS' },
  { id: '5', skuCode: 'KAOSX-1' },
]

describe('planSkuPrefixRename (BR-CAT-024)', () => {
  it('renames codes with the old prefix, case-insensitively, keeping the rest', () => {
    const plan = planSkuPrefixRename('KAOS', 'TSHIRT', skus)
    expect(plan.rename).toEqual([
      { id: '1', from: 'KAOS-S-MER', to: 'TSHIRT-S-MER' },
      { id: '2', from: 'kaos-M-MER', to: 'TSHIRT-M-MER' },
      { id: '4', from: 'KAOS', to: 'TSHIRT' },
    ])
    expect(plan.skipped).toEqual([
      { id: '3', skuCode: 'SPESIAL-01', reason: 'NO_OLD_PREFIX' },
      { id: '5', skuCode: 'KAOSX-1', reason: 'NO_OLD_PREFIX' },
    ])
  })

  it('skips results longer than 40 characters', () => {
    const plan = planSkuPrefixRename('K', 'A'.repeat(30), [{ id: '1', skuCode: 'K-ABCDEFGHIJKL' }])
    expect(plan.rename).toEqual([])
    expect(plan.skipped).toEqual([{ id: '1', skuCode: 'K-ABCDEFGHIJKL', reason: 'TOO_LONG' }])
  })

  it('leaves unchanged codes out of both lists', () => {
    const plan = planSkuPrefixRename('KAOS', 'KAOS', [{ id: '1', skuCode: 'KAOS-S' }])
    expect(plan).toEqual({ rename: [], skipped: [] })
  })
})

describe('planAttributeValueRename (BR-CAT-030, FR-CAT-020)', () => {
  const S = { id: 's', value: 'S' }
  const M = { id: 'm', value: 'M' }
  const RED = { id: 'red', value: 'Merah' }
  const BLUE = { id: 'blue', value: 'Biru' }

  it('renames generated codes and always rebuilds labels', () => {
    const plan = planAttributeValueRename({
      productCode: 'KAOS01',
      valueId: 'red',
      newValue: 'Maroon',
      skus: [
        { id: '1', skuCode: 'KAOS01-S-MER', variantLabel: 'S / Merah', values: [S, RED] },
        { id: '2', skuCode: 'SPESIAL', variantLabel: 'M / Merah', values: [M, RED] },
        { id: '3', skuCode: 'KAOS01-S-BIR', variantLabel: 'S / Biru', values: [S, BLUE] },
      ],
    })
    expect(plan.labels).toEqual([
      { id: '1', from: 'S / Merah', to: 'S / Maroon' },
      { id: '2', from: 'M / Merah', to: 'M / Maroon' },
    ])
    expect(plan.rename).toEqual([{ id: '1', from: 'KAOS01-S-MER', to: 'KAOS01-S-MAR' }])
    expect(plan.skipped).toEqual([{ id: '2', skuCode: 'SPESIAL', reason: 'NOT_GENERATED' }])
  })

  it('keeps codes when the derived segment does not change', () => {
    const plan = planAttributeValueRename({
      productCode: 'KAOS01',
      valueId: 'red',
      newValue: 'Merah Tua',
      skus: [{ id: '1', skuCode: 'KAOS01-S-MER', variantLabel: 'S / Merah', values: [S, RED] }],
    })
    expect(plan.labels).toEqual([{ id: '1', from: 'S / Merah', to: 'S / Merah Tua' }])
    expect(plan.rename).toEqual([])
    expect(plan.skipped).toEqual([])
  })

  it('skips a new code that clashes with another SKU of the product', () => {
    const plan = planAttributeValueRename({
      productCode: 'KAOS01',
      valueId: 'red',
      newValue: 'Biru Muda',
      skus: [
        { id: '1', skuCode: 'KAOS01-S-MER', variantLabel: 'S / Merah', values: [S, RED] },
        { id: '3', skuCode: 'kaos01-s-bir', variantLabel: 'S / Biru', values: [S, BLUE] },
      ],
    })
    expect(plan.rename).toEqual([])
    expect(plan.skipped).toEqual([{ id: '1', skuCode: 'KAOS01-S-MER', reason: 'CODE_CONFLICT' }])
  })

  it('treats de-duplicated codes as hand-edited', () => {
    const plan = planAttributeValueRename({
      productCode: 'KAOS01',
      valueId: 'red',
      newValue: 'Maroon',
      skus: [{ id: '1', skuCode: 'KAOS01-S-MER-2', variantLabel: 'S / Merah', values: [S, RED] }],
    })
    expect(plan.skipped).toEqual([{ id: '1', skuCode: 'KAOS01-S-MER-2', reason: 'NOT_GENERATED' }])
  })
})
