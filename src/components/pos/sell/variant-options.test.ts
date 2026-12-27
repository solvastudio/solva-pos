import { describe, expect, it } from 'vitest'
import type { ProductRecord, SkuRecord } from '~/pos/db/types'
import { variantOptions } from './cart-item'

describe('variantOptions', () => {
  const skus = [{ id: 's1' }, { id: 's2' }] as unknown as SkuRecord[]
  const prices = new Map([['s1::u1', { kind: 'PRICE' as const, price: 5000 as never, source: 'OUTLET' as const }]])

  it('asks for the price of an open-price product, with the stored price only as a suggestion', () => {
    const product = { base_uom_id: 'u1', is_open_price: true } as unknown as ProductRecord
    expect(variantOptions(product, skus, prices).map((o) => o.price)).toEqual([
      { kind: 'OPEN_PRICE', suggested: 5000 },
      { kind: 'OPEN_PRICE', suggested: null },
    ])
  })

  it('keeps the stored price of a normal product and blocks a variant without one', () => {
    const product = { base_uom_id: 'u1', is_open_price: false } as unknown as ProductRecord
    expect(variantOptions(product, skus, prices).map((o) => o.price.kind)).toEqual(['PRICE', 'NO_PRICE'])
  })
})
