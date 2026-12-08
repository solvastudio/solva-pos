import { D, cmpQty, qtyToDecimal, type KernelDecimal, type Money, type Qty } from '~/lib/kernel'
import { ZERO_QTY } from './costing'

/** A price per base unit kept as an exact fraction `value / qty`. */
export interface UnitPrice {
  readonly value: Money
  readonly qty: Qty
}

/** Exact deviation `|new - cmp| / cmp * 100` (BR-STK-038); null when either price is undefined or cmp <= 0. */
export function deviationPct(next: UnitPrice, cmp: UnitPrice): KernelDecimal | null {
  if (cmpQty(next.qty, ZERO_QTY) <= 0 || cmpQty(cmp.qty, ZERO_QTY) <= 0 || cmp.value <= 0) return null
  const nextUnit = new D(next.value).div(qtyToDecimal(next.qty))
  const cmpUnit = new D(cmp.value).div(qtyToDecimal(cmp.qty))
  return nextUnit.minus(cmpUnit).abs().div(cmpUnit).times(100)
}

/** True when the deviation is strictly above the threshold percent. */
export function exceedsThreshold(pct: KernelDecimal, thresholdPct: number): boolean {
  return pct.gt(thresholdPct)
}

/** One decimal, half-up (display). */
export function formatPct(pct: KernelDecimal): string {
  return pct.toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1)
}

/** Unit price for display: whole number without decimals, otherwise two decimals half-up. */
export function formatUnitPrice(p: UnitPrice): string {
  const unit = new D(p.value).div(qtyToDecimal(p.qty)).toDecimalPlaces(2, D.ROUND_HALF_UP)
  return unit.isInteger() ? unit.toFixed(0) : unit.toFixed(2)
}
