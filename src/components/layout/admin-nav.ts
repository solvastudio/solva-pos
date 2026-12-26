import type { ComponentType } from 'react'
import {
  Banknote,
  Boxes,
  CircleAlert,
  ClipboardCheck,
  Clock,
  Factory,
  Hourglass,
  Layers,
  LayoutDashboard,
  Package,
  Settings,
  ShieldAlert,
  ShoppingCart,
  Store,
  Tag,
  Truck,
  User,
  Users,
  Utensils,
} from '~/components/ui/icons'
import {
  adminNavGroupsFor,
  type AdminNavGroupId,
  type AdminNavId,
  type AdminPath,
} from '~/lib/admin-nav/access'
import type { BusinessType, PermissionCode } from '~/modules/identity/shared'

type NavIcon = ComponentType<{ className?: string }>

/** One icon per nav item; keep them unique so items stay distinguishable at a glance. */
const NAV_ICONS: Readonly<Record<AdminNavId, NavIcon>> = {
  dashboard: LayoutDashboard,
  reportSales: Banknote,
  reportShifts: Hourglass,
  reportOperations: CircleAlert,
  reportPurchases: ShoppingCart,
  catalog: Package,
  prices: Tag,
  availability: Store,
  stockBalance: Boxes,
  stockPurchasing: Truck,
  stockControl: ClipboardCheck,
  stockProduction: Factory,
  tables: Utensils,
  attention: ShieldAlert,
  features: Layers,
  audit: Clock,
  settings: Settings,
  users: Users,
  account: User,
}

export type AdminNavLabelKey = `admin.nav.${AdminNavId}`
export type AdminNavRailLabelKey = `admin.navRail.${AdminNavId}`
export type AdminNavGroupLabelKey = `admin.nav.group.${Exclude<AdminNavGroupId, 'home'>}`

export interface AdminNavItemView {
  id: AdminNavId
  /** Destination path below the tenant slug. */
  path: AdminPath
  labelKey: AdminNavLabelKey
  /** Concise label for the compact rail so words never wrap or break mid-word. */
  railLabelKey: AdminNavRailLabelKey
  icon: NavIcon
  activePrefix: AdminPath
  exact: boolean
  alsoActive: readonly AdminPath[]
}

export interface AdminNavGroupView {
  id: AdminNavGroupId
  /** `null` for the home group, which has no heading. */
  labelKey: AdminNavGroupLabelKey | null
  items: readonly AdminNavItemView[]
}

/** Sidebar groups the caller may see, ready to render. */
export function adminNavGroupViews(
  permissions: readonly PermissionCode[],
  businessType: BusinessType = 'BOTH',
): readonly AdminNavGroupView[] {
  return adminNavGroupsFor(permissions, businessType).map(({ group, items }) => ({
    id: group,
    labelKey: group === 'home' ? null : (`admin.nav.group.${group}` as const),
    items: items.map(({ def, path }) => ({
      id: def.id,
      path,
      labelKey: `admin.nav.${def.id}` as const,
      railLabelKey: `admin.navRail.${def.id}` as const,
      icon: NAV_ICONS[def.id],
      activePrefix: def.activePrefix,
      exact: def.exact === true,
      alsoActive: def.alsoActive ?? [],
    })),
  }))
}
