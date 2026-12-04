import '@tanstack/react-start/server-only'
import { and, asc, eq, ilike, isNull, or } from 'drizzle-orm'
import type { TenantTx } from '~/server/db'
import { product, sku, skuUom, skuUomBarcode, uom } from './schema'

export interface LabelSourceRow {
  skuUomId: string
  skuId: string
  uomId: string
  productName: string
  variantLabel: string | null
  skuCode: string
  uomCode: string
  barcode: string | null
}

/** Active (SKU, unit) pairs with their primary barcode, for label printing (BR-CAT-033). */
export async function listLabelSourceRows(
  tx: TenantTx,
  tenantId: string,
  params: { search?: string; limit: number },
): Promise<LabelSourceRow[]> {
  // shortcut: % and _ in the search text act as LIKE wildcards; fine for an admin search box.
  const term = params.search?.trim() ?? ''
  const searchCond =
    term.length > 0
      ? or(
          ilike(product.name, `%${term}%`),
          ilike(sku.skuCode, `${term}%`),
          ilike(skuUomBarcode.barcode, `${term}%`),
        )
      : undefined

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
        ...(searchCond ? [searchCond] : []),
      ),
    )
    .orderBy(asc(product.name), asc(sku.sortOrder), asc(sku.skuCode), asc(uom.code), asc(skuUom.id))
    .limit(params.limit)
}
