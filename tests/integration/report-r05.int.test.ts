import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { runtimeIdGenerator } from '~/lib/runtime-id'
import { createLegalEntity, createOutlet } from '~/modules/identity/public'
import {
  getGr,
  postGr,
  postGrAdjustment,
  postOpeningBalance,
  postPurchaseReturn,
  saveGrDraft,
  saveGraDraft,
  saveGrrDraft,
  saveSupplier,
  updateGrHeader,
} from '~/modules/inventory/public'
import {
  __resetReportSlotsForTests,
  exportPurchaseSummaryCsv,
  getPurchaseSummary,
  type ReportActorContext,
} from '~/modules/reporting/public'
import { closePools } from '~/server/db'
import { addSkuUom, enableOutletInventory, setupInventoryTenant, type InventoryTenant } from './helpers/inventory'

function asReportActor(t: InventoryTenant, overridePerms?: string[]): ReportActorContext {
  return {
    tenantId: t.tenantId,
    appUserId: t.actorUserId,
    outletIds: t.actor.outletIds ?? null,
    permissions: overridePerms ?? [...t.actor.permissions],
  }
}

function addDays(isoDate: string, delta: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y!, m! - 1, d! + delta))
  return dt.toISOString().slice(0, 10)
}

describe('R-05 purchase summary report (FR-RPT-005, BR-STK-044)', () => {
  beforeEach(() => {
    __resetReportSlotsForTests()
  })

  afterAll(async () => {
    await closePools()
  })

  it('aggregates V-55 by supplier and SKU, filters by document date, and includes GRA BIAYA_SUSULAN + CSV export', async () => {
    const t = await setupInventoryTenant('r05-v55')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const dusId = await addSkuUom(t.tenantId, t.skuA, 'dus', 12)
    const supId = (await saveSupplier(t.actor, { name: 'PKP R05 V55', isPkp: true })).id

    const draft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'R05-V55',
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
    await postGr(t.actor, draft.id)
    const gr = await getGr(t.actor, draft.id)
    const bd = gr.businessDate
    const rActor = asReportActor(t)

    const bySup = await getPurchaseSummary(rActor, {
      filter: { outletIds: [t.outletA], from: bd, to: bd, groupBy: 'DAY' },
      by: 'SUPPLIER',
    })
    expect(bySup.rows).toHaveLength(1)
    expect(bySup.rows[0]).toMatchObject({
      key: supId,
      gross: 630000,
      discount: 77100,
      charges: 20000,
      adjustments: 0,
      ppn: 45144,
      returns: 0,
      net: 618044,
    })
    expect(bySup.totals).toEqual({
      gross: 630000,
      discount: 77100,
      charges: 20000,
      adjustments: 0,
      ppn: 45144,
      returns: 0,
      net: 618044,
    })

    const bySku = await getPurchaseSummary(rActor, {
      filter: { outletIds: [t.outletA], from: bd, to: bd, groupBy: 'DAY' },
      by: 'SKU',
    })
    const rowA = bySku.rows.find((r) => r.key === t.skuA)!
    const rowB = bySku.rows.find((r) => r.key === t.skuB)!
    expect(rowA).toMatchObject({
      gross: 480000,
      discount: 69600,
      charges: 14845,
      adjustments: 0,
      ppn: 45144,
      returns: 0,
      net: 470389,
    })
    expect(rowB).toMatchObject({
      gross: 150000,
      discount: 7500,
      charges: 5155,
      adjustments: 0,
      ppn: 0,
      returns: 0,
      net: 147655,
    })

    const prevDay = addDays(bd, -1)
    const emptyDay = await getPurchaseSummary(rActor, {
      filter: { outletIds: [t.outletA], from: prevDay, to: prevDay, groupBy: 'DAY' },
      by: 'SUPPLIER',
    })
    expect(emptyDay.rows).toHaveLength(0)
    expect(emptyDay.totals).toEqual({
      gross: 0,
      discount: 0,
      charges: 0,
      adjustments: 0,
      ppn: 0,
      returns: 0,
      net: 0,
    })

    // Add GRA BIAYA_SUSULAN +8000
    const gra = await saveGraDraft(t.actor, {
      goodsReceiptId: gr.id,
      reason: 'BIAYA_SUSULAN',
      lines: [{ grLineId: gr.lines[0]!.id, valueDelta: 8000 }],
    })
    await postGrAdjustment(t.actor, gra.id)

    const afterGra = await getPurchaseSummary(rActor, {
      filter: { outletIds: [t.outletA], from: bd, to: bd, groupBy: 'DAY' },
      by: 'SUPPLIER',
    })
    expect(afterGra.rows[0]?.charges).toBe(28000)
    expect(afterGra.rows[0]?.net).toBe(626044)

    // CSV export
    const csvRes = await exportPurchaseSummaryCsv(rActor, {
      filter: { outletIds: [t.outletA], from: bd, to: bd, groupBy: 'DAY' },
      by: 'SUPPLIER',
    })
    const cleanLines = csvRes.csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/)
    expect(cleanLines[0]).toBe('supplier,gross,discount,charges,adjustments,ppn,returns,net')
    expect(cleanLines.length - 1).toBe(afterGra.rows.length)
  })

  it('includes PKP purchase returns in ppn and returns, and enforces permissions + outlet scope', async () => {
    const t = await setupInventoryTenant('r05-grr')
    const lePkp = await createLegalEntity(t.actor, {
      name: 'PT PKP R05',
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
    const supId = (await saveSupplier(t.actor, { name: 'PKP R05 V61', isPkp: true })).id

    const grDraft = await saveGrDraft(t.actor, {
      outletId: outletPkp.id,
      supplierId: supId,
      supplierRef: 'R05-V61',
      charges: [{ label: 'Ongkir', amount: 10000 }],
      ppnAmount: 11000,
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '100', unitCost: 1000, taxable: true }],
    })
    await postGr(t.actor, grDraft.id)
    const gr = await getGr(t.actor, grDraft.id)

    const grr = await saveGrrDraft(t.actor, {
      goodsReceiptId: gr.id,
      lines: [{ grLineId: gr.lines[0]!.id, qty: '20' }],
    })
    await postPurchaseReturn(t.actor, grr.id)

    const rActor = asReportActor(t)
    const res = await getPurchaseSummary(rActor, {
      filter: { outletIds: [outletPkp.id], from: gr.businessDate, to: gr.businessDate, groupBy: 'DAY' },
      by: 'SUPPLIER',
    })
    expect(res.rows[0]?.ppn).toBe(8800)
    expect(res.rows[0]?.returns).toBe(22000)

    // A supplier correction on the GR moves its returns too: one row under the new supplier.
    const newSup = await saveSupplier(t.actor, { name: 'PT Pemasok Koreksi' })
    await updateGrHeader(t.actor, { id: gr.id, supplierId: newSup.id, supplierRef: 'R05-V61' })
    const corrected = await getPurchaseSummary(rActor, {
      filter: { outletIds: [outletPkp.id], from: gr.businessDate, to: gr.businessDate, groupBy: 'DAY' },
      by: 'SUPPLIER',
    })
    expect(corrected.rows).toHaveLength(1)
    expect(corrected.rows[0]).toMatchObject({ key: newSup.id, ppn: 8800, returns: 22000 })

    const noViewCost = asReportActor(t, ['report.view'])
    await expect(
      getPurchaseSummary(noViewCost, {
        filter: { outletIds: [outletPkp.id], from: gr.businessDate, to: gr.businessDate, groupBy: 'DAY' },
        by: 'SUPPLIER',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    const noReportView = asReportActor(t, ['inventory.view_cost'])
    await expect(
      getPurchaseSummary(noReportView, {
        filter: { outletIds: [outletPkp.id], from: gr.businessDate, to: gr.businessDate, groupBy: 'DAY' },
        by: 'SUPPLIER',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    const scopedA: ReportActorContext = {
      ...rActor,
      outletIds: [t.outletA],
    }
    await expect(
      getPurchaseSummary(scopedA, {
        filter: { outletIds: [outletPkp.id], from: gr.businessDate, to: gr.businessDate, groupBy: 'DAY' },
        by: 'SUPPLIER',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('reports V-68 VAT-inclusive GR in R-05 with before-PPN gross and discount totals', async () => {
    const t = await setupInventoryTenant('r05-v68')
    const lePkp = await createLegalEntity(t.actor, {
      name: 'PT PKP R05 V68',
      isPkp: true,
      npwp: '0123456789012345',
    })
    const outletPkp = await createOutlet(t.actor, {
      legalEntityId: lePkp.id,
      code: 'OUT68',
      name: 'Outlet 68',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'EXCLUSIVE',
    })
    await enableOutletInventory(t.tenantId, outletPkp.id, '2026-11-01T00:00:00.000Z')
    const pkpSup = await saveSupplier(t.actor, { name: 'PKP Sup V68', isPkp: true })

    const draft = await saveGrDraft(t.actor, {
      outletId: outletPkp.id,
      supplierId: pkpSup.id,
      supplierRef: 'R05-V68',
      ppnAmount: 9900,
      pricesIncludePpn: true,
      lines: [
        { skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 11100, discountType: 'PERCENT', discountPct: '10.0000', taxable: true },
        { skuId: t.skuB, uomId: t.pcsUomId, qty: '1', lineValue: 75000, taxable: false },
      ],
    })
    await postGr(t.actor, draft.id)
    const gr = await getGr(t.actor, draft.id)

    const summary = await getPurchaseSummary(asReportActor(t), {
      filter: { outletIds: [outletPkp.id], from: gr.businessDate, to: gr.businessDate, groupBy: 'DAY' },
      by: 'SUPPLIER',
    })
    expect(summary.rows).toHaveLength(1)
    expect(summary.rows[0]).toMatchObject({
      key: pkpSup.id,
      gross: 175000,
      discount: 10000,
      ppn: 9900,
    })
  })

  it('excludes priced opening balance receipts from R-05 purchase totals', async () => {
    const t = await setupInventoryTenant('r05-ob')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const sup = await saveSupplier(t.actor, { name: 'Sup R05 OB', isPkp: false })

    const draft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: sup.id,
      supplierRef: 'R05-OB-1',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 5000 }],
    })
    await postGr(t.actor, draft.id)
    const gr = await getGr(t.actor, draft.id)

    const before = await getPurchaseSummary(asReportActor(t), {
      filter: { outletIds: [t.outletA], from: gr.businessDate, to: gr.businessDate, groupBy: 'DAY' },
      by: 'SUPPLIER',
    })

    await postOpeningBalance(t.actor, {
      id: runtimeIdGenerator.newId(),
      outletId: t.outletA,
      lines: [{ skuId: t.skuB, uomId: t.pcsUomId, physicalQty: '25', unitPrice: 12000, isFree: false }],
    })

    const after = await getPurchaseSummary(asReportActor(t), {
      filter: { outletIds: [t.outletA], from: gr.businessDate, to: gr.businessDate, groupBy: 'DAY' },
      by: 'SUPPLIER',
    })
    expect(after.totals).toEqual(before.totals)
  })
})
