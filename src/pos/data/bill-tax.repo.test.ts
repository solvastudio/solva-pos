import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { SolvaDb } from '../db/solva-db'
import { loadBillTaxLookup } from './bill-tax.repo'

const dbs: SolvaDb[] = []

function openTestDb(): SolvaDb {
  const db = new SolvaDb('0192a000-0000-7000-8000-000000000001')
  dbs.push(db)
  return db
}

afterEach(async () => {
  await Promise.all(dbs.splice(0).map((db) => db.delete()))
})

describe('pos/data/bill-tax.repo', () => {
  it('loads product-to-tax lookup from Dexie category and product tables', async () => {
    const db = openTestDb()
    await db.category.add({
      id: 'cat-1',
      tenant_id: 't1',
      name: 'Makanan',
      parent_id: null,
      sort_order: 1,
      tax_code: 'PB1',
      version: 1,
      updated_at: '2026-11-20T00:00:00.000Z',
      deleted_at: null,
    })
    await db.product.add({
      id: 'prod-1',
      tenant_id: 't1',
      category_id: 'cat-1',
      code: 'NASI',
      name: 'Nasi Goreng',
      description: null,
      base_uom_id: 'uom-1',
      taxable: true,
      tax_code: null,
      is_open_price: false,
      allow_fraction: false,
      product_type: 'MENU_FNB',
      track_stock: false,
      has_variants: false,
      sort_order: 1,
      search_tokens: ['nasi', 'goreng'],
      is_active: true,
      version: 1,
      updated_at: '2026-11-20T00:00:00.000Z',
      deleted_at: null,
    })

    const lookup = await loadBillTaxLookup(db)
    expect(lookup('prod-1')).toBe('PB1')
    expect(lookup('unknown-id')).toBe('UNRESOLVED')
  })
})
