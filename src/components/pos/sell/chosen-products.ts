import { addQty, type Qty } from '~/lib/kernel'

export interface ChosenLine {
  productId: string | null | undefined
  lineId: string
  uomKey: string
  qty: Qty
}

export interface ChosenProduct {
  /** Total quantity, or null when the lines use different units and cannot be added up. */
  qty: Qty | null
  /** Set only when the product has exactly one line, so "remove one" is unambiguous. */
  lineId: string | null
}

export function chosenByProduct(lines: readonly ChosenLine[]): Map<string, ChosenProduct> {
  const result = new Map<string, ChosenProduct>()
  const units = new Map<string, string>()
  for (const line of lines) {
    if (!line.productId) continue
    const current = result.get(line.productId)
    if (!current) {
      result.set(line.productId, { qty: line.qty, lineId: line.lineId })
      units.set(line.productId, line.uomKey)
      continue
    }
    const sameUnit = units.get(line.productId) === line.uomKey
    result.set(line.productId, {
      qty: current.qty !== null && sameUnit ? addQty(current.qty, line.qty) : null,
      lineId: null,
    })
  }
  return result
}
