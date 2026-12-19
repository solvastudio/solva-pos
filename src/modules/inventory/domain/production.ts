import { D, normalizeQty, parseQty, toMoney, type Money, type Qty } from '~/lib/kernel'

/**
 * Scales a BOM quantity to a planned output: `stdQty * outputQty / stdYield`, rounded half-up to 4 decimals
 * (quantity scale, SCHEMA §1.3). All values are base-unit decimals.
 */
export function scaleBomQty(stdQty: Qty, stdYield: Qty, outputQty: Qty): Qty {
  const scaled = new D(stdQty).times(outputQty).div(stdYield).toDecimalPlaces(4, D.ROUND_HALF_UP)
  return parseQty(normalizeQty(parseQty(scaled.toFixed(4))))
}

/**
 * Display-only unit cost of a production output: total input value / output quantity, rounded half-up to
 * whole rupiah. The stored fact is the total value, never this figure (BR-STK-055).
 */
export function productionUnitCost(totalInputValue: Money, outputQty: Qty): Money {
  const v = new D(totalInputValue).div(outputQty)
  return toMoney(v.toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber())
}
