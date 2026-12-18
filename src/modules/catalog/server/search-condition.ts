import '@tanstack/react-start/server-only'
import { sql, type SQL } from 'drizzle-orm'
import type { CatalogSearchTerm } from '../domain/search-input'

/** Column expressions a SKU-unit level query exposes to the search condition. */
export interface SkuUomSearchColumns {
  productName: SQL
  productCode: SQL
  skuCode: SQL
  skuUomId: SQL
}

/**
 * Product-level search condition (BR-CAT-056): the product id is in the union of
 * (a) products whose name or code contains the text, (b) products having a SKU whose code contains it,
 * (c) products owning a SKU unit whose active barcode key equals the text's key.
 * Written as `IN (… UNION ALL …)` so every branch can use its own index; an `OR` with `EXISTS`
 * would force a sequential scan of `product`.
 * shortcut: terms shorter than 3 characters cannot use the trigram indexes and scan; acceptable for an admin box.
 */
export function productSearchSql(
  tenantId: string,
  term: CatalogSearchTerm | null,
  productId: SQL = sql`p.id`,
): SQL {
  if (!term) return sql`TRUE`
  const like = term.likePattern
  const barcodeBranch =
    term.barcodeKey === null
      ? sql``
      : sql`
        UNION ALL
        SELECT s2.product_id
        FROM sku_uom_barcode b
        JOIN sku_uom su ON su.tenant_id = b.tenant_id AND su.id = b.sku_uom_id AND su.deleted_at IS NULL
        JOIN sku s2 ON s2.tenant_id = su.tenant_id AND s2.id = su.sku_id AND s2.deleted_at IS NULL
        WHERE b.tenant_id = ${tenantId}::uuid AND b.barcode_key = ${term.barcodeKey} AND b.deleted_at IS NULL`
  return sql`${productId} IN (
        SELECT m.id FROM product m
        WHERE m.tenant_id = ${tenantId}::uuid AND m.deleted_at IS NULL
          AND (m.name ILIKE ${like} OR m.code ILIKE ${like})
        UNION ALL
        SELECT s1.product_id FROM sku s1
        WHERE s1.tenant_id = ${tenantId}::uuid AND s1.deleted_at IS NULL AND s1.sku_code ILIKE ${like}
        ${barcodeBranch}
      )`
}

/**
 * SKU-unit level search condition for rows that are (SKU, unit) pairs (price matrix, label panel):
 * name, product code or SKU code contains the text, or the unit owns an active barcode with the text's key.
 */
export function skuUomSearchSql(
  tenantId: string,
  term: CatalogSearchTerm | null,
  cols: SkuUomSearchColumns,
): SQL {
  if (!term) return sql`TRUE`
  const like = term.likePattern
  const barcodeBranch =
    term.barcodeKey === null
      ? sql``
      : sql` OR ${cols.skuUomId} IN (
          SELECT b.sku_uom_id FROM sku_uom_barcode b
          WHERE b.tenant_id = ${tenantId}::uuid AND b.barcode_key = ${term.barcodeKey} AND b.deleted_at IS NULL)`
  return sql`(${cols.productName} ILIKE ${like} OR ${cols.productCode} ILIKE ${like} OR ${cols.skuCode} ILIKE ${like}${barcodeBranch})`
}
