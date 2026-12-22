import '@tanstack/react-start/server-only'
import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import type { TenantTx } from '~/server/db'
import { parseCatalogSearch } from '../domain/search-input'
import type { ProductType } from '../shared'
import { product, sku, skuUom, skuUomBarcode, uom } from './schema'
import { skuUomSearchSql } from './search-condition'

export interface LabelSourceRow {
  skuUomId: string
  skuId: string
  uomId: string
  productName: string
  variantLabel: string | null
  skuCode: string
  uomCode: string
  barcode: string | null
  /** Number of matching rows, ignoring the limit. */
  total: number
}

export interface LabelSourceParams {
  search?: string
  /** A category and its subcategories; null or absent = every category. */
  categoryIds?: readonly string[] | null
  productType?: ProductType
  sellable?: boolean
  withBarcodeOnly?: boolean
  limit: number
}

/** Active (SKU, unit) pairs with their primary barcode, for label printing (BR-CAT-033, BR-CAT-063). */
export async function listLabelSourceRows(
  tx: TenantTx,
  tenantId: string,
  params: LabelSourceParams,
): Promise<LabelSourceRow[]> {
  // The text may match any active barcode of the unit; the joined primary barcode below is only for display.
  const searchCond = skuUomSearchSql(tenantId, parseCatalogSearch(params.search), {
    productName: sql`${product.name}`,
    productCode: sql`${product.code}`,
    skuCode: sql`${sku.skuCode}`,
    skuUomId: sql`${skuUom.id}`,
  })

  return tx
    .select({
      skuUomId: skuUom.id,
      skuId: sku.id,
      uomId: skuUom.uomId,
      productName: product.name,
      variantLabel: sku.variantLabel,
      skuCode: sku.skuCode,
      uomCode: uom.code,
      barcode: skuUomBarcode.barcode,
      total: sql<number>`count(*) over()::int`,
    })
    .from(skuUom)
    .innerJoin(sku, and(eq(sku.tenantId, skuUom.tenantId), eq(sku.id, skuUom.skuId)))
    .innerJoin(product, and(eq(product.tenantId, sku.tenantId), eq(product.id, sku.productId)))
    .innerJoin(uom, and(eq(uom.tenantId, skuUom.tenantId), eq(uom.id, skuUom.uomId)))
    .leftJoin(
      skuUomBarcode,
      and(
        eq(skuUomBarcode.tenantId, skuUom.tenantId),
        eq(skuUomBarcode.skuUomId, skuUom.id),
        eq(skuUomBarcode.isPrimary, true),
        isNull(skuUomBarcode.deletedAt),
      ),
    )
    .where(
      and(
        eq(skuUom.tenantId, tenantId),
        isNull(skuUom.deletedAt),
        isNull(sku.deletedAt),
        isNull(product.deletedAt),
        eq(sku.isActive, true),
        eq(product.isActive, true),
        searchCond,
        params.categoryIds ? inArray(product.categoryId, [...params.categoryIds]) : undefined,
        params.productType ? eq(product.productType, params.productType) : undefined,
        params.sellable === undefined ? undefined : eq(product.isSellable, params.sellable),
        params.withBarcodeOnly ? isNotNull(skuUomBarcode.barcode) : undefined,
      ),
    )
    .orderBy(asc(product.name), asc(sku.sortOrder), asc(sku.skuCode), asc(uom.code), asc(skuUom.id))
    .limit(params.limit)
}
