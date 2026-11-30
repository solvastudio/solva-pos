export type AuditRisk = 'HIGH' | 'NORMAL'

/** Actions flagged "Berisiko" in the audit viewer (BR-AUD-008). */
export const HIGH_RISK_ACTIONS: readonly string[] = [
  'sale.void',
  'discount.override',
  'shift.variance',
  'shift.force_closed',
  'role.created',
  'role.changed',
  'role.deleted',
  'permission.changed',
  'tax_rate.changed',
  'pin.locked',
  'product.deleted',
  'auth.login_failed_burst',
  'auth.login_blocked',
]

const HIGH_SET = new Set<string>(HIGH_RISK_ACTIONS)

export function auditRisk(action: string): AuditRisk {
  return HIGH_SET.has(action) ? 'HIGH' : 'NORMAL'
}
