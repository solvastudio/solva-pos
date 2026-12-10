import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { parseQty } from '~/lib/kernel'
import { runtimeIdGenerator } from '~/lib/runtime-id'
import { setFeatureFlag } from '~/modules/identity/public'
import { applyMovements, postGr, saveGrDraft, saveSupplier } from '~/modules/inventory/public'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { addSkuUom, enableOutletInventory, setupInventoryTenant } from './helpers/inventory'

describe('GR price deviation warning (V-57, BR-STK-038, FR-INV-021)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    resetCompositionForTests()
    await closePools()
  })

  it('V-57: warns on price deviation against last GR and outlet average per threshold, flag state, and permission', async () => {
    const t = await setupInventoryTenant('gr-v57')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const dusId = await addSkuUom(t.tenantId, t.skuA, 'dus', 12)
    const supId = (await saveSupplier(t.actor, { name: 'PKP V57', isPkp: true })).id

    // Seed V-55 GR (60 paid + 12 bonus skuA = 470,389 net inventory value)
    const v55 = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      supplierRef: 'V55-1',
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
    await postGr(t.actor, v55.id)

    const payload = {
      outletId: t.outletA,
      supplierId: supId,
      noInvoiceReason: 'Test price warning',
      lines: [{ skuId: t.skuA, uomId: dusId, qty: '2', unitCost: 120000, taxable: true }],
    }

    // 1. Default flag (no row in DB -> active, threshold 30%), Owner (has view_cost) -> both priceVsLast & priceVsAvg
    const defRes = await saveGrDraft(t.actor, payload)
    expect(defRes.warnings.map((w) => w.key)).toEqual([
      'admin.stock.warn.priceVsLast',
      'admin.stock.warn.priceVsAvg',
    ])
    expect(defRes.warnings[0]?.params).toMatchObject({ pct: '46.2', price: '6840' })
    expect(defRes.warnings[1]?.params).toMatchObject({ pct: '53.1', price: '6533.18' })
    expect(defRes.warnings[0]?.params.item).toContain('INV-A')

    // 2. Threshold 50 -> only priceVsAvg
    await setFeatureFlag(t.actor, {
      key: 'inventory.gr_price_warning',
      enabled: true,
      params: { threshold_pct: 50 },
    })
    const th50 = await saveGrDraft(t.actor, payload)
    expect(th50.warnings.map((w) => w.key)).toEqual(['admin.stock.warn.priceVsAvg'])

    // 4. Without inventory.view_cost -> single priceDeviationHidden
    await setFeatureFlag(t.actor, {
      key: 'inventory.gr_price_warning',
      enabled: true,
      params: { threshold_pct: 30 },
    })
    const noCostActor = {
      ...t.actor,
      permissions: new Set([...t.actor.permissions].filter((p) => p !== 'inventory.view_cost')),
    }
    const masked = await saveGrDraft(noCostActor, payload)
    expect(masked.warnings).toHaveLength(1)
    expect(masked.warnings[0]?.key).toBe('admin.stock.warn.priceDeviationHidden')
    expect(masked.warnings[0]?.params.pct).toBeUndefined()
    expect(masked.warnings[0]?.params.price).toBeUndefined()

    // 3. Flag disabled -> no price warning
    await setFeatureFlag(t.actor, { key: 'inventory.gr_price_warning', enabled: false })
    const disabledRes = await saveGrDraft(t.actor, payload)
    expect(disabledRes.warnings).toEqual([])

    // Re-enable flag and check bonus-only line & unseen SKU -> no price warning
    await setFeatureFlag(t.actor, { key: 'inventory.gr_price_warning', enabled: true })
    const bonusOnly = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      noInvoiceReason: 'Bonus only',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '0', qtyBonus: '1', unitCost: null, lineValue: 0 }],
    })
    expect(bonusOnly.warnings).toEqual([])

    const unseenOutlet = await saveGrDraft(t.actor, {
      outletId: t.outletB,
      supplierId: supId,
      noInvoiceReason: 'No prior GR or balance',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1', unitCost: 999999 }],
    })
    expect(unseenOutlet.warnings).toEqual([])
  })

  it('flags outlet average comparisons with priceVsAvgEstimate when balance cost is estimated', async () => {
    const t = await setupInventoryTenant('gr-est-warn')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    await setFeatureFlag(t.actor, {
      key: 'inventory.gr_price_warning',
      enabled: true,
      params: { threshold_pct: 30 },
    })

    const now = '2026-11-05T03:00:00.000Z'
    await withTenant(t.tenantId, (tx) =>
      applyMovements(tx, { tenantId: t.tenantId, processedAt: now }, [
        {
          outletId: t.outletA,
          skuId: t.skuA,
          kind: 'ADJUST',
          qty: parseQty('100'),
          movementType: 'ADJUSTMENT',
          sourceType: 'STOCKTAKE_LINE',
          sourceId: runtimeIdGenerator.newId(),
          occurredAt: now,
          businessDate: '2026-11-05',
          order: 1,
        },
      ]),
    )

    const supId = (await saveSupplier(t.actor, { name: 'Sup Est', isPkp: false })).id
    const first = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      noInvoiceReason: 'Fill partial cost',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '50', unitCost: 1000 }],
    })
    await postGr(t.actor, first.id)

    const next = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId: supId,
      noInvoiceReason: 'Check estimate warning',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 2000 }],
    })
    expect(next.warnings.map((w) => w.key)).toContain('admin.stock.warn.priceVsAvgEstimate')
  })
})
