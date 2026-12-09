import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import {
  listSuppliers,
  postGr,
  saveGrDraft,
  saveGraDraft,
  saveTransferDraft,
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

describe('inventory cancel guards (BR-STK-045)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('locks CANCELED GR and its lines, rejects >200 char reason, and locks CANCELED transfer/GRA', async () => {
    const t = await setupInventoryTenant('cancel-guards')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const supId = (await listSuppliers(t.actor)).find((s) => s.isSystem)!.id

    const grDraft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-CG-1',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '5', lineValue: 5000 }],
    })

    // 4. cancel_reason > 200 chars rejected
    await expectDbError(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`
          UPDATE goods_receipt
          SET status = 'CANCELED', cancel_reason = ${'x'.repeat(201)}, canceled_at = now(), canceled_by = ${t.actorUserId}::uuid
          WHERE tenant_id = ${t.tenantId}::uuid AND id = ${grDraft.id}::uuid
        `),
      ),
      /ck_goods_receipt__cancel_reason/,
    )

    // 1. GR DRAFT -> CANCELED succeeds
    await withTenant(t.tenantId, (tx) =>
      tx.execute(sql`
        UPDATE goods_receipt
        SET status = 'CANCELED', cancel_reason = 'salah outlet', canceled_at = now(), canceled_by = ${t.actorUserId}::uuid
        WHERE tenant_id = ${t.tenantId}::uuid AND id = ${grDraft.id}::uuid
      `),
    )

    // 2. UPDATE note on CANCELED GR fails
    await expectDbError(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`
          UPDATE goods_receipt SET note = 'edit' WHERE tenant_id = ${t.tenantId}::uuid AND id = ${grDraft.id}::uuid
        `),
      ),
      /canceled goods receipt .* is immutable/,
    )

    // 3. DELETE line of CANCELED GR fails
    await expectDbError(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`
          DELETE FROM goods_receipt_line WHERE tenant_id = ${t.tenantId}::uuid AND goods_receipt_id = ${grDraft.id}::uuid
        `),
      ),
      /CANCELED; its lines and charges are immutable/,
    )

    // 5. CANCELED transfer cannot be updated
    const trf = await saveTransferDraft(t.actor, {
      fromOutletId: t.outletA,
      toOutletId: t.outletB,
      businessDate: '2026-11-20',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qtyInput: '1' }],
    })
    await withTenant(t.tenantId, (tx) =>
      tx.execute(sql`
        UPDATE transfer
        SET status = 'CANCELED', cancel_reason = 'batal', canceled_at = now(), canceled_by = ${t.actorUserId}::uuid
        WHERE tenant_id = ${t.tenantId}::uuid AND id = ${trf.id}::uuid
      `),
    )
    await expectDbError(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`UPDATE transfer SET note = 'edit' WHERE tenant_id = ${t.tenantId}::uuid AND id = ${trf.id}::uuid`),
      ),
      /canceled document .* is immutable/,
    )

    // 6. GRA CANCELED locks its lines
    const grPostedDraft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-CG-2',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '5', lineValue: 5000 }],
    })
    await postGr(t.actor, grPostedDraft.id)
    const grLines = await withTenant(t.tenantId, (tx) =>
      tx.execute<{ id: string }>(sql`
        SELECT id FROM goods_receipt_line WHERE tenant_id = ${t.tenantId}::uuid AND goods_receipt_id = ${grPostedDraft.id}::uuid
      `),
    )
    const graDraft = await saveGraDraft(t.actor, {
      goodsReceiptId: grPostedDraft.id,
      reason: 'BIAYA_SUSULAN',
      lines: [{ grLineId: grLines.rows[0]!.id, valueDelta: 1000 }],
    })
    await withTenant(t.tenantId, (tx) =>
      tx.execute(sql`
        UPDATE gr_adjustment
        SET status = 'CANCELED', cancel_reason = 'salah gr', canceled_at = now(), canceled_by = ${t.actorUserId}::uuid
        WHERE tenant_id = ${t.tenantId}::uuid AND id = ${graDraft.id}::uuid
      `),
    )
    await expectDbError(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`
          DELETE FROM gr_adjustment_line WHERE tenant_id = ${t.tenantId}::uuid AND gr_adjustment_id = ${graDraft.id}::uuid
        `),
      ),
      /parent document of .* is canceled; its lines are immutable/,
    )
  })
})
