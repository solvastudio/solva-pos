import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import type { TenantTx } from '~/server/db'

/** SENT transfers heading into an outlet (BR-TNT-006). */
export async function countIncomingTransfers(
  tx: TenantTx,
  tenantId: string,
  outletId: string,
): Promise<number> {
  const res = await tx.execute<{ cnt: number }>(sql`
    SELECT count(*)::int AS cnt FROM transfer
    WHERE tenant_id = ${tenantId}::uuid AND to_outlet_id = ${outletId}::uuid AND status = 'SENT'
  `)
  return Number(res.rows[0]?.cnt ?? 0)
}

/** SKUs with a non-zero stock balance at an outlet (BR-TNT-006). */
export async function countStockedSkus(
  tx: TenantTx,
  tenantId: string,
  outletId: string,
): Promise<number> {
  const res = await tx.execute<{ cnt: number }>(sql`
    SELECT count(*)::int AS cnt FROM stock_balance
    WHERE tenant_id = ${tenantId}::uuid AND outlet_id = ${outletId}::uuid AND qty <> 0
  `)
  return Number(res.rows[0]?.cnt ?? 0)
}
