import { afterAll, describe, expect, it } from 'vitest'
import {
  cancelStocktake,
  createStocktake,
  listSuppliers,
  postGr,
  saveGrDraft,
  saveTransferDraft,
  sendTransfer,
} from '~/modules/inventory/public'
import { assertNoOpenStocktake } from '~/modules/inventory/server/stocktake-guard'
import { closePools, withTenant } from '~/server/db'
import { enableOutletInventory, setupInventoryTenant } from './helpers/inventory'

afterAll(async () => {
  await closePools()
})

describe('inventory open stocktake block (BR-STK-043 / V-64)', () => {
  it('V-64: blocks GR post and transfer send for SKUs in a DRAFT stocktake, allows other SKUs, and unblocks after cancel', async () => {
    const t = await setupInventoryTenant('opn-block')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    await enableOutletInventory(t.tenantId, t.outletB, '2026-11-01T00:00:00.000Z')

    const supId = (await listSuppliers(t.actor)).find((s) => s.isSystem)!.id
    const stocktake = await createStocktake(t.actor, {
      outletId: t.outletA,
      businessDate: '2026-11-20',
      scope: 'SELECTED',
      skuIds: [t.skuA],
    })

    const blockedGr = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      noInvoiceReason: 'Test',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '2', lineValue: 2000, unitCost: null }],
    })
    await expect(postGr(t.actor, blockedGr.id)).rejects.toMatchObject({
      message: expect.stringMatching(/blockedByStocktake/),
      meta: { params: { docNo: stocktake.docNo } },
    })

    const otherSkuGr = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      noInvoiceReason: 'Test',
      lines: [{ skuId: t.skuB, uomId: t.pcsUomId, qty: '2', lineValue: 2000, unitCost: null }],
    })
    const postedOther = await postGr(t.actor, otherSkuGr.id)
    expect(postedOther.docNo).toBeTruthy()

    const trf = await saveTransferDraft(t.actor, {
      fromOutletId: t.outletA,
      toOutletId: t.outletB,
      businessDate: '2026-11-20',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qtyInput: '1' }],
    })
    await expect(sendTransfer(t.actor, trf.id)).rejects.toThrow(/blockedByStocktake/)

    await cancelStocktake(t.actor, stocktake.id, 'batal opname')
    const postedAfterCancel = await postGr(t.actor, blockedGr.id)
    expect(postedAfterCancel.docNo).toBeTruthy()
  })

  it('serialises stocktake creation behind a document that already passed the guard', async () => {
    const t = await setupInventoryTenant('opn-lock')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')

    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let guarded!: () => void
    const guardPassed = new Promise<void>((r) => (guarded = r))
    // Simulates an in-flight document: guard passed, transaction still open.
    const holder = withTenant(t.tenantId, async (tx) => {
      await assertNoOpenStocktake(tx, t.tenantId, t.outletA, [t.skuA])
      guarded()
      await gate
    })
    await guardPassed

    let created = false
    const creating = createStocktake(t.actor, {
      outletId: t.outletA,
      businessDate: '2026-11-20',
      scope: 'SELECTED',
      skuIds: [t.skuA],
    }).then((r) => {
      created = true
      return r
    })
    await new Promise((r) => setTimeout(r, 300))
    expect(created).toBe(false)

    release()
    await holder
    expect((await creating).lineCount).toBe(1)
  })
})
