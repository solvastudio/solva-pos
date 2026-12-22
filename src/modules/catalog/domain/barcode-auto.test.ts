import { describe, expect, it } from 'vitest'
import { canAutoBarcode } from './barcode'

describe('canAutoBarcode (BR-CAT-062)', () => {
  it('allows only active retail products with an active SKU', () => {
    const retail = { productType: 'RETAIL', isActive: true }
    expect(canAutoBarcode(retail, true)).toBe(true)
    expect(canAutoBarcode(retail, false)).toBe(false)
    expect(canAutoBarcode({ ...retail, isActive: false }, true)).toBe(false)
    expect(canAutoBarcode({ ...retail, productType: 'MENU_FNB' }, true)).toBe(false)
  })
})
