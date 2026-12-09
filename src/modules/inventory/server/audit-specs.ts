import '@tanstack/react-start/server-only'
import type { AuditEntitySpec } from '~/modules/audit/public'

export interface SupplierAuditRow {
  readonly id: string
  readonly name: string
  readonly contact: string | null
  readonly active: boolean
  readonly isPkp: boolean
}

export const SUPPLIER_AUDIT_SPEC: AuditEntitySpec<SupplierAuditRow> = {
  entityType: 'supplier',
  fields: ['name', 'contact', 'active', 'isPkp'],
  id: (r) => r.id,
  label: (r) => r.name,
  snapshot: (r) => ({ name: r.name, contact: r.contact, active: r.active, isPkp: r.isPkp }),
}

export const INVENTORY_AUDIT_SPECS: ReadonlyArray<AuditEntitySpec<never>> = [SUPPLIER_AUDIT_SPEC]
