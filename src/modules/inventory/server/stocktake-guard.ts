import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { AppError } from '~/server/error-classify'
import type { TenantTx } from '~/server/db'

/**
 * Per-outlet advisory lock serialising stocktake creation (exclusive) against quantity-changing
 * documents (shared), so a snapshot never misses a document that passed the guard (BR-STK-043).
 */
export async function lockOutletForStocktake(tx: TenantTx, outletId: string, exclusive: boolean): Promise<void> {
  const key = sql`hashtext(${'stocktake:' + outletId})`
  await tx.execute(exclusive ? sql`SELECT pg_advisory_xact_lock(${key})` : sql`SELECT pg_advisory_xact_lock_shared(${key})`)
}

/**
 * BR-STK-043: rejects a quantity-changing document while a DRAFT stocktake of the same outlet
 * contains any of the given SKUs. POS sales are never checked here (BR-STK-031).
 */
export async function assertNoOpenStocktake(
  tx: TenantTx,
  tenantId: string,
  outletId: string,
  skuIds: readonly string[],
): Promise<void> {
  if (skuIds.length === 0) return
  const unique = [...new Set(skuIds)]
  await lockOutletForStocktake(tx, outletId, false)
  const res = await tx.execute<{ id: string; doc_no: string }>(sql`
    SELECT s.id, s.doc_no
    FROM stocktake s
    JOIN stocktake_line l ON l.tenant_id = s.tenant_id AND l.stocktake_id = s.id
    WHERE s.tenant_id = ${tenantId}::uuid
      AND s.outlet_id = ${outletId}::uuid
      AND s.status = 'DRAFT'
      AND l.sku_id IN (${sql.join(unique.map((id) => sql`${id}::uuid`), sql`, `)})
    ORDER BY s.doc_no
    LIMIT 1`)
  const hit = res.rows[0]
  if (hit) {
    throw new AppError('VALIDATION_FAILED', 'admin.stock.err.blockedByStocktake', {
      params: { docNo: hit.doc_no, stocktakeId: hit.id },
    })
  }
}
