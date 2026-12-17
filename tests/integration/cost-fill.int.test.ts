import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { parseQty } from '~/lib/kernel'
import { runtimeIdGenerator } from '~/lib/runtime-id'
import {
  applyMovements,
  correctCostFill,
  fillCost,
  importCostFillCsv,
  listCostFills,
  listUnknownCosts,
} from '~/modules/inventory/public'
import { closePools, withTenant } from '~/server/db'
import { addSkuUom, setupInventoryTenant, type InventoryTenant } from './helpers/inventory'

const NOW = '2026-11-10T03:00:00.000Z'

/** Stock without a cost: a count of `inQty`, then a sale of `soldQty`. */
async function stock(t: InventoryTenant, outletId: string, skuId: string, inQty: string, soldQty?: string) {
  const base = { outletId, skuId, occurredAt: NOW, businessDate: '2026-11-10' }
  await withTenant(t.tenantId, async (tx) => {
    const ctx = { tenantId: t.tenantId, processedAt: NOW }
    await applyMovements(tx, ctx, [
      { ...base, kind: 'ADJUST', qty: parseQty(inQty), movementType: 'ADJUSTMENT', sourceType: 'STOCKTAKE_LINE', sourceId: runtimeIdGenerator.newId(), order: 1 },
    ])
    if (soldQty) {
      await applyMovements(tx, ctx, [
        { ...base, kind: 'OUT', qty: parseQty(soldQty), movementType: 'SALE', sourceType: 'SALE_LINE', sourceId: runtimeIdGenerator.newId(), order: 1 },
      ])
    }
  })
}

async function totals(t: InventoryTenant, outletId: string) {
  return withTenant(t.tenantId, async (tx) => {
    const r = await tx.execute<{ value: string; cogs: string }>(sql`
      SELECT
        (SELECT inventory_value::text FROM stock_balance
          WHERE tenant_id = ${t.tenantId} AND outlet_id = ${outletId} AND sku_id = ${t.skuA}) AS value,
        (SELECT COALESCE(sum(amount), 0)::text FROM cogs_adjustment
          WHERE tenant_id = ${t.tenantId} AND outlet_id = ${outletId} AND sku_id = ${t.skuA}) AS cogs`)
    return { value: Number(r.rows[0]!.value), cogs: Number(r.rows[0]!.cogs) }
  })
}

describe('filling in cost prices (BR-HPP-019)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('one price fills every outlet without a cost', async () => {
    const t = await setupInventoryTenant('fill-all')
    await stock(t, t.outletA, t.skuA, '100', '20')
    await stock(t, t.outletB, t.skuA, '10')
    expect(await listUnknownCosts(t.actor)).toHaveLength(2)

    const res = await fillCost(t.actor, { skuId: t.skuA, uomId: t.pcsUomId, unitPrice: 8500, isFree: false, outletIds: null })
    expect(res).toEqual({ filled: 2 })
    expect(await totals(t, t.outletA)).toEqual({ value: 680000, cogs: 170000 })
    expect(await totals(t, t.outletB)).toEqual({ value: 85000, cogs: 0 })
    expect(await listUnknownCosts(t.actor)).toHaveLength(0)
  })

  it('can be limited to one outlet', async () => {
    const t = await setupInventoryTenant('fill-one')
    await stock(t, t.outletA, t.skuA, '10')
    await stock(t, t.outletB, t.skuA, '10')
    await fillCost(t.actor, { skuId: t.skuA, uomId: t.pcsUomId, unitPrice: 100, isFree: false, outletIds: [t.outletA] })
    expect((await listUnknownCosts(t.actor)).map((r) => r.outletId)).toEqual([t.outletB])
  })

  it('rejects price 0 without the free flag', async () => {
    const t = await setupInventoryTenant('fill-zero')
    await stock(t, t.outletA, t.skuA, '10')
    await expect(
      fillCost(t.actor, { skuId: t.skuA, uomId: t.pcsUomId, unitPrice: 0, isFree: false, outletIds: null }),
    ).rejects.toThrow(/costPriceRequired/)
  })

  it('corrects a mistyped price', async () => {
    const t = await setupInventoryTenant('fill-fix')
    await stock(t, t.outletA, t.skuA, '100', '20')
    await fillCost(t.actor, { skuId: t.skuA, uomId: t.pcsUomId, unitPrice: 85000, isFree: false, outletIds: null })
    const fill = (await listCostFills(t.actor))[0]!
    expect(fill.unitCost).toBe(85000)

    await correctCostFill(t.actor, { fillId: fill.fillId, uomId: t.pcsUomId, unitPrice: 8500, isFree: false, reason: 'salah ketik' })
    expect(await totals(t, t.outletA)).toEqual({ value: 680000, cogs: 170000 })
    expect((await listCostFills(t.actor))[0]!.unitCost).toBe(8500)
  })

  it('applies a correction only once when it is saved twice at the same time', async () => {
    const t = await setupInventoryTenant('fill-race')
    await stock(t, t.outletA, t.skuA, '100')
    await fillCost(t.actor, { skuId: t.skuA, uomId: t.pcsUomId, unitPrice: 85000, isFree: false, outletIds: null })
    const fill = (await listCostFills(t.actor))[0]!
    const fix = () =>
      correctCostFill(t.actor, { fillId: fill.fillId, uomId: t.pcsUomId, unitPrice: 8500, isFree: false, reason: 'typo' })

    const results = await Promise.all([fix(), fix()])

    expect(results.filter((r) => r.changed)).toHaveLength(1)
    expect(await totals(t, t.outletA)).toEqual({ value: 850000, cogs: 0 })
  })

  it('reports an unknown value in the free column instead of skipping the row', async () => {
    const t = await setupInventoryTenant('fill-csv-free')
    await stock(t, t.outletA, t.skuA, '10')
    const res = await importCostFillCsv(t.actor, { csv: 'sku,satuan,harga_modal,gratis\nINV-A,pcs,,iya\n' })
    expect(res).toEqual({ filled: 0, errors: [{ row: 2, key: 'admin.stock.csv.freeInvalid' }] })
  })

  it('imports prices from CSV and reports bad rows', async () => {
    const t = await setupInventoryTenant('fill-csv')
    await addSkuUom(t.tenantId, t.skuA, 'dus', 24)
    await stock(t, t.outletA, t.skuA, '48')
    const res = await importCostFillCsv(t.actor, {
      csv: 'sku,satuan,harga_modal\nINV-A,dus,96000\nXXX,pcs,1\nINV-B,pcs,\n',
    })
    expect(res.filled).toBe(1)
    expect(res.errors).toEqual([{ row: 3, key: 'admin.stock.csv.skuUnknown' }])
    expect(await totals(t, t.outletA)).toEqual({ value: 192000, cogs: 0 })
  })

  it('fills every outlet in one import and reports a repeated item', async () => {
    const t = await setupInventoryTenant('fill-csv-repeat')
    await stock(t, t.outletA, t.skuA, '10')
    await stock(t, t.outletB, t.skuA, '10')
    await stock(t, t.outletA, t.skuB, '5')
    const res = await importCostFillCsv(t.actor, {
      csv: 'sku,satuan,harga_modal\nINV-A,pcs,100\nINV-A,pcs,200\nINV-B,pcs,300\n',
    })
    expect(res).toEqual({ filled: 3, errors: [{ row: 3, key: 'admin.stock.err.costNothingToFill' }] })
    expect(await listUnknownCosts(t.actor)).toHaveLength(0)
    expect((await listCostFills(t.actor)).map((f) => f.unitCost).sort()).toEqual([100, 100, 300])
  })
})
