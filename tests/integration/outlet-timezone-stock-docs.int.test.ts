import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { updateOutlet } from '~/modules/identity/public'
import {
  cancelStockDocDraft,
  createStocktake,
  listSuppliers,
  postGr,
  saveAdjDraft,
  saveGrDraft,
  saveTransferDraft,
} from '~/modules/inventory/public'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { enableOutletInventory, setupInventoryTenant } from './helpers/inventory'

describe('outlet_timezone snapshot on stock documents (BR-TIM-007 / D08)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    await closePools()
  })

  it('snapshots outlet.timezone when stock docs are created and keeps it after outlet timezone changes & posting', async () => {
    const t = await setupInventoryTenant('tz-stk')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    await enableOutletInventory(t.tenantId, t.outletB, '2026-11-01T00:00:00.000Z')
    const supId = (await listSuppliers(t.actor)).find((s) => s.isSystem)!.id

    // Set outletA to Asia/Jayapura
    await updateOutlet(t.actor, { id: t.outletA, timezone: 'Asia/Jayapura' })

    const grDraft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-TZ-1',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '2', lineValue: 20_000 }],
    })

    const adjDraft = await saveAdjDraft(t.actor, {
      outletId: t.outletA,
      reason: 'RUSAK',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1' }],
    })

    const trfDraft = await saveTransferDraft(t.actor, {
      fromOutletId: t.outletA,
      toOutletId: t.outletB,
      businessDate: '2026-11-20',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qtyInput: '1' }],
    })

    const stoDraft = await createStocktake(t.actor, {
      outletId: t.outletA,
      businessDate: '2026-11-20',
      scope: 'SELECTED',
      skuIds: [t.skuA],
    })

    await withTenant(t.tenantId, async (tx) => {
      const grRow = await tx.execute<{ outlet_timezone: string }>(
        sql`SELECT outlet_timezone FROM goods_receipt WHERE id = ${grDraft.id}::uuid`,
      )
      const adjRow = await tx.execute<{ outlet_timezone: string }>(
        sql`SELECT outlet_timezone FROM stock_adjustment WHERE id = ${adjDraft.id}::uuid`,
      )
      const trfRow = await tx.execute<{ outlet_timezone: string }>(
        sql`SELECT outlet_timezone FROM transfer WHERE id = ${trfDraft.id}::uuid`,
      )
      const stoRow = await tx.execute<{ outlet_timezone: string }>(
        sql`SELECT outlet_timezone FROM stocktake WHERE id = ${stoDraft.id}::uuid`,
      )

      expect(grRow.rows[0]?.outlet_timezone).toBe('Asia/Jayapura')
      expect(adjRow.rows[0]?.outlet_timezone).toBe('Asia/Jayapura')
      expect(trfRow.rows[0]?.outlet_timezone).toBe('Asia/Jayapura')
      expect(stoRow.rows[0]?.outlet_timezone).toBe('Asia/Jayapura')
    })

    // Cancel stocktake so GR can be posted, then change outletA timezone to Asia/Jakarta
    await cancelStockDocDraft(t.actor, 'STOCKTAKE', stoDraft.id, 'unblock GR post')
    await updateOutlet(t.actor, { id: t.outletA, timezone: 'Asia/Jakarta' })
    await postGr(t.actor, grDraft.id)

    await withTenant(t.tenantId, async (tx) => {
      const grAfter = await tx.execute<{ outlet_timezone: string }>(
        sql`SELECT outlet_timezone FROM goods_receipt WHERE id = ${grDraft.id}::uuid`,
      )
      expect(grAfter.rows[0]?.outlet_timezone).toBe('Asia/Jayapura')
    })
  })
})
