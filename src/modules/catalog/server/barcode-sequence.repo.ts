import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import type { TenantTx } from '~/server/db'

/**
 * Atomically reserves the next internal barcode sequence for the tenant (BR-CAT-027).
 * Values only increase and are never reused, even when the caller later skips the value.
 */
export async function reserveNextBarcodeSequence(tx: TenantTx, tenantId: string): Promise<number> {
  const res = await tx.execute(sql`
    INSERT INTO barcode_sequence (tenant_id, last_value, updated_at)
    VALUES (${tenantId}::uuid, 1, now())
    ON CONFLICT (tenant_id)
    DO UPDATE SET last_value = barcode_sequence.last_value + 1, updated_at = now()
    RETURNING last_value
  `)
  const row = res.rows[0] as { last_value: string | number } | undefined
  if (!row) {
    throw new Error('barcode_sequence upsert returned no row')
  }
  return Number(row.last_value)
}
