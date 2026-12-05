import { D, parseQty, percentOf, roundHalfUp, toMoney, type Money } from '~/lib/kernel'

const NORMALIZED_PERCENT_RE = /^-?\d+(?:\.\d{1,4})?$/

/**
 * Normalizes comma decimal separators (e.g. `"2,7"` -> `"2.7"`) and adjusts `price` by
 * `percent` using kernel half-up rounding (`price + percentOf(price, pct)`), clamped at 0
 * so selling prices never become negative.
 */
export function increasePricePercent(price: number, rawPercent: string): number {
  const safePrice = toMoney(price)
  if (safePrice < 0) {
    throw new RangeError(`Price must be non-negative: ${price}`)
  }
  const normalized = rawPercent.trim().replace(',', '.')
  if (!NORMALIZED_PERCENT_RE.test(normalized)) {
    throw new RangeError(`Invalid percentage format: "${rawPercent}"`)
  }
  const delta: Money = percentOf(safePrice, normalized)
  const adjusted = new D(safePrice).plus(delta).toNumber()
  return Math.max(0, toMoney(adjusted))
}

export interface PriceEntryPairLike {
  skuId: string
  uomId: string
  outletId: string | null
  price: number
}

/**
 * Pure helper copying prices from `fromOutletId` (`null` = default tenant) for every matching
 * `(skuId, uomId)` key, returning a map of `${skuId}:${uomId}` -> integer rupiah price.
 */
export function copyPrices(
  entries: readonly PriceEntryPairLike[],
  fromOutletId: string | null,
): Map<string, number> {
  const out = new Map<string, number>()
  for (const entry of entries) {
    if (entry.outletId === fromOutletId) {
      out.set(`${entry.skuId}:${entry.uomId}`, toMoney(entry.price))
    }
  }
  return out
}

/**
 * Suggested price after a UOM factor change (BR-UOM-006): price × newFactor ÷ oldFactor,
 * rounded half-up to a multiple of 100; results below 100 are rounded half-up to the rupiah.
 * Used only for the suggestion on the product screen, never for transaction math.
 */
export function proportionalUomPrice(price: number, oldFactor: string, newFactor: string): number {
  const safePrice = toMoney(price)
  if (safePrice < 0) {
    throw new RangeError(`Price must be non-negative: ${price}`)
  }
  const oldF = new D(parseQty(oldFactor))
  const newF = new D(parseQty(newFactor))
  if (oldF.lte(0) || newF.lte(0)) {
    throw new RangeError('Factors must be greater than zero')
  }
  const raw = new D(safePrice).times(newF).div(oldF)
  if (raw.lt(100)) {
    return roundHalfUp(raw)
  }
  return roundHalfUp(raw.div(100)) * 100
}
