export const AUDIT_GROUPS = [
  'CATALOG',
  'INVENTORY',
  'IDENTITY',
  'SETTINGS',
  'SALES',
  'SECURITY',
  'PLATFORM',
] as const

export type AuditGroup = (typeof AUDIT_GROUPS)[number]

export const AUDIT_ENTITIES = [
  { type: 'product', group: 'CATALOG' },
  { type: 'sku', group: 'CATALOG' },
  { type: 'sku_uom', group: 'CATALOG' },
  { type: 'sku_uom_barcode', group: 'CATALOG' },
  { type: 'uom', group: 'CATALOG' },
  { type: 'category', group: 'CATALOG' },
  { type: 'supplier', group: 'INVENTORY' },
  { type: 'legal_entity', group: 'SETTINGS' },
  { type: 'outlet', group: 'SETTINGS' },
  { type: 'outlet_receipt_setting', group: 'SETTINGS' },
  { type: 'payment_method', group: 'SETTINGS' },
] as const

export type AuditEntityType = (typeof AUDIT_ENTITIES)[number]['type']

const ENTITY_GROUP = new Map<string, AuditGroup>(AUDIT_ENTITIES.map((e) => [e.type, e.group]))

export function isAuditEntityType(value: string): value is AuditEntityType {
  return ENTITY_GROUP.has(value)
}

export function entityGroup(type: string): AuditGroup | null {
  return ENTITY_GROUP.get(type) ?? null
}
