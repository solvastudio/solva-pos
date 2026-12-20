/** Isomorphic inventory exports (safe for client bundles). */
export * from './domain/gr-costs'
export {
  GR_ADJUSTMENT_QTY_MODES,
  GR_ADJUSTMENT_REASONS,
  GR_ALLOC_MODES,
  STOCK_ADJUSTMENT_DIRECTIONS,
  STOCK_ADJUSTMENT_REASONS,
  directionForReason,
  type GrAdjustmentQtyMode,
  type GrAdjustmentReason,
  type GrAllocMode,
  type StockAdjustmentDirection,
  type StockAdjustmentReason,
} from './domain/movement-types'
export { effectiveCostOf, remainingOfGrLine, splitFifoSemu, type GrLineNetState } from './domain/fifo-semu'
export { productionUnitCost, scaleBomQty } from './domain/production'
