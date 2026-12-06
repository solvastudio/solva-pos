import Dexie from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { tenantDbName } from '../../locks/names'
import { STORES_V2 } from '../schema-v2'
import { STORES_V3 } from '../schema-v3'
import { closeTenantDb, openTenantDb, SolvaDb } from '../solva-db'

const TENANT_ID = '0192a000-0000-7000-8000-00000000b001'

afterEach(async () => {
  closeTenantDb(TENANT_ID)
  await Dexie.delete(tenantDbName(TENANT_ID))
})

describe('pos/db/migrations/fill-type-snapshots (v3 -> v4 upgrade)', () => {
  it('fills cart draft and bill item snapshots from local products and leaves unknown or SHARE rows intact', async () => {
    class PureV3Db extends SolvaDb {
      protected override registerUpgradeHooks(): void {
        this.version(2).stores(STORES_V2)
        this.version(3).stores(STORES_V3)
      }
    }

    const v3 = new PureV3Db(TENANT_ID)
    await v3.open()
    await v3.meta.put({ key: 'dexie_version', value: 3 })
    await v3.meta.put({
      key: 'cursor',
      value: { version: 55, id: '0192a000-0000-7000-8000-000000000055' },
    })

    await v3.product.bulkPut([
      {
        id: 'prod-a',
        category_id: 'cat-1',
        code: 'A',
        name: 'Produk A',
        product_type: 'RETAIL',
        has_variants: false,
        base_uom_id: 'uom-pcs',
        track_stock: true,
        taxable: true,
        is_active: true,
        is_open_price: false,
        sort_order: 1,
        search_tokens: ['produk'],
      },
      {
        id: 'prod-b',
        category_id: 'cat-1',
        code: 'B',
        name: 'Produk B',
        product_type: 'MENU_FNB',
        has_variants: false,
        base_uom_id: 'uom-pcs',
        track_stock: true,
        taxable: true,
        is_active: true,
        is_open_price: false,
        sort_order: 2,
        search_tokens: ['produk'],
      },
    ])
    await v3.sku.bulkPut([
      {
        id: 'sku-a',
        product_id: 'prod-a',
        sku_code: 'A-1',
        variant_label: null,
        is_default: true,
        is_active: true,
        sort_order: 1,
      },
      {
        id: 'sku-b',
        product_id: 'prod-b',
        sku_code: 'B-1',
        variant_label: null,
        is_default: true,
        is_active: true,
        sort_order: 1,
      },
    ])

    await v3.cart_draft.put({
      id: 'draft-1',
      register_id: 'reg-1',
      staff_id: 'staff-1',
      bill_key: 'sell:main',
      status: 'ACTIVE',
      payload: {
        lines: [
          {
            id: 'line-a',
            lineNo: 1,
            lineKind: 'ITEM',
            productId: 'prod-a',
            skuId: 'sku-a',
            qty: '1',
          },
          {
            id: 'line-share',
            lineNo: 2,
            lineKind: 'SHARE',
            productId: null,
            skuId: null,
            qty: '1',
          },
        ],
      },
      updated_at: '2026-11-25T10:00:00.000Z',
    })

    await v3.bill_item.bulkPut([
      {
        id: 'bi-b',
        bill_id: 'bill-1',
        line_no: 1,
        sku_id: 'sku-b',
        uom_id: 'uom-pcs',
        sku_code: 'B-1',
        item_name: 'Produk B',
        uom_code: 'pcs',
        qty: '1',
        conversion_factor: '1',
        unit_price: 20000,
        price_source: 'TENANT_DEFAULT',
        is_open_price: false,
        taxable: true,
        discount_type: null,
        discount_pct: null,
        discount_input: null,
        discount_approved_by: null,
        note: null,
        status: 'ACTIVE',
        created_event_id: 'evt-1',
      },
      {
        id: 'bi-unknown',
        bill_id: 'bill-1',
        line_no: 2,
        sku_id: 'sku-missing',
        uom_id: 'uom-pcs',
        sku_code: 'MISS-1',
        item_name: 'Unknown',
        uom_code: 'pcs',
        qty: '1',
        conversion_factor: '1',
        unit_price: 10000,
        price_source: 'TENANT_DEFAULT',
        is_open_price: false,
        taxable: true,
        discount_type: null,
        discount_pct: null,
        discount_input: null,
        discount_approved_by: null,
        note: null,
        status: 'ACTIVE',
        created_event_id: 'evt-2',
      },
    ])
    v3.close()

    const db = await openTenantDb(TENANT_ID)
    expect(db.verno).toBe(4)
    expect((await db.meta.get('dexie_version'))?.value).toBe(4)
    expect((await db.meta.get('cursor'))?.value).toBeNull()

    const draft = await db.cart_draft.get('draft-1')
    const draftLines = (draft?.payload as { lines: Array<Record<string, unknown>> }).lines
    expect(draftLines[0]).toMatchObject({
      id: 'line-a',
      productType: 'RETAIL',
      trackStock: true,
    })
    expect(draftLines[1]?.productType).toBeUndefined()
    expect(draftLines[1]?.trackStock).toBeUndefined()

    const biB = await db.bill_item.get('bi-b')
    expect(biB?.product_type).toBe('MENU_FNB')
    expect(biB?.track_stock).toBe(true)

    const biUnknown = await db.bill_item.get('bi-unknown')
    expect(biUnknown).toBeDefined()
    expect(biUnknown?.product_type).toBeUndefined()
    expect(biUnknown?.track_stock).toBeUndefined()
  })
})
