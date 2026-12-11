import { afterEach, describe, expect, it } from 'vitest'
import type { TenantTx } from '~/server/db'
import { __clearOpenBillsBySkuReaderPortForTests, registerOpenBillsBySkuReaderPort } from './ports'
import { buildBlock, findTypeChangeBlocks } from './product-type-change.service'

describe('modules/catalog/server/product-type-change.service', () => {
  it('formats blocks without More up to 5 items and with More above 5', () => {
    expect(buildBlock('admin.catalog.typeChange.openBills', ['A', 'B'])).toEqual({
      key: 'admin.catalog.typeChange.openBills',
      params: { count: '2', items: 'A, B', more: '0' },
    })

    expect(
      buildBlock('admin.catalog.typeChange.pendingDocs', ['1', '2', '3', '4', '5', '6', '7']),
    ).toEqual({
      key: 'admin.catalog.typeChange.pendingDocsMore',
      params: { count: '7', items: '1, 2, 3, 4, 5', more: '2' },
    })
  })
})

describe('findTypeChangeBlocks', () => {
  afterEach(() => __clearOpenBillsBySkuReaderPortForTests())

  // MENU_FNB -> RETAIL only checks open bills, so no database is needed.
  const changes = Array.from({ length: 40 }, (_, i) => ({
    rowNumber: i + 2,
    skuIds: [`sku-${i}`],
    from: 'MENU_FNB' as const,
    to: 'RETAIL' as const,
  }))

  /** Registers a fake reader and returns the number of SKUs asked about in each call. */
  function fakeOpenBills(skuIdsOnOpenBills: string[]): number[] {
    const calls: number[] = []
    registerOpenBillsBySkuReaderPort({
      async listOpenBillsWithSkus(_tx, _tenantId, skuIds) {
        calls.push(skuIds.length)
        return skuIds
          .filter((id) => skuIdsOnOpenBills.includes(id))
          .map((id) => ({ billId: id, billRef: id, tableCode: 'T1' }))
      },
    })
    return calls
  }

  it('asks once for the whole group when nothing blocks', async () => {
    const calls = fakeOpenBills([])
    expect(await findTypeChangeBlocks({} as TenantTx, 'tenant', changes)).toEqual([])
    expect(calls).toEqual([40])
  })

  it('splits a very large group so one query never gets all the SKUs', async () => {
    const calls = fakeOpenBills([])
    const large = Array.from({ length: 25 }, (_, product) => ({
      skuIds: Array.from({ length: 100 }, (_, i) => `sku-${product}-${i}`),
      from: 'MENU_FNB' as const,
      to: 'RETAIL' as const,
    }))
    expect(await findTypeChangeBlocks({} as TenantTx, 'tenant', large)).toEqual([])
    expect(calls).toEqual([1000, 1000, 500])
  })

  it('reports only the blocked products, in file order', async () => {
    fakeOpenBills(['sku-3', 'sku-17'])
    const blocked = await findTypeChangeBlocks({} as TenantTx, 'tenant', changes)
    expect(blocked.map((b) => b.change.rowNumber)).toEqual([5, 19])
    expect(blocked[0]!.block.key).toBe('admin.catalog.typeChange.openBills')
  })
})
