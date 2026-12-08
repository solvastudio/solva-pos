import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import type { TenantTx } from '~/server/db'

/** Display label `Product name (SKU code)` per SKU for error messages (`{{item}}`). */
export async function loadSkuLabels(tx: TenantTx, tenantId: string, skuIds: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const unique = [...new Set(skuIds)]
  if (unique.length === 0) return out
  const res = await tx.execute<{ sku_id: string; sku_code: string; product_name: string }>(sql`
    SELECT s.id AS sku_id, s.sku_code, p.name AS product_name
    FROM sku s JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
    WHERE s.tenant_id = ${tenantId}::uuid
      AND s.id IN (${sql.join(unique.map((id) => sql`${id}::uuid`), sql`, `)})`)
  for (const r of res.rows) out.set(r.sku_id, `${r.product_name} (${r.sku_code})`)
  return out
}

/**
 * Thrown inside a transaction to roll it back on purpose while carrying a computed result out (posting preview).
 * The caller catches it OUTSIDE `withTenant` and returns `result`.
 */
export class DryRunRollback<T> extends Error {
  constructor(readonly result: T) {
    super('dry-run rollback')
  }
}
