import { describe, expect, it } from 'vitest'
import type { PermissionCode } from '~/modules/identity/shared'
import {
  ADMIN_ACCESS,
  ADMIN_ACCESS_IDS,
  ADMIN_BUSINESS_TYPES,
  ADMIN_NAV_DEFS,
  ADMIN_NAV_GROUP_IDS,
  adminNavGroupsFor,
  adminNavHref,
  canAccess,
  firstAllowedNavPath,
  getAdminNavDef,
  hasBackOfficeAccess,
  isAdminNavActive,
  isAdminNavItemActive,
  isAvailableForBusinessType,
} from './access'

const perms = (...codes: PermissionCode[]): PermissionCode[] => codes

function shape(permissions: readonly PermissionCode[]) {
  return adminNavGroupsFor(permissions).map((g) => [g.group, g.items.map((i) => i.def.id)])
}

describe('lib/admin-nav/access', () => {
  it('lets every member open the dashboard and the account page', () => {
    expect(canAccess('dashboard', [])).toBe(true)
    expect(canAccess('account', [])).toBe(true)
  })

  it('treats a rule as "any of the listed permissions"', () => {
    expect(canAccess('catalog', perms('catalog.view'))).toBe(true)
    expect(canAccess('catalog', perms('catalog.manage'))).toBe(true)
    expect(canAccess('catalog', [])).toBe(false)
    expect(canAccess('attention', perms('gap.annotate'))).toBe(true)
    expect(canAccess('attention', perms('user.manage'))).toBe(true)
    expect(canAccess('attention', perms('report.view'))).toBe(false)
  })

  it('splits the stock rules between overview and documents', () => {
    expect(canAccess('stockOverview', perms('report.view'))).toBe(true)
    expect(canAccess('stockOverview', perms('inventory.manage'))).toBe(false)
    expect(canAccess('stockDocuments', perms('inventory.manage'))).toBe(true)
    expect(canAccess('stockDocuments', perms('inventory.cost_adjust'))).toBe(true)
    expect(canAccess('stockDocuments', perms('inventory.stock_adjust'))).toBe(true)
    expect(canAccess('stockDocuments', perms('report.view'))).toBe(false)
  })

  it('gives each stock document type its own rule while stockDocuments stays the union', () => {
    expect(canAccess('stockReceipts', perms('inventory.manage'))).toBe(true)
    expect(canAccess('stockReceipts', perms('inventory.cost_adjust'))).toBe(false)
    expect(canAccess('stockGrAdjustments', perms('inventory.cost_adjust'))).toBe(true)
    expect(canAccess('stockGrAdjustments', perms('inventory.manage'))).toBe(false)
    expect(canAccess('stockPurchaseReturns', perms('inventory.cost_adjust'))).toBe(true)
    expect(canAccess('stockAdjustments', perms('inventory.stock_adjust'))).toBe(true)
    expect(canAccess('stockAdjustments', perms('inventory.manage'))).toBe(false)
    expect(canAccess('stockTransfers', perms('inventory.manage'))).toBe(true)
    expect(canAccess('stockStocktakes', perms('inventory.manage'))).toBe(true)
    expect(canAccess('stockSuppliers', perms('inventory.manage'))).toBe(true)
    expect(canAccess('stockSuppliers', perms('supplier.manage'))).toBe(true)
    expect(canAccess('stockSuppliers', perms('inventory.cost_adjust'))).toBe(false)
    expect(canAccess('stockDocuments', perms('supplier.manage'))).toBe(true)
    expect(canAccess('stockDocuments', perms('inventory.stock_adjust'))).toBe(true)
  })

  it('shows only the dashboard when the caller holds no permission', () => {
    expect(shape([])).toEqual([['home', ['dashboard']]])
  })

  it('shows reports, catalog and stock but no system group for an accountant-like caller', () => {
    expect(shape(perms('report.view', 'catalog.view', 'audit.view'))).toEqual([
      ['home', ['dashboard']],
      ['reports', ['reportSales', 'reportShifts', 'reportOperations']],
      ['catalog', ['catalog']],
      ['stock', ['stockBalance']],
      ['system', ['audit']],
    ])
  })

  it('shows reportPurchases in reports when inventory.view_cost is held', () => {
    expect(shape(perms('report.view', 'inventory.view_cost'))).toEqual([
      ['home', ['dashboard']],
      ['reports', ['reportSales', 'reportShifts', 'reportOperations', 'reportPurchases']],
      ['stock', ['stockBalance']],
      ['operations', ['attention']],
    ])
  })

  it('hides empty groups for a warehouse-like caller', () => {
    expect(
      shape(perms('inventory.manage', 'supplier.manage', 'catalog.view', 'report.view')),
    ).toEqual([
      ['home', ['dashboard']],
      ['reports', ['reportSales', 'reportShifts', 'reportOperations']],
      ['catalog', ['catalog']],
      ['stock', ['stockBalance', 'stockPurchasing', 'stockControl', 'stockProduction']],
    ])
  })

  it('keeps the agreed order for a caller with every permission', () => {
    const all = perms(
      'report.view',
      'catalog.view',
      'catalog.manage',
      'inventory.manage',
      'flag.manage',
      'user.manage',
      'gap.annotate',
      'org.manage',
      'audit.view',
    )
    expect(shape(all)).toEqual([
      ['home', ['dashboard']],
      ['reports', ['reportSales', 'reportShifts', 'reportOperations']],
      ['catalog', ['catalog', 'prices', 'availability']],
      ['stock', ['stockBalance', 'stockPurchasing', 'stockControl', 'stockProduction']],
      ['operations', ['tables', 'attention']],
      ['system', ['features', 'audit', 'settings', 'users']],
    ])
  })

  it('never lists profile items in the sidebar groups', () => {
    const ids = adminNavGroupsFor(perms('report.view')).flatMap((g) => g.items.map((i) => i.def.id))
    expect(ids).not.toContain('account')
  })

  it('links each stock item to the first page the caller may open', () => {
    const href = (id: Parameters<typeof getAdminNavDef>[0], ...codes: PermissionCode[]) =>
      adminNavHref(getAdminNavDef(id), codes)
    const documents = '/admin/stock/documents'

    expect(href('stockBalance', 'report.view')).toBe('/admin/stock')
    expect(href('stockBalance', 'inventory.manage')).toBeNull()
    expect(href('stockPurchasing', 'inventory.manage')).toBe(`${documents}/receipts`)
    expect(href('stockPurchasing', 'inventory.cost_adjust')).toBe(`${documents}/gr-adjustments`)
    expect(href('stockPurchasing', 'supplier.manage')).toBe(`${documents}/suppliers`)
    expect(href('stockPurchasing', 'inventory.stock_adjust')).toBeNull()
    expect(href('stockControl', 'inventory.manage')).toBe(`${documents}/transfers`)
    expect(href('stockControl', 'inventory.stock_adjust')).toBe(`${documents}/stock-adjustments`)
    expect(href('stockProduction', 'inventory.manage')).toBe(`${documents}/production-orders`)
  })

  it('also marks an item active on its extra prefixes', () => {
    const balance = getAdminNavDef('stockBalance')
    expect(isAdminNavItemActive('/admin/stock', balance)).toBe(true)
    expect(isAdminNavItemActive('/admin/stock/card', balance)).toBe(true)
    expect(isAdminNavItemActive('/admin/stock/opening', balance)).toBe(true)
    expect(isAdminNavItemActive('/admin/stock/documents/receipts', balance)).toBe(false)

    const purchasing = getAdminNavDef('stockPurchasing')
    expect(isAdminNavItemActive('/admin/stock/documents/suppliers/abc/edit', purchasing)).toBe(true)
    expect(isAdminNavItemActive('/admin/stock/documents/transfers', purchasing)).toBe(false)
  })

  it('finds the first allowed report for the parent URL redirect', () => {
    const ids = ['reportSales', 'reportShifts', 'reportOperations'] as const
    expect(firstAllowedNavPath(ids, [])).toBeNull()
    expect(firstAllowedNavPath(ids, perms('report.view'))).toBe('/admin/reports/sales')
  })

  it('matches the active item on a segment boundary', () => {
    expect(isAdminNavActive('/acme/admin', '/acme/admin', true)).toBe(true)
    expect(isAdminNavActive('/acme/admin/catalog', '/acme/admin', true)).toBe(false)
    expect(isAdminNavActive('/acme/admin/catalog/new', '/acme/admin/catalog')).toBe(true)
    expect(isAdminNavActive('/acme/admin/catalog', '/acme/admin/catalog')).toBe(true)
    expect(isAdminNavActive('/acme/admin/catalogue', '/acme/admin/catalog')).toBe(false)
    expect(isAdminNavActive('/acme/admin/catalog/', '/acme/admin/catalog')).toBe(true)
  })

  it('keeps the definition tables consistent', () => {
    expect(new Set(ADMIN_NAV_DEFS.map((d) => d.id)).size).toBe(ADMIN_NAV_DEFS.length)
    expect(Object.keys(ADMIN_ACCESS).sort()).toEqual([...ADMIN_ACCESS_IDS].sort())
    const knownGroups = new Set<string>([...ADMIN_NAV_GROUP_IDS, 'profile'])
    expect(ADMIN_NAV_DEFS.every((d) => knownGroups.has(d.group))).toBe(true)
    const used = new Set(ADMIN_NAV_DEFS.flatMap((d) => d.targets.map((t) => t.access)))
    const guardOnly = ADMIN_ACCESS_IDS.filter((id) => !used.has(id)).sort()
    expect(guardOnly).toEqual([
      'catalogImport',
      'catalogLabels',
      'catalogNew',
      'catalogUnknownBarcodes',
      'stockCard',
      'stockDocuments',
      'stockOpening',
    ])
  })

  it('reports no back-office access when only the dashboard is visible', () => {
    expect(hasBackOfficeAccess([])).toBe(false)
    expect(hasBackOfficeAccess(perms('sale.create'))).toBe(false)
  })

  it('reports back-office access as soon as one more page is visible', () => {
    expect(hasBackOfficeAccess(perms('report.view'))).toBe(true)
    expect(hasBackOfficeAccess(perms('inventory.manage'))).toBe(true)
  })

  it('offers Tables only to FNB and BOTH tenants and every other page to all types', () => {
    expect(isAvailableForBusinessType('tables', 'FNB')).toBe(true)
    expect(isAvailableForBusinessType('tables', 'BOTH')).toBe(true)
    expect(isAvailableForBusinessType('tables', 'RETAIL')).toBe(false)
    for (const id of ADMIN_ACCESS_IDS) {
      if (id === 'tables') continue
      expect(isAvailableForBusinessType(id, 'RETAIL')).toBe(true)
    }
  })

  it('only restricts ids that really exist', () => {
    for (const id of Object.keys(ADMIN_BUSINESS_TYPES)) {
      expect((ADMIN_ACCESS_IDS as readonly string[]).includes(id)).toBe(true)
    }
  })

  it('hides the Tables item for a RETAIL tenant and keeps it otherwise', () => {
    const caller = perms('catalog.manage')
    const ids = (type: 'FNB' | 'RETAIL' | 'BOTH') =>
      adminNavGroupsFor(caller, type).flatMap((g) => g.items.map((i) => i.def.id))

    expect(ids('BOTH')).toContain('tables')
    expect(ids('FNB')).toContain('tables')
    expect(ids('RETAIL')).not.toContain('tables')
    expect(ids('RETAIL')).toContain('prices')
  })

  it('still reports back-office access for a RETAIL tenant when other pages remain', () => {
    expect(hasBackOfficeAccess(perms('catalog.manage'), 'RETAIL')).toBe(true)
  })
})
