import { describe, expect, it } from 'vitest'
import { toMoney } from '~/lib/kernel'
import { resolveCatalogPrice, skuUomKey } from './catalog-pricing'

describe('catalog pricing helpers', () => {
  it('builds the sku/uom key', () => {
    expect(skuUomKey('s1', 'u1')).toBe('s1::u1')
  })

  it('returns the raw price for normal products and NO_PRICE when missing', () => {
    expect(resolveCatalogPrice({ is_open_price: false }, { kind: 'PRICE', price: toMoney(5000), source: 'OUTLET' })).toEqual({
      kind: 'PRICE',
      price: toMoney(5000),
      source: 'OUTLET',
    })
    expect(resolveCatalogPrice({ is_open_price: false }, undefined)).toEqual({ kind: 'NO_PRICE' })
  })

  it('turns open-price products into OPEN_PRICE with the stored price as suggestion', () => {
    expect(resolveCatalogPrice({ is_open_price: true }, { kind: 'PRICE', price: toMoney(5000), source: 'OUTLET' })).toEqual({
      kind: 'OPEN_PRICE',
      suggested: toMoney(5000),
    })
    expect(resolveCatalogPrice({ is_open_price: true }, undefined)).toEqual({
      kind: 'OPEN_PRICE',
      suggested: null,
    })
  })
})
