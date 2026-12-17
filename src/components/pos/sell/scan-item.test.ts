import { describe, expect, it } from 'vitest'
import type { ScanResult } from '~/pos/usecases/catalog/resolve-scan'
import { addItemErrorKey, neighbourLineId, scanToCartItem } from './scan-item'
import type { SellSkuUomOption } from './types'

const catalog = {
  uomOptionsBySku: new Map([
    ['sku', [{ uom: { id: 'uom', code: 'PCS', allow_fraction: false } } as unknown as SellSkuUomOption]],
  ]),
  catalogItems: [],
  categoryTax: new Map(),
}
const found: ScanResult = {
  kind: 'FOUND',
  skuId: 'sku',
  skuCode: 'A-1',
  uomId: 'uom',
  productId: 'prod',
  name: 'Kopi',
  variantLabel: null,
  conversionFactor: '1',
  productType: 'RETAIL',
  trackStock: true,
  price: { kind: 'NO_PRICE' },
}

describe('scanToCartItem', () => {
  it('maps a rejected scan to its message', () => {
    expect(scanToCartItem({ kind: 'UNKNOWN_BARCODE' }, '1', catalog)).toEqual({
      ok: false,
      messageKey: 'pos.scan.unknownBarcode',
    })
    expect(scanToCartItem({ kind: 'INACTIVE', productName: 'Teh' }, '1', catalog)).toEqual({
      ok: false,
      messageKey: 'pos.scan.inactive',
      name: 'Teh',
    })
  })

  it('refuses a unit that has not synced instead of inventing one', () => {
    expect(scanToCartItem({ ...found, uomId: 'other' }, '1', catalog)).toEqual({
      ok: false,
      messageKey: 'pos.sell.uomMissing',
      name: 'Kopi',
    })
  })

  it('builds the cart item with the synced unit', () => {
    const res = scanToCartItem(found, '8990001', catalog)
    expect(res.ok && res.item).toMatchObject({
      uomCode: 'PCS',
      scannedBarcode: '8990001',
      effectiveTax: 'UNRESOLVED',
    })
  })
})

describe('cart helpers', () => {
  it('names the add-item error', () => {
    expect(addItemErrorKey('NO_PRICE')).toBe('pos.scan.noPrice')
    expect(addItemErrorKey('TAX_UNRESOLVED')).toBe('pos.sell.taxUnresolved')
  })

  it('wraps the line selection at both ends', () => {
    const lines = [{ id: 'a' }, { id: 'b' }]
    expect(neighbourLineId(lines, null, 1)).toBe('a')
    expect(neighbourLineId(lines, null, -1)).toBe('b')
    expect(neighbourLineId(lines, 'b', 1)).toBe('a')
    expect(neighbourLineId(lines, 'b', -1)).toBe('a')
    expect(neighbourLineId([], null, 1)).toBeNull()
  })
})
