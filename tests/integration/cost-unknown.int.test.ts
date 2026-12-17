import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { normalizeQty, parseQty, toMoney, type Qty } from '~/lib/kernel'
import { runtimeIdGenerator } from '~/lib/runtime-id'
import {
  applyMovements,
  applyPriceFills,
  applyVoidStock,
  getStockCard,
  reportR02,
  type MovementIntent,
} from '~/modules/inventory/public'
import { closePools, withTenant } from '~/server/db'
import { setupInventoryTenant, type InventoryTenant } from './helpers/inventory'

const NOW = '2026-11-10T03:00:00.000Z'
const DATE = '2026-11-10'

type Extra = Pick<MovementIntent, 'movementType' | 'sourceType'> & Partial<MovementIntent>

async function move(t: InventoryTenant, kind: MovementIntent['kind'], qty: string, extra: Extra) {
  return withTenant(t.tenantId, (tx) =>
    applyMovements(tx, { tenantId: t.tenantId, processedAt: NOW }, [
      {
        outletId: t.outletA,
        skuId: t.skuA,
        kind,
        qty: parseQty(qty),
        sourceId: runtimeIdGenerator.newId(),
        occurredAt: NOW,
        businessDate: DATE,
        order: 1,
        ...extra,
      },
    ]),
  )
}

const sell = (t: InventoryTenant, qty: string) => move(t, 'OUT', qty, { movementType: 'SALE', sourceType: 'SALE_LINE' })
const count = (t: InventoryTenant, qty: string) =>
  move(t, 'ADJUST', qty, { movementType: 'ADJUSTMENT', sourceType: 'STOCKTAKE_LINE' })
const receive = (t: InventoryTenant, qty: string, value: number, extra: Partial<MovementIntent> = {}) =>
  move(t, 'IN', qty, { movementType: 'GR_IN', sourceType: 'GR_LINE', valueIn: toMoney(value), ...extra })

async function state(t: InventoryTenant) {
  return withTenant(t.tenantId, async (tx) => {
    const b = await tx.execute<{
      qty: string
      inventory_value: string
      cost_unknown: boolean
      uncosted_out_qty: string
      cost_estimated: boolean
    }>(sql`
      SELECT qty::text, inventory_value::text, cost_unknown, uncosted_out_qty::text, cost_estimated
      FROM stock_balance
      WHERE tenant_id = ${t.tenantId} AND outlet_id = ${t.outletA} AND sku_id = ${t.skuA}`)
    const c = await tx.execute<{ total: string }>(sql`
      SELECT COALESCE(sum(amount), 0)::text AS total FROM cogs_adjustment
      WHERE tenant_id = ${t.tenantId} AND outlet_id = ${t.outletA} AND sku_id = ${t.skuA}`)
    const row = b.rows[0]!
    return {
      qty: normalizeQty(row.qty as Qty),
      value: Number(row.inventory_value),
      unknown: row.cost_unknown,
      used: normalizeQty(row.uncosted_out_qty as Qty),
      estimated: row.cost_estimated,
      cogs: Number(c.rows[0]!.total),
    }
  })
}

describe('unknown cost in the ledger (BR-HPP-014..016)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('the stock card shows no value for movements made without a cost', async () => {
    const t = await setupInventoryTenant('cost-card')
    await sell(t, '10')
    await receive(t, '12', 24000)

    const card = await getStockCard(t.actor, { outletId: t.outletA, skuId: t.skuA, from: DATE, to: DATE })
    const sale = card.rows.find((r) => r.movementType === 'SALE')
    const goodsIn = card.rows.find((r) => r.movementType === 'GR_IN')

    expect(sale).toMatchObject({ valueDelta: null, valueAfter: null })
    expect(goodsIn).toMatchObject({ valueDelta: 24000, valueAfter: 4000 })
  })

  it('V-73: sell before any stock, then receive', async () => {
    const t = await setupInventoryTenant('cost-v73')
    const sold = await sell(t, '10')
    expect(sold.applied[0]!.costBasis).toBe('UNKNOWN')
    expect(await state(t)).toEqual({ qty: '-10', value: 0, unknown: true, used: '0', estimated: false, cogs: 0 })
    await receive(t, '12', 24000)
    expect(await state(t)).toEqual({ qty: '2', value: 4000, unknown: false, used: '0', estimated: false, cogs: 20000 })
  })

  it('V-74: old stock takes the purchase price, used units go to COGS', async () => {
    const t = await setupInventoryTenant('cost-v74')
    await count(t, '100')
    await sell(t, '20')
    expect(await state(t)).toEqual({ qty: '80', value: 0, unknown: true, used: '20', estimated: false, cogs: 0 })
    await receive(t, '50', 425000)
    expect(await state(t)).toEqual({ qty: '130', value: 1105000, unknown: false, used: '0', estimated: true, cogs: 170000 })
  })

  it('bonus goods do not set a price (BR-HPP-014)', async () => {
    const t = await setupInventoryTenant('cost-bonus')
    await count(t, '10')
    await receive(t, '5', 0)
    expect(await state(t)).toMatchObject({ qty: '15', value: 0, unknown: true })
  })

  it('goods declared free make the cost known at 0', async () => {
    const t = await setupInventoryTenant('cost-free')
    await count(t, '10')
    await receive(t, '2', 0, { declaredFree: true })
    expect(await state(t)).toMatchObject({ qty: '12', value: 0, unknown: false, cogs: 0 })
  })

  it('a void while the cost is unknown shrinks the units waiting for a price', async () => {
    const t = await setupInventoryTenant('cost-void')
    await count(t, '10')
    await sell(t, '4')
    await move(t, 'IN', '4', { movementType: 'SALE_VOID', sourceType: 'SALE_LINE', valueIn: toMoney(0) })
    expect(await state(t)).toMatchObject({ qty: '10', used: '0', unknown: true })
  })

  it('V-14: priced goods always correct a negative balance', async () => {
    const t = await setupInventoryTenant('cost-v14')
    await receive(t, '3', 24000)
    await sell(t, '5')
    await receive(t, '20', 180000)
    expect(await state(t)).toMatchObject({ qty: '18', value: 162000, cogs: 2000 })
  })

  it('manual price fill applies once (BR-HPP-019)', async () => {
    const t = await setupInventoryTenant('cost-fill')
    await count(t, '10')
    await sell(t, '4')
    const fill = {
      outletId: t.outletA,
      skuId: t.skuA,
      priceValue: toMoney(1000),
      priceQty: parseQty('1'),
      occurredAt: NOW,
      businessDate: DATE,
    }
    const run = () => withTenant(t.tenantId, (tx) => applyPriceFills(tx, { tenantId: t.tenantId, processedAt: NOW }, [fill]))
    expect(await run()).toMatchObject([{ cogs: 4000, stockValue: 6000 }])
    expect(await state(t)).toMatchObject({ qty: '6', value: 6000, unknown: false, estimated: false, cogs: 4000 })
    expect(await run()).toEqual([])
  })

  it('V-76: voiding a sale made without a cost brings it back at the current cost', async () => {
    const t = await setupInventoryTenant('cost-v76')
    const lineId = runtimeIdGenerator.newId()
    await move(t, 'OUT', '2', { movementType: 'SALE', sourceType: 'SALE_LINE', sourceId: lineId })
    await receive(t, '10', 10000)
    expect(await state(t)).toMatchObject({ qty: '8', value: 8000, cogs: 2000 })

    await withTenant(t.tenantId, (tx) =>
      applyVoidStock(tx, {
        tenantId: t.tenantId,
        outletId: t.outletA,
        occurredAt: NOW,
        businessDate: DATE,
        processedAt: NOW,
        commandId: null,
        actorId: null,
        lines: [
          {
            lineId,
            lineNo: 1,
            skuId: t.skuA,
            qtyBase: parseQty('2'),
            costSnapshot: toMoney(0),
            returnedQtyBase: parseQty('0'),
            returnedCost: toMoney(0),
          },
        ],
      }),
    )
    expect(await state(t)).toMatchObject({ qty: '10', value: 10000, cogs: 0 })
  })

  it('R-02 marks unknown and estimated costs', async () => {
    const t = await setupInventoryTenant('cost-r02')
    const row = async () =>
      (await reportR02(t.actor, { outletId: t.outletA })).rows.find((r) => r.skuId === t.skuA)

    await count(t, '10')
    expect(await row()).toMatchObject({ costUnknown: true, costEstimated: false, avgCost: null })

    await receive(t, '10', 20000)
    expect(await row()).toMatchObject({ costUnknown: false, costEstimated: true, avgCost: '2000.00' })
  })
})
