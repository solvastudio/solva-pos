import '@tanstack/react-start/server-only'
import { addMoney, addQty, toMoney, type Money, type Qty } from '~/lib/kernel'
import { runtimeIdGenerator as idGen } from '~/lib/runtime-id'
import type { TenantTx } from '~/server/db'
import { ZERO_QTY } from '../domain/costing'
import { planBorrowedCorrection } from '../domain/fifo-semu'
import { insertCogsAdjustments } from './cogs-adjustment.repo'
import { insertCostBackfills, sumBorrowed } from './cost-backfill.repo'
import { sumLaterInQty } from './fifo-semu.repo'
import { applyMovements, balanceKeyOf, lockStockBalances, type ApplyContext } from './ledger.service'

export interface BorrowedCorrectionInput {
  readonly outletId: string
  readonly skuId: string
  /** Which lent price is being corrected. */
  readonly priceLineId: string
  readonly newPriceValue: Money
  readonly newPriceQty: Qty
  /** `bal_seq` of the movement that brought the price; goods arriving after it are newer than the borrowers. */
  readonly anchorBalSeq: number
  /** Goods of the pricing document itself, which sit on top of the borrowers (0 for a manual fill). */
  readonly ownQty: Qty
  /** Source ids whose inbound movements are corrections of the same document, not later goods. */
  readonly excludeSourceIds: readonly string[]
  readonly sourceType: 'GRA_LINE' | 'COST_FILL'
  /** The correcting document line; `null` = use the new row's own id (manual fill). */
  readonly sourceId: string | null
  readonly occurredAt: string
  readonly businessDate: string
}

/**
 * Re-prices the units that borrowed a price which turns out to be wrong (BR-HPP-017).
 * Returns `null` when nothing borrowed it or the price did not change.
 */
export async function applyBorrowedCorrection(
  tx: TenantTx,
  ctx: ApplyContext,
  input: BorrowedCorrectionInput,
): Promise<{ diff: Money } | null> {
  const key = { outletId: input.outletId, skuId: input.skuId }
  // Lock before reading the totals: a concurrent correction must wait and then see this one.
  const balance = (await lockStockBalances(tx, ctx.tenantId, [key])).get(balanceKeyOf(input.outletId, input.skuId))!
  const totals = await sumBorrowed(tx, ctx.tenantId, input.priceLineId)
  if (!totals) return null
  const laterIn = await sumLaterInQty(tx, ctx.tenantId, {
    ...key,
    afterBalSeq: input.anchorBalSeq,
    excludeSourceIds: input.excludeSourceIds,
  })
  const plan = planBorrowedCorrection({
    borrowedQty: totals.borrowedQty,
    borrowedQtyStock: totals.borrowedQtyStock,
    recordedValue: totals.borrowedValue,
    newPriceValue: input.newPriceValue,
    newPriceQty: input.newPriceQty,
    balanceQty: balance.qty,
    laterInQty: addQty(laterIn, input.ownQty),
  })
  if (plan.diff === 0) return null

  const backfillId = idGen.newId()
  const common = {
    tenantId: ctx.tenantId,
    ...key,
    processedAt: ctx.processedAt,
    occurredAt: input.occurredAt,
    businessDate: input.businessDate,
    createdBy: ctx.actorId ?? null,
  }
  await insertCostBackfills(tx, [
    {
      ...common,
      id: backfillId,
      sourceType: input.sourceType,
      sourceId: input.sourceId ?? backfillId,
      priceLineId: input.priceLineId,
      borrowedQtyStock: ZERO_QTY,
      borrowedQtyGone: ZERO_QTY,
      borrowedValue: plan.diff,
    },
  ])

  let cogs = plan.gone
  if (plan.inStock !== 0) {
    const r = await applyMovements(tx, ctx, [
      {
        ...key,
        kind: 'REVALUE',
        qty: ZERO_QTY,
        valueIn: plan.inStock,
        movementType: 'VALUE_ADJUSTMENT',
        sourceType: 'COST_BACKFILL',
        sourceId: backfillId,
        occurredAt: input.occurredAt,
        businessDate: input.businessDate,
        order: 1,
      },
    ])
    // Value the stock could not absorb goes to COGS too (BR-HPP-011).
    cogs = addMoney(cogs, r.applied[0]!.residual)
  }
  await insertCogsAdjustments(tx, [
    { ...common, id: idGen.newId(), amount: toMoney(cogs), sourceType: 'COST_BACKFILL', sourceId: backfillId },
  ])
  return { diff: plan.diff }
}
