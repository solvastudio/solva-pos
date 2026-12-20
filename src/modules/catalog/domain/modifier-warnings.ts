import { cmpQty, parseQty } from '~/lib/kernel'

export interface ReduceRow {
  readonly ingredientSkuId: string
  /** Canonical decimal string of the quantity removed by the option. */
  readonly qty: string
}

/**
 * Counts SKUs whose recipe cannot absorb the whole REDUCE of the option (BR-RCP-008).
 * `recipeBySku` maps a menu SKU to its recipe (ingredient SKU -> qty); SKUs missing from the map have no recipe
 * and are skipped because a menu without a recipe is never consumed (BR-RCP-006).
 */
export function countReduceExceedingSkus(
  reduceRows: readonly ReduceRow[],
  skuIds: readonly string[],
  recipeBySku: ReadonlyMap<string, ReadonlyMap<string, string>>,
): number {
  if (reduceRows.length === 0) return 0
  let count = 0
  for (const skuId of skuIds) {
    const recipe = recipeBySku.get(skuId)
    if (!recipe) continue
    const exceeds = reduceRows.some((row) => {
      const inRecipe = recipe.get(row.ingredientSkuId) ?? '0'
      return cmpQty(parseQty(row.qty), parseQty(inRecipe)) > 0
    })
    if (exceeds) count += 1
  }
  return count
}
