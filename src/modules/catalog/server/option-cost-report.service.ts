import '@tanstack/react-start/server-only'
import type { TenantTx } from '~/server/db'
import { estimateOptionCost } from '../domain/option-cost'
import { getModifierIngredients } from './catalog-read.repo'
import { listLiveModifierIds, listRecipesBySku } from './modifier.repo'
import { readIngredientUnitCosts } from './recipe.service'

export interface OptionCostPair {
  readonly modifierId: string
  readonly menuSkuId: string
}

/**
 * Estimated extra ingredient cost per portion (whole rupiah) of each option on each menu SKU, by modifier id then
 * SKU id. Null means unknown: a changed ingredient has no known cost, or the option was deleted from the master
 * (its ingredient list went with it). Uses the option's default ingredient list and current
 * average unit costs; the caller must already have checked the cost permission.
 */
export async function estimateOptionCostsForPairs(
  tx: TenantTx,
  tenantId: string,
  pairs: readonly OptionCostPair[],
): Promise<Map<string, Map<string, number | null>>> {
  const out = new Map<string, Map<string, number | null>>()
  if (pairs.length === 0) return out
  const modifierIds = [...new Set(pairs.map((p) => p.modifierId))]
  const skuIds = [...new Set(pairs.map((p) => p.menuSkuId))]

  const liveModifierIds = await listLiveModifierIds(tx, tenantId, modifierIds)
  const ingredientsByModifier = await getModifierIngredients(tx, tenantId, modifierIds)
  const recipesBySku = await listRecipesBySku(tx, tenantId, skuIds)

  const costSkuIds = new Set<string>()
  for (const list of ingredientsByModifier.values()) {
    for (const i of list) {
      costSkuIds.add(i.ingredientSkuId)
      if (i.replacementSkuId) costSkuIds.add(i.replacementSkuId)
    }
  }
  for (const recipe of recipesBySku.values()) for (const id of recipe.keys()) costSkuIds.add(id)
  const unitCosts = await readIngredientUnitCosts(tx, tenantId, [...costSkuIds])

  for (const p of pairs) {
    const baseRecipe = [...(recipesBySku.get(p.menuSkuId)?.entries() ?? [])].map(
      ([ingredientSkuId, qty]) => ({ ingredientSkuId, qty }),
    )
    const ingredients = (ingredientsByModifier.get(p.modifierId) ?? []).map((i) => ({
      ingredientSkuId: i.ingredientSkuId,
      adjustType: i.adjustType,
      qty: i.qty,
      replacementSkuId: i.replacementSkuId ?? null,
    }))
    const est = estimateOptionCost({ priceDelta: 0, ingredients, baseRecipe, unitCosts })
    let bySku = out.get(p.modifierId)
    if (!bySku) {
      bySku = new Map()
      out.set(p.modifierId, bySku)
    }
    bySku.set(p.menuSkuId, liveModifierIds.has(p.modifierId) ? est.costDelta : null)
  }
  return out
}
