import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import {
  cancelStockDocDraft,
  createStocktake,
  getGr,
  listSuppliers,
  postGr,
  saveGrDraft,
  saveGraDraft,
} from '~/modules/inventory/public'
import { closePools, withTenant } from '~/server/db'
import { enableOutletInventory, setupInventoryTenant } from './helpers/inventory'

async function expectDbError(p: Promise<unknown>, pattern: RegExp): Promise<void> {
  try {
    await p
    expect.unreachable(`Expected DB error matching ${pattern}`)
  } catch (err) {
    const e = err as { message?: string; cause?: { message?: string } }
    const msg = `${e.cause?.message ?? ''} ${e.message ?? ''}`
    expect(msg).toMatch(pattern)
  }
}

describe('generic draft cancellation (BR-STK-045)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('cancels a GR draft, trims reason, audits gr.canceled, enforces reason length, status, permissions, stocktake unblock, and DB check', async () => {
    const t = await setupInventoryTenant('doc-cancel')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const supId = (await listSuppliers(t.actor)).find((s) => s.isSystem)!.id

    const grDraft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-DC-1',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '4', lineValue: 4000 }],
    })

    // 2. Empty / whitespace-only reason -> cancelReasonRequired
    await expect(cancelStockDocDraft(t.actor, 'GR', grDraft.id, '   ')).rejects.toThrow(/cancelReasonRequired/)

    // 3. 201-char reason -> cancelReasonRequired
    await expect(cancelStockDocDraft(t.actor, 'GR', grDraft.id, 'a'.repeat(201))).rejects.toThrow(/cancelReasonRequired/)

    // 1. Valid cancel trims reason and records audit
    const res = await cancelStockDocDraft(t.actor, 'GR', grDraft.id, '  salah outlet  ')
    expect(res.docNo).toBe(grDraft.docNo)

    const row = await withTenant(t.tenantId, async (tx) => {
      const r = await tx.execute<{
        status: string
        cancel_reason: string | null
        canceled_by: string | null
        canceled_at: string | null
      }>(sql`
        SELECT status, cancel_reason, canceled_by::text, canceled_at::text
        FROM goods_receipt WHERE tenant_id = ${t.tenantId}::uuid AND id = ${grDraft.id}::uuid
      `)
      return r.rows[0]!
    })
    expect(row.status).toBe('CANCELED')
    expect(row.cancel_reason).toBe('salah outlet')
    expect(row.canceled_by).toBe(t.actorUserId)
    expect(row.canceled_at).toBeTruthy()

    const audits = await withTenant(t.tenantId, async (tx) => {
      const r = await tx.execute<{ action: string; reason_text: string | null }>(sql`
        SELECT action, reason_text FROM audit_log
        WHERE tenant_id = ${t.tenantId}::uuid AND entity_id = ${grDraft.id}
      `)
      return r.rows
    })
    expect(audits).toHaveLength(1)
    expect(audits[0]!.action).toBe('gr.canceled')
    expect(audits[0]!.reason_text).toBe('salah outlet')

    // 6. Double cancel rejected with onlyDraftCancelable
    await expect(cancelStockDocDraft(t.actor, 'GR', grDraft.id, 'lagi')).rejects.toThrow(/onlyDraftCancelable/)

    // 4. Posted GR cannot be canceled
    const postedDraft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-DC-2',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '2', lineValue: 2000 }],
    })
    const postedGr = await postGr(t.actor, postedDraft.id)
    const postedDetail = await getGr(t.actor, postedGr.id)
    await expect(cancelStockDocDraft(t.actor, 'GR', postedGr.id, 'telat')).rejects.toThrow(/onlyDraftCancelable/)

    // 5. GRA draft requires inventory.cost_adjust
    const graDraft = await saveGraDraft(t.actor, {
      goodsReceiptId: postedGr.id,
      reason: 'BIAYA_SUSULAN',
      lines: [{ grLineId: postedDetail.lines[0]!.id, valueDelta: 500 }],
    })
    const noCostPerms = new Set(t.actor.permissions)
    noCostPerms.delete('inventory.cost_adjust')
    const noCostActor = { ...t.actor, permissions: noCostPerms }
    await expect(cancelStockDocDraft(noCostActor, 'GRA', graDraft.id, 'tanpa izin')).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // 7. Canceling a blocking DRAFT stocktake unblocks GR posting (EC-182)
    const blockedGr = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-DC-3',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1', lineValue: 1000 }],
    })
    const sto = await createStocktake(t.actor, {
      outletId: t.outletA,
      businessDate: '2026-11-20',
      scope: 'SELECTED',
      skuIds: [t.skuA],
    })
    await expect(postGr(t.actor, blockedGr.id)).rejects.toThrow(/blockedByStocktake/)
    await cancelStockDocDraft(t.actor, 'STOCKTAKE', sto.id, 'buka blokir')
    const afterUnblock = await postGr(t.actor, blockedGr.id)
    expect(afterUnblock.docNo).toBeTruthy()

    // 8. Direct UPDATE status='CANCELED' without reason fails CHECK constraint
    const badGr = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-DC-4',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1', lineValue: 1000 }],
    })
    await expectDbError(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`
          UPDATE goods_receipt SET status = 'CANCELED'
          WHERE tenant_id = ${t.tenantId}::uuid AND id = ${badGr.id}::uuid
        `),
      ),
      /ck_goods_receipt__canceled/,
    )
  })
})
