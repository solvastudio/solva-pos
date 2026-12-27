import type { LegacyAuditAction } from './actions'
import { entityGroup, type AuditGroup } from './entity-catalog'

export { AUDIT_GROUPS, type AuditGroup } from './entity-catalog'

/** Compile-time exhaustive: adding a legacy action without a group is a type error. */
const LEGACY_ACTION_GROUP: Readonly<Record<LegacyAuditAction, AuditGroup>> = {
  'sale.void': 'SALES',
  'discount.override': 'SALES',
  'price.changed': 'CATALOG',
  'availability.changed': 'CATALOG',
  'return.created': 'SALES',
  'role.changed': 'IDENTITY',
  'role.created': 'IDENTITY',
  'role.deleted': 'IDENTITY',
  'permission.changed': 'IDENTITY',
  'pin.reset': 'IDENTITY',
  'pin.deleted': 'IDENTITY',
  'pin.locked': 'SECURITY',
  'member.invited': 'IDENTITY',
  'member.invite_canceled': 'IDENTITY',
  'member.invite_reissued': 'IDENTITY',
  'member.accepted': 'IDENTITY',
  'member.removed': 'IDENTITY',
  'member.reset_issued': 'IDENTITY',
  'member.password_reset': 'IDENTITY',
  'device.enrolled': 'SETTINGS',
  'device.revoked': 'SETTINGS',
  'register.created': 'SETTINGS',
  'register.recovered': 'SETTINGS',
  'gr.posted': 'INVENTORY',
  'gr.reversed': 'INVENTORY',
  'gr.header_corrected': 'INVENTORY',
  'gr_adjustment.posted': 'INVENTORY',
  'purchase_return.posted': 'INVENTORY',
  'stock_adjustment.posted': 'INVENTORY',
  'opening_balance.posted': 'INVENTORY',
  'cost_fill.posted': 'INVENTORY',
  'cost_fill.corrected': 'INVENTORY',
  'transfer.sent': 'INVENTORY',
  'transfer.received': 'INVENTORY',
  'stocktake.posted': 'INVENTORY',
  'gr.canceled': 'INVENTORY',
  'gr_adjustment.canceled': 'INVENTORY',
  'purchase_return.canceled': 'INVENTORY',
  'stock_adjustment.canceled': 'INVENTORY',
  'production_bom.changed': 'INVENTORY',
  'production_order.posted': 'INVENTORY',
  'production_order.canceled': 'INVENTORY',
  'transfer.canceled': 'INVENTORY',
  'stocktake.canceled': 'INVENTORY',
  'shift.force_closed': 'SALES',
  'shift.closed_by_non_owner': 'SALES',
  'shift.opening_corrected': 'SALES',
  'shift.force_close_conflict': 'SALES',
  'shift.variance': 'SALES',
  'cash.movement': 'SALES',
  'gap.explained': 'SALES',
  'tax_rate.changed': 'SETTINGS',
  'outlet.changed': 'SETTINGS',
  'invoice_prefix.changed': 'SETTINGS',
  'feature_flag.changed': 'SETTINGS',
  'release_policy.changed': 'SETTINGS',
  'pending.exported': 'SALES',
  'drawer.opened': 'SALES',
  'attention.resolved': 'SALES',
  'user.changed': 'IDENTITY',
  'screen.unlock_override': 'SECURITY',
  'tenant.created': 'PLATFORM',
  'tenant.status_changed': 'PLATFORM',
  'tenant.renamed': 'PLATFORM',
  'tenant.business_type_changed': 'PLATFORM',
  'fnb_table.changed': 'SETTINGS',
  'modifier.changed': 'CATALOG',
  'recipe.changed': 'CATALOG',
  'catalog.changed': 'CATALOG',
  'catalog.exported': 'CATALOG',
}

const AUTH_GROUP: AuditGroup = 'SECURITY'

/** Group of any action string; `null` when the action is unknown. */
export function actionGroup(action: string): AuditGroup | null {
  if (Object.hasOwn(LEGACY_ACTION_GROUP, action)) return LEGACY_ACTION_GROUP[action as LegacyAuditAction]
  if (action.startsWith('auth.')) return AUTH_GROUP
  const dot = action.lastIndexOf('.')
  if (dot <= 0) return null
  return entityGroup(action.slice(0, dot))
}
