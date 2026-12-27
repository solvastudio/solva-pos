import type { AuditEntityType } from './entity-catalog'

/** How a master table is audited. Every table that carries a `version` column must appear here. */
export type AuditCoverage =
  | { readonly kind: 'engine'; readonly entityType: AuditEntityType }
  | { readonly kind: 'semantic'; readonly actions: readonly string[] }
  | { readonly kind: 'excluded'; readonly reason: string }

export const AUDIT_COVERAGE: Readonly<Record<string, AuditCoverage>> = {
  category: { kind: 'engine', entityType: 'category' },
  uom: { kind: 'engine', entityType: 'uom' },
  product: { kind: 'engine', entityType: 'product' },
  sku: { kind: 'engine', entityType: 'sku' },
  sku_uom: { kind: 'engine', entityType: 'sku_uom' },
  sku_uom_barcode: { kind: 'engine', entityType: 'sku_uom_barcode' },
  legal_entity: { kind: 'engine', entityType: 'legal_entity' },
  outlet: { kind: 'engine', entityType: 'outlet' },
  outlet_receipt_setting: { kind: 'engine', entityType: 'outlet_receipt_setting' },
  payment_method: { kind: 'engine', entityType: 'payment_method' },
  item_outlet_availability: { kind: 'semantic', actions: ['availability.changed'] },
  price_entry: { kind: 'semantic', actions: ['price.changed'] },
  modifier_group: { kind: 'semantic', actions: ['modifier.changed'] },
  modifier_group_product: { kind: 'semantic', actions: ['modifier.changed'] },
  modifier: { kind: 'semantic', actions: ['modifier.changed'] },
  modifier_outlet_block: { kind: 'semantic', actions: ['modifier.changed'] },
  tenant: {
    kind: 'semantic',
    actions: [
      'tenant.created',
      'tenant.status_changed',
      'tenant.renamed',
      'tenant.business_type_changed',
    ],
  },
  tax_rate_history: { kind: 'semantic', actions: ['tax_rate.changed'] },
  cash_master: { kind: 'semantic', actions: ['register.created', 'register.recovered'] },
  register_invoice_prefix: { kind: 'semantic', actions: ['invoice_prefix.changed'] },
  app_user: {
    kind: 'semantic',
    actions: ['user.changed', 'member.invited', 'member.accepted', 'member.removed'],
  },
  role: { kind: 'semantic', actions: ['role.created', 'role.changed', 'role.deleted'] },
  role_permission: { kind: 'semantic', actions: ['permission.changed'] },
  user_outlet: { kind: 'semantic', actions: ['user.changed'] },
  feature_flag: { kind: 'semantic', actions: ['feature_flag.changed'] },
  staff_pin: { kind: 'semantic', actions: ['pin.reset', 'pin.deleted'] },
  fnb_table: { kind: 'semantic', actions: ['fnb_table.changed'] },
  tenant_sync: { kind: 'excluded', reason: 'version counter of the sync engine, not business data' },
}
