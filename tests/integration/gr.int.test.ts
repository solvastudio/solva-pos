import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { normalizeQty, type Qty } from '~/lib/kernel'
import { createLegalEntity, createOutlet } from '~/modules/identity/public'
import {
  getGr,
  getGrOutletContext,
  listSkuOptions,
  listSuppliers,
  postGr,
  saveGrDraft,
  saveSupplier,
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
    const supId = (await saveSupplier(t.actor, { name: 'PKP V55', isPkp: true })).id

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
    // Each line keeps its own computed columns.
    expect((await getGr(t.actor, draft.id)).lines.map((l) => l.costValue)).toEqual([470389, 147655])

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
    const supId = (await saveSupplier(t.actor, { name: 'PKP V56', isPkp: true })).id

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

    // Labels come from the catalog even after the SKU is deactivated, so old documents stay readable.
    await masterTx(t.tenantId, (c, v) =>
      c.query('UPDATE sku SET is_active = false, version = $1 WHERE tenant_id = $2 AND id = $3', [v, t.tenantId, t.skuA]),
    )
    const labels = await withTenant(t.tenantId, (tx) =>
      tx.execute<{ sku_code: string; name: string; uom_code: string }>(sql`
        SELECT s.sku_code, p.name, u.code AS uom_code FROM sku s
        JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
        JOIN uom u ON u.tenant_id = s.tenant_id AND u.id = ${t.pcsUomId}::uuid
        WHERE s.tenant_id = ${t.tenantId}::uuid AND s.id = ${t.skuA}::uuid`),
    )
    const expected = labels.rows[0]!
    expect((await getGr(t.actor, draft.id)).lines[0]).toMatchObject({
      skuCode: expected.sku_code,
      productName: expected.name,
      uomCode: expected.uom_code,
    })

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

  it('listSkuOptions returns active units with base unit first (BR-STK-051)', async () => {
    const t = await setupInventoryTenant('gr-sku-uoms')
    const dusId = await addSkuUom(t.tenantId, t.skuA, 'dus', 12)
    const opts = await listSkuOptions(t.actor)
    const skuA = opts.find((o) => o.skuId === t.skuA)!
    expect(skuA.uoms[0]).toEqual({ uomId: t.pcsUomId, uomCode: 'pcs', factor: '1', isBase: true })
    expect(skuA.uoms.find((u) => u.uomId === dusId)).toEqual({ uomId: dusId, uomCode: 'dus', factor: '12', isBase: false })
  })

  it('getGrOutletContext returns outlet local calendar date today', async () => {
    const t = await setupInventoryTenant('gr-ctx-today')
    const ctx = await getGrOutletContext(t.actor, t.outletA)
    expect(ctx.today).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(ctx.ppnRate).toBeNull()

    await masterTx(t.tenantId, async (c, v) => {
      await c.query(
        `INSERT INTO tax_rate_history (tenant_id, version, tax_code, outlet_id, effective_from, rate) VALUES ($1, $2, 'PPN', $3, '2024-01-01', 11)`,
        [t.tenantId, v, t.outletA],
      )
    })
    const withRate = await getGrOutletContext(t.actor, t.outletA)
    expect(Number(withRate.ppnRate)).toBe(11)
  })

  it('V-68 end-to-end: saves and posts VAT-inclusive GR before PPN while preserving typed input columns', async () => {
    const t = await setupInventoryTenant('gr-v68')
    const lePkp = await createLegalEntity(t.actor, { name: 'PT PKP V68', isPkp: true, npwp: '0123456789012345' })
    const outletPkp = await createOutlet(t.actor, {
      legalEntityId: lePkp.id,
      code: 'OUT68',
      name: 'Outlet 68',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'EXCLUSIVE',
    })
    await enableOutletInventory(t.tenantId, outletPkp.id, '2026-11-01T00:00:00.000Z')
    const pkpSup = await saveSupplier(t.actor, { name: 'Supplier PKP V68', isPkp: true })

    const draft = await saveGrDraft(t.actor, {
      outletId: outletPkp.id,
      supplierId: pkpSup.id,
      supplierRef: 'FAK-V68',
      ppnAmount: 9900,
      pricesIncludePpn: true,
      lines: [
        { skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 11100, discountType: 'PERCENT', discountPct: '10.0000', taxable: true },
        { skuId: t.skuB, uomId: t.pcsUomId, qty: '1', lineValue: 75000, taxable: false },
      ],
    })
    await postGr(t.actor, draft.id)

    const detail = await getGr(t.actor, draft.id)
    expect(detail.grossTotal).toBe(175000)
    expect(detail.lineDiscountTotal).toBe(10000)
    expect(detail.invoiceTotal).toBe(174900)
    expect(detail.supplierIsPkp).toBe(true)
    expect(detail.pricesIncludePpn).toBe(true)
    expect(detail.lines[0]).toMatchObject({
      lineValue: 100000,
      lineValueInput: null,
      unitCost: 11100,
      lineDiscount: 10000,
      lineNet: 90000,
    })
    expect(detail.lines[1]).toMatchObject({
      lineValue: 75000,
      lineValueInput: 75000,
      unitCost: null,
    })
  })

  it('V-71 & PKP gate: rejects PPN or pricesIncludePpn for non-PKP supplier, snapshots supplier_is_pkp, and recomputes MANUAL alloc', async () => {
    const t = await setupInventoryTenant('gr-pkp-gate')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const sysSupId = await systemSupplierId(t)

    await expect(
      saveGrDraft(t.actor, {
        outletId: t.outletA,
        supplierId: sysSupId,
        supplierRef: 'NON-PKP-1',
        ppnAmount: 1000,
        lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1', lineValue: 10000 }],
      }),
    ).rejects.toThrow(/ppnSupplierNotPkp/)

    await expect(
      saveGrDraft(t.actor, {
        outletId: t.outletA,
        supplierId: sysSupId,
        supplierRef: 'NON-PKP-2',
        ppnAmount: 0,
        pricesIncludePpn: true,
        lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1', lineValue: 10000 }],
      }),
    ).rejects.toThrow(/ppnSupplierNotPkp/)

    const okZero = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: sysSupId,
      supplierRef: 'NON-PKP-OK',
      ppnAmount: 0,
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1', lineValue: 10000 }],
    })
    expect(okZero.id).toBeTruthy()

    // Draft saved when supplier is PKP -> supplier toggled to non-PKP -> postGr rejected
    const togSup = await saveSupplier(t.actor, { name: 'Toggle Sup', isPkp: true })
    const toggleDraft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: togSup.id,
      supplierRef: 'TOG-1',
      ppnAmount: 1000,
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1', lineValue: 10000, taxable: true }],
    })
    await saveSupplier(t.actor, { id: togSup.id, name: 'Toggle Sup', isPkp: false })
    await expect(postGr(t.actor, toggleDraft.id)).rejects.toThrow(/ppnSupplierNotPkp/)

    // Posted GR snapshots supplier_is_pkp = true permanently even if supplier is later marked non-PKP
    const snapSup = await saveSupplier(t.actor, { name: 'Snap Sup', isPkp: true })
    const manualDraft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: snapSup.id,
      supplierRef: 'SNAP-MAN-1',
      allocMode: 'MANUAL',
      docDiscountType: 'NOMINAL',
      docDiscountInput: 10000,
      ppnAmount: 9900,
      pricesIncludePpn: true,
      lines: [
        {
          skuId: t.skuA,
          uomId: t.pcsUomId,
          qty: '1',
          lineValue: 110000,
          taxable: true,
          manualDocDiscountAlloc: 10000,
          manualChargeAlloc: 0,
        },
      ],
    })
    await postGr(t.actor, manualDraft.id)
    await saveSupplier(t.actor, { id: snapSup.id, name: 'Snap Sup', isPkp: false })

    const posted = await getGr(t.actor, manualDraft.id)
    expect(posted.supplierIsPkp).toBe(true)
    expect(posted.lines[0]?.docDiscountAllocInput).toBe(10000)
    expect(posted.lines[0]?.docDiscountAlloc).toBe(9010)
  })
})
