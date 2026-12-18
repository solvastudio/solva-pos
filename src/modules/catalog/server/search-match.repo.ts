import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { uuidList, type TenantTx } from '~/server/db'
import type { CatalogSearchTerm } from '../domain/search-input'
import type { ProductSearchMatch } from '../shared'

interface MatchRow {
  product_id: string
  sku_id: string
  sku_code: string
  variant_label: string | null
  is_active: boolean
  barcode?: string
  uom_code?: string
}

/**
 * Explains, for the products on the current page only, which SKU the search text matched (BR-CAT-057).
 * A second light query keeps the main list query simple; it never runs without a search text.
 * Barcode match wins; otherwise a SKU-code match counts only when exactly one SKU of the product matches.
 */
export async function findSearchMatches(
  tx: TenantTx,
  tenantId: string,
  productIds: readonly string[],
  term: CatalogSearchTerm | null,
): Promise<Map<string, ProductSearchMatch>> {
  const matches = new Map<string, ProductSearchMatch>()
  if (!term || productIds.length === 0) return matches

  if (term.barcodeKey !== null) {
    const res = await tx.execute(sql`
      SELECT s.product_id, s.id AS sku_id, s.sku_code, s.variant_label, s.is_active, b.barcode, u.code AS uom_code
      FROM sku_uom_barcode b
      JOIN sku_uom su ON su.tenant_id = b.tenant_id AND su.id = b.sku_uom_id AND su.deleted_at IS NULL
      JOIN sku s ON s.tenant_id = su.tenant_id AND s.id = su.sku_id AND s.deleted_at IS NULL
      JOIN uom u ON u.tenant_id = su.tenant_id AND u.id = su.uom_id
      WHERE b.tenant_id = ${tenantId}::uuid
        AND b.barcode_key = ${term.barcodeKey}
        AND b.deleted_at IS NULL
        AND s.product_id = ANY(ARRAY[${uuidList(productIds)}])
    `)
    for (const row of res.rows as unknown as MatchRow[]) {
      matches.set(row.product_id, toMatch(row, row.barcode ?? null, row.uom_code ?? null))
    }
  }

  const remaining = productIds.filter((id) => !matches.has(id))
  if (remaining.length === 0) return matches

  const res = await tx.execute(sql`
    SELECT s.product_id, s.id AS sku_id, s.sku_code, s.variant_label, s.is_active
    FROM sku s
    WHERE s.tenant_id = ${tenantId}::uuid
      AND s.deleted_at IS NULL
      AND s.product_id = ANY(ARRAY[${uuidList(remaining)}])
      AND s.sku_code ILIKE ${term.likePattern}
  `)
  const byProduct = new Map<string, MatchRow[]>()
  for (const row of res.rows as unknown as MatchRow[]) {
    const list = byProduct.get(row.product_id)
    if (list) list.push(row)
    else byProduct.set(row.product_id, [row])
  }
  for (const [productId, rows] of byProduct) {
    if (rows.length === 1) matches.set(productId, toMatch(rows[0]!, null, null))
  }
  return matches
}

function toMatch(row: MatchRow, barcode: string | null, uomCode: string | null): ProductSearchMatch {
  return {
    skuId: row.sku_id,
    skuCode: row.sku_code,
    variantLabel: row.variant_label,
    skuIsActive: row.is_active,
    barcode,
    uomCode,
  }
}
