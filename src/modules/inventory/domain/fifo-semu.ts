import { cmpQty, proRate, subMoney, subQty, toMoney, type Money, type Qty } from '~/lib/kernel'
import { ZERO_QTY } from './costing'

/**
 * Net state of one goods receipt line after posted GR adjustments and purchase returns (BR-HPP-012).
 * Recomputed from data; never stored.
 */
export interface GrLineNetState {
  /** qty_base + qty_bonus_base + Σ GRA qty_delta_base − Σ GRR qty_base. */
  readonly netQtyBase: Qty
  /** cost_value + Σ GRA cost_delta − Σ GRR cost_value. */
  readonly netCostValue: Money
  /** ppn_alloc + Σ GRA ppn_delta − Σ GRR ppn_alloc. */
  readonly netPpn: Money
}

/** Effective cost of `q` base units of the line: the whole net cost when q = net qty, otherwise R(net cost × q / net qty). */
export function effectiveCostOf(state: GrLineNetState, q: Qty): Money {
  if (cmpQty(state.netQtyBase, ZERO_QTY) <= 0) return toMoney(0)
  if (cmpQty(q, state.netQtyBase) === 0) return state.netCostValue
  return proRate(state.netCostValue, q, state.netQtyBase)
}

/**
 * Pseudo-FIFO remaining quantity of one GR line still in stock (BR-HPP-009):
 * clamp(balanceQty − laterInQty, 0, netQtyBase).
 */
export function remainingOfGrLine(balanceQty: Qty, laterInQty: Qty, netQtyBase: Qty): Qty {
  const raw = subQty(balanceQty, laterInQty)
  if (cmpQty(raw, ZERO_QTY) <= 0) return ZERO_QTY
  if (cmpQty(raw, netQtyBase) > 0) return netQtyBase
  return raw
}

/**
 * Splits a signed value change of a GR line into the part for goods still in stock and the part for goods already gone
 * (BR-HPP-009): inStock = R(value × remaining / netQtyBase); gone = value − inStock.
 */
export function splitFifoSemu(value: Money, remainingQty: Qty, netQtyBase: Qty): { inStock: Money; gone: Money } {
  if (cmpQty(netQtyBase, ZERO_QTY) <= 0 || cmpQty(remainingQty, ZERO_QTY) <= 0) {
    return { inStock: toMoney(0), gone: value }
  }
  const inStock = cmpQty(remainingQty, netQtyBase) === 0 ? value : proRate(value, remainingQty, netQtyBase)
  return { inStock, gone: subMoney(value, inStock) }
}

/**
 * Correction of a price that was lent to older units (BR-HPP-017). `laterInQty` is everything that arrived after
 * those units, including the pricing document's own goods; what is left of the balance after that is still the
 * borrowed units. The difference is split between units still on hand and units already gone.
 */
export function planBorrowedCorrection(input: {
  readonly borrowedQty: Qty
  readonly borrowedQtyStock: Qty
  readonly recordedValue: Money
  readonly newPriceValue: Money
  readonly newPriceQty: Qty
  readonly balanceQty: Qty
  readonly laterInQty: Qty
}): { diff: Money; inStock: Money; gone: Money } {
  const diff = subMoney(proRate(input.newPriceValue, input.borrowedQty, input.newPriceQty), input.recordedValue)
  const remaining = remainingOfGrLine(input.balanceQty, input.laterInQty, input.borrowedQtyStock)
  const { inStock, gone } = splitFifoSemu(diff, remaining, input.borrowedQty)
  return { diff, inStock, gone }
}
