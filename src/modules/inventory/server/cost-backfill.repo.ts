import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { cmpQty, parseQty, toMoney, type Money, type Qty } from '~/lib/kernel'
import type { TenantTx } from '~/server/db'
import type { CostBackfillSourceType } from '../domain/movement-types'
import { costBackfill } from './schema'

export interface CostBackfillInsert {
  readonly id: string
  readonly tenantId: string
  readonly outletId: string
  readonly skuId: string
  readonly processedAt: string
  readonly occurredAt: string
  readonly businessDate: string
  readonly sourceType: CostBackfillSourceType
  readonly sourceId: string
  readonly priceLineId: string
  readonly borrowedQtyStock: Qty
  readonly borrowedQtyGone: Qty
  readonly borrowedValue: Money
  readonly createdBy: string | null
}

export async function insertCostBackfills(tx: TenantTx, rows: readonly CostBackfillInsert[]): Promise<void> {
  if (rows.length === 0) return
  await tx.insert(costBackfill).values(rows.map((r) => ({ ...r })))
}

export interface BorrowedTotals {
  readonly borrowedQty: Qty
  readonly borrowedQtyStock: Qty
  readonly borrowedValue: Money
}

/** Everything lent by one price source, including earlier corrections; `null` when it lent nothing. */
export async function sumBorrowed(tx: TenantTx, tenantId: string, priceLineId: string): Promise<BorrowedTotals | null> {
  const res = await tx.execute<{ qty: string; qty_stock: string; value: string }>(sql`
    SELECT COALESCE(sum(borrowed_qty_stock + borrowed_qty_gone), 0)::text AS qty,
           COALESCE(sum(borrowed_qty_stock), 0)::text AS qty_stock,
           COALESCE(sum(borrowed_value), 0)::text AS value
    FROM cost_backfill
    WHERE tenant_id = ${tenantId}::uuid AND price_line_id = ${priceLineId}::uuid`)
  const r = res.rows[0]!
  const borrowedQty = parseQty(r.qty)
  if (cmpQty(borrowedQty, parseQty('0')) <= 0) return null
  return { borrowedQty, borrowedQtyStock: parseQty(r.qty_stock), borrowedValue: toMoney(Number(r.value)) }
}
