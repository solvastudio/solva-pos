import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { parseQty, type Qty } from '~/lib/kernel'
import type { TenantTx } from '~/server/db'

/**
 * `bal_seq` of the GR_IN movement of one goods receipt line (pseudo-FIFO anchor, BR-HPP-009).
 * Returns null when the line has no GR_IN movement (should not happen for a POSTED receipt).
 */
export async function findGrInBalSeq(tx: TenantTx, tenantId: string, grLineId: string, skuId: string): Promise<number | null> {
  const r = await tx.execute<{ bal_seq: string | number }>(sql`
    SELECT bal_seq FROM stock_movement
    WHERE tenant_id = ${tenantId}::uuid AND source_type = 'GR_LINE' AND source_id = ${grLineId}::uuid
      AND sku_id = ${skuId}::uuid AND movement_type = 'GR_IN'
    LIMIT 1`)
  const row = r.rows[0]
  return row ? Number(row.bal_seq) : null
}

/**
 * Σ positive qty_delta in (outlet, sku) with bal_seq after the anchor, excluding movements whose source id is in
 * `excludeSourceIds` (GRA lines of the same GR line, BR-HPP-009).
 */
export async function sumLaterInQty(
  tx: TenantTx,
  tenantId: string,
  p: { outletId: string; skuId: string; afterBalSeq: number; excludeSourceIds: readonly string[] },
): Promise<Qty> {
  const exclude =
    p.excludeSourceIds.length === 0
      ? sql``
      : sql`AND source_id NOT IN (${sql.join(
          p.excludeSourceIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`
  const r = await tx.execute<{ q: string }>(sql`
    SELECT COALESCE(sum(qty_delta), 0)::text AS q FROM stock_movement
    WHERE tenant_id = ${tenantId}::uuid AND outlet_id = ${p.outletId}::uuid AND sku_id = ${p.skuId}::uuid
      AND qty_delta > 0 AND bal_seq > ${p.afterBalSeq}
      ${exclude}`)
  return parseQty(r.rows[0]?.q ?? '0')
}
