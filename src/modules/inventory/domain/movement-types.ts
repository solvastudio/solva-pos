/**
 * Inventory enum constants (SCHEMA §4.3.2–4.3.7, Appendix A). Used by the schema (CHECK) and the domain.
 * The values must match the migration CHECK constraints exactly; schema tests verify this.
 */

export const MOVEMENT_TYPES = [
  'SALE',
  'SALE_VOID',
  'RETURN_IN',
  'GR_IN',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'ADJUSTMENT',
  'RECIPE_CONSUMPTION',
  'VALUE_ADJUSTMENT',
  'GR_ADJUSTMENT',
  'PURCHASE_RETURN',
  'STOCK_ADJUSTMENT',
] as const
export type MovementType = (typeof MOVEMENT_TYPES)[number]

/** `UNKNOWN` = movement on a balance whose cost is not known yet (BR-HPP-014). */
export const COST_BASIS = ['AVERAGE', 'REFERENCE', 'MIXED', 'SNAPSHOT', 'TRANSFER', 'DECLARED', 'UNKNOWN'] as const
export type CostBasisCode = (typeof COST_BASIS)[number]

export const STOCK_SOURCE_TYPES = [
  'SALE_LINE',
  'CREDIT_NOTE_LINE',
  'GR_LINE',
  'TRANSFER_LINE',
  'STOCKTAKE_LINE',
  'GRA_LINE',
  'GRR_LINE',
  'ADJ_LINE',
  'COST_BACKFILL',
] as const
export type StockSourceType = (typeof STOCK_SOURCE_TYPES)[number]

/** What created a `cost_backfill` row (BR-HPP-015/017/019). */
// SALE_LINE / CREDIT_NOTE_LINE: a void or return can bring a known cost into a balance that never had one.
export const COST_BACKFILL_SOURCE_TYPES = [
  'GR_LINE',
  'TRANSFER_LINE',
  'GRA_LINE',
  'SALE_LINE',
  'CREDIT_NOTE_LINE',
  'COST_FILL',
] as const
export type CostBackfillSourceType = (typeof COST_BACKFILL_SOURCE_TYPES)[number]

/**
 * Sources of a COGS adjustment row (SCHEMA §4.3.8, BR-HPP-010/013): GRA/GRR lines, and any inbound
 * movement source whose value was corrected on a negative balance.
 */
export const COGS_ADJUSTMENT_SOURCE_TYPES = STOCK_SOURCE_TYPES
export type CogsAdjustmentSourceType = StockSourceType

export const GOODS_RECEIPT_STATUSES = ['DRAFT', 'POSTED', 'CANCELED'] as const
/** `OPENING` = opening balance document (BR-STK-052). */
export const GOODS_RECEIPT_KINDS = ['PURCHASE', 'OPENING'] as const
export type GoodsReceiptKind = (typeof GOODS_RECEIPT_KINDS)[number]
export const GR_ALLOC_MODES = ['AUTO', 'MANUAL'] as const
export type GrAllocMode = (typeof GR_ALLOC_MODES)[number]
export const GR_ADJUSTMENT_REASONS = ['BIAYA_SUSULAN', 'REBATE', 'KOREKSI_HARGA', 'KOREKSI_PPN', 'KOREKSI_QTY'] as const
export type GrAdjustmentReason = (typeof GR_ADJUSTMENT_REASONS)[number]
export const GR_ADJUSTMENT_QTY_MODES = ['UNIT_PRICE', 'TOTAL'] as const
export type GrAdjustmentQtyMode = (typeof GR_ADJUSTMENT_QTY_MODES)[number]
export const STOCK_ADJUSTMENT_REASONS = [
  'RUSAK',
  'KEDALUWARSA',
  'KONSUMSI_INTERNAL',
  'SAMPEL_PROMO',
  'HILANG',
  'DITEMUKAN',
  'LAINNYA',
] as const
export type StockAdjustmentReason = (typeof STOCK_ADJUSTMENT_REASONS)[number]

export const STOCK_ADJUSTMENT_DIRECTIONS = ['IN', 'OUT'] as const
export type StockAdjustmentDirection = (typeof STOCK_ADJUSTMENT_DIRECTIONS)[number]

/** Fixed line direction per reason (BR-STK-042); `null` = chosen per line (`LAINNYA`). */
export function directionForReason(reason: StockAdjustmentReason): StockAdjustmentDirection | null {
  if (reason === 'LAINNYA') return null
  return reason === 'DITEMUKAN' ? 'IN' : 'OUT'
}
export const TRANSFER_STATUSES = ['DRAFT', 'SENT', 'RECEIVED', 'CANCELED'] as const
export const STOCKTAKE_STATUSES = ['DRAFT', 'POSTED', 'CANCELED'] as const
export const STOCKTAKE_SCOPES = ['ALL', 'SELECTED'] as const
