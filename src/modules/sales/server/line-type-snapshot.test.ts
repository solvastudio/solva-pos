import { describe, expect, it } from 'vitest'
import { resolveLineTypeSnapshots } from './line-type-snapshot'

describe('sales/line-type-snapshot (BR-CAT-044)', () => {
  it('prefers payload snapshot over current product map, falls back on null, skips SHARE, and throws on unknown SKU', () => {
    const currentBySku = new Map([
      ['sku-a', { productType: 'MENU_FNB' as const, trackStock: false }],
      ['sku-b', { productType: 'MENU_FNB' as const, trackStock: true }],
    ])

    const resolved = resolveLineTypeSnapshots(
      [
        {
          id: 'line-v2',
          line_kind: 'ITEM',
          sku_id: 'sku-a',
          product_type: 'RETAIL',
          track_stock: true,
        },
        {
          id: 'line-v1',
          line_kind: 'ITEM',
          sku_id: 'sku-b',
          product_type: null,
          track_stock: null,
        },
        {
          id: 'line-share',
          line_kind: 'SHARE',
          sku_id: null,
          product_type: null,
          track_stock: null,
        },
      ],
      currentBySku,
    )

    expect(resolved.get('line-v2')).toEqual({ productType: 'RETAIL', trackStock: true })
    expect(resolved.get('line-v1')).toEqual({ productType: 'MENU_FNB', trackStock: true })
    expect(resolved.has('line-share')).toBe(false)

    expect(() =>
      resolveLineTypeSnapshots(
        [
          {
            id: 'line-missing',
            line_kind: 'ITEM',
            sku_id: 'sku-unknown',
            product_type: null,
            track_stock: null,
          },
        ],
        currentBySku,
      ),
    ).toThrow(/Cannot resolve product type/)
  })
})
