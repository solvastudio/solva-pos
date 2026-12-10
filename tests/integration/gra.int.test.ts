import { webcrypto } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { createIdGenerator, normalizeQty, parseQty, type Qty } from '~/lib/kernel'
import {
  applyMovements,
  createStocktake,
  getGr,
  getGrAdjustment,
  listSuppliers,
  postGr,
  postGrAdjustment,
  previewGrAdjustment,
  saveGrDraft,
  saveGraDraft,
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

async function postGrHelper(
  t: InventoryTenant,
  overrides: Partial<GrDraftInput> & Pick<GrDraftInput, 'lines'>,
) {
  const supplierId = overrides.supplierId ?? (await systemSupplierId(t))
  refSeq += 1
  const draft = await saveGrDraft(t.actor, {
    outletId: t.outletA,
    supplierId,
    supplierRef: `GRA-REF-${refSeq}`,
    ...overrides,
  })
  await postGr(t.actor, draft.id)
  return getGr(t.actor, draft.id)
}

async function sell(t: InventoryTenant, qty: string, skuId = t.skuA) {
  await withTenant(t.tenantId, (tx) =>
    applyMovements(tx, { tenantId: t.tenantId, actorId: t.actorUserId, processedAt: new Date().toISOString() }, [
      {
        outletId: t.outletA,
        skuId,
        kind: 'OUT',
        qty: parseQty(qty),
        movementType: 'SALE',
        sourceType: 'SALE_LINE',
        sourceId: idGen.newId(),
        occurredAt: new Date().toISOString(),
        businessDate: '2026-11-20',
        order: 1,
      },
    ]),
  )
}

async function balance(t: InventoryTenant, skuId = t.skuA) {
  return withTenant(t.tenantId, async (tx) => {
    const r = await tx.execute<{ qty: string; inventory_value: string }>(sql`
      SELECT qty::text, inventory_value::text FROM stock_balance
      WHERE tenant_id = ${t.tenantId}::uuid AND outlet_id = ${t.outletA}::uuid AND sku_id = ${skuId}::uuid`)
    const row = r.rows[0]
    return row ? { qty: normalizeQty(row.qty as Qty), value: Number(row.inventory_value) } : null
  })
}

describe('GR adjustments (GRA / BR-STK-039..040 / BR-HPP-009..013)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('V-58: BIAYA_SUSULAN +10000 splits pseudo-FIFO 6000 stock / 4000 COGS with VALUE_ADJUSTMENT movement', async () => {
    const t = await setupInventoryTenant('gra-v58')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const grA = await postGrHelper(t, { lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '100', unitCost: 1000 }] })
    await sell(t, '40')
    await postGrHelper(t, { lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '50', unitCost: 1200 }] })

    const draft = await saveGraDraft(t.actor, {
      goodsReceiptId: grA.id,
      reason: 'BIAYA_SUSULAN',
      lines: [{ grLineId: grA.lines[0]!.id, valueDelta: 10000 }],
    })
    const posted = await postGrAdjustment(t.actor, draft.id)
    expect(posted.docNo).toMatch(/^GRA-OUT01-\d{4}-0001$/)
    const detail = await getGrAdjustment(t.actor, draft.id)
    expect(detail.lines).toHaveLength(1)
    for (const l of detail.lines) expect(l).toMatchObject(await catalogNames(t.tenantId, l.skuId))
    expect(await balance(t)).toEqual({ qty: '110', value: 126000 })

    await withTenant(t.tenantId, async (tx) => {
      const cogs = await tx.execute<{ amount: string; source_type: string }>(sql`
        SELECT amount::text, source_type FROM cogs_adjustment WHERE tenant_id = ${t.tenantId}::uuid`)
      expect(cogs.rows).toEqual([{ amount: '4000', source_type: 'GRA_LINE' }])

      const lines = await tx.execute<{ cost_delta: string; stock_value_delta: string; cogs_delta: string }>(sql`
        SELECT cost_delta::text, stock_value_delta::text, cogs_delta::text FROM gr_adjustment_line WHERE tenant_id = ${t.tenantId}::uuid`)
      expect(lines.rows).toEqual([{ cost_delta: '10000', stock_value_delta: '6000', cogs_delta: '4000' }])

      const va = await tx.execute<{ qty_delta: string; value_delta: string }>(sql`
        SELECT qty_delta::text, value_delta::text FROM stock_movement
        WHERE tenant_id = ${t.tenantId}::uuid AND movement_type = 'VALUE_ADJUSTMENT'`)
      expect(va.rows).toEqual([{ qty_delta: '0.0000', value_delta: '6000' }])
    })
  })

  it('V-59: KOREKSI_QTY +10 TOTAL keeps line net value, moves +100000 IN then -70000 VALUE_ADJUSTMENT, -30000 COGS', async () => {
    const t = await setupInventoryTenant('gra-v59')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const gr = await postGrHelper(t, { lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 10000 }] })
    await sell(t, '6')

    const draft = await saveGraDraft(t.actor, {
      goodsReceiptId: gr.id,
      reason: 'KOREKSI_QTY',
      lines: [{ grLineId: gr.lines[0]!.id, qtyDelta: '10', qtyMode: 'TOTAL' }],
    })
    await postGrAdjustment(t.actor, draft.id)
    expect(await balance(t)).toEqual({ qty: '14', value: 70000 })

    await withTenant(t.tenantId, async (tx) => {
      const cogs = await tx.execute<{ amount: string }>(sql`
        SELECT amount::text FROM cogs_adjustment WHERE tenant_id = ${t.tenantId}::uuid`)
      expect(cogs.rows).toEqual([{ amount: '-30000' }])

      const lines = await tx.execute<{ qty_delta_base: string; cost_delta: string; stock_value_delta: string; cogs_delta: string }>(sql`
        SELECT qty_delta_base::text, cost_delta::text, stock_value_delta::text, cogs_delta::text
        FROM gr_adjustment_line WHERE tenant_id = ${t.tenantId}::uuid`)
      expect(lines.rows).toEqual([{ qty_delta_base: '10.0000', cost_delta: '0', stock_value_delta: '30000', cogs_delta: '-30000' }])

      const mvs = await tx.execute<{ movement_type: string; qty_delta: string; value_delta: string }>(sql`
        SELECT movement_type, qty_delta::text, value_delta::text FROM stock_movement
        WHERE tenant_id = ${t.tenantId}::uuid AND source_type = 'GRA_LINE'
        ORDER BY bal_seq`)
      expect(mvs.rows).toEqual([
        { movement_type: 'GR_ADJUSTMENT', qty_delta: '10.0000', value_delta: '100000' },
        { movement_type: 'VALUE_ADJUSTMENT', qty_delta: '0.0000', value_delta: '-70000' },
      ])
    })
  })

  it('V-60: KOREKSI_QTY +2 UNIT_PRICE increases stock by unit price only (+20000), ignoring allocated charges', async () => {
    const t = await setupInventoryTenant('gra-v60')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const gr = await postGrHelper(t, {
      charges: [{ label: 'Ongkir', amount: 5000 }],
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 10000 }],
    })
    await sell(t, '6')
    expect(await balance(t)).toEqual({ qty: '4', value: 42000 })

    const draft = await saveGraDraft(t.actor, {
      goodsReceiptId: gr.id,
      reason: 'KOREKSI_QTY',
      lines: [{ grLineId: gr.lines[0]!.id, qtyDelta: '2', qtyMode: 'UNIT_PRICE' }],
    })
    await postGrAdjustment(t.actor, draft.id)
    expect(await balance(t)).toEqual({ qty: '6', value: 62000 })

    await withTenant(t.tenantId, async (tx) => {
      const line = (
        await tx.execute<{ qty_value: string; cost_delta: string; cogs_delta: string }>(sql`
          SELECT qty_value::text, cost_delta::text, cogs_delta::text FROM gr_adjustment_line WHERE tenant_id = ${t.tenantId}::uuid`)
      ).rows[0]!
      expect(line).toEqual({ qty_value: '20000', cost_delta: '20000', cogs_delta: '0' })

      const cogsCount = await tx.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM cogs_adjustment WHERE tenant_id = ${t.tenantId}::uuid`)
      expect(cogsCount.rows[0]!.n).toBe(0)
    })
  })

  it('V-62: BIAYA_SUSULAN on negative balance puts full amount into COGS without touching stock_balance', async () => {
    const t = await setupInventoryTenant('gra-v62')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const gr = await postGrHelper(t, { lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 1000 }] })
    await sell(t, '15')

    const draft = await saveGraDraft(t.actor, {
      goodsReceiptId: gr.id,
      reason: 'BIAYA_SUSULAN',
      lines: [{ grLineId: gr.lines[0]!.id, valueDelta: 2000 }],
    })
    await postGrAdjustment(t.actor, draft.id)
    expect(await balance(t)).toEqual({ qty: '-5', value: -5000 })

    await withTenant(t.tenantId, async (tx) => {
      const va = await tx.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM stock_movement WHERE tenant_id = ${t.tenantId}::uuid AND movement_type = 'VALUE_ADJUSTMENT'`)
      expect(va.rows[0]!.n).toBe(0)
      const cogs = await tx.execute<{ amount: string }>(sql`
        SELECT amount::text FROM cogs_adjustment WHERE tenant_id = ${t.tenantId}::uuid`)
      expect(cogs.rows).toEqual([{ amount: '2000' }])
    })
  })

  it('previewGrAdjustment runs dry-run without persisting and preserves sequence number for postGrAdjustment', async () => {
    const t = await setupInventoryTenant('gra-prev')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const grA = await postGrHelper(t, { lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '100', unitCost: 1000 }] })
    await sell(t, '40')
    await postGrHelper(t, { lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '50', unitCost: 1200 }] })

    const draft = await saveGraDraft(t.actor, {
      goodsReceiptId: grA.id,
      reason: 'BIAYA_SUSULAN',
      lines: [{ grLineId: grA.lines[0]!.id, valueDelta: 10000 }],
    })
    const preview = await previewGrAdjustment(t.actor, draft.id)
    expect(preview.lines[0]).toMatchObject({ stockValueDelta: 6000, cogsDelta: 4000 })
    expect(await balance(t)).toEqual({ qty: '110', value: 120000 })

    await withTenant(t.tenantId, async (tx) => {
      const head = (
        await tx.execute<{ status: string }>(sql`
          SELECT status FROM gr_adjustment WHERE tenant_id = ${t.tenantId}::uuid AND id = ${draft.id}::uuid`)
      ).rows[0]!
      expect(head.status).toBe('DRAFT')
      const cogs = await tx.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM cogs_adjustment WHERE tenant_id = ${t.tenantId}::uuid`)
      expect(cogs.rows[0]!.n).toBe(0)
    })

    const posted = await postGrAdjustment(t.actor, draft.id)
    expect(posted.docNo).toMatch(/-0001$/)
  })

  it('rejects negative qtyDelta when stock is insufficient, keeping the GRA as DRAFT', async () => {
    const t = await setupInventoryTenant('gra-insuf')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const gr = await postGrHelper(t, { lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 1000 }] })
    await sell(t, '9')

    const draft = await saveGraDraft(t.actor, {
      goodsReceiptId: gr.id,
      reason: 'KOREKSI_QTY',
      lines: [{ grLineId: gr.lines[0]!.id, qtyDelta: '-2', qtyMode: 'UNIT_PRICE' }],
    })
    await expect(postGrAdjustment(t.actor, draft.id)).rejects.toThrow(/insufficientStock/)
  })

  it('allows saving draft REBATE exceeding line cost but rejects at post with grLineNetNegative', async () => {
    const t = await setupInventoryTenant('gra-net-neg')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const gr = await postGrHelper(t, { lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 1000 }] })

    const draft = await saveGraDraft(t.actor, {
      goodsReceiptId: gr.id,
      reason: 'REBATE',
      lines: [{ grLineId: gr.lines[0]!.id, valueDelta: -20000 }],
    })
    await expect(postGrAdjustment(t.actor, draft.id)).rejects.toThrow(/grLineNetNegative/)
  })

  it('enforces per-reason sign, qtyMode requirement, same-direction bonus, and taxable PPN rules', async () => {
    const t = await setupInventoryTenant('gra-rules')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const pkpSup = await saveSupplier(t.actor, { name: 'PKP Tax Check', isPkp: true })
    const gr = await postGrHelper(t, {
      supplierId: pkpSup.id,
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 1000, taxable: false }],
    })
    const glId = gr.lines[0]!.id

    await expect(
      saveGraDraft(t.actor, { goodsReceiptId: gr.id, reason: 'BIAYA_SUSULAN', lines: [{ grLineId: glId, valueDelta: -1 }] }),
    ).rejects.toThrow(/reasonValueSign/)

    await expect(
      saveGraDraft(t.actor, { goodsReceiptId: gr.id, reason: 'KOREKSI_QTY', lines: [{ grLineId: glId, qtyDelta: '1' }] }),
    ).rejects.toThrow(/qtyModeRequired/)

    await expect(
      saveGraDraft(t.actor, {
        goodsReceiptId: gr.id,
        reason: 'KOREKSI_QTY',
        lines: [{ grLineId: glId, qtyDelta: '1', qtyBonusDelta: '-1', qtyMode: 'TOTAL' }],
      }),
    ).rejects.toThrow(/qtyDeltaMixedSign/)

    await expect(
      saveGraDraft(t.actor, { goodsReceiptId: gr.id, reason: 'KOREKSI_PPN', lines: [{ grLineId: glId, ppnDelta: 100 }] }),
    ).rejects.toThrow(/ppnCorrectionNonTaxable/)
  })

  it('rejects DRAFT GR reference with grNotPosted', async () => {
    const t = await setupInventoryTenant('gra-draft-gr')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const supId = await systemSupplierId(t)
    const draftGr = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      noInvoiceReason: 'Test',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1', lineValue: 1000 }],
    })
    await expect(
      saveGraDraft(t.actor, { goodsReceiptId: draftGr.id, reason: 'BIAYA_SUSULAN', lines: [{ grLineId: idGen.newId(), valueDelta: 100 }] }),
    ).rejects.toThrow(/grNotPosted/)
  })

  it('BR-STK-043: open stocktake blocks KOREKSI_QTY posting but allows value-only BIAYA_SUSULAN', async () => {
    const t = await setupInventoryTenant('gra-opn')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const gr = await postGrHelper(t, { lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 1000 }] })
    await createStocktake(t.actor, {
      outletId: t.outletA,
      businessDate: '2026-11-20',
      scope: 'SELECTED',
      skuIds: [t.skuA],
    })

    const qtyGra = await saveGraDraft(t.actor, {
      goodsReceiptId: gr.id,
      reason: 'KOREKSI_QTY',
      lines: [{ grLineId: gr.lines[0]!.id, qtyDelta: '1', qtyMode: 'TOTAL' }],
    })
    await expect(postGrAdjustment(t.actor, qtyGra.id)).rejects.toThrow(/blockedByStocktake/)

    const valGra = await saveGraDraft(t.actor, {
      goodsReceiptId: gr.id,
      reason: 'BIAYA_SUSULAN',
      lines: [{ grLineId: gr.lines[0]!.id, valueDelta: 500 }],
    })
    await expect(postGrAdjustment(t.actor, valGra.id)).resolves.toMatchObject({ applied: true })
  })

  it('enforces inventory.cost_adjust and hides cost totals without inventory.view_cost', async () => {
    const t = await setupInventoryTenant('gra-perm')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const gr = await postGrHelper(t, { lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 1000 }] })

    const noCostAdjust = {
      ...t.actor,
      permissions: new Set([...t.actor.permissions].filter((p) => p !== 'inventory.cost_adjust')),
    }
    await expect(
      saveGraDraft(noCostAdjust, { goodsReceiptId: gr.id, reason: 'BIAYA_SUSULAN', lines: [{ grLineId: gr.lines[0]!.id, valueDelta: 500 }] }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    const draft = await saveGraDraft(t.actor, {
      goodsReceiptId: gr.id,
      reason: 'BIAYA_SUSULAN',
      lines: [{ grLineId: gr.lines[0]!.id, valueDelta: 500 }],
    })
    const noViewCost = {
      ...t.actor,
      permissions: new Set([...t.actor.permissions].filter((p) => p !== 'inventory.view_cost')),
    }
    const posted = await postGrAdjustment(noViewCost, draft.id)
    expect(posted.totalCostDelta).toBeNull()
    expect(posted.lines[0]!.cogsDelta).toBeNull()
  })

  it('forbids mutating posted gr_adjustment header or lines at DB level', async () => {
    const t = await setupInventoryTenant('gra-immut')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const gr = await postGrHelper(t, { lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 1000 }] })
    const draft = await saveGraDraft(t.actor, {
      goodsReceiptId: gr.id,
      reason: 'BIAYA_SUSULAN',
      lines: [{ grLineId: gr.lines[0]!.id, valueDelta: 500 }],
    })
    await postGrAdjustment(t.actor, draft.id)

    await expect(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`UPDATE gr_adjustment_line SET value_delta = 1 WHERE tenant_id = ${t.tenantId}::uuid AND gr_adjustment_id = ${draft.id}::uuid`),
      ),
    ).rejects.toThrow()
    await expect(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`UPDATE gr_adjustment SET note = 'x' WHERE tenant_id = ${t.tenantId}::uuid AND id = ${draft.id}::uuid`),
      ),
    ).rejects.toThrow()
  })

  it('applies KOREKSI_PPN to inventory cost on a non-PKP outlet', async () => {
    const t = await setupInventoryTenant('gra-ppn')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const pkpSup = await saveSupplier(t.actor, { name: 'PKP KOREKSI', isPkp: true })
    const gr = await postGrHelper(t, {
      supplierId: pkpSup.id,
      ppnAmount: 1100,
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 1000, taxable: true }],
    })
    expect(await balance(t)).toEqual({ qty: '10', value: 11100 })

    const draft = await saveGraDraft(t.actor, {
      goodsReceiptId: gr.id,
      reason: 'KOREKSI_PPN',
      lines: [{ grLineId: gr.lines[0]!.id, ppnDelta: -1100 }],
    })
    await postGrAdjustment(t.actor, draft.id)
    expect(await balance(t)).toEqual({ qty: '10', value: 10000 })

    await withTenant(t.tenantId, async (tx) => {
      const head = (
        await tx.execute<{ total_ppn_delta: string }>(sql`
          SELECT total_ppn_delta::text FROM gr_adjustment WHERE tenant_id = ${t.tenantId}::uuid AND id = ${draft.id}::uuid`)
      ).rows[0]!
      expect(head.total_ppn_delta).toBe('-1100')
      const line = (
        await tx.execute<{ cost_delta: string }>(sql`
          SELECT cost_delta::text FROM gr_adjustment_line WHERE tenant_id = ${t.tenantId}::uuid AND gr_adjustment_id = ${draft.id}::uuid`)
      ).rows[0]!
      expect(line.cost_delta).toBe('-1100')
    })
  })

  it('rejects KOREKSI_PPN on GR from non-PKP supplier with ppnSupplierNotPkp', async () => {
    const t = await setupInventoryTenant('gra-non-pkp-sup')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const nonPkpGr = await postGrHelper(t, {
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 1000, taxable: true }],
    })
    await expect(
      saveGraDraft(t.actor, {
        goodsReceiptId: nonPkpGr.id,
        reason: 'KOREKSI_PPN',
        lines: [{ grLineId: nonPkpGr.lines[0]!.id, ppnDelta: 100 }],
      }),
    ).rejects.toThrow(/ppnSupplierNotPkp/)
  })

  it('V-75: KOREKSI_HARGA also corrects borrowed units from an unpriced balance (BR-HPP-017)', async () => {
    const t = await setupInventoryTenant('gra-v75')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const now = '2026-11-10T03:00:00.000Z'
    await withTenant(t.tenantId, async (tx) => {
      const ctx = { tenantId: t.tenantId, actorId: t.actorUserId, processedAt: now }
      await applyMovements(tx, ctx, [
        {
          outletId: t.outletA,
          skuId: t.skuA,
          kind: 'ADJUST',
          qty: parseQty('100'),
          movementType: 'ADJUSTMENT',
          sourceType: 'STOCKTAKE_LINE',
          sourceId: idGen.newId(),
          occurredAt: now,
          businessDate: '2026-11-10',
          order: 1,
        },
      ])
    })
    await sell(t, '20')
    const gr = await postGrHelper(t, { lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '50', lineValue: 4250000 }] })
    expect(await balance(t)).toEqual({ qty: '130', value: 11050000 })

    const draft = await saveGraDraft(t.actor, {
      goodsReceiptId: gr.id,
      reason: 'KOREKSI_HARGA',
      lines: [{ grLineId: gr.lines[0]!.id, valueDelta: -3825000 }],
    })
    await postGrAdjustment(t.actor, draft.id)
    expect(await balance(t)).toEqual({ qty: '130', value: 1105000 })

    const cogsTotal = await withTenant(t.tenantId, async (tx) => {
      const r = await tx.execute<{ total: string }>(sql`
        SELECT COALESCE(sum(amount), 0)::text AS total FROM cogs_adjustment
        WHERE tenant_id = ${t.tenantId}::uuid AND sku_id = ${t.skuA}::uuid`)
      return Number(r.rows[0]!.total)
    })
    expect(cogsTotal).toBe(170000)
  })

  it('rejects BIAYA_SUSULAN when the balance cost is still unknown (EC-206, BR-HPP-017)', async () => {
    const t = await setupInventoryTenant('gra-cost-unk')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const now = '2026-11-10T03:00:00.000Z'
    await withTenant(t.tenantId, (tx) =>
      applyMovements(tx, { tenantId: t.tenantId, actorId: t.actorUserId, processedAt: now }, [
        {
          outletId: t.outletA,
          skuId: t.skuA,
          kind: 'ADJUST',
          qty: parseQty('10'),
          movementType: 'ADJUSTMENT',
          sourceType: 'STOCKTAKE_LINE',
          sourceId: idGen.newId(),
          occurredAt: now,
          businessDate: '2026-11-10',
          order: 1,
        },
      ]),
    )
    const gr = await postGrHelper(t, { lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '0', qtyBonus: '5', lineValue: 0 }] })
    const draft = await saveGraDraft(t.actor, {
      goodsReceiptId: gr.id,
      reason: 'BIAYA_SUSULAN',
      lines: [{ grLineId: gr.lines[0]!.id, valueDelta: 1000 }],
    })
    await expect(postGrAdjustment(t.actor, draft.id)).rejects.toThrow(/graCostUnknown/)
  })
})
