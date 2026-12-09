import type { BusinessType, PermissionCode } from '~/modules/identity/shared'

/** Permission flags the stock document pages need, derived once from the member's session. */
export interface StockPerms {
  readonly canManage: boolean
  readonly canManageSuppliers: boolean
  readonly canCostAdjust: boolean
  readonly canStockAdjust: boolean
  readonly canViewCost: boolean
  readonly businessType: BusinessType
}

interface SessionLike {
  readonly permissions: readonly PermissionCode[]
  readonly businessType?: BusinessType
}

export function stockPermsOf(session: SessionLike | null | undefined): StockPerms {
  const perms = session?.permissions ?? []
  return {
    canManage: perms.includes('inventory.manage'),
    canManageSuppliers: perms.includes('supplier.manage'),
    canCostAdjust: perms.includes('inventory.cost_adjust'),
    canStockAdjust: perms.includes('inventory.stock_adjust'),
    canViewCost: perms.includes('inventory.view_cost'),
    businessType: session?.businessType ?? 'BOTH',
  }
}
