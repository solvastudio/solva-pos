import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { parseQty, type Qty } from '~/lib/kernel'
import type { TenantTx } from '~/server/db'

/**
 * `bal_seq` of the GR_IN movement per goods receipt line (pseudo-FIFO anchor, BR-HPP-009), keyed by GR line id.
 * A line without a GR_IN movement for its SKU at the receipt's outlet is absent from the map
 * (should not happen for a POSTED receipt). The outlet filter lets the query use `ix_stock_movement__sku_seq`.
 */
export async function findGrInBalSeqs(
  tx: TenantTx,
  tenantId: string,
  outletId: string,
  lines: ReadonlyArray<{ readonly grLineId: string; readonly skuId: string }>,
): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (lines.length === 0) return out
  const r = await tx.execute<{ source_id: string; bal_seq: string | number }>(sql`
    SELECT DISTINCT ON (m.source_id) m.source_id, m.bal_seq
    FROM stock_movement m
    JOIN (VALUES ${sql.join(
      lines.map((l) => sql`(${l.grLineId}::uuid, ${l.skuId}::uuid)`),
      sql`, `,
    )}) AS k(gr_line_id, sku_id) ON m.source_id = k.gr_line_id AND m.sku_id = k.sku_id
    WHERE m.tenant_id = ${tenantId}::uuid AND m.outlet_id = ${outletId}::uuid
      AND m.source_type = 'GR_LINE' AND m.movement_type = 'GR_IN'
    ORDER BY m.source_id, m.bal_seq`)
  for (const row of r.rows) out.set(row.source_id, Number(row.bal_seq))
  return out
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
