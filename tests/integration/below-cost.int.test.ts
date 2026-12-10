import { afterAll, describe, expect, it } from 'vitest'
import { parseQty, toMoney } from '~/lib/kernel'
import { runtimeIdGenerator } from '~/lib/runtime-id'
import { applyMovements, listBelowCost } from '~/modules/inventory/public'
import { closePools, withTenant } from '~/server/db'
import { setupInventoryTenant, type InventoryTenant } from './helpers/inventory'
import { masterTx } from './helpers/master'

const NOW = '2026-11-10T03:00:00.000Z'

async function receive(t: InventoryTenant, skuId: string, qty: string, value: number) {
  await withTenant(t.tenantId, (tx) =>
    applyMovements(tx, { tenantId: t.tenantId, processedAt: NOW }, [
      {
        outletId: t.outletA,
        skuId,
        kind: 'IN',
        qty: parseQty(qty),
        valueIn: toMoney(value),
        movementType: 'GR_IN',
        sourceType: 'GR_LINE',
        sourceId: runtimeIdGenerator.newId(),
        occurredAt: NOW,
        businessDate: '2026-11-10',
        order: 1,
      },
    ]),
  )
}

const setPrice = (t: InventoryTenant, skuId: string, price: number) =>
  masterTx(t.tenantId, async (c, v) => {
    await c.query(`INSERT INTO price_entry (tenant_id, version, sku_id, uom_id, price) VALUES ($1, $2, $3, $4, $5)`, [
      t.tenantId,
      v,
      skuId,
      t.pcsUomId,
      price,
    ])
  })

describe('selling below cost (BR-HPP-021)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('lists only items priced under their average cost', async () => {
    const t = await setupInventoryTenant('below-cost')
    await receive(t, t.skuA, '10', 40000)
    await receive(t, t.skuB, '10', 40000)
    await setPrice(t, t.skuA, 3000)
    await setPrice(t, t.skuB, 5000)
    expect(await listBelowCost(t.actor)).toEqual([
      expect.objectContaining({ skuId: t.skuA, netPrice: 3000, cost: 4000 }),
    ])
  })
})
