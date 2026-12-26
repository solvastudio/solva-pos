import type { BusinessType, PermissionCode } from '~/modules/identity/shared'

/** Path below the tenant slug, always starting with a slash (for example `/admin/stock`). */
export type AdminPath = `/${string}`

/**
 * Every guarded back-office route (and every nav target) has exactly one access id.
 * Add a new id here first, then give it a rule in `ADMIN_ACCESS`.
 */
export const ADMIN_ACCESS_IDS = [
  'dashboard',
  'account',
  'reportSales',
  'reportShifts',
  'reportOperations',
  'reportPurchases',
  'catalog',
  'catalogNew',
  'catalogImport',
  'catalogUnknownBarcodes',
  'catalogLabels',
  'prices',
  'availability',
  'tables',
  'stockOverview',
  'stockDocuments',
  'stockReceipts',
  'stockGrAdjustments',
  'stockPurchaseReturns',
  'stockAdjustments',
  'stockTransfers',
  'stockStocktakes',
  'stockProductionOrders',
  'stockProductionBoms',
  'stockSuppliers',
  'stockOpening',
  'stockCard',
  'features',
  'attention',
  'audit',
  'settings',
  'users',
] as const

export type AdminAccessId = (typeof ADMIN_ACCESS_IDS)[number]

/**
 * A caller may open the route when it holds at least one listed permission.
 * An empty list means any signed-in member may open it.
 */
export const ADMIN_ACCESS: Readonly<Record<AdminAccessId, readonly PermissionCode[]>> = {
  dashboard: [],
  account: [],
  reportSales: ['report.view'],
  reportShifts: ['report.view'],
  reportOperations: ['report.view'],
  reportPurchases: ['inventory.view_cost'],
  catalog: ['catalog.view', 'catalog.manage'],
  catalogNew: ['catalog.manage'],
  catalogImport: ['catalog.manage'],
  catalogUnknownBarcodes: ['catalog.manage'],
  catalogLabels: ['catalog.manage'],
  prices: ['catalog.manage'],
  availability: ['catalog.manage'],
  tables: ['catalog.manage'],
  stockOverview: ['report.view'],
  // The union of the rules of every stock document type below.
  stockDocuments: ['inventory.manage', 'inventory.cost_adjust', 'inventory.stock_adjust', 'supplier.manage'],
  stockReceipts: ['inventory.manage'],
  stockGrAdjustments: ['inventory.cost_adjust'],
  stockPurchaseReturns: ['inventory.cost_adjust'],
  stockAdjustments: ['inventory.stock_adjust'],
  stockTransfers: ['inventory.manage'],
  stockStocktakes: ['inventory.manage'],
  stockProductionOrders: ['inventory.manage'],
  stockProductionBoms: ['inventory.manage'],
  stockSuppliers: ['inventory.manage', 'supplier.manage'],
  stockOpening: ['inventory.cost_adjust'],
  stockCard: ['report.view'],
  features: ['flag.manage'],
  attention: ['user.manage', 'gap.annotate', 'inventory.cost_adjust', 'inventory.view_cost'],
  audit: ['audit.view'],
  settings: ['org.manage'],
  users: ['user.manage'],
}

export function canAccess(id: AdminAccessId, permissions: readonly PermissionCode[]): boolean {
  const required = ADMIN_ACCESS[id]
  return required.length === 0 || required.some((code) => permissions.includes(code))
}

/**
 * Pages that exist only for some business types (BR-TEN-013). An id that is not listed here is
 * available for every type. Permissions are checked separately by `canAccess`.
 */
export const ADMIN_BUSINESS_TYPES: Readonly<
  Partial<Record<AdminAccessId, readonly BusinessType[]>>
> = {
  tables: ['FNB', 'BOTH'],
}

/** False when the tenant's business type does not use the page (for example Tables in a RETAIL tenant). */
export function isAvailableForBusinessType(id: AdminAccessId, businessType: BusinessType): boolean {
  const allowed = ADMIN_BUSINESS_TYPES[id]
  return !allowed || allowed.includes(businessType)
}

export const ADMIN_NAV_GROUP_IDS = [
  'home',
  'reports',
  'catalog',
  'stock',
  'operations',
  'system',
] as const

export type AdminNavGroupId = (typeof ADMIN_NAV_GROUP_IDS)[number]

/** One destination of a nav item; the item shows (and links) to the first target the caller may open. */
export interface AdminNavTarget {
  readonly path: AdminPath
  readonly access: AdminAccessId
}

interface AdminNavDefShape {
  readonly id: string
  /** `profile` items are not listed in the sidebar groups (they live in the profile menu). */
  readonly group: AdminNavGroupId | 'profile'
  readonly targets: readonly [AdminNavTarget, ...AdminNavTarget[]]
  /** Path prefix (below the tenant slug) that marks this item as the active one. */
  readonly activePrefix: AdminPath
  /** When true the item is active only on exactly `activePrefix`. */
  readonly exact?: true
  /** Further path prefixes that mark this item as active (its pages that are not below `activePrefix`). */
  readonly alsoActive?: readonly AdminPath[]
}

/** The nav ids come from this table (the single list); order inside a group follows the array. */
const NAV_DEF_TABLE = [
  {
    id: 'dashboard',
    group: 'home',
    targets: [{ path: '/admin', access: 'dashboard' }],
    activePrefix: '/admin',
    exact: true,
  },
  {
    id: 'reportSales',
    group: 'reports',
    targets: [{ path: '/admin/reports/sales', access: 'reportSales' }],
    activePrefix: '/admin/reports/sales',
  },
  {
    id: 'reportShifts',
    group: 'reports',
    targets: [{ path: '/admin/reports/shifts', access: 'reportShifts' }],
    activePrefix: '/admin/reports/shifts',
  },
  {
    id: 'reportOperations',
    group: 'reports',
    targets: [{ path: '/admin/reports/operations', access: 'reportOperations' }],
    activePrefix: '/admin/reports/operations',
  },
  {
    id: 'reportPurchases',
    group: 'reports',
    targets: [{ path: '/admin/reports/purchases', access: 'reportPurchases' }],
    activePrefix: '/admin/reports/purchases',
  },
  {
    id: 'catalog',
    group: 'catalog',
    targets: [{ path: '/admin/catalog', access: 'catalog' }],
    activePrefix: '/admin/catalog',
  },
  {
    id: 'prices',
    group: 'catalog',
    targets: [{ path: '/admin/prices', access: 'prices' }],
    activePrefix: '/admin/prices',
  },
  {
    id: 'availability',
    group: 'catalog',
    targets: [{ path: '/admin/availability', access: 'availability' }],
    activePrefix: '/admin/availability',
  },
  {
    id: 'stockBalance',
    group: 'stock',
    targets: [{ path: '/admin/stock', access: 'stockOverview' }],
    activePrefix: '/admin/stock',
    exact: true,
    alsoActive: ['/admin/stock/card', '/admin/stock/opening'],
  },
  {
    id: 'stockPurchasing',
    group: 'stock',
    targets: [
      { path: '/admin/stock/documents/receipts', access: 'stockReceipts' },
      { path: '/admin/stock/documents/gr-adjustments', access: 'stockGrAdjustments' },
      { path: '/admin/stock/documents/purchase-returns', access: 'stockPurchaseReturns' },
      { path: '/admin/stock/documents/suppliers', access: 'stockSuppliers' },
    ],
    activePrefix: '/admin/stock/documents/receipts',
    alsoActive: [
      '/admin/stock/documents/gr-adjustments',
      '/admin/stock/documents/purchase-returns',
      '/admin/stock/documents/suppliers',
    ],
  },
  {
    id: 'stockControl',
    group: 'stock',
    targets: [
      { path: '/admin/stock/documents/stock-adjustments', access: 'stockAdjustments' },
      { path: '/admin/stock/documents/transfers', access: 'stockTransfers' },
      { path: '/admin/stock/documents/stocktakes', access: 'stockStocktakes' },
    ],
    activePrefix: '/admin/stock/documents/stock-adjustments',
    alsoActive: [
      '/admin/stock/documents/transfers',
      '/admin/stock/documents/stocktakes',
    ],
  },
  {
    id: 'stockProduction',
    group: 'stock',
    targets: [
      { path: '/admin/stock/documents/production-orders', access: 'stockProductionOrders' },
      { path: '/admin/stock/documents/production-boms', access: 'stockProductionBoms' },
    ],
    activePrefix: '/admin/stock/documents/production-orders',
    alsoActive: [
      '/admin/stock/documents/production-boms',
    ],
  },
  {
    id: 'tables',
    group: 'operations',
    targets: [{ path: '/admin/tables', access: 'tables' }],
    activePrefix: '/admin/tables',
  },
  {
    id: 'attention',
    group: 'operations',
    targets: [{ path: '/admin/attention', access: 'attention' }],
    activePrefix: '/admin/attention',
  },
  {
    id: 'features',
    group: 'system',
    targets: [{ path: '/admin/features', access: 'features' }],
    activePrefix: '/admin/features',
  },
  {
    id: 'audit',
    group: 'system',
    targets: [{ path: '/admin/audit', access: 'audit' }],
    activePrefix: '/admin/audit',
  },
  {
    id: 'settings',
    group: 'system',
    targets: [{ path: '/admin/settings', access: 'settings' }],
    activePrefix: '/admin/settings',
  },
  {
    id: 'users',
    group: 'system',
    targets: [{ path: '/admin/users', access: 'users' }],
    activePrefix: '/admin/users',
  },
  {
    id: 'account',
    group: 'profile',
    targets: [{ path: '/admin/account', access: 'account' }],
    activePrefix: '/admin/account',
  },
] as const satisfies readonly AdminNavDefShape[]

export type AdminNavId = (typeof NAV_DEF_TABLE)[number]['id']

export interface AdminNavDef extends AdminNavDefShape {
  readonly id: AdminNavId
}

export const ADMIN_NAV_DEFS: readonly AdminNavDef[] = NAV_DEF_TABLE

export function getAdminNavDef(id: AdminNavId): AdminNavDef {
  const def = ADMIN_NAV_DEFS.find((d) => d.id === id)
  if (!def) {
    throw new Error(`Unknown admin nav id: ${id}`)
  }
  return def
}

/** Path of the first target the caller may open, or `null` when the item must stay hidden. */
export function adminNavHref(
  def: AdminNavDef,
  permissions: readonly PermissionCode[],
  businessType: BusinessType = 'BOTH',
): AdminPath | null {
  const target = def.targets.find(
    (t) => canAccess(t.access, permissions) && isAvailableForBusinessType(t.access, businessType),
  )
  return target ? target.path : null
}

export interface AdminNavEntry {
  readonly def: AdminNavDef
  readonly path: AdminPath
}

export interface AdminNavGroupEntry {
  readonly group: AdminNavGroupId
  readonly items: readonly AdminNavEntry[]
}

/**
 * Visible sidebar groups for the given permissions, in display order.
 * Groups without a visible item are omitted; `profile` items are never included.
 */
export function adminNavGroupsFor(
  permissions: readonly PermissionCode[],
  businessType: BusinessType = 'BOTH',
): readonly AdminNavGroupEntry[] {
  const groups: AdminNavGroupEntry[] = []
  for (const group of ADMIN_NAV_GROUP_IDS) {
    const items: AdminNavEntry[] = []
    for (const def of ADMIN_NAV_DEFS) {
      if (def.group !== group) continue
      const path = adminNavHref(def, permissions, businessType)
      if (path) items.push({ def, path })
    }
    if (items.length > 0) groups.push({ group, items })
  }
  return groups
}

/** Path of the first listed nav item the caller may open, or `null` when none is allowed. */
export function firstAllowedNavPath(
  ids: readonly AdminNavId[],
  permissions: readonly PermissionCode[],
  businessType: BusinessType = 'BOTH',
): AdminPath | null {
  for (const id of ids) {
    const path = adminNavHref(getAdminNavDef(id), permissions, businessType)
    if (path) return path
  }
  return null
}

/**
 * Segment-boundary match: `/acme/admin/catalog/new` is active for base `/acme/admin/catalog`,
 * but `/acme/admin/catalogue` is not. A trailing slash on `pathname` is ignored.
 */
export function isAdminNavActive(pathname: string, base: string, exact = false): boolean {
  const clean = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
  if (exact) return clean === base
  return clean === base || clean.startsWith(`${base}/`)
}

/**
 * True when `pathname` belongs to the nav item: under its `activePrefix` (exactly that, when `exact`)
 * or under one of `alsoActive`. `toHref` turns a path below the slug into the form of `pathname`.
 */
export function isAdminNavItemActive(
  pathname: string,
  item: Pick<AdminNavDefShape, 'activePrefix' | 'alsoActive'> & { readonly exact?: boolean },
  toHref: (path: AdminPath) => string = (path) => path,
): boolean {
  return (
    isAdminNavActive(pathname, toHref(item.activePrefix), item.exact === true) ||
    (item.alsoActive ?? []).some((path) => isAdminNavActive(pathname, toHref(path)))
  )
}

/** True when the caller may open at least one page besides the dashboard. */
export function hasBackOfficeAccess(
  permissions: readonly PermissionCode[],
  businessType: BusinessType = 'BOTH',
): boolean {
  return adminNavGroupsFor(permissions, businessType).some((g) => g.group !== 'home')
}
