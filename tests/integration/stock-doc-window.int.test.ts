import { afterAll, describe, expect, it } from 'vitest'
import {
  getGr,
  listGrPage,
  listSuppliers,
  listStocktakesPage,
  postGr,
  saveGrDraft,
} from '~/modules/inventory/public'
import { closePools } from '~/server/db'
import { enableOutletInventory, setupInventoryTenant } from './helpers/inventory'

describe('stock document list window', () => {
  afterAll(async () => {
    await closePools()
  })

  it('defaults to 30 business days ending on the outlet business date and reports the window', async () => {
    const t = await setupInventoryTenant('sdw-default')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const supplierId = (await listSuppliers(t.actor)).find((s) => s.isSystem)!.id
    const draft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId,
      supplierRef: 'W-1',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 1000 }],
    })
    await postGr(t.actor, draft.id)
    const gr = await getGr(t.actor, draft.id)

    const nowIso = new Date().toISOString()
    const page = await listGrPage(t.actor, { page: 1 }, { nowIso: () => nowIso })
    expect(page.rows.map((r) => r.id)).toContain(draft.id)
    expect(page.window).toMatchObject({ dateTo: gr.businessDate, defaulted: true })
  })

  it('hides a document older than the default window and shows it for an explicit window', async () => {
    const t = await setupInventoryTenant('sdw-old')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const supplierId = (await listSuppliers(t.actor)).find((s) => s.isSystem)!.id
    const draft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId,
      supplierRef: 'W-2',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 1000 }],
    })
    await postGr(t.actor, draft.id)
    const gr = await getGr(t.actor, draft.id)

    const later = new Date(Date.now() + 40 * 86_400_000).toISOString()
    const hidden = await listGrPage(t.actor, { page: 1 }, { nowIso: () => later })
    expect(hidden.rows.map((r) => r.id)).not.toContain(draft.id)

    const explicit = await listGrPage(
      t.actor,
      { page: 1, dateFrom: gr.businessDate, dateTo: gr.businessDate },
      { nowIso: () => later },
    )
    expect(explicit.rows.map((r) => r.id)).toContain(draft.id)
    expect(explicit.window).toEqual({
      dateFrom: gr.businessDate,
      dateTo: gr.businessDate,
      defaulted: false,
    })
  })

  it('returns a window for the stocktake list too', async () => {
    const t = await setupInventoryTenant('sdw-sto')
    const page = await listStocktakesPage(t.actor, { page: 1 }, { nowIso: () => new Date().toISOString() })
    expect(page.window?.defaulted).toBe(true)
  })
})
