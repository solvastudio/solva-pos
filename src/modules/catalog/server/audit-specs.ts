import '@tanstack/react-start/server-only'
import type { AuditEntitySpec } from '~/modules/audit/public'
import type {
  CategoryAuditRow,
  ProductAuditRow,
  SkuAuditRow,
  SkuUomAuditRow,
  SkuUomBarcodeAuditRow,
} from './audit-rows'
import type { UomRow } from './uom.repo'

export const PRODUCT_AUDIT_SPEC: AuditEntitySpec<ProductAuditRow> = {
  entityType: 'product',
  fields: [
    'code',
    'name',
    'category',
    'baseUom',
    'productType',
    'hasVariants',
    'trackStock',
    'taxable',
    'taxCode',
    'isActive',
    'isSellable',
    'isOpenPrice',
    'skuCount',
  ],
  id: (r) => r.id,
  label: (r) => r.name,
  snapshot: (r) => ({
    code: r.code,
    name: r.name,
    category: r.categoryName,
    baseUom: r.baseUomCode,
    productType: r.productType,
    hasVariants: r.hasVariants,
    trackStock: r.trackStock,
    taxable: r.taxable,
    taxCode: r.taxCode,
    isActive: r.isActive,
    isSellable: r.isSellable,
    isOpenPrice: r.isOpenPrice,
    ...(r.skuCount !== undefined ? { skuCount: r.skuCount } : {}),
  }),
}

function skuLabel(productName: string, variantLabel: string | null): string {
  return variantLabel ? `${productName} — ${variantLabel}` : productName
}

export const SKU_AUDIT_SPEC: AuditEntitySpec<SkuAuditRow> = {
  entityType: 'sku',
  fields: ['skuCode', 'variantLabel', 'isDefault', 'isActive'],
  id: (r) => r.id,
  label: (r) => skuLabel(r.productName, r.variantLabel),
  snapshot: (r) => ({
    skuCode: r.skuCode,
    variantLabel: r.variantLabel,
    isDefault: r.isDefault,
    isActive: r.isActive,
  }),
  root: (r) => (r.productId ? { type: 'product', id: r.productId } : null),
}

export const SKU_UOM_AUDIT_SPEC: AuditEntitySpec<SkuUomAuditRow> = {
  entityType: 'sku_uom',
  fields: ['uom', 'conversionFactor', 'isBase'],
  id: (r) => r.id,
  label: (r) => `${skuLabel(r.productName, r.variantLabel)} · ${r.uomCode}`,
  snapshot: (r) => ({
    uom: r.uomCode,
    conversionFactor: r.conversionFactor,
    isBase: r.isBase,
  }),
  root: (r) => (r.productId ? { type: 'product', id: r.productId } : null),
}

export const SKU_UOM_BARCODE_AUDIT_SPEC: AuditEntitySpec<SkuUomBarcodeAuditRow> = {
  entityType: 'sku_uom_barcode',
  fields: ['barcode', 'isPrimary'],
  id: (r) => r.id,
  label: (r) => `${skuLabel(r.productName, r.variantLabel)} · ${r.uomCode} · ${r.barcode}`,
  snapshot: (r) => ({ barcode: r.barcode, isPrimary: r.isPrimary }),
  root: (r) => (r.productId ? { type: 'product', id: r.productId } : null),
}

export const UOM_AUDIT_SPEC: AuditEntitySpec<UomRow> = {
  entityType: 'uom',
  fields: ['code', 'name', 'allowFraction'],
  id: (r) => r.id,
  label: (r) => `${r.name} (${r.code})`,
  snapshot: (r) => ({ code: r.code, name: r.name, allowFraction: r.allowFraction }),
}

export const CATEGORY_AUDIT_SPEC: AuditEntitySpec<CategoryAuditRow> = {
  entityType: 'category',
  fields: ['name', 'parent', 'taxCode'],
  id: (r) => r.id,
  label: (r) => r.name,
  snapshot: (r) => ({ name: r.name, parent: r.parentName, taxCode: r.taxCode }),
}

/** Every catalog spec; the coverage guard test and the i18n key test iterate this list. */
export const CATALOG_AUDIT_SPECS: ReadonlyArray<AuditEntitySpec<never>> = [
  PRODUCT_AUDIT_SPEC,
  SKU_AUDIT_SPEC,
  SKU_UOM_AUDIT_SPEC,
  SKU_UOM_BARCODE_AUDIT_SPEC,
  UOM_AUDIT_SPEC,
  CATEGORY_AUDIT_SPEC,
]
