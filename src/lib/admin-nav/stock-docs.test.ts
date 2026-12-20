import { describe, expect, it } from 'vitest'
import type { PermissionCode } from '~/modules/identity/shared'
import { ADMIN_ACCESS_IDS } from './access'
import {
  STOCK_DOC_TYPES,
  firstStockDocType,
  parseStockDocPath,
  stockDocDetailPath,
  stockDocEditPath,
  stockDocListPath,
  stockDocNewPath,
  visibleStockDocTypes,
} from './stock-docs'

const perms = (...codes: string[]) => codes as PermissionCode[]

describe('stock document types', () => {
  it('uses only known access ids and unique route ids', () => {
    for (const type of STOCK_DOC_TYPES) expect(ADMIN_ACCESS_IDS).toContain(type.access)
    expect(new Set(STOCK_DOC_TYPES.map((t) => t.id)).size).toBe(STOCK_DOC_TYPES.length)
  })

  it('builds list paths below the documents page', () => {
    expect(stockDocListPath('gr-adjustments')).toBe('/admin/stock/documents/gr-adjustments')
  })

  it('builds new, detail and edit paths', () => {
    expect(stockDocNewPath('receipts')).toBe('/admin/stock/documents/receipts/new')
    expect(stockDocDetailPath('receipts', 'abc')).toBe('/admin/stock/documents/receipts/abc')
    expect(stockDocEditPath('transfers', 'abc')).toBe('/admin/stock/documents/transfers/abc/edit')
  })

  it('shows every type to a member with every inventory permission', () => {
    const all = visibleStockDocTypes(
      perms('inventory.manage', 'inventory.cost_adjust', 'inventory.stock_adjust'),
    )
    expect(all.map((t) => t.id)).toEqual([
      'receipts',
      'gr-adjustments',
      'purchase-returns',
      'stock-adjustments',
      'transfers',
      'stocktakes',
      'production-orders',
      'production-boms',
      'suppliers',
    ])
  })

  it('limits the types by permission', () => {
    expect(visibleStockDocTypes(perms('inventory.stock_adjust')).map((t) => t.id)).toEqual([
      'stock-adjustments',
    ])
    expect(visibleStockDocTypes(perms('inventory.cost_adjust')).map((t) => t.id)).toEqual([
      'gr-adjustments',
      'purchase-returns',
    ])
  })

  it('picks the first visible type, or null', () => {
    expect(firstStockDocType(perms('inventory.cost_adjust'))?.id).toBe('gr-adjustments')
    expect(firstStockDocType(perms('inventory.manage'))?.id).toBe('receipts')
    expect(firstStockDocType(perms('report.view'))).toBeNull()
  })
})

describe('parseStockDocPath', () => {
  it('reads list, new, detail and edit pages', () => {
    expect(parseStockDocPath('/acme/admin/stock/documents/receipts', 'acme')).toEqual({
      type: 'receipts',
      page: 'list',
      id: null,
    })
    expect(parseStockDocPath('/acme/admin/stock/documents/receipts/', 'acme')?.page).toBe('list')
    expect(parseStockDocPath('/acme/admin/stock/documents/transfers/new', 'acme')).toEqual({
      type: 'transfers',
      page: 'new',
      id: null,
    })
    expect(parseStockDocPath('/acme/admin/stock/documents/gr-adjustments/abc', 'acme')).toEqual({
      type: 'gr-adjustments',
      page: 'detail',
      id: 'abc',
    })
    expect(parseStockDocPath('/acme/admin/stock/documents/receipts/abc/edit', 'acme')).toEqual({
      type: 'receipts',
      page: 'edit',
      id: 'abc',
    })
  })

  it('returns null for other paths', () => {
    expect(parseStockDocPath('/acme/admin/stock/documents', 'acme')).toBeNull()
    expect(parseStockDocPath('/acme/admin/stock/documents/unknown', 'acme')).toBeNull()
    expect(parseStockDocPath('/acme/admin/stock/documents/receipts/a/b/c', 'acme')).toBeNull()
    expect(parseStockDocPath('/other/admin/stock/documents/receipts', 'acme')).toBeNull()
  })
})
