import Dexie from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { closeTenantDb, openTenantDb } from '../db/solva-db'
import { tenantDbName } from '../locks/names'
import { listProductModifierGroupsWithOptions } from './table.repo'

const TENANT = '0192a000-0000-7000-8000-00000000b377'

afterEach(async () => {
  closeTenantDb(TENANT)
  await Dexie.delete(tenantDbName(TENANT))
})

describe('pos/data/table.repo', () => {
  it('returns linked modifier groups for MENU_FNB, returns [] for RETAIL dormant links and unknown products', async () => {
    const db = await openTenantDb(TENANT)
    await db.product.bulkPut([
      {
        id: 'p-menu',
        category_id: 'c1',
        code: 'KOPI',
        name: 'Kopi Susu',
        product_type: 'MENU_FNB',
        has_variants: false,
        base_uom_id: 'u1',
        track_stock: false,
        taxable: true,
        is_active: true,
        is_open_price: false,
        sort_order: 0,
        search_tokens: ['kopi'],
      },
      {
        id: 'p-retail',
        category_id: 'c1',
        code: 'MINERAL',
        name: 'Air Mineral',
        product_type: 'RETAIL',
        has_variants: false,
        base_uom_id: 'u1',
        track_stock: true,
        taxable: true,
        is_active: true,
        is_open_price: false,
        sort_order: 1,
        search_tokens: ['air'],
      },
    ])
    await db.modifier_group.put({
      id: 'mg1',
      name: 'Sugar Level',
      selection_type: 'SINGLE',
      min_select: 0,
      max_select: 1,
      is_active: true,
    })
    await db.modifier.put({
      id: 'm1',
      modifier_group_id: 'mg1',
      name: 'Less Sugar',
      price_delta: 0,
      sort_order: 0,
      is_active: true,
    })
    await db.modifier_group_product.bulkPut([
      { id: 'lnk-menu', modifier_group_id: 'mg1', product_id: 'p-menu', sort_order: 0 },
      { id: 'lnk-retail', modifier_group_id: 'mg1', product_id: 'p-retail', sort_order: 0 },
    ])

    const menuGroups = await listProductModifierGroupsWithOptions(db, 'p-menu')
    expect(menuGroups).toHaveLength(1)
    expect(menuGroups[0]?.group.name).toBe('Sugar Level')
    expect(menuGroups[0]?.options.map((o) => o.name)).toEqual(['Less Sugar'])

    expect(await listProductModifierGroupsWithOptions(db, 'p-retail')).toEqual([])
    expect(await listProductModifierGroupsWithOptions(db, 'p-unknown')).toEqual([])

    // An option blocked at this outlet is hidden, unless the bill item already carries it (BR-FNB-019).
    await db.modifier_outlet_block.put({ id: 'blk1', outlet_id: 'out-1', modifier_id: 'm1' })
    expect(await listProductModifierGroupsWithOptions(db, 'p-menu')).toEqual([])
    const kept = await listProductModifierGroupsWithOptions(db, 'p-menu', { keepModifierIds: new Set(['m1']) })
    expect(kept[0]?.options.map((o) => o.id)).toEqual(['m1'])

    await db.modifier_outlet_block.put({
      id: 'blk1',
      outlet_id: 'out-1',
      modifier_id: 'm1',
      deleted_at: '2026-12-01T00:00:00.000Z',
    })
    expect(await listProductModifierGroupsWithOptions(db, 'p-menu')).toHaveLength(1)
  })
})
