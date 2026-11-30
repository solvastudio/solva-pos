import '@tanstack/react-start/server-only'
import type { AuditEntitySpec } from '~/modules/audit/public'

export interface LegalEntityAuditRow {
  readonly id: string
  readonly name: string
  readonly npwp: string | null
  readonly isPkp: boolean
  readonly pkpSince: string | null
  readonly address: string | null
}

export const LEGAL_ENTITY_AUDIT_SPEC: AuditEntitySpec<LegalEntityAuditRow> = {
  entityType: 'legal_entity',
  fields: ['name', 'npwp', 'isPkp', 'pkpSince', 'address'],
  id: (r) => r.id,
  label: (r) => r.name,
  snapshot: (r) => ({
    name: r.name,
    npwp: r.npwp,
    isPkp: r.isPkp,
    pkpSince: r.pkpSince,
    address: r.address,
  }),
}

export interface OutletAuditRow {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly isActive: boolean
  readonly timezone: string
  readonly dayCutoffTime: string
  readonly priceTaxMode: string
  readonly taxProfile: string
  readonly legalEntityName: string
  readonly address: string | null
  readonly phone: string | null
  /** Money/tax settings; only set by callers that load them (tax settings form). */
  readonly cashRoundingUnit?: number
  readonly serviceChargeEnabled?: boolean
  readonly serviceChargeRate?: string
  readonly serviceChargeTaxable?: boolean
}

export const OUTLET_AUDIT_SPEC: AuditEntitySpec<OutletAuditRow> = {
  entityType: 'outlet',
  fields: [
    'code',
    'name',
    'isActive',
    'timezone',
    'dayCutoffTime',
    'priceTaxMode',
    'taxProfile',
    'legalEntity',
    'address',
    'contactNumber',
    'cashRoundingUnit',
    'serviceChargeEnabled',
    'serviceChargeRate',
    'serviceChargeTaxable',
  ],
  id: (r) => r.id,
  label: (r) => r.name,
  snapshot: (r) => ({
    code: r.code,
    name: r.name,
    isActive: r.isActive,
    timezone: r.timezone,
    dayCutoffTime: r.dayCutoffTime,
    priceTaxMode: r.priceTaxMode,
    taxProfile: r.taxProfile,
    legalEntity: r.legalEntityName,
    address: r.address,
    contactNumber: r.phone,
    ...(r.cashRoundingUnit !== undefined ? { cashRoundingUnit: r.cashRoundingUnit } : {}),
    ...(r.serviceChargeEnabled !== undefined
      ? { serviceChargeEnabled: r.serviceChargeEnabled }
      : {}),
    ...(r.serviceChargeRate !== undefined ? { serviceChargeRate: r.serviceChargeRate } : {}),
    ...(r.serviceChargeTaxable !== undefined
      ? { serviceChargeTaxable: r.serviceChargeTaxable }
      : {}),
  }),
}

export interface OutletReceiptSettingAuditRow {
  readonly id: string
  readonly outletId: string
  readonly outletName: string
  readonly headerText: string | null
  readonly footerText: string | null
  readonly receiptLocale: string
}

export const OUTLET_RECEIPT_SETTING_AUDIT_SPEC: AuditEntitySpec<OutletReceiptSettingAuditRow> = {
  entityType: 'outlet_receipt_setting',
  fields: ['header', 'footer', 'receiptLocale'],
  id: (r) => r.id,
  label: (r) => r.outletName,
  root: (r) => ({ type: 'outlet', id: r.outletId }),
  snapshot: (r) => ({
    header: r.headerText ? r.headerText.slice(0, 500) : null,
    footer: r.footerText ? r.footerText.slice(0, 500) : null,
    receiptLocale: r.receiptLocale,
  }),
}

export interface PaymentMethodAuditRow {
  readonly id: string
  readonly code: string
  readonly kind: string
  readonly name: string
  readonly isActive: boolean
  readonly requiresReference: boolean
  readonly sortOrder: number
}

export const PAYMENT_METHOD_AUDIT_SPEC: AuditEntitySpec<PaymentMethodAuditRow> = {
  entityType: 'payment_method',
  fields: ['code', 'kind', 'name', 'requiresReference', 'sortOrder', 'isActive'],
  id: (r) => r.id,
  label: (r) => r.name,
  snapshot: (r) => ({
    code: r.code,
    kind: r.kind,
    name: r.name,
    requiresReference: r.requiresReference,
    sortOrder: r.sortOrder,
    isActive: r.isActive,
  }),
}

export const IDENTITY_AUDIT_SPECS: ReadonlyArray<AuditEntitySpec<never>> = [
  LEGAL_ENTITY_AUDIT_SPEC as AuditEntitySpec<never>,
  OUTLET_AUDIT_SPEC as AuditEntitySpec<never>,
  OUTLET_RECEIPT_SETTING_AUDIT_SPEC as AuditEntitySpec<never>,
  PAYMENT_METHOD_AUDIT_SPEC as AuditEntitySpec<never>,
]
