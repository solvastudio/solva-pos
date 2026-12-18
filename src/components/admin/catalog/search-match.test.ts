import { describe, expect, it } from 'vitest'
import type { ProductSearchMatch } from '~/modules/catalog/shared'
import { matchHintParts } from './search-match'

const base: ProductSearchMatch = {
  skuId: 's1',
  skuCode: 'KAOS-M',
  variantLabel: 'M',
  skuIsActive: true,
  barcode: null,
  uomCode: null,
}

describe('matchHintParts', () => {
  it('lists SKU code, barcode and unit for a barcode match', () => {
    expect(matchHintParts({ ...base, barcode: 'Kaos-M-001', uomCode: 'pcs' }, 'KAOS')).toEqual([
      'KAOS-M',
      'Kaos-M-001',
      'pcs',
    ])
  })

  it('lists only the SKU code for a SKU-code match', () => {
    expect(matchHintParts(base, 'KAOS')).toEqual(['KAOS-M'])
  })

  it('hides the SKU code when it equals the product code, ignoring case', () => {
    expect(matchHintParts({ ...base, skuCode: 'topi' }, 'TOPI')).toEqual([])
    expect(matchHintParts({ ...base, skuCode: 'TOPI', barcode: '8991001000002', uomCode: 'pcs' }, 'TOPI')).toEqual([
      '8991001000002',
      'pcs',
    ])
  })
})
