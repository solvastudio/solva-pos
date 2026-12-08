import { absQty, addMoney, addQty, cmpQty, mulQty, negMoney, proRate, subMoney, toMoney, type Money, type Qty } from '~/lib/kernel'
import { ZERO_QTY } from './costing'
import { effectiveCostOf, type GrLineNetState } from './fifo-semu'
import type { GrAdjustmentQtyMode } from './movement-types'

/** One normalized GR adjustment line with the GR line values it needs (BR-STK-039/040). */
export interface GraPlanInput {
  readonly state: GrLineNetState
  readonly conversionFactor: Qty
  /** Paid base quantity of the GR line. */
  readonly grQtyBase: Qty
  readonly lineNet: Money
  readonly docDiscountAlloc: Money
  readonly qtyDelta: Qty
  readonly qtyBonusDelta: Qty
  readonly qtyDeltaBase: Qty
  readonly qtyMode: GrAdjustmentQtyMode | null
  readonly valueDelta: Money
  readonly ppnDelta: Money
}

export interface GraLinePlan {
  /** Value of the paid quantity change at the GR unit price (UNIT_PRICE mode), else 0. */
  readonly qtyValue: Money
  /** Total cost change of the line: value + qty value + (non-PKP only) VAT. */
  readonly costDelta: Money
  /** Net state of the GR line after this adjustment; any negative part is a validation error. */
  readonly next: GrLineNetState
  /** Signed value moved together with the quantity change; 0 when the quantity does not change. */
  readonly movementValue: Money
}

/** Pure cost plan of one GR adjustment line (BR-STK-039/040, BR-HPP-009). The ledger split is done by the caller. */
export function planGraLine(l: GraPlanInput, isPkp: boolean): GraLinePlan {
  const paidBase = mulQty(l.qtyDelta, l.conversionFactor)
  const bonusBase = mulQty(l.qtyBonusDelta, l.conversionFactor)
  const qtyValue =
    l.qtyMode === 'UNIT_PRICE' && cmpQty(paidBase, ZERO_QTY) !== 0
      ? proRate(subMoney(l.lineNet, l.docDiscountAlloc), paidBase, l.grQtyBase)
      : toMoney(0)
  const costDelta = addMoney(addMoney(l.valueDelta, qtyValue), isPkp ? toMoney(0) : l.ppnDelta)
  const next: GrLineNetState = {
    netQtyBase: addQty(l.state.netQtyBase, l.qtyDeltaBase),
    netCostValue: addMoney(l.state.netCostValue, costDelta),
    netPpn: addMoney(l.state.netPpn, l.ppnDelta),
  }

  let movementValue = toMoney(0)
  if (cmpQty(l.qtyDeltaBase, ZERO_QTY) !== 0) {
    // TOTAL mode moves paid units at the current effective cost; bonus units always do.
    const totalPartBase = addQty(l.qtyMode === 'TOTAL' ? paidBase : ZERO_QTY, bonusBase)
    const sign = cmpQty(totalPartBase, ZERO_QTY)
    const abs = sign === 0 ? toMoney(0) : effectiveCostOf(l.state, absQty(totalPartBase))
    movementValue = addMoney(qtyValue, sign < 0 ? negMoney(abs) : abs)
  }
  return { qtyValue, costDelta, next, movementValue }
}

export function isNegativeState(s: GrLineNetState): boolean {
  return cmpQty(s.netQtyBase, ZERO_QTY) < 0 || s.netCostValue < 0 || s.netPpn < 0
}
