import '@tanstack/react-start/server-only'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { TenantTx } from '~/server/db'
import { stockBalance } from './schema'

/** Stock rows with a non-zero quantity for the given SKUs, per outlet (one product: at most 100 SKUs). */
export async function listNonZeroStockBySkus(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<Array<{ skuId: string; outletId: string; qty: string }>> {
  if (skuIds.length === 0) return []
  const rows = await tx
    .select({ skuId: stockBalance.skuId, outletId: stockBalance.outletId, qty: stockBalance.qty })
    .from(stockBalance)
    .where(
      and(
        eq(stockBalance.tenantId, tenantId),
        inArray(stockBalance.skuId, [...skuIds]),
        sql`${stockBalance.qty} <> 0`,
      ),
    )
  return rows.map((r) => ({ skuId: r.skuId, outletId: r.outletId, qty: String(r.qty) }))
}
