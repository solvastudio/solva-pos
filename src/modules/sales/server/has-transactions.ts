import '@tanstack/react-start/server-only'
import { eq, or, sql } from 'drizzle-orm'
import type { TenantTx } from '~/server/db'
import { saleLine } from './schema'

/**
 * Checks whether any `sale_line` references the given `product_id` or `sku_id` within the active tenant transaction.
 */
export async function hasSalesForProductOrSku(
  productIdOrSkuId: string,
  tx?: TenantTx,
): Promise<boolean> {
  if (!tx) {
    return false
  }

  const rows = await tx
    .select({ present: sql<number>`1` })
    .from(saleLine)
    .where(or(eq(saleLine.productId, productIdOrSkuId), eq(saleLine.skuId, productIdOrSkuId)))
    .limit(1)

  return rows.length > 0
}

const FIND_IDS_CHUNK_SIZE = 1000

/**
 * Batch form of `hasSalesForProductOrSku`: returns the subset of `ids` (product or SKU ids)
 * referenced by at least one `sale_line`.
 */
export async function findIdsWithSales(
  ids: readonly string[],
  tx?: TenantTx,
): Promise<ReadonlySet<string>> {
  const hits = new Set<string>()
  if (!tx || ids.length === 0) return hits
  const idList = [...new Set(ids)]
  for (let i = 0; i < idList.length; i += FIND_IDS_CHUNK_SIZE) {
    const values = sql.join(
      idList.slice(i, i + FIND_IDS_CHUNK_SIZE).map((id) => sql`(${id}::uuid)`),
      sql`, `,
    )
    // One EXISTS probe per id (stops at the first sale_line), never a scan of the whole sales history.
    const res = await tx.execute<{ id: string }>(sql`
      SELECT v.id::text AS id
      FROM (VALUES ${values}) AS v(id)
      WHERE EXISTS (SELECT 1 FROM sale_line sl WHERE sl.product_id = v.id)
         OR EXISTS (SELECT 1 FROM sale_line sl WHERE sl.sku_id = v.id)
    `)
    for (const row of res.rows) hits.add(row.id)
  }
  return hits
}
