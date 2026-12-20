import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import {
  cancelStockDocDraft,
  createStocktake,
  getGr,
  listAdjPage,
  listGrPage,
  listGraPage,
  listGrrPage,
  listStocktakesPage,
  listSuppliers,
  listTransfersPage,
  postGr,
  saveAdjDraft,
  saveGrDraft,
  saveGraDraft,
  saveGrrDraft,
  saveTransferDraft,
} from '~/modules/inventory/public'
import { closePools, withTenant } from '~/server/db'
import { enableOutletInventory, setupInventoryTenant } from './helpers/inventory'

/** Calendar date `d` days before today (UTC). Lists default to the last 30 days, so fixed dates expire. */
function daysAgo(d: number): string {
  const dt = new Date()
  dt.setUTCDate(dt.getUTCDate() - d)
  return dt.toISOString().slice(0, 10)
}

describe('stock document list search, filters, and pagination (BR-STK-046)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('filters GR by line SKU/product, invoice ref, escaped %, status, date range, outlet scope, and paginates 50/page', async () => {
    const t = await setupInventoryTenant('doc-list-gr')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-10-01T00:00:00.000Z')
    const supId = (await listSuppliers(t.actor)).find((s) => s.isSystem)!.id

    const oldDate = daysAgo(40)
    const cutoffDate = daysAgo(30)

    const grA = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-778',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '2', lineValue: 2000 }],
    })
    const grB = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-OLD',
      lines: [{ skuId: t.skuB, uomId: t.pcsUomId, qty: '2', lineValue: 2000 }],
    })
    await withTenant(t.tenantId, (tx) =>
      tx.execute(sql`
        UPDATE goods_receipt SET business_date = ${oldDate}::date
        WHERE tenant_id = ${t.tenantId}::uuid AND id = ${grB.id}::uuid
      `),
    )
    const grC = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-CANC',
      lines: [{ skuId: t.skuB, uomId: t.pcsUomId, qty: '1', lineValue: 1000 }],
    })
    await cancelStockDocDraft(t.actor, 'GR', grC.id, 'batal')

    // 2. q matches product/SKU from line (product/sku code is 'INV-A', vs 'INV-B')
    const byLine = await listGrPage(t.actor, { page: 1, q: 'inv-a' })
    expect(byLine.rows.map((r) => r.id)).toEqual([grA.id])
    expect(byLine.total).toBe(1)

    // 3. q case-insensitive on supplierRef
    const byInv = await listGrPage(t.actor, { page: 1, q: 'inv-778' })
    expect(byInv.rows.map((r) => r.id)).toEqual([grA.id])

    // 4. '%' wildcard is escaped cleanly
    const byPct = await listGrPage(t.actor, { page: 1, q: '%' })
    expect(byPct.total).toBe(0)
    expect(byPct.rows).toHaveLength(0)

    // 5. status: CANCELED
    const byCanc = await listGrPage(t.actor, { page: 1, status: 'CANCELED' })
    expect(byCanc.rows.map((r) => r.id)).toEqual([grC.id])

    // 6. explicit window starting at cutoffDate excludes grB
    const recent = await listGrPage(t.actor, { page: 1, dateFrom: cutoffDate, dateTo: daysAgo(-1) })
    expect(recent.rows.some((r) => r.id === grB.id)).toBe(false)
    expect(recent.rows.some((r) => r.id === grA.id)).toBe(true)

    // 8. Out-of-scope actor (empty outlet scope) gets empty result
    const emptyScopeActor = { ...t.actor, roleCodes: ['CASHIER'], outletIds: [] as string[] }
    expect(await listGrPage(emptyScopeActor, { page: 1 })).toEqual({ rows: [], total: 0 })

    // 7. Pagination with 55+ rows (explicit window includes old grB so total = 58)
    for (let i = 0; i < 55; i += 1) {
      await saveGrDraft(t.actor, {
        outletId: t.outletA,
        supplierId: supId,
        supplierRef: `PG-${i}`,
        lines: [{ skuId: t.skuB, uomId: t.pcsUomId, qty: '1', lineValue: 1000 }],
      })
    }
    const windowQuery = { dateFrom: oldDate, dateTo: daysAgo(-1) }
    const page1 = await listGrPage(t.actor, { page: 1, ...windowQuery })
    const page2 = await listGrPage(t.actor, { page: 2, ...windowQuery })
    expect(page1.rows).toHaveLength(50)
    expect(page1.total).toBe(58)
    expect(page2.rows).toHaveLength(8)
    expect(page2.total).toBe(58)
    expect((await listGrPage(t.actor, { page: 1 })).total).toBe(57)
  })

  it('searches GRA, GRR, ADJ, transfers, and stocktakes by line SKU code', async () => {
    const t = await setupInventoryTenant('doc-list-all')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-10-01T00:00:00.000Z')
    const supId = (await listSuppliers(t.actor)).find((s) => s.isSystem)!.id

    const grDraft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-ALL-1',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', lineValue: 10000 }],
    })
    const postedGr = await postGr(t.actor, grDraft.id)
    const grDetail = await getGr(t.actor, postedGr.id)

    const gra = await saveGraDraft(t.actor, {
      goodsReceiptId: postedGr.id,
      reason: 'BIAYA_SUSULAN',
      lines: [{ grLineId: grDetail.lines[0]!.id, valueDelta: 500 }],
    })
    const grr = await saveGrrDraft(t.actor, {
      goodsReceiptId: postedGr.id,
      lines: [{ grLineId: grDetail.lines[0]!.id, qty: '1' }],
    })
    const adj = await saveAdjDraft(t.actor, {
      outletId: t.outletA,
      reason: 'RUSAK',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1' }],
    })
    const trf = await saveTransferDraft(t.actor, {
      fromOutletId: t.outletA,
      toOutletId: t.outletB,
      businessDate: daysAgo(1),
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qtyInput: '1' }],
    })
    const sto = await createStocktake(t.actor, {
      outletId: t.outletA,
      businessDate: daysAgo(1),
      scope: 'SELECTED',
      skuIds: [t.skuA],
    })

    // Look up actual skuCode of t.skuA
    const skuCode = await withTenant(t.tenantId, async (tx) => {
      const r = await tx.execute<{ sku_code: string }>(sql`
        SELECT sku_code FROM sku WHERE tenant_id = ${t.tenantId}::uuid AND id = ${t.skuA}::uuid
      `)
      return r.rows[0]!.sku_code
    })

    expect((await listGraPage(t.actor, { page: 1, q: skuCode })).rows.map((r) => r.id)).toEqual([gra.id])
    expect((await listGrrPage(t.actor, { page: 1, q: skuCode })).rows.map((r) => r.id)).toEqual([grr.id])
    expect((await listAdjPage(t.actor, { page: 1, q: skuCode })).rows.map((r) => r.id)).toEqual([adj.id])
    expect((await listTransfersPage(t.actor, { page: 1, q: skuCode })).rows.map((r) => r.id)).toEqual([trf.id])
    expect((await listStocktakesPage(t.actor, { page: 1, q: skuCode })).rows.map((r) => r.id)).toEqual([sto.id])
  })
})
