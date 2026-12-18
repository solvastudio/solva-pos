import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { getSkuOptionsByIds, searchStockSkus } from '~/modules/inventory/public'
import { closePools } from '~/server/db'
import { addSkuUom, setupInventoryTenant } from './helpers/inventory'
import { masterTx } from './helpers/master'

describe('stock SKU picker (BR-CAT-058)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('needs an inventory permission', async () => {
    const t = await setupInventoryTenant('stk-pick-perm')
    const viewer = { ...t.actor, permissions: new Set(['catalog.view'] as const) }
    await expect(searchStockSkus(viewer, { kind: 'STOCK' })).rejects.toThrow()
    await expect(getSkuOptionsByIds(viewer, { skuIds: [t.skuA] })).rejects.toThrow()
  })

  it('searches STOCK and MENU kinds and returns every unit with the base unit first', async () => {
    const t = await setupInventoryTenant('stk-pick-kind')
    const dusId = await addSkuUom(t.tenantId, t.skuA, 'dus', 12)
    await masterTx(t.tenantId, async (c, v) => {
      await c.query(
        `UPDATE product p SET product_type = 'MENU_FNB', version = $2 FROM sku s WHERE s.id = $1 AND s.product_id = p.id`,
        [t.skuB, v],
      )
    })

    const stock = await searchStockSkus(t.actor, { kind: 'STOCK' })
    expect(stock.items.map((i) => i.skuId)).toEqual([t.skuA])
    const a = stock.items[0]!
    expect(a.uoms[0]).toEqual({ uomId: t.pcsUomId, uomCode: 'pcs', factor: '1', isBase: true })
    expect(a.uoms.find((u) => u.uomId === dusId)).toEqual({ uomId: dusId, uomCode: 'dus', factor: '12', isBase: false })

    const menu = await searchStockSkus(t.actor, { kind: 'MENU' })
    expect(menu.items.map((i) => i.skuId)).toEqual([t.skuB])

    const byText = await searchStockSkus(t.actor, { kind: 'STOCK', search: 'inv-a' })
    expect(byText.items.map((i) => i.skuId)).toEqual([t.skuA])
    expect((await searchStockSkus(t.actor, { kind: 'STOCK', search: 'inv-b' })).items).toEqual([])
  })

  it('rejects an unknown kind', async () => {
    const t = await setupInventoryTenant('stk-pick-bad')
    await expect(searchStockSkus(t.actor, { kind: 'INGREDIENT' })).rejects.toThrow()
  })

  it('returns rows for known ids, ignoring duplicates and ids that do not exist', async () => {
    const t = await setupInventoryTenant('stk-pick-ids')
    const rows = await getSkuOptionsByIds(t.actor, { skuIds: [t.skuA, t.skuB, t.skuA, randomUUID()] })
    expect(rows.map((r) => r.skuId).sort()).toEqual([t.skuA, t.skuB].sort())
    expect(rows.every((r) => r.uoms[0]?.isBase === true)).toBe(true)
    expect(await getSkuOptionsByIds(t.actor, { skuIds: [] })).toEqual([])
  })
})
