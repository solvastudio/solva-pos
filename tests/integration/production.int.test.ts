import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  cancelStockDocDraft,
  deleteProductionBom,
  getProductionBom,
  getProductionOrder,
  getStockAdjustment,
  listAdjustableProductionOrders,
  listProductionBoms,
  listProductionOrderPage,
  listSuppliers,
  postGr,
  postProductionOrder,
  postStockAdjustment,
  previewProductionOrder,
  saveAdjDraft,
  saveGrDraft,
  saveProductionBom,
  saveProductionDraft,
} from '~/modules/inventory/public'
import { applyMovements, lockStockBalances } from '~/modules/inventory/server/ledger.service'
import { parseQty } from '~/lib/kernel'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { newTestId } from './helpers/fnb'
import { enableOutletInventory, setupInventoryTenant } from './helpers/inventory'
import { masterTx } from './helpers/master'

/** V-90: flour Rp12/g, sugar Rp15/g, butter Rp90/g, and 2 pcs of dough worth Rp5.000 already on hand. */
async function setupBakery(prefix: string) {
  const t = await setupInventoryTenant(prefix)
  await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
  const extra = await masterTx(t.tenantId, async (c, v) => {
    const { category_id } = (
      await c.query<{ category_id: string }>(
        `SELECT category_id FROM product WHERE tenant_id = $1 LIMIT 1`,
        [t.tenantId],
      )
    ).rows[0]!
    const make = async (code: string) => {
      const productId = (
        await c.query<{ id: string }>(
          `INSERT INTO product (tenant_id, version, category_id, code, name, base_uom_id) VALUES ($1, $2, $3, $4, $4, $5) RETURNING id`,
          [t.tenantId, v, category_id, code, t.pcsUomId],
        )
      ).rows[0]!.id
      const skuId = (
        await c.query<{ id: string }>(
          `INSERT INTO sku (tenant_id, version, product_id, sku_code, is_default) VALUES ($1, $2, $3, $4, true) RETURNING id`,
          [t.tenantId, v, productId, code],
        )
      ).rows[0]!.id
      await c.query(
        `INSERT INTO sku_uom (tenant_id, version, sku_id, uom_id, conversion_factor, is_base) VALUES ($1, $2, $3, $4, 1, true)`,
        [t.tenantId, v, skuId, t.pcsUomId],
      )
      return skuId
    }
    return { butter: await make('MENTEGA'), dough: await make('ADONAN') }
  })
  const skus = { flour: t.skuA, sugar: t.skuB, ...extra }
  const supplierId = (await listSuppliers(t.actor)).find((s) => s.isSystem)!.id
  const stock = async (skuId: string, qty: string, lineValue: number) => {
    const draft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId,
      noInvoiceReason: 'seed',
      lines: [{ skuId, uomId: t.pcsUomId, qty, lineValue, unitCost: null }],
    })
    await postGr(t.actor, draft.id)
  }
  await stock(skus.flour, '5000', 60000)
  await stock(skus.sugar, '1000', 15000)
  await stock(skus.butter, '500', 45000)
  return { ...t, ...skus, stock }
}

type Bakery = Awaited<ReturnType<typeof setupBakery>>

const recipeLines = (b: Bakery) => [
  { skuId: b.flour, qty: '1000' },
  { skuId: b.sugar, qty: '200' },
  { skuId: b.butter, qty: '100' },
]

const draftOf = (b: Bakery, extra: Record<string, unknown> = {}) =>
  saveProductionDraft(b.actor, {
    outletId: b.outletA,
    outputSkuId: b.dough,
    outputQty: '8',
    lines: recipeLines(b),
    ...extra,
  })

const balance = (b: Bakery, skuId: string) =>
  withTenant(b.tenantId, async (tx) => {
    const r = await tx.execute<{ qty: string; value: string; cost_unknown: boolean }>(sql`
      SELECT qty::text, inventory_value::text AS value, cost_unknown FROM stock_balance
      WHERE tenant_id = ${b.tenantId}::uuid AND outlet_id = ${b.outletA}::uuid AND sku_id = ${skuId}::uuid`)
    const row = r.rows[0]!
    return { qty: Number(row.qty), value: Number(row.value), costUnknown: row.cost_unknown }
  })

describe('production (BR-STK-053..057)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    await closePools()
  })

  it('posts V-90 once and keeps the stored values', async () => {
    const b = await setupBakery('prd-v90')
    await b.stock(b.dough, '2', 5000)
    const draft = await draftOf(b)

    const preview = await previewProductionOrder(b.actor, draft.id)
    expect(preview).toMatchObject({ totalInputValue: 24000, unitCost: 3000, applied: false })
    expect((await balance(b, b.flour)).qty).toBe(5000)

    const posted = await postProductionOrder(b.actor, draft.id)
    expect(posted).toMatchObject({ totalInputValue: 24000, unitCost: 3000, applied: true })
    expect(posted.docNo).toMatch(/^PRD-OUT01-\d{4}-0001$/)
    expect(await balance(b, b.flour)).toMatchObject({ qty: 4000, value: 48000 })
    expect(await balance(b, b.sugar)).toMatchObject({ qty: 800, value: 12000 })
    expect(await balance(b, b.butter)).toMatchObject({ qty: 400, value: 36000 })
    expect(await balance(b, b.dough)).toMatchObject({ qty: 10, value: 29000 })

    await expect(postProductionOrder(b.actor, draft.id)).resolves.toMatchObject({ applied: false })
    expect((await balance(b, b.dough)).qty).toBe(10)
    await expect(draftOf(b, { id: draft.id })).rejects.toThrow(/docAlreadyPosted/)
    await expect(cancelStockDocDraft(b.actor, 'PRODUCTION', draft.id, 'salah')).rejects.toThrow()

    const noCost = {
      ...b.actor,
      permissions: new Set([...b.actor.permissions].filter((p) => p !== 'inventory.view_cost')),
    }
    const hidden = await getProductionOrder(noCost, draft.id)
    expect(hidden.totalInputValue).toBeNull()
    expect(hidden.lines.every((l) => l.valueDelta === null)).toBe(true)
  })

  it('posts an output that was sold before it ever had a cost, and backfills that cost', async () => {
    const b = await setupBakery('prd-backfill')
    const nowIso = new Date().toISOString()
    await withTenant(b.tenantId, async (tx) => {
      await lockStockBalances(tx, b.tenantId, [{ outletId: b.outletA, skuId: b.dough }])
      await applyMovements(tx, { tenantId: b.tenantId, actorId: b.actorUserId, processedAt: nowIso }, [
        {
          outletId: b.outletA,
          skuId: b.dough,
          kind: 'OUT',
          qty: parseQty('2'),
          movementType: 'SALE',
          sourceType: 'SALE_LINE',
          sourceId: newTestId(),
          occurredAt: nowIso,
          businessDate: nowIso.slice(0, 10),
          order: 1,
        },
      ])
    })
    expect(await balance(b, b.dough)).toMatchObject({ qty: -2, costUnknown: true })

    const draft = await draftOf(b)
    await expect(postProductionOrder(b.actor, draft.id)).resolves.toMatchObject({ totalInputValue: 24000 })
    expect(await balance(b, b.dough)).toMatchObject({ qty: 6, costUnknown: false })
  })

  it('rolls back a shortage, and cancels drafts with a reason', async () => {
    const b = await setupBakery('prd-draft')
    const short = await draftOf(b, { lines: [{ skuId: b.sugar, qty: '5000' }] })
    await expect(postProductionOrder(b.actor, short.id)).rejects.toThrow(/insufficientStock/)
    expect((await getProductionOrder(b.actor, short.id)).status).toBe('DRAFT')
    expect((await balance(b, b.sugar)).qty).toBe(1000)

    await expect(draftOf(b, { lines: [{ skuId: b.dough, qty: '1' }] })).rejects.toThrow(
      /productionOutputInLines/,
    )
    await expect(
      draftOf(b, { lines: [{ skuId: b.flour, qty: '1' }, { skuId: b.flour, qty: '2' }] }),
    ).rejects.toThrow(/productionDuplicateLine/)
    await expect(draftOf(b, { bomId: newTestId() })).rejects.toThrow(/bomNotFound/)
    await expect(
      saveProductionDraft(
        { ...b.actor, outletIds: [b.outletB] },
        { outletId: b.outletA, outputSkuId: b.dough, outputQty: '1', lines: recipeLines(b) },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    await expect(cancelStockDocDraft(b.actor, 'PRODUCTION', short.id, '  ')).rejects.toThrow()
    await cancelStockDocDraft(b.actor, 'PRODUCTION', short.id, 'salah input')
    expect(await getProductionOrder(b.actor, short.id)).toMatchObject({
      status: 'CANCELED',
      cancelReason: 'salah input',
    })
    await expect(postProductionOrder(b.actor, short.id)).rejects.toThrow(/productionNotDraft/)

    const page = await listProductionOrderPage(b.actor, { outletId: b.outletA, q: 'ADONAN', page: 1 })
    expect(page.total).toBe(1)
  })

  it('stores one recipe per output, and a draft keeps its recipe quantities', async () => {
    const b = await setupBakery('prd-bom')
    const items = [{ ingredientSkuId: b.flour, qty: '1' }]
    const bom = await saveProductionBom(b.actor, { outputSkuId: b.dough, stdYieldQty: '3', items })
    await expect(
      saveProductionBom(b.actor, { outputSkuId: b.dough, stdYieldQty: '1', items }),
    ).rejects.toThrow(/bomExists/)
    await expect(
      saveProductionBom(b.actor, { id: bom.id, outputSkuId: b.sugar, stdYieldQty: '1', items }),
    ).rejects.toThrow(/bomOutputLocked/)
    await expect(
      saveProductionBom(b.actor, {
        outputSkuId: b.sugar,
        stdYieldQty: '1',
        items: [{ ingredientSkuId: b.sugar, qty: '1' }],
      }),
    ).rejects.toThrow(/bomIngredientIsOutput/)
    expect(await listProductionBoms(b.actor)).toHaveLength(1)
    expect((await getProductionBom(b.actor, bom.id)).items).toHaveLength(1)

    const draft = await saveProductionDraft(b.actor, {
      outletId: b.outletA,
      bomId: bom.id,
      outputSkuId: b.dough,
      outputQty: '1',
      stdYieldQty: '3',
      lines: [{ skuId: b.flour, qty: '0.3333', stdQty: '0.3333' }],
    })
    expect((await getProductionOrder(b.actor, draft.id)).lines[0]).toMatchObject({
      stdQty: '0.3333',
      recipeQty: '1',
    })

    await deleteProductionBom(b.actor, bom.id)
    expect(await listProductionBoms(b.actor)).toHaveLength(0)
  })

  it('corrects a posted production only for its own SKUs (BR-STK-057)', async () => {
    const b = await setupBakery('prd-adj')
    const draft = await draftOf(b)
    const adj = (extra: Record<string, unknown>, skuId = b.flour, direction: 'IN' | 'OUT' = 'OUT') =>
      saveAdjDraft(b.actor, {
        outletId: b.outletA,
        reason: 'KOREKSI_PRODUKSI',
        productionOrderId: draft.id,
        lines: [{ skuId, uomId: b.pcsUomId, qty: '50', direction }],
        ...extra,
      })

    await expect(adj({})).rejects.toThrow(/adjProductionInvalid/)
    await postProductionOrder(b.actor, draft.id)
    await expect(adj({ productionOrderId: null })).rejects.toThrow(/adjProductionRequired/)
    await expect(adj({ reason: 'RUSAK' })).rejects.toThrow(/adjProductionUnexpected/)

    const salt = await masterTx(b.tenantId, async (c) => {
      const r = await c.query<{ id: string }>(
        `SELECT id FROM sku WHERE tenant_id = $1 AND sku_code = 'MENTEGA'`,
        [b.tenantId],
      )
      return r.rows[0]!.id
    })
    await expect(
      saveAdjDraft(b.actor, {
        outletId: b.outletA,
        reason: 'KOREKSI_PRODUKSI',
        productionOrderId: draft.id,
        lines: [{ skuId: salt, uomId: b.pcsUomId, qty: '1' }],
      }),
    ).rejects.toThrow(/directionInvalid/)

    const correction = await adj({})
    await postStockAdjustment(b.actor, correction.id)
    expect((await balance(b, b.flour)).qty).toBe(3950)
    expect((await getStockAdjustment(b.actor, correction.id)).productionOrderId).toBe(draft.id)

    const adjustable = await listAdjustableProductionOrders(b.actor, b.outletA)
    expect(adjustable.map((o) => o.id)).toEqual([draft.id])
    expect(await listAdjustableProductionOrders(b.actor, b.outletB)).toEqual([])
  })
})
