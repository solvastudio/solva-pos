// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SolvaDb } from '~/pos/db/solva-db'
import { useSellCatalog } from './use-sell-catalog'

type CatalogIndexEvent = { tenantId: string; outletId: string; cursor: number }

const mocks = vi.hoisted(() => ({
  listAllVisibleProducts: vi.fn(),
  emit: null as ((event: CatalogIndexEvent) => void) | null,
}))

vi.mock('~/pos/data/catalog.repo', () => ({
  listAllVisibleProducts: mocks.listAllVisibleProducts,
  listAllSkuUoms: async () => [{ id: 'su1', sku_id: 's1', uom_id: 'u1' }],
  listOutletPricesForProducts: async () =>
    new Map([['s1::u1', { kind: 'PRICE', price: 5000, source: 'OUTLET' }]]),
  getStockSnapshotsMap: async () => new Map(),
  listAllActiveBarcodes: async () => [{ sku_uom_id: 'su1', barcode: '8991001000002' }],
}))
vi.mock('~/pos/data/master.repo', () => ({
  listCategories: async () => [],
  listUoms: async () => [{ id: 'u1', code: 'pcs' }],
}))
vi.mock('~/pos/data/stock.repo', () => ({ getEstimatesBulk: async () => new Map() }))
vi.mock('~/pos/db/catalog-index', () => ({
  subscribeCatalogIndex: (cb: (event: CatalogIndexEvent) => void) => {
    mocks.emit = cb
    return () => {
      mocks.emit = null
    }
  },
}))

const DB = { tenantId: 't1' } as unknown as SolvaDb

function entry(productId: string) {
  return {
    product: { id: productId, base_uom_id: 'u1', is_open_price: false },
    skus: [{ id: 's1', is_default: true }],
  }
}

describe('useSellCatalog', () => {
  it('builds the catalog and loads it again after a sync pull for the same outlet', async () => {
    mocks.listAllVisibleProducts
      .mockResolvedValueOnce([entry('p1')])
      .mockResolvedValueOnce([entry('p2')])

    const { result } = renderHook(() => useSellCatalog(DB, 'o1'))

    await vi.waitFor(() => {
      expect(result.current.catalog.catalogItems.map((i) => i.product.id)).toEqual(['p1'])
    })
    expect(result.current.catalog.catalogItems[0]!.price).toEqual({
      kind: 'PRICE',
      price: 5000,
      source: 'OUTLET',
    })
    expect(result.current.catalog.barcodesBySkuId.get('s1')).toEqual(['8991001000002'])
    expect(result.current.loadFailed).toBe(false)

    // A rebuild for another outlet is ignored; one for this outlet loads the catalog again.
    act(() => mocks.emit?.({ tenantId: 't1', outletId: 'o2', cursor: 5 }))
    act(() => mocks.emit?.({ tenantId: 't1', outletId: 'o1', cursor: 6 }))

    await vi.waitFor(() => {
      expect(result.current.catalog.catalogItems.map((i) => i.product.id)).toEqual(['p2'])
    })
    expect(mocks.listAllVisibleProducts).toHaveBeenCalledTimes(2)
  })
})
