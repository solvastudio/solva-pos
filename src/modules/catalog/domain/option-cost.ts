import type { ModifierAdjustType } from '~/lib/contracts'
import { D, qtyToDecimal } from '~/lib/kernel'
import { effectiveIngredients } from './recipe'

export interface OptionCostIngredient {
  readonly ingredientSkuId: string
  readonly adjustType: ModifierAdjustType
  readonly qty: string | null
  readonly replacementSkuId?: string | null
}

export interface OptionCostEstimate {
  /** Extra ingredient cost per portion in whole rupiah; null when a changed ingredient has no known cost. */
  readonly costDelta: number | null
  /** `priceDelta - costDelta`; null together with `costDelta`. */
  readonly margin: number | null
}

/**
 * Estimates the ingredient cost and margin of one modifier option against a base recipe (BR-HPP-023).
 * Uses the same consumption maths as sales so REMOVE, REDUCE clamping and ADD of off-recipe items agree.
 */
export function estimateOptionCost(input: {
  priceDelta: number
  ingredients: readonly OptionCostIngredient[]
  baseRecipe: readonly { ingredientSkuId: string; qty: string }[]
  /** Average unit cost in whole rupiah per base unit, by ingredient SKU. */
  unitCosts: ReadonlyMap<string, number>
}): OptionCostEstimate {
  const base = effectiveIngredients(input.baseRecipe, [], '1')
  const withOption = effectiveIngredients(
    input.baseRecipe,
    input.ingredients.map((i) => ({
      ingredientSkuId: i.ingredientSkuId,
      adjustType: i.adjustType,
      qty: i.qty,
      replacementSkuId: i.replacementSkuId,
    })),
    '1',
  )
  const baseQty = new Map(base.map((i) => [i.ingredientSkuId, qtyToDecimal(i.qty)]))
  const optionQty = new Map(withOption.map((i) => [i.ingredientSkuId, qtyToDecimal(i.qty)]))
  const ids = new Set([...baseQty.keys(), ...optionQty.keys()])

  let total = new D(0)
  for (const id of [...ids].sort()) {
    const delta = (optionQty.get(id) ?? new D(0)).minus(baseQty.get(id) ?? new D(0))
    if (delta.isZero()) continue
    const unit = input.unitCosts.get(id)
    if (unit === undefined) return { costDelta: null, margin: null }
    total = total.plus(delta.times(unit))
  }
  const rounded = total.toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber()
  const costDelta = rounded === 0 ? 0 : rounded
  return { costDelta, margin: input.priceDelta - costDelta }
}
