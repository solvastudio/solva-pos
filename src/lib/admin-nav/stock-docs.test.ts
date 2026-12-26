import { describe, expect, it } from 'vitest'
import type { PermissionCode } from '~/modules/identity/shared'
import { ADMIN_ACCESS, ADMIN_ACCESS_IDS, getAdminNavDef } from './access'
import {
  STOCK_DOC_TYPES,
  STOCK_SECTION_NAV_IDS,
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
      'suppliers',
      'stock-adjustments',
      'transfers',
      'stocktakes',
      'production-orders',
      'production-boms',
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

  it('shows only the supplier list to a member who only manages suppliers', () => {
    expect(visibleStockDocTypes(perms('supplier.manage')).map((t) => t.id)).toEqual(['suppliers'])
  })

  it('lets the layout rule pass everyone who may open at least one type', () => {
    for (const type of STOCK_DOC_TYPES) {
      for (const code of ADMIN_ACCESS[type.access]) expect(ADMIN_ACCESS.stockDocuments).toContain(code)
    }
  })

  it('marks only the supplier and recipe lists as having no date filter', () => {
    expect(STOCK_DOC_TYPES.filter((t) => !t.dated).map((t) => t.id)).toEqual(['suppliers', 'production-boms'])
  })

  it('picks the first visible type, or null', () => {
    expect(firstStockDocType(perms('inventory.cost_adjust'))?.id).toBe('gr-adjustments')
    expect(firstStockDocType(perms('inventory.manage'))?.id).toBe('receipts')
    expect(firstStockDocType(perms('report.view'))).toBeNull()
  })
})

describe('stock document sections', () => {
  it('gives each sidebar item exactly the pages of its section, in tab order', () => {
    for (const [section, navId] of Object.entries(STOCK_SECTION_NAV_IDS)) {
      const def = getAdminNavDef(navId)
      const types = STOCK_DOC_TYPES.filter((type) => type.section === section)
      expect(def.targets).toEqual(types.map((type) => ({ path: stockDocListPath(type.id), access: type.access })))
      expect([def.activePrefix, ...(def.alsoActive ?? [])]).toEqual(def.targets.map((target) => target.path))
    }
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
