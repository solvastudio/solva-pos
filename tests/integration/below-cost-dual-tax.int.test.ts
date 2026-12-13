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

describe('selling below cost under PPN_PB1 inclusive (BR-HPP-021)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('strips per-item PB1 (10%) and PPN (11%) from inclusive prices before comparing against cost', async () => {
    const t = await setupInventoryTenant('below-cost-dual')

    await masterTx(t.tenantId, async (c, v) => {
      await c.query(
        `UPDATE outlet SET tax_profile = 'PPN_PB1', price_tax_mode = 'INCLUSIVE', version = $1 WHERE id = $2`,
        [v, t.outletA],
      )
      await c.query(
        `INSERT INTO tax_rate_history (tenant_id, version, outlet_id, tax_code, rate, effective_from)
         VALUES ($1, $2, $3, 'PPN', 11.0000, '2026-01-01'),
                ($1, $2, $3, 'PB1', 10.0000, '2026-01-01')`,
        [t.tenantId, v, t.outletA],
      )
      const catPb1 = (
        await c.query<{ id: string }>(
          `INSERT INTO category (tenant_id, version, name, tax_code) VALUES ($1, $2, 'Makanan', 'PB1') RETURNING id`,
          [t.tenantId, v],
        )
      ).rows[0]!.id
      const catPpn = (
        await c.query<{ id: string }>(
          `INSERT INTO category (tenant_id, version, name, tax_code) VALUES ($1, $2, 'Kemasan', 'PPN') RETURNING id`,
          [t.tenantId, v],
        )
      ).rows[0]!.id
      await c.query(
        `UPDATE product p SET category_id = $1, version = $2 FROM sku s WHERE s.product_id = p.id AND s.id = $3`,
        [catPb1, v, t.skuA],
      )
      await c.query(
        `UPDATE product p SET category_id = $1, version = $2 FROM sku s WHERE s.product_id = p.id AND s.id = $3`,
        [catPpn, v, t.skuB],
      )
      await c.query(
        `INSERT INTO price_entry (tenant_id, version, sku_id, uom_id, outlet_id, price)
         VALUES ($1, $2, $3, $4, $5, 11000),
                ($1, $2, $6, $4, $5, 11100)`,
        [t.tenantId, v, t.skuA, t.pcsUomId, t.outletA, t.skuB],
      )
    })

    // Both SKUs have unit cost 10,000. 11,000/1.10 = 10,000 (PB1), 11,100/1.11 = 10,000 (PPN) -> neither below cost.
    await receive(t, t.skuA, '10', 100000)
    await receive(t, t.skuB, '10', 100000)
    expect(await listBelowCost(t.actor)).toEqual([])

    // Lower skuA inclusive price to 10,500 -> 10,500 / 1.10 = 9,545 < 10,000 -> appears.
    await masterTx(t.tenantId, async (c, v) => {
      await c.query(
        `UPDATE price_entry SET price = 10500, version = $1 WHERE tenant_id = $2 AND sku_id = $3 AND deleted_at IS NULL`,
        [v, t.tenantId, t.skuA],
      )
    })
    expect(await listBelowCost(t.actor)).toEqual([
      expect.objectContaining({ skuId: t.skuA, netPrice: 9545, cost: 10000 }),
    ])
  })
})
