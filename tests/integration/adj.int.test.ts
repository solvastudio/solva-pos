import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setTenantBusinessType } from '~/modules/identity/public'
import { createProduct, saveRecipe } from '~/modules/catalog/public'
import {
  createStocktake,
  getStockAdjustment,
  getStockCard,
  listSuppliers,
  postGr,
  postStockAdjustment,
  previewMenuWaste,
  previewMenuWasteMany,
  previewStockAdjustment,
  saveAdjDraft,
  saveGrDraft,
} from '~/modules/inventory/public'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { setupFnbTenant } from './helpers/fnb'
import { catalogNames, masterUpdate, setupInventoryTenant } from './helpers/inventory'

async function seedStockViaGr(
  actor: Parameters<typeof saveGrDraft>[0],
  outletId: string,
  skuId: string,
  uomId: string,
  qty: string,
  lineValue: number,
) {
  const supId = (await listSuppliers(actor)).find((s) => s.isSystem)!.id
  const draft = await saveGrDraft(actor, {
    outletId,
    supplierId: supId,
    noInvoiceReason: 'ADJ seed',
    lines: [{ skuId, uomId, qty, lineValue, unitCost: null }],
  })
  await postGr(actor, draft.id)
}

async function balance(tenantId: string, outletId: string, skuId: string) {
  return withTenant(tenantId, async (tx) => {
    const r = await tx.execute<{ qty: string; inventory_value: string }>(sql`
      SELECT qty::text, inventory_value::text FROM stock_balance
      WHERE tenant_id = ${tenantId}::uuid AND outlet_id = ${outletId}::uuid AND sku_id = ${skuId}::uuid`)
    const row = r.rows[0]
    return row ? { qty: Number(row.qty), value: Number(row.inventory_value) } : null
  })
}

describe('stock adjustment (ADJ / BR-STK-042..044 / FR-INV-017)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterEach(() => {
    resetCompositionForTests()
  })

  afterAll(async () => {
    await closePools()
  })

  it('V-63 part 1, DITEMUKAN, preview, and stock card docNo', async () => {
    const t = await setupInventoryTenant('adj-v63-1')
    await seedStockViaGr(t.actor, t.outletA, t.skuA, t.pcsUomId, '60', 66000)

    const draft = await saveAdjDraft(t.actor, {
      outletId: t.outletA,
      reason: 'RUSAK',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '3' }],
    })
    const preview = await previewStockAdjustment(t.actor, draft.id)
    expect(preview.totalValueDelta).toBe(-3300)
    expect(await balance(t.tenantId, t.outletA, t.skuA)).toEqual({ qty: 60, value: 66000 })

    const posted = await postStockAdjustment(t.actor, draft.id)
    expect(posted.docNo).toMatch(/^ADJ-OUT01-\d{4}-0001$/)
    expect(posted.totalValueDelta).toBe(-3300)
    expect(posted.lines[0]?.valueDelta).toBe(-3300)
    expect(await balance(t.tenantId, t.outletA, t.skuA)).toEqual({ qty: 57, value: 62700 })

    // Two OUT lines of one SKU are checked against a running balance: 30 fits 57, the next 30 does not fit 27.
    const twoLines = await saveAdjDraft(t.actor, {
      outletId: t.outletA,
      reason: 'RUSAK',
      lines: [
        { skuId: t.skuA, uomId: t.pcsUomId, qty: '30' },
        { skuId: t.skuA, uomId: t.pcsUomId, qty: '30' },
      ],
    })
    await expect(postStockAdjustment(t.actor, twoLines.id)).rejects.toMatchObject({
      message: expect.stringMatching(/insufficientStock/),
      meta: { params: { available: '27' } },
    })
    expect(await balance(t.tenantId, t.outletA, t.skuA)).toEqual({ qty: 57, value: 62700 })

    // DITEMUKAN on existing balance -> average cost; on zero balance without ref -> 0 value
    await seedStockViaGr(t.actor, t.outletA, t.skuB, t.pcsUomId, '10', 10000)
    const catRow = await withTenant(t.tenantId, (tx) =>
      tx.execute<{ id: string }>(sql`SELECT id FROM category WHERE tenant_id = ${t.tenantId}::uuid LIMIT 1`),
    )
    const zeroProd = await createProduct(t.actor, {
      name: 'Zero Cost Item',
      productType: 'RETAIL',
      categoryId: catRow.rows[0]!.id,
      baseUomId: t.pcsUomId,
      trackStock: true,
      code: 'ZCI1',
    })
    const zeroSkuId = zeroProd.skus[0]!.id
    const foundDraft = await saveAdjDraft(t.actor, {
      outletId: t.outletA,
      reason: 'DITEMUKAN',
      lines: [
        { skuId: t.skuB, uomId: t.pcsUomId, qty: '2' },
        { skuId: zeroSkuId, uomId: t.pcsUomId, qty: '5' },
      ],
    })
    const foundPosted = await postStockAdjustment(t.actor, foundDraft.id)
    expect(foundPosted.lines.map((l) => l.valueDelta)).toEqual([2000, 0])

    // Stock card has STOCK_ADJUSTMENT with ADJ-... docNo
    const postedDetail = await getStockAdjustment(t.actor, draft.id)
    const card = await getStockCard(t.actor, {
      outletId: t.outletA,
      skuId: t.skuA,
      from: postedDetail.businessDate,
      to: postedDetail.businessDate,
    })
    const adjRow = card.rows.find((r) => r.movementType === 'STOCK_ADJUSTMENT')
    expect(adjRow?.docNo).toBe(posted.docNo)
    expect(adjRow?.qtyDelta).toBe('-3')
    expect(adjRow?.valueDelta).toBe(-3300)

    // Labels come from the catalog even after the SKU is deactivated, so old documents stay readable.
    const expectedNames = await Promise.all(postedDetail.lines.map((l) => catalogNames(t.tenantId, l.skuId)))
    expect(postedDetail.lines.length).toBeGreaterThan(0)
    postedDetail.lines.forEach((l, i) => expect(l).toMatchObject(expectedNames[i]!))
    for (const l of postedDetail.lines) {
      await masterUpdate(t.tenantId, 'UPDATE sku SET is_active = false, version = $3 WHERE tenant_id = $1 AND id = $2', [
        t.tenantId,
        l.skuId,
      ])
    }
    const afterDeactivate = await getStockAdjustment(t.actor, draft.id)
    afterDeactivate.lines.forEach((l, i) => expect(l).toMatchObject(expectedNames[i]!))
  })

  it('V-63 part 2: expands menu waste recipe, rolls back whole document on insufficientStock, and rejects changed recipes', async () => {
    const f = await setupFnbTenant('adj-v63-menu')

    // Second tracked ingredient ("sugar")
    const sugarProd = await createProduct(f.catalogActor, {
      name: 'Gula Aren',
      productType: 'RETAIL',
      categoryId: f.categoryId,
      baseUomId: f.grUomId,
      trackStock: true,
      code: 'GULA',
    })
    const sugarSkuId = sugarProd.skus[0]!.id

    await seedStockViaGr(f.actor, f.outletA, f.ingTrackedSkuId, f.grUomId, '200', 20000)
    await seedStockViaGr(f.actor, f.outletA, sugarSkuId, f.grUomId, '500', 50000)

    await saveRecipe(f.catalogActor, {
      menuSkuId: f.menuSkuId,
      items: [
        { ingredientSkuId: f.ingTrackedSkuId, qty: '150' },
        { ingredientSkuId: sugarSkuId, qty: '20' },
      ],
    })

    const previewed = await previewMenuWaste(f.actor, { menuSkuId: f.menuSkuId, portions: '2' })
    expect(previewed.map((m) => ({ skuId: m.skuId, qty: m.qty })).sort((a, b) => a.skuId.localeCompare(b.skuId))).toEqual(
      [
        { skuId: f.ingTrackedSkuId, qty: '300' },
        { skuId: sugarSkuId, qty: '40' },
      ].sort((a, b) => a.skuId.localeCompare(b.skuId)),
    )

    // Two portion groups in one document are expanded together, each keeping its own quantities.
    const menuLine = (skuId: string, portions: string) => ({
      skuId,
      uomId: f.grUomId,
      qty: '1',
      fromMenuSkuId: f.menuSkuId,
      fromMenuPortions: portions,
    })
    const twoGroups = await saveAdjDraft(f.actor, {
      outletId: f.outletA,
      reason: 'RUSAK',
      lines: [
        menuLine(sugarSkuId, '2'),
        menuLine(f.ingTrackedSkuId, '2'),
        menuLine(sugarSkuId, '1'),
        menuLine(f.ingTrackedSkuId, '1'),
      ],
    })
    expect((await getStockAdjustment(f.actor, twoGroups.id)).lines.map((l) => l.qty)).toEqual([
      '40',
      '300',
      '20',
      '150',
    ])

    // Save draft ignoring arbitrary line qty ('1')
    const draft = await saveAdjDraft(f.actor, {
      outletId: f.outletA,
      reason: 'RUSAK',
      lines: [
        { skuId: sugarSkuId, uomId: f.grUomId, qty: '1', fromMenuSkuId: f.menuSkuId, fromMenuPortions: '2' },
        { skuId: f.ingTrackedSkuId, uomId: f.grUomId, qty: '1', fromMenuSkuId: f.menuSkuId, fromMenuPortions: '2' },
      ],
    })
    const detail = await getStockAdjustment(f.actor, draft.id)
    expect(detail.lines.map((l) => ({ skuId: l.skuId, qty: l.qty }))).toEqual([
      { skuId: sugarSkuId, qty: '40' },
      { skuId: f.ingTrackedSkuId, qty: '300' },
    ])

    // Posting fails on 200 < 300; sugar stays 500 and doc remains DRAFT
    await expect(postStockAdjustment(f.actor, draft.id)).rejects.toMatchObject({
      message: expect.stringMatching(/insufficientStock/),
    })
    expect(await balance(f.tenantId, f.outletA, sugarSkuId)).toEqual({ qty: 500, value: 50000 })
    expect((await getStockAdjustment(f.actor, draft.id)).status).toBe('DRAFT')

    // Mismatched ingredient -> menuRecipeChanged
    await expect(
      saveAdjDraft(f.actor, {
        outletId: f.outletA,
        reason: 'RUSAK',
        lines: [
          {
            skuId: f.ingUntrackedSkuId,
            uomId: f.pcsUomId,
            qty: '1',
            fromMenuSkuId: f.menuSkuId,
            fromMenuPortions: '1',
          },
        ],
      }),
    ).rejects.toMatchObject({ message: expect.stringMatching(/menuRecipeChanged/) })

    // Menu without recipe -> menuNoRecipe
    await expect(previewMenuWaste(f.actor, { menuSkuId: f.menu2SkuId, portions: '1' })).rejects.toMatchObject({
      message: expect.stringMatching(/menuNoRecipe/),
    })

    // Asked together, the unusable menu answers null and does not hide the usable one.
    const many = await previewMenuWasteMany(f.actor, {
      menus: [
        { menuSkuId: f.menu2SkuId, portions: '1' },
        { menuSkuId: f.menuSkuId, portions: '1' },
      ],
    })
    expect(many[0]).toBeNull()
    expect(many[1]!.length).toBeGreaterThan(0)
  })

  it('validates LAINNYA mixed directions, mismatches, RETAIL restriction, stocktake block, permissions, view_cost, and DB immutability', async () => {
    const t = await setupInventoryTenant('adj-guards')
    await seedStockViaGr(t.actor, t.outletA, t.skuA, t.pcsUomId, '10', 10000)

    // LAINNYA supports both IN and OUT
    const mixed = await saveAdjDraft(t.actor, {
      outletId: t.outletA,
      reason: 'LAINNYA',
      lines: [
        { skuId: t.skuA, uomId: t.pcsUomId, qty: '2', direction: 'OUT' },
        { skuId: t.skuA, uomId: t.pcsUomId, qty: '1', direction: 'IN' },
      ],
    })
    await postStockAdjustment(t.actor, mixed.id)
    expect(await balance(t.tenantId, t.outletA, t.skuA)).toEqual({ qty: 9, value: 9000 })

    // Missing direction for LAINNYA -> directionInvalid
    await expect(
      saveAdjDraft(t.actor, {
        outletId: t.outletA,
        reason: 'LAINNYA',
        lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1' }],
      }),
    ).rejects.toMatchObject({ message: expect.stringMatching(/directionInvalid/) })

    // Mismatched direction for fixed reason -> directionInvalid
    await expect(
      saveAdjDraft(t.actor, {
        outletId: t.outletA,
        reason: 'RUSAK',
        lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1', direction: 'IN' }],
      }),
    ).rejects.toMatchObject({ message: expect.stringMatching(/directionInvalid/) })

    // DITEMUKAN + menu line -> directionInvalid
    await expect(
      saveAdjDraft(t.actor, {
        outletId: t.outletA,
        reason: 'DITEMUKAN',
        lines: [
          {
            skuId: t.skuA,
            uomId: t.pcsUomId,
            qty: '1',
            fromMenuSkuId: crypto.randomUUID(),
            fromMenuPortions: '1',
          },
        ],
      }),
    ).rejects.toMatchObject({ message: expect.stringMatching(/directionInvalid/) })

    // Permissions: only stock_adjust succeeds (without manage & view_cost); manage alone is rejected
    const stockAdjNoCost = {
      ...t.actor,
      permissions: new Set<'inventory.stock_adjust'>(['inventory.stock_adjust']),
    }
    const manageOnly = {
      ...t.actor,
      permissions: new Set<'inventory.manage'>(['inventory.manage']),
    }
    await expect(
      saveAdjDraft(manageOnly, {
        outletId: t.outletA,
        reason: 'RUSAK',
        lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1' }],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    const adjDraft = await saveAdjDraft(stockAdjNoCost, {
      outletId: t.outletA,
      reason: 'RUSAK',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1' }],
    })

    // Stocktake block
    await createStocktake(t.actor, {
      outletId: t.outletA,
      businessDate: '2026-12-01',
      scope: 'SELECTED',
      skuIds: [t.skuA],
    })
    await expect(postStockAdjustment(stockAdjNoCost, adjDraft.id)).rejects.toMatchObject({
      message: expect.stringMatching(/blockedByStocktake/),
    })

    // Unblocked SKU posts with masked cost fields
    await seedStockViaGr(t.actor, t.outletA, t.skuB, t.pcsUomId, '10', 10000)
    const adjB = await saveAdjDraft(stockAdjNoCost, {
      outletId: t.outletA,
      reason: 'RUSAK',
      lines: [{ skuId: t.skuB, uomId: t.pcsUomId, qty: '2' }],
    })
    const postedMasked = await postStockAdjustment(stockAdjNoCost, adjB.id)
    expect(postedMasked.totalValueDelta).toBeNull()
    expect(postedMasked.lines[0]?.valueDelta).toBeNull()

    // DB immutability after POSTED
    await expect(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`
          UPDATE stock_adjustment_line SET value_delta = 0
          WHERE tenant_id = ${t.tenantId}::uuid AND stock_adjustment_id = ${adjB.id}::uuid`),
      ),
    ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/lines are immutable/) } })

    // RETAIL tenant previewMenuWaste -> FEATURE_DISABLED
    await setTenantBusinessType(
      { platformUserId: crypto.randomUUID(), email: 'op@example.test' },
      t.tenantId,
      'RETAIL',
      { countOpenBills: async () => 0 },
    )
    await expect(
      previewMenuWaste(t.actor, { menuSkuId: crypto.randomUUID(), portions: '1' }),
    ).rejects.toMatchObject({ code: 'FEATURE_DISABLED' })

    // Only menu lines need F&B: the same RETAIL tenant still adjusts ordinary stock.
    const retailAdj = await saveAdjDraft(t.actor, {
      outletId: t.outletA,
      reason: 'RUSAK',
      lines: [{ skuId: t.skuB, uomId: t.pcsUomId, qty: '1' }],
    })
    await postStockAdjustment(t.actor, retailAdj.id)
    expect(await balance(t.tenantId, t.outletA, t.skuB)).toMatchObject({ qty: 7 })
  })
})
