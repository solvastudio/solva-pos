import { D, toMoney, type Money } from '~/lib/kernel'

/** Selling price without tax, for a price that already includes `ratePercent` tax (rounded half-up). */
export function netOfTax(price: Money, ratePercent: string): Money {
  return toMoney(
    new D(price).times(100).div(new D(100).plus(ratePercent)).toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber(),
  )
}
