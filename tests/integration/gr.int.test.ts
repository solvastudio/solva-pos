import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { normalizeQty, type Qty } from '~/lib/kernel'
import { createLegalEntity, createOutlet } from '~/modules/identity/public'
import {
  getGr,
  listSuppliers,
  postGr,
  saveGrDraft,
  updateGrHeader,
} from '~/modules/inventory/public'
import { closePools, withTenant } from '~/server/db'
import { addSkuUom, enableOutletInventory, setupInventoryTenant, type InventoryTenant } from './helpers/inventory'
import { masterTx } from './helpers/master'

let refSeq = 0

async function systemSupplierId(t: InventoryTenant): Promise<string> {
  const rows = await listSuppliers(t.actor)
  return rows.find((s) => s.isSystem)!.id
}

async function balance(t: InventoryTenant, skuId: string, outletId = t.outletA) {
  return withTenant(t.tenantId, async (tx) => {
    const r = await tx.execute<{ qty: string; inventory_value: string }>(sql`
      SELECT qty::text, inventory_value::text FROM stock_balance
      WHERE tenant_id = ${t.tenantId} AND outlet_id = ${outletId} AND sku_id = ${skuId}`)
    const row = r.rows[0]
    return row ? { qty: normalizeQty(row.qty as Qty), value: Number(row.inventory_value) } : null
  })
}

async function postOne(t: InventoryTenant, lines: Array<{ skuId: string; uomId: string; qty: string; lineValue?: number; unitCost?: number }>) {
  const supId = await systemSupplierId(t)
  refSeq += 1
  const draft = await saveGrDraft(t.actor, {
    outletId: t.outletA,
    supplierId: supId,
    supplierRef: `INV-${refSeq}`,
    lines: lines.map((l) => ({ skuId: l.skuId, uomId: l.uomId, qty: l.qty, lineValue: l.lineValue ?? null, unitCost: l.unitCost ?? null })),
  })
  return postGr(t.actor, draft.id)
}

describe('goods receipt (FR-INV-001/013/022, BR-STK-020..022/034..037, V-12/V-55/V-56)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('V-12 (GR table section): GR 100 pcs @8000 then GR 50 @425000 gives balance 150/1,225,000; numbers GR-OUT01-MMYY-0001 and -0002', async () => {
    const t = await setupInventoryTenant('gr-v12')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const g1 = await postOne(t, [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '100', lineValue: 800000 }])
    expect(g1.docNo).toMatch(/^GR-OUT01-\d{4}-0001$/)
    const g2 = await postOne(t, [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '50', lineValue: 425000 }])
    expect(g2.docNo).toBe(g1.docNo.replace(/-0001$/, '-0002'))
    expect(await balance(t, t.skuA)).toEqual({ qty: '150', value: 1225000 })
  })

  it('BR-STK-020: 5 cases @96,000 (factor 12) → base qty 60 pcs, value 480,000', async () => {
    const t = await setupInventoryTenant('gr-dus')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const dusId = await addSkuUom(t.tenantId, t.skuA, 'dus', 12)
    const g = await postOne(t, [{ skuId: t.skuA, uomId: dusId, qty: '5', unitCost: 96000 }])
    expect(g.totalValue).toBe(480000)
    expect(await balance(t, t.skuA)).toEqual({ qty: '60', value: 480000 })
  })

  it('V-55 (non-PKP): propagates line discount, doc discount, charges, VAT, and bonus qty into stock value', async () => {
    const t = await setupInventoryTenant('gr-v55')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const dusId = await addSkuUom(t.tenantId, t.skuA, 'dus', 12)
    const supId = await systemSupplierId(t)

    const draft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-V55',
      docDiscountType: 'PERCENT',
      docDiscountPct: '5.0000',
      charges: [{ label: 'Ongkir', amount: 20000 }],
      ppnAmount: 45144,
      lines: [
        {
          skuId: t.skuA,
          uomId: dusId,
          qty: '5',
          qtyBonus: '1',
          unitCost: 96000,
          discountType: 'PERCENT',
          discountPct: '10.0000',
          taxable: true,
        },
        {
          skuId: t.skuB,
          uomId: t.pcsUomId,
          qty: '10',
          unitCost: 15000,
          taxable: false,
        },
      ],
    })
    const posted = await postGr(t.actor, draft.id)
    expect(posted.invoiceTotal).toBe(618044)
    expect(posted.totalValue).toBe(618044)
    expect(await balance(t, t.skuA)).toEqual({ qty: '72', value: 470389 })
    expect(await balance(t, t.skuB)).toEqual({ qty: '10', value: 147655 })

    await withTenant(t.tenantId, async (tx) => {
      const r = await tx.execute<{ is_pkp: boolean | null }>(
        sql`SELECT is_pkp FROM goods_receipt WHERE tenant_id = ${t.tenantId}::uuid AND id = ${draft.id}::uuid`,
      )
      expect(r.rows[0]?.is_pkp).toBe(false)
    })
  })

  it('V-56 (PKP): excludes VAT from stock costValue and sets is_pkp snapshot true', async () => {
    const t = await setupInventoryTenant('gr-v56')
    const lePkp = await createLegalEntity(t.actor, {
      name: 'PT PKP',
      isPkp: true,
      npwp: '0123456789012345',
    })
    const outletPkp = await createOutlet(t.actor, {
      legalEntityId: lePkp.id,
      code: 'OUT09',
      name: 'Outlet 09',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'EXCLUSIVE',
    })
    await enableOutletInventory(t.tenantId, outletPkp.id, '2026-11-01T00:00:00.000Z')
    const dusId = await addSkuUom(t.tenantId, t.skuA, 'dus', 12)
    const supId = await systemSupplierId(t)

    const draft = await saveGrDraft(t.actor, {
      outletId: outletPkp.id,
      supplierId: supId,
      supplierRef: 'INV-V56',
      docDiscountType: 'PERCENT',
      docDiscountPct: '5.0000',
      charges: [{ label: 'Ongkir', amount: 20000 }],
      ppnAmount: 45144,
      lines: [
        {
          skuId: t.skuA,
          uomId: dusId,
          qty: '5',
          qtyBonus: '1',
          unitCost: 96000,
          discountType: 'PERCENT',
          discountPct: '10.0000',
          taxable: true,
        },
        {
          skuId: t.skuB,
          uomId: t.pcsUomId,
          qty: '10',
          unitCost: 15000,
          taxable: false,
        },
      ],
    })
    const posted = await postGr(t.actor, draft.id)
    expect(posted.invoiceTotal).toBe(618044)
    expect(posted.totalValue).toBe(572900)
    expect(await balance(t, t.skuA, outletPkp.id)).toEqual({ qty: '72', value: 425245 })
    expect(await balance(t, t.skuB, outletPkp.id)).toEqual({ qty: '10', value: 147655 })

    await withTenant(t.tenantId, async (tx) => {
      const r = await tx.execute<{ is_pkp: boolean | null }>(
        sql`SELECT is_pkp FROM goods_receipt WHERE tenant_id = ${t.tenantId}::uuid AND id = ${draft.id}::uuid`,
      )
      expect(r.rows[0]?.is_pkp).toBe(true)
    })
  })

  it('requires invoice number or no-invoice reason at posting and warns on duplicate supplier invoice', async () => {
    const t = await setupInventoryTenant('gr-inv')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const supId = await systemSupplierId(t)

    const missingRef = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1', lineValue: 1000 }],
    })
    await expect(postGr(t.actor, missingRef.id)).rejects.toThrow(/invoiceRefRequired/)

    const noInv = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      noInvoiceReason: 'Pasar',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1', lineValue: 1000 }],
    })
    await expect(postGr(t.actor, noInv.id)).resolves.toMatchObject({ applied: true })

    const firstInv = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'FAK-001',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1', lineValue: 1000 }],
    })
    const firstPosted = await postGr(t.actor, firstInv.id)

    const dupDraft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'fak-001',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1', lineValue: 1000 }],
    })
    expect(dupDraft.warnings).toEqual([
      { key: 'admin.stock.warn.duplicateInvoice', params: { docNo: firstPosted.docNo } },
    ])
  })

  it('updates non-financial header on POSTED GR with audit log while trigger blocks total_value edits', async () => {
    const t = await setupInventoryTenant('gr-hdr-corr')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const supId = await systemSupplierId(t)
    const draft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-OLD',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '5', lineValue: 50000 }],
    })
    await postGr(t.actor, draft.id)

    await updateGrHeader(t.actor, {
      id: draft.id,
      supplierId: supId,
      supplierRef: 'INV-NEW',
    })

    const detail = await getGr(t.actor, draft.id)
    expect(detail.supplierRef).toBe('INV-NEW')

    await withTenant(t.tenantId, async (tx) => {
      const aud = await tx.execute<{ before_data: { supplierRef: string } }>(
        sql`SELECT before_data FROM audit_log WHERE tenant_id = ${t.tenantId}::uuid AND action = 'gr.header_corrected' LIMIT 1`,
      )
      expect(aud.rows[0]?.before_data?.supplierRef).toBe('INV-OLD')
    })

    await expect(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`UPDATE goods_receipt SET total_value = 1 WHERE tenant_id = ${t.tenantId}::uuid AND id = ${draft.id}::uuid`),
      ),
    ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/immutable/) } })
  })

  it('masks totalValue and line costValue in getGr without inventory.view_cost (BR-AUT-016)', async () => {
    const t = await setupInventoryTenant('gr-hide-cost')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const supId = await systemSupplierId(t)
    const draft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-HIDE',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '5', lineValue: 50000 }],
    })
    await postGr(t.actor, draft.id)

    const noCostActor = {
      ...t.actor,
      permissions: new Set([...t.actor.permissions].filter((p) => p !== 'inventory.view_cost')),
    }
    const masked = await getGr(noCostActor, draft.id)
    expect(masked.totalValue).toBeNull()
    expect(masked.lines[0]!.costValue).toBeNull()
    expect(masked.lines[0]!.lineValue).toBe(50000)
    expect(masked.invoiceTotal).toBe(50000)
  })

  it('posting is idempotent: reposting the same GR does not add stock', async () => {
    const t = await setupInventoryTenant('gr-idem')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const supId = await systemSupplierId(t)
    const draft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-IDEM',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', lineValue: 100000, unitCost: null }],
    })
    const first = await postGr(t.actor, draft.id)
    const second = await postGr(t.actor, draft.id)
    expect(first.applied).toBe(true)
    expect(second.applied).toBe(false)
    expect(await balance(t, t.skuA)).toEqual({ qty: '10', value: 100000 })
    await withTenant(t.tenantId, async (tx) => {
      const aud = await tx.execute<{ action: string; entity_label: string | null }>(
        sql`SELECT action, entity_label FROM audit_log WHERE action = 'gr.posted' LIMIT 1`,
      )
      expect(aud.rows[0]?.entity_label).toBeTruthy()
    })
  })

  it('GR rejected before outlet stock activation', async () => {
    const t = await setupInventoryTenant('gr-noact')
    const supId = await systemSupplierId(t)
    const draft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-NOACT',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1', lineValue: 1000, unitCost: null }],
    })
    await expect(postGr(t.actor, draft.id)).rejects.toThrow(/trackingNotEnabled/)
  })

  it('rejects MENU_FNB SKUs on saveGrDraft and postGr (BR-CAT-045)', async () => {
    const t = await setupInventoryTenant('gr-menu-blk')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const supId = await systemSupplierId(t)

    await masterTx(t.tenantId, async (c, v) => {
      await c.query(
        `UPDATE product p SET product_type = 'MENU_FNB', version = $2 FROM sku s WHERE s.id = $1 AND s.product_id = p.id`,
        [t.skuB, v],
      )
    })

    await expect(
      saveGrDraft(t.actor, {
        outletId: t.outletA,
        supplierId: supId,
        supplierRef: 'INV-MENU-1',
        lines: [{ skuId: t.skuB, uomId: t.pcsUomId, qty: '5', lineValue: 50000 }],
      }),
    ).rejects.toThrow('admin.stock.err.menuSkuNotStockable')

    const draft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'INV-MENU-2',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '5', lineValue: 50000 }],
    })
    await masterTx(t.tenantId, async (c, v) => {
      await c.query(
        `UPDATE product p SET product_type = 'MENU_FNB', version = $2 FROM sku s WHERE s.id = $1 AND s.product_id = p.id`,
        [t.skuA, v],
      )
    })
    await expect(postGr(t.actor, draft.id)).rejects.toThrow('admin.stock.err.menuSkuNotStockable')
  })
})
