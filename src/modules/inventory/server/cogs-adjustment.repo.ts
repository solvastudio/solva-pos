import '@tanstack/react-start/server-only'
import type { Money } from '~/lib/kernel'
import type { TenantTx } from '~/server/db'
import type { CogsAdjustmentSourceType } from '../domain/movement-types'
import { cogsAdjustment } from './schema'

export interface CogsAdjustmentInsert {
  readonly id: string
  readonly tenantId: string
  readonly outletId: string
  readonly skuId: string
  readonly processedAt: string
  readonly occurredAt: string
  readonly businessDate: string
  readonly amount: Money
  readonly sourceType: CogsAdjustmentSourceType
  readonly sourceId: string
  readonly createdBy: string | null
}

/**
 * Inserts COGS adjustment rows (BR-HPP-010/013). Rows with amount 0 are skipped (CHECK amount <> 0).
 * One row per (source_type, source_id, sku_id): the caller sums all parts for one document line first.
 */
export async function insertCogsAdjustments(tx: TenantTx, rows: readonly CogsAdjustmentInsert[]): Promise<void> {
  const nonZero = rows.filter((r) => r.amount !== 0)
  if (nonZero.length === 0) return
  await tx.insert(cogsAdjustment).values(nonZero.map((r) => ({ ...r })))
}
