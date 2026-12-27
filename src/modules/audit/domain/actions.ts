import { AUDIT_ENTITIES, type AuditEntityType } from './entity-catalog'

export const LEGACY_AUDIT_ACTIONS = [
  'sale.void',
  'discount.override',
  'price.changed',
  'availability.changed',
  'return.created',
  'role.changed',
  'role.created',
  'role.deleted',
  'permission.changed',
  'pin.reset',
  'pin.deleted',
  'pin.locked',
  'member.invited',
  'member.invite_canceled',
  'member.invite_reissued',
  'member.accepted',
  'member.removed',
  'member.reset_issued',
  'member.password_reset',
  'device.enrolled',
  'device.revoked',
  'register.created',
  'register.recovered',
  'gr.posted',
  'gr.reversed',
  'gr.header_corrected',
  'gr_adjustment.posted',
  'purchase_return.posted',
  'stock_adjustment.posted',
  'opening_balance.posted',
  'cost_fill.posted',
  'cost_fill.corrected',
  'transfer.sent',
  'transfer.received',
  'stocktake.posted',
  'gr.canceled',
  'gr_adjustment.canceled',
  'purchase_return.canceled',
  'stock_adjustment.canceled',
  'production_bom.changed',
  'production_order.posted',
  'production_order.canceled',
  'transfer.canceled',
  'stocktake.canceled',
  'shift.force_closed',
  'shift.closed_by_non_owner',
  'shift.opening_corrected',
  'shift.force_close_conflict',
  'shift.variance',
  'cash.movement',
  'gap.explained',
  'tax_rate.changed',
  'outlet.changed',
  'invoice_prefix.changed',
  'feature_flag.changed',
  'release_policy.changed',
  'pending.exported',
  'drawer.opened',
  'attention.resolved',
  'user.changed',
  'screen.unlock_override',
  'tenant.created',
  'tenant.status_changed',
  'tenant.renamed',
  'tenant.business_type_changed',
  'fnb_table.changed',
  'modifier.changed',
  'recipe.changed',
  'catalog.changed',
  'catalog.exported',
] as const

export const AUTH_AUDIT_ACTIONS = [
  'auth.login_succeeded',
  'auth.logout',
  'auth.password_changed',
  'auth.login_failed_burst',
  'auth.login_blocked',
] as const

export const AUDIT_VERBS = ['created', 'updated', 'deleted'] as const

export type AuditVerb = (typeof AUDIT_VERBS)[number]
export type LegacyAuditAction = (typeof LEGACY_AUDIT_ACTIONS)[number]
export type AuthAuditAction = (typeof AUTH_AUDIT_ACTIONS)[number]
export type GenericAuditAction = `${AuditEntityType}.${AuditVerb}`
export type AuditAction = LegacyAuditAction | AuthAuditAction | GenericAuditAction

export const GENERIC_AUDIT_ACTIONS: readonly GenericAuditAction[] = AUDIT_ENTITIES.flatMap((e) =>
  AUDIT_VERBS.map((v) => `${e.type}.${v}` as GenericAuditAction),
)

/** Every action the server accepts. Order: legacy, auth, generic. */
export const AUDIT_ACTIONS: readonly AuditAction[] = [
  ...LEGACY_AUDIT_ACTIONS,
  ...AUTH_AUDIT_ACTIONS,
  ...GENERIC_AUDIT_ACTIONS,
]

const ACTION_SET = new Set<string>(AUDIT_ACTIONS)

export function isAuditAction(value: string): value is AuditAction {
  return ACTION_SET.has(value)
}
