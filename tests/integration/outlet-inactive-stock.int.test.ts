import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { updateOutlet } from '~/modules/identity/public'
import {
  listSuppliers,
  postGr,
  postOpeningBalance,
  postProductionOrder,
  previewOpeningBalance,
  receiveTransfer,
  saveGrDraft,
  saveProductionDraft,
  saveTransferDraft,
  sendTransfer,
} from '~/modules/inventory/public'
import { closePools, withTenant } from '~/server/db'
import { newTestId } from './helpers/fnb'
import { setupInventoryTenant, type InventoryTenant } from './helpers/inventory'

async function systemSupplierId(t: InventoryTenant) {
  return (await listSuppliers(t.actor)).find((s) => s.isSystem)!.id
}

async function seedStock(t: InventoryTenant, outletId: string, qty: string, value: number) {
  const supId = await systemSupplierId(t)
  const draft = await saveGrDraft(t.actor, {
    outletId,
    supplierId: supId,
    noInvoiceReason: 'Seed stock',
    lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty, lineValue: value, unitCost: null }],
  })
  return postGr(t.actor, draft.id)
}

describe('inactive outlet inbound stock guards (BR-TNT-006)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('rejects postGr for a draft created before the outlet was deactivated', async () => {
    const t = await setupInventoryTenant('stk-inact-post')
    const supId = await systemSupplierId(t)
    const draft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      noInvoiceReason: 'Draft before deactivation',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '5', lineValue: 50_000, unitCost: null }],
    })
    await updateOutlet(t.actor, { id: t.outletA, isActive: false })

    await expect(postGr(t.actor, draft.id)).rejects.toThrow('admin.stock.err.outletInactive')
  })

  it('rejects saveGrDraft on an inactive outlet', async () => {
    const t = await setupInventoryTenant('stk-inact-gr')
    const supId = await systemSupplierId(t)
    await updateOutlet(t.actor, { id: t.outletA, isActive: false })

    await expect(
      saveGrDraft(t.actor, {
        outletId: t.outletA,
        supplierId: supId,
        noInvoiceReason: 'Should fail',
        lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '5', lineValue: 50_000, unitCost: null }],
      }),
    ).rejects.toThrow('admin.stock.err.outletInactive')
  })

  it('rejects saveTransferDraft when the destination outlet is inactive', async () => {
    const t = await setupInventoryTenant('stk-inact-trf-to')
    await seedStock(t, t.outletA, '10', 100_000)
    await updateOutlet(t.actor, { id: t.outletB, isActive: false })

    await expect(
      saveTransferDraft(t.actor, {
        fromOutletId: t.outletA,
        toOutletId: t.outletB,
        businessDate: '2026-11-20',
        lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qtyInput: '3' }],
      }),
    ).rejects.toThrow('admin.stock.err.outletInactive')
  })

  it('allows receiveTransfer for an already SENT transfer even after the destination is deactivated', async () => {
    const t = await setupInventoryTenant('stk-inact-recv')
    await seedStock(t, t.outletA, '10', 100_000)
    const draft = await saveTransferDraft(t.actor, {
      fromOutletId: t.outletA,
      toOutletId: t.outletB,
      businessDate: '2026-11-20',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qtyInput: '4' }],
    })
    await sendTransfer(t.actor, draft.id)
    await updateOutlet(t.actor, { id: t.outletB, isActive: false })

    const [line] = await withTenant(t.tenantId, async (tx) => {
      const r = await tx.execute<{ id: string }>(
        sql`SELECT id FROM transfer_line WHERE tenant_id = ${t.tenantId} AND transfer_id = ${draft.id}`,
      )
      return r.rows
    })
    const rec = await receiveTransfer(t.actor, draft.id, {
      lines: [{ lineId: line!.id, qtyReceivedBase: '4' }],
    })
    expect(rec.docNo).toBeTruthy()
  })

  it('allows saving and sending a transfer out of an inactive outlet to an active outlet', async () => {
    const t = await setupInventoryTenant('stk-inact-trf-from')
    await seedStock(t, t.outletA, '10', 100_000)
    await updateOutlet(t.actor, { id: t.outletA, isActive: false })

    const draft = await saveTransferDraft(t.actor, {
      fromOutletId: t.outletA,
      toOutletId: t.outletB,
      businessDate: '2026-11-20',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qtyInput: '4' }],
    })
    const sent = await sendTransfer(t.actor, draft.id)
    expect(sent.docNo).toBeTruthy()
  })

  it('rejects sendTransfer for a draft made before the destination was deactivated', async () => {
    const t = await setupInventoryTenant('stk-inact-send')
    await seedStock(t, t.outletA, '10', 100_000)
    const draft = await saveTransferDraft(t.actor, {
      fromOutletId: t.outletA,
      toOutletId: t.outletB,
      businessDate: '2026-11-20',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qtyInput: '4' }],
    })
    await updateOutlet(t.actor, { id: t.outletB, isActive: false })

    await expect(sendTransfer(t.actor, draft.id)).rejects.toThrow('admin.stock.err.outletInactive')
  })

  it('rejects saving and posting production on an inactive outlet', async () => {
    const t = await setupInventoryTenant('stk-inact-prod')
    await seedStock(t, t.outletA, '10', 100_000)
    const input = {
      outletId: t.outletA,
      outputSkuId: t.skuB,
      outputQty: '1',
      lines: [{ skuId: t.skuA, qty: '1' }],
    }
    const draft = await saveProductionDraft(t.actor, input)
    await updateOutlet(t.actor, { id: t.outletA, isActive: false })

    await expect(saveProductionDraft(t.actor, input)).rejects.toThrow('admin.stock.err.outletInactive')
    await expect(postProductionOrder(t.actor, draft.id)).rejects.toThrow('admin.stock.err.outletInactive')
  })

  it('rejects previewing and posting an opening balance on an inactive outlet', async () => {
    const t = await setupInventoryTenant('stk-inact-open')
    await updateOutlet(t.actor, { id: t.outletA, isActive: false })
    const input = {
      id: newTestId(),
      outletId: t.outletA,
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, physicalQty: '10', unitPrice: null, isFree: false }],
    }

    await expect(previewOpeningBalance(t.actor, input)).rejects.toThrow('admin.stock.err.outletInactive')
    await expect(postOpeningBalance(t.actor, input)).rejects.toThrow('admin.stock.err.outletInactive')
  })
})
