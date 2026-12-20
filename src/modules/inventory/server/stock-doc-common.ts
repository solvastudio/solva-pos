import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import type { Money } from '~/lib/kernel'
import { AppError } from '~/server/error-classify'
import { uuidList, withTenant, type TenantTx } from '~/server/db'

/** Throws a `VALIDATION_FAILED` error with an i18n key (stock document rules). */
export function fail(key: string): never {
  throw new AppError('VALIDATION_FAILED', key)
}

/** Current SKU code and product name per SKU id; inactive SKUs are included so old documents stay readable. */
export async function loadSkuNames(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<Map<string, { skuCode: string; productName: string; baseUomCode: string }>> {
  const out = new Map<string, { skuCode: string; productName: string; baseUomCode: string }>()
  const unique = [...new Set(skuIds)]
  if (unique.length === 0) return out
  const res = await tx.execute<{ sku_id: string; sku_code: string; product_name: string; base_uom_code: string }>(sql`
    SELECT s.id AS sku_id, s.sku_code, p.name AS product_name, u.code AS base_uom_code
    FROM sku s JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
    JOIN uom u ON u.tenant_id = p.tenant_id AND u.id = p.base_uom_id
    WHERE s.tenant_id = ${tenantId}::uuid
      AND s.id IN (${uuidList(unique)})`)
  for (const r of res.rows) {
    out.set(r.sku_id, { skuCode: r.sku_code, productName: r.product_name, baseUomCode: r.base_uom_code })
  }
  return out
}

/** Display label `Product name (SKU code)` per SKU for error messages (`{{item}}`). */
export async function loadSkuLabels(tx: TenantTx, tenantId: string, skuIds: readonly string[]): Promise<Map<string, string>> {
  const names = await loadSkuNames(tx, tenantId, skuIds)
  return new Map([...names].map(([id, n]) => [id, `${n.productName} (${n.skuCode})`]))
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

/** Runs a posting core inside a transaction that is always rolled back; returns its result with `applied: false`. */
export async function previewInRollback<T extends { applied: boolean }>(
  tenantId: string,
  run: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  try {
    await withTenant(tenantId, async (tx) => {
      throw new DryRunRollback({ ...(await run(tx)), applied: false })
    })
  } catch (err) {
    if (err instanceof DryRunRollback) return err.result as T
    throw err
  }
  throw new Error('previewInRollback: unreachable')
}

/**
 * Sets bigint money columns on many document lines in one UPDATE. Documents carry at most 200 lines,
 * so one statement stays far below the bind parameter limit.
 */
export async function updateLineMoney(
  tx: TenantTx,
  tenantId: string,
  table: string,
  columns: readonly string[],
  rows: ReadonlyArray<{ readonly id: string; readonly values: readonly Money[] }>,
): Promise<void> {
  if (rows.length === 0) return
  const values = rows.map(
    (r) => sql`(${r.id}::uuid, ${sql.join(r.values.map((v) => sql`${v}::bigint`), sql`, `)})`,
  )
  await tx.execute(sql`
    UPDATE ${sql.identifier(table)} AS l
    SET ${sql.join(columns.map((c) => sql`${sql.identifier(c)} = v.${sql.identifier(c)}`), sql`, `)}
    FROM (VALUES ${sql.join(values, sql`, `)}) AS v(id, ${sql.join(columns.map((c) => sql.identifier(c)), sql`, `)})
    WHERE l.tenant_id = ${tenantId}::uuid AND l.id = v.id`)
}
