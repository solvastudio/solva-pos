import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import type { TenantTx } from '~/server/db'

/** Last number issued for the prefix (0 when the prefix was never used). Read-only (BR-CAT-049). */
export async function getProductCodeSequence(
  tx: TenantTx,
  tenantId: string,
  prefix: string,
): Promise<number> {
  const res = await tx.execute(sql`
    SELECT last_value FROM product_code_sequence
    WHERE tenant_id = ${tenantId}::uuid AND prefix = ${prefix}
  `)
  const row = res.rows[0] as { last_value: string | number } | undefined
  return row ? Number(row.last_value) : 0
}

/** Counters of several prefixes in one query; prefixes that were never used are absent from the map. */
export async function getProductCodeSequences(
  tx: TenantTx,
  tenantId: string,
  prefixes: readonly string[],
): Promise<Map<string, number>> {
  if (prefixes.length === 0) return new Map()
  const res = await tx.execute(sql`
    SELECT prefix, last_value FROM product_code_sequence
    WHERE tenant_id = ${tenantId}::uuid
      AND prefix IN (${sql.join(
        prefixes.map((p) => sql`${p}`),
        sql`, `,
      )})
  `)
  return new Map(
    (res.rows as Array<{ prefix: string; last_value: string | number }>).map((r) => [
      r.prefix,
      Number(r.last_value),
    ]),
  )
}

/**
 * Raises the counter of the prefix to at least `n`; never lowers it, so numbers are never reused.
 * Call it inside the same transaction that stores the product so a rollback leaves the counter untouched.
 */
export async function raiseProductCodeSequence(
  tx: TenantTx,
  tenantId: string,
  prefix: string,
  n: number,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO product_code_sequence (tenant_id, prefix, last_value, updated_at)
    VALUES (${tenantId}::uuid, ${prefix}, ${n}, now())
    ON CONFLICT (tenant_id, prefix)
    DO UPDATE SET
      last_value = GREATEST(product_code_sequence.last_value, EXCLUDED.last_value),
      updated_at = now()
  `)
}
