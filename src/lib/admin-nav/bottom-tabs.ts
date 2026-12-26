import type { PermissionCode } from '~/modules/identity/shared'
import { firstAllowedNavPath, type AdminNavId, type AdminPath } from './access'

export const ADMIN_BOTTOM_TAB_IDS = ['dashboard', 'reports', 'catalog', 'stock'] as const

export type AdminBottomTabId = (typeof ADMIN_BOTTOM_TAB_IDS)[number]

interface TabDef {
  readonly id: AdminBottomTabId
  /** The tab opens the first of these nav items the caller may open. */
  readonly navIds: readonly AdminNavId[]
  readonly activePrefix: AdminPath
  readonly exact?: true
}

const TAB_DEFS: readonly TabDef[] = [
  { id: 'dashboard', navIds: ['dashboard'], activePrefix: '/admin', exact: true },
  {
    id: 'reports',
    navIds: ['reportSales', 'reportShifts', 'reportOperations', 'reportPurchases'],
    activePrefix: '/admin/reports',
  },
  { id: 'catalog', navIds: ['catalog'], activePrefix: '/admin/catalog' },
  {
    id: 'stock',
    navIds: ['stockBalance', 'stockPurchasing', 'stockControl', 'stockProduction'],
    activePrefix: '/admin/stock',
  },
]

export interface AdminBottomTab {
  readonly id: AdminBottomTabId
  readonly path: AdminPath
  readonly activePrefix: AdminPath
  readonly exact: boolean
}

/** Bottom navigation tabs (without "More") the caller may use; unusable tabs are left out. */
export function adminBottomTabsFor(
  permissions: readonly PermissionCode[],
): readonly AdminBottomTab[] {
  return TAB_DEFS.flatMap((def) => {
    const path = firstAllowedNavPath(def.navIds, permissions)
    return path
      ? [{ id: def.id, path, activePrefix: def.activePrefix, exact: def.exact === true }]
      : []
  })
}
