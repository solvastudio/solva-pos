import { webcrypto } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { createIdGenerator, normalizeQty, parseQty, type Qty } from '~/lib/kernel'
import { createLegalEntity, createOutlet } from '~/modules/identity/public'
import {
  applyMovements,
  createStocktake,
  getGr,
  getPurchaseReturn,
  getStockCard,
  listGrLineNetStates,
  listSuppliers,
  postGr,
  postGrAdjustment,
  postPurchaseReturn,
  saveGrDraft,
  saveGraDraft,
  saveGrrDraft,
  saveSupplier,
  type GrDraftInput,
} from '~/modules/inventory/public'
import { closePools, withTenant } from '~/server/db'
import { catalogNames, enableOutletInventory, setupInventoryTenant, type InventoryTenant } from './helpers/inventory'

const idGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const b = new Uint32Array(1)
    webcrypto.getRandomValues(b)
    return b[0]!
  },
})

let refSeq = 0

async function systemSupplierId(t: InventoryTenant): Promise<string> {
  return (await listSuppliers(t.actor)).find((s) => s.isSystem)!.id
}

async function setupPkpOutlet(t: InventoryTenant, code = 'OUT09'): Promise<string> {
  const lePkp = await createLegalEntity(t.actor, {
    name: `PT PKP ${code}`,
    isPkp: true,
    npwp: '0123456789012345',
  })
  const outlet = await createOutlet(t.actor, {
    legalEntityId: lePkp.id,
    code,
    name: `Outlet ${code}`,
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'EXCLUSIVE',
  })
  await enableOutletInventory(t.tenantId, outlet.id, '2026-11-01T00:00:00.000Z')
  return outlet.id
}

async function postGrAt(
  t: InventoryTenant,
  outletId: string,
  overrides: Omit<GrDraftInput, 'outletId' | 'supplierId'> & { supplierId?: string },
) {
  const supplierId = overrides.supplierId ?? (await systemSupplierId(t))
  refSeq += 1
  const draft = await saveGrDraft(t.actor, {
    outletId,
    supplierId,
    supplierRef: `GRR-REF-${refSeq}`,
    ...overrides,
  })
  await postGr(t.actor, draft.id)
  return getGr(t.actor, draft.id)
}

async function sell(t: InventoryTenant, outletId: string, qty: string, skuId = t.skuA) {
  const today = new Date().toISOString().slice(0, 10)
  await withTenant(t.tenantId, (tx) =>
    applyMovements(tx, { tenantId: t.tenantId, actorId: t.actorUserId, processedAt: new Date().toISOString() }, [
      {
        outletId,
        skuId,
        kind: 'OUT',
        qty: parseQty(qty),
        movementType: 'SALE',
        sourceType: 'SALE_LINE',
        sourceId: idGen.newId(),
        occurredAt: new Date().toISOString(),
        businessDate: today,
        order: 1,
      },
    ]),
  )
}

async function balance(t: InventoryTenant, outletId: string, skuId = t.skuA) {
  return withTenant(t.tenantId, async (tx) => {
    const r = await tx.execute<{ qty: string; inventory_value: string }>(sql`
      SELECT qty::text, inventory_value::text FROM stock_balance
      WHERE tenant_id = ${t.tenantId}::uuid AND outlet_id = ${outletId}::uuid AND sku_id = ${skuId}::uuid`)
    const row = r.rows[0]
    return row ? { qty: normalizeQty(row.qty as Qty), value: Number(row.inventory_value) } : null
  })
}

describe('purchase return (GRR / BR-STK-041 / BR-HPP-011..012)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('V-61 (PKP): prefills VAT 2200, deducts 22000 from stock, updates GR net state, supports GRA follow-up, and appears in stock card', async () => {
    const t = await setupInventoryTenant('grr-v61')
    const pkpOutletId = await setupPkpOutlet(t)
    const pkpSup = await saveSupplier(t.actor, { name: 'PKP V61', isPkp: true })
    const gr = await postGrAt(t, pkpOutletId, {
      supplierId: pkpSup.id,
      charges: [{ label: 'Ongkir', amount: 10000 }],
      ppnAmount: 11000,
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '100', unitCost: 1000, taxable: true }],
    })
    await sell(t, pkpOutletId, '40')
    expect(await balance(t, pkpOutletId)).toEqual({ qty: '60', value: 66000 })

    const draft = await saveGrrDraft(t.actor, {
      goodsReceiptId: gr.id,
      lines: [{ grLineId: gr.lines[0]!.id, qty: '20' }],
    })
    expect(draft.ppnAmount).toBe(2200)

    const posted = await postPurchaseReturn(t.actor, draft.id)
    expect(posted.docNo).toMatch(/^GRR-OUT09-\d{4}-0001$/)
    expect(posted.totalValue).toBe(22000)
    expect(posted.ppnAmount).toBe(2200)
    expect(await balance(t, pkpOutletId)).toEqual({ qty: '40', value: 44000 })

    const detail = await getPurchaseReturn(t.actor, draft.id)
    for (const l of detail.lines) expect(l).toMatchObject(await catalogNames(t.tenantId, l.skuId))
    expect(detail.lines[0]).toMatchObject({
      ppnAlloc: 2200,
      costValue: 22000,
      stockValueDelta: -22000,
      cogsDelta: 0,
    })

    const [netState] = await listGrLineNetStates(t.actor, gr.id)
    expect(netState).toMatchObject(await catalogNames(t.tenantId, netState!.skuId))
    expect(netState).toMatchObject({
      netQtyBase: '80',
      netCostValue: 88000,
      netPpn: 8800,
    })

    // Step 7: GRA BIAYA_SUSULAN +8000 on the same GR line splits 4000 stock / 4000 COGS using updated netQtyBase = 80
    const graDraft = await saveGraDraft(t.actor, {
      goodsReceiptId: gr.id,
      reason: 'BIAYA_SUSULAN',
      lines: [{ grLineId: gr.lines[0]!.id, valueDelta: 8000 }],
    })
    const graPosted = await postGrAdjustment(t.actor, graDraft.id)
    expect(graPosted.lines[0]).toMatchObject({
      costDelta: 8000,
      stockValueDelta: 4000,
      cogsDelta: 4000,
    })
    expect(await balance(t, pkpOutletId)).toEqual({ qty: '40', value: 48000 })
    const [afterGra] = await listGrLineNetStates(t.actor, gr.id)
    expect(afterGra).toMatchObject({ netQtyBase: '80', netCostValue: 96000 })

    // Step 9: Stock card includes PURCHASE_RETURN row with GRR document number
    const card = await getStockCard(t.actor, {
      outletId: pkpOutletId,
      skuId: t.skuA,
      from: detail.businessDate,
      to: detail.businessDate,
    })
    const returnRow = card.rows.find((r) => r.movementType === 'PURCHASE_RETURN')
    expect(returnRow?.docNo).toBe(posted.docNo)
    expect(returnRow?.qtyDelta).toBe('-20')
    expect(returnRow?.valueDelta).toBe(-22000)
  })

  it('stores explicit header ppnAmount on PKP GR and forces 0 on non-PKP GR', async () => {
    const t = await setupInventoryTenant('grr-ppn')
    const pkpOutletId = await setupPkpOutlet(t)
    const pkpSup = await saveSupplier(t.actor, { name: 'PKP GRR', isPkp: true })
    const pkpGr = await postGrAt(t, pkpOutletId, {
      supplierId: pkpSup.id,
      ppnAmount: 11000,
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '100', unitCost: 1000, taxable: true }],
    })
    const editedDraft = await saveGrrDraft(t.actor, {
      goodsReceiptId: pkpGr.id,
      ppnAmount: 2000,
      lines: [{ grLineId: pkpGr.lines[0]!.id, qty: '20' }],
    })
    expect(editedDraft.ppnAmount).toBe(2000)
    await postPurchaseReturn(t.actor, editedDraft.id)
    const detailPkp = await getPurchaseReturn(t.actor, editedDraft.id)
    expect(detailPkp.lines[0]?.ppnAlloc).toBe(2000)

    // Non-PKP supplier on a PKP outlet: reject explicit ppnAmount, allow default/0 PPN
    const grNonPkpSupOnPkpOutlet = await postGrAt(t, pkpOutletId, {
      lines: [{ skuId: t.skuB, uomId: t.pcsUomId, qty: '10', unitCost: 1000, taxable: true }],
    })
    await expect(
      saveGrrDraft(t.actor, {
        goodsReceiptId: grNonPkpSupOnPkpOutlet.id,
        ppnAmount: 500,
        lines: [{ grLineId: grNonPkpSupOnPkpOutlet.lines[0]!.id, qty: '2' }],
      }),
    ).rejects.toThrow(/ppnSupplierNotPkp/)
    const zeroDraft = await saveGrrDraft(t.actor, {
      goodsReceiptId: grNonPkpSupOnPkpOutlet.id,
      lines: [{ grLineId: grNonPkpSupOnPkpOutlet.lines[0]!.id, qty: '2' }],
    })
    expect(zeroDraft.ppnAmount).toBe(0)

    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const nonPkpGr = await postGrAt(t, t.outletA, {
      supplierId: pkpSup.id,
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 1000, taxable: true }],
    })
    const nonDraft = await saveGrrDraft(t.actor, {
      goodsReceiptId: nonPkpGr.id,
      ppnAmount: 500,
      lines: [{ grLineId: nonPkpGr.lines[0]!.id, qty: '2' }],
    })
    expect(nonDraft.ppnAmount).toBe(0)
  })

  it('rejects return exceeding GR line remaining qty and insufficient outlet stock', async () => {
    const t = await setupInventoryTenant('grr-limits')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const gr = await postGrAt(t, t.outletA, {
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 1000 }],
    })

    const overLine = await saveGrrDraft(t.actor, {
      goodsReceiptId: gr.id,
      lines: [{ grLineId: gr.lines[0]!.id, qty: '11' }],
    })
    await expect(postPurchaseReturn(t.actor, overLine.id)).rejects.toMatchObject({
      message: expect.stringMatching(/returnExceedsLine/),
    })

    await sell(t, t.outletA, '9')
    const lowStock = await saveGrrDraft(t.actor, {
      goodsReceiptId: gr.id,
      lines: [{ grLineId: gr.lines[0]!.id, qty: '5' }],
    })
    await expect(postPurchaseReturn(t.actor, lowStock.id)).rejects.toMatchObject({
      message: expect.stringMatching(/insufficientStock/),
    })
  })

  it('clamps stock value to zero and records negative cogs_adjustment on average-cost mismatch (BR-HPP-011)', async () => {
    const t = await setupInventoryTenant('grr-clamp')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const grA = await postGrAt(t, t.outletA, {
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 1000 }],
    })
    await postGrAt(t, t.outletA, {
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 0 }],
    })
    await sell(t, t.outletA, '15')
    expect(await balance(t, t.outletA)).toEqual({ qty: '5', value: 2500 })

    const draft = await saveGrrDraft(t.actor, {
      goodsReceiptId: grA.id,
      lines: [{ grLineId: grA.lines[0]!.id, qty: '5' }],
    })
    const posted = await postPurchaseReturn(t.actor, draft.id)
    expect(await balance(t, t.outletA)).toEqual({ qty: '0', value: 0 })
    expect(posted.lines[0]).toMatchObject({
      costValue: 5000,
      stockValueDelta: -2500,
      cogsDelta: -2500,
    })

    await withTenant(t.tenantId, async (tx) => {
      const cogs = await tx.execute<{ amount: string; source_type: string }>(sql`
        SELECT amount::text, source_type FROM cogs_adjustment WHERE tenant_id = ${t.tenantId}::uuid`)
      expect(cogs.rows).toEqual([{ amount: '-2500', source_type: 'GRR_LINE' }])
    })
  })

  it('enforces open stocktake block, permissions, view_cost masking, and DB immutability', async () => {
    const t = await setupInventoryTenant('grr-guards')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const gr = await postGrAt(t, t.outletA, {
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 1000 }],
    })

    const noCostActor = {
      ...t.actor,
      permissions: new Set([...t.actor.permissions].filter((p) => p !== 'inventory.view_cost')),
    }
    const noAdjActor = {
      ...t.actor,
      permissions: new Set([...t.actor.permissions].filter((p) => p !== 'inventory.cost_adjust')),
    }
    await expect(
      saveGrrDraft(noAdjActor, {
        goodsReceiptId: gr.id,
        lines: [{ grLineId: gr.lines[0]!.id, qty: '2' }],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    const draft = await saveGrrDraft(noCostActor, {
      goodsReceiptId: gr.id,
      lines: [{ grLineId: gr.lines[0]!.id, qty: '2' }],
    })

    await createStocktake(t.actor, {
      outletId: t.outletA,
      businessDate: '2026-12-01',
      scope: 'SELECTED',
      skuIds: [t.skuA],
    })
    await expect(postPurchaseReturn(noCostActor, draft.id)).rejects.toMatchObject({
      message: expect.stringMatching(/blockedByStocktake/),
    })

    // Remove stocktake to allow posting by cancelling it via direct service is tested in gra; let's just verify no-stocktake post by creating a draft on skuB
    const grB = await postGrAt(t, t.outletA, {
      lines: [{ skuId: t.skuB, uomId: t.pcsUomId, qty: '10', unitCost: 1000 }],
    })
    const draftB = await saveGrrDraft(noCostActor, {
      goodsReceiptId: grB.id,
      lines: [{ grLineId: grB.lines[0]!.id, qty: '2' }],
    })
    const postedMasked = await postPurchaseReturn(noCostActor, draftB.id)
    expect(postedMasked.totalValue).toBeNull()
    expect(postedMasked.lines[0]?.costValue).toBeNull()

    await expect(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`
          UPDATE purchase_return_line SET ppn_alloc = 0
          WHERE tenant_id = ${t.tenantId}::uuid AND purchase_return_id = ${draftB.id}::uuid`),
      ),
    ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/lines are immutable/) } })
  })
})
