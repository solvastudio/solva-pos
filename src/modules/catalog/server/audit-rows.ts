import '@tanstack/react-start/server-only'
import type { TenantTx } from '~/server/db'
import { newIdFrom, type CatalogServiceDeps } from './auth'
import { findCategoryById } from './category.repo'
import { findProductById, listProductsByIds, type ProductRow } from './product.repo'
import type { SkuUomBarcodeRow } from './sku-uom-barcode.repo'
import { findSkuUomById, type SkuUomRow } from './sku-uom.repo'
import { findUomById, listUoms } from './uom.repo'
import { findSkuById, listSkusByIds, type SkuRow } from './variant.repo'

/** Deps for `appendAudit` that reuse the service's clock and id generator. */
export function auditDepsFrom(deps: CatalogServiceDeps | undefined, nowIso: string) {
  return { newId: () => newIdFrom(deps), nowIso: () => nowIso }
}

export interface ProductAuditRow {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly productType: string
  readonly hasVariants: boolean
  readonly categoryName: string | null
  readonly baseUomCode: string | null
  readonly trackStock: boolean
  readonly taxable: boolean
  readonly taxCode: string | null
  readonly isActive: boolean
  readonly isSellable: boolean
  readonly isOpenPrice: boolean
  /** Only set on create/delete, where the SKU count is meaningful. */
  readonly skuCount?: number
}

export async function toProductAuditRow(
  tx: TenantTx,
  tenantId: string,
  row: ProductRow,
  skuCount?: number,
): Promise<ProductAuditRow> {
  const category = await findCategoryById(tx, tenantId, row.categoryId)
  const uom = await findUomById(tx, tenantId, row.baseUomId)
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    productType: row.productType,
    hasVariants: row.hasVariants,
    categoryName: category?.name ?? null,
    baseUomCode: uom?.code ?? null,
    trackStock: row.trackStock,
    taxable: row.taxable,
    taxCode: row.taxCode,
    isActive: row.isActive,
    isSellable: row.isSellable,
    isOpenPrice: row.isOpenPrice,
    ...(skuCount !== undefined ? { skuCount } : {}),
  }
}

export interface SkuAuditRow {
  readonly id: string
  readonly productId: string
  readonly productName: string
  readonly skuCode: string
  readonly variantLabel: string | null
  readonly isDefault: boolean
  readonly isActive: boolean
}

export async function toSkuAuditRow(
  tx: TenantTx,
  tenantId: string,
  row: SkuRow,
): Promise<SkuAuditRow> {
  const [audit] = await toSkuAuditRows(tx, tenantId, [row])
  return audit!
}

/** Batch form of `toSkuAuditRow`: one product query for any number of SKUs. Keeps the input order. */
export async function toSkuAuditRows(
  tx: TenantTx,
  tenantId: string,
  rows: readonly SkuRow[],
): Promise<SkuAuditRow[]> {
  if (rows.length === 0) return []
  const products = await listProductsByIds(tx, tenantId, [...new Set(rows.map((r) => r.productId))])
  const productNameById = new Map(products.map((p) => [p.id, p.name] as const))
  return rows.map((row) => ({
    id: row.id,
    productId: row.productId,
    productName: productNameById.get(row.productId) ?? '',
    skuCode: row.skuCode,
    variantLabel: row.variantLabel,
    isDefault: row.isDefault,
    isActive: row.isActive,
  }))
}

export interface SkuUomAuditRow {
  readonly id: string
  readonly productId: string
  readonly productName: string
  readonly variantLabel: string | null
  readonly uomCode: string
  readonly conversionFactor: string
  readonly isBase: boolean
}

export async function toSkuUomAuditRow(
  tx: TenantTx,
  tenantId: string,
  row: SkuUomRow,
): Promise<SkuUomAuditRow> {
  const [audit] = await toSkuUomAuditRows(tx, tenantId, [row])
  return audit!
}

/** Batch form of `toSkuUomAuditRow`: three queries for any number of rows. Keeps the input order. */
export async function toSkuUomAuditRows(
  tx: TenantTx,
  tenantId: string,
  rows: readonly SkuUomRow[],
): Promise<SkuUomAuditRow[]> {
  if (rows.length === 0) return []
  const skus = await listSkusByIds(tx, tenantId, [...new Set(rows.map((r) => r.skuId))])
  const skuById = new Map(skus.map((s) => [s.id, s] as const))
  const products = await listProductsByIds(tx, tenantId, [...new Set(skus.map((s) => s.productId))])
  const productNameById = new Map(products.map((p) => [p.id, p.name] as const))
  const uomCodeById = new Map((await listUoms(tx, tenantId)).map((u) => [u.id, u.code] as const))
  return rows.map((row) => {
    const sku = skuById.get(row.skuId)
    return {
      id: row.id,
      productId: sku?.productId ?? '',
      productName: sku ? (productNameById.get(sku.productId) ?? '') : '',
      variantLabel: sku?.variantLabel ?? null,
      uomCode: uomCodeById.get(row.uomId) ?? '',
      conversionFactor: row.conversionFactor,
      isBase: row.isBase,
    }
  })
}

export interface SkuUomBarcodeAuditRow {
  readonly id: string
  readonly productId: string
  readonly productName: string
  readonly variantLabel: string | null
  readonly uomCode: string
  readonly barcode: string
  readonly isPrimary: boolean
}

export async function toSkuUomBarcodeAuditRow(
  tx: TenantTx,
  tenantId: string,
  row: SkuUomBarcodeRow,
): Promise<SkuUomBarcodeAuditRow> {
  const skuUomRow = await findSkuUomById(tx, tenantId, row.skuUomId)
  const sku = skuUomRow ? await findSkuById(tx, tenantId, skuUomRow.skuId) : null
  const product = sku ? await findProductById(tx, tenantId, sku.productId) : null
  const uom = skuUomRow ? await findUomById(tx, tenantId, skuUomRow.uomId) : null
  return {
    id: row.id,
    productId: sku?.productId ?? '',
    productName: product?.name ?? '',
    variantLabel: sku?.variantLabel ?? null,
    uomCode: uom?.code ?? '',
    barcode: row.barcode,
    isPrimary: row.isPrimary,
  }
}

/** Batch form of `toSkuUomBarcodeAuditRow`. Keeps the input order. */
export async function toSkuUomBarcodeAuditRows(
  tx: TenantTx,
  tenantId: string,
  rows: ReadonlyArray<{ id: string; skuUomId: string; barcode: string; isPrimary: boolean }>,
  skuUomRows: readonly SkuUomRow[],
): Promise<SkuUomBarcodeAuditRow[]> {
  if (rows.length === 0) return []
  const skuUomById = new Map(skuUomRows.map((r) => [r.id, r] as const))
  const parents = await toSkuUomAuditRows(tx, tenantId, skuUomRows)
  const parentById = new Map(parents.map((p) => [p.id, p] as const))
  return rows.map((row) => {
    const su = skuUomById.get(row.skuUomId)
    const parent = su ? parentById.get(su.id) : undefined
    return {
      id: row.id,
      productId: parent?.productId ?? '',
      productName: parent?.productName ?? '',
      variantLabel: parent?.variantLabel ?? null,
      uomCode: parent?.uomCode ?? '',
      barcode: row.barcode,
      isPrimary: row.isPrimary,
    }
  })
}

export interface CategoryAuditRow {
  readonly id: string
  readonly name: string
  readonly parentName: string | null
  readonly taxCode: string | null
}

export async function toCategoryAuditRow(
  tx: TenantTx,
  tenantId: string,
  row: { id: string; name: string; parentId: string | null; taxCode: string | null },
): Promise<CategoryAuditRow> {
  const parent = row.parentId ? await findCategoryById(tx, tenantId, row.parentId) : null
  return { id: row.id, name: row.name, parentName: parent?.name ?? null, taxCode: row.taxCode }
}

/** Label of a product (plus variant) for entries about prices and availability. */
export async function loadSkuLabel(
  tx: TenantTx,
  tenantId: string,
  skuId: string,
): Promise<{ productId: string; label: string } | null> {
  const sku = await findSkuById(tx, tenantId, skuId)
  if (!sku) return null
  const product = await findProductById(tx, tenantId, sku.productId)
  if (!product) return null
  return {
    productId: product.id,
    label: sku.variantLabel ? `${product.name} — ${sku.variantLabel}` : product.name,
  }
}

export async function loadProductLabel(
  tx: TenantTx,
  tenantId: string,
  productId: string,
): Promise<string | null> {
  const product = await findProductById(tx, tenantId, productId)
  return product?.name ?? null
}

/** Maximum number of per-row audit entries written by one bulk price/availability save. */
export const MAX_DETAILED_AUDIT_ITEMS = 200

/** Batch form of `loadSkuLabel`: two queries for any number of SKUs. Missing SKUs are absent from the map. */
export async function loadSkuLabels(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<Map<string, { productId: string; label: string }>> {
  const out = new Map<string, { productId: string; label: string }>()
  const uniqueSkuIds = [...new Set(skuIds)]
  if (uniqueSkuIds.length === 0) return out
  const skus = await listSkusByIds(tx, tenantId, uniqueSkuIds)
  const products = await listProductsByIds(tx, tenantId, [...new Set(skus.map((s) => s.productId))])
  const productById = new Map(products.map((p) => [p.id, p] as const))
  for (const sku of skus) {
    const product = productById.get(sku.productId)
    if (!product) continue
    out.set(sku.id, {
      productId: product.id,
      label: sku.variantLabel ? `${product.name} — ${sku.variantLabel}` : product.name,
    })
  }
  return out
}

/** Batch form of `loadProductLabel`. Missing products are absent from the map. */
export async function loadProductLabels(
  tx: TenantTx,
  tenantId: string,
  productIds: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const uniqueProductIds = [...new Set(productIds)]
  if (uniqueProductIds.length === 0) return out
  for (const product of await listProductsByIds(tx, tenantId, uniqueProductIds)) {
    out.set(product.id, product.name)
  }
  return out
}
