import '@tanstack/react-start/server-only'
import { groupBy } from '~/lib/group-by'
import { normalizeQty, parseQty } from '~/lib/kernel'
import { RECIPE_CSV_COLUMNS } from '../../domain/csv-columns'
import { listProductsByIds } from '../product.repo'
import { listRecipeRowsForMenuSkus } from '../recipe.repo'
import { listSkusByProductIds } from '../variant.repo'
import type { ExportRowWriter } from './types'

/** One row per recipe ingredient of Menu F&B SKUs (BR-CAT-060). */
export const recipeRowWriter: ExportRowWriter = {
  rowUnit: 'recipe_item',
  header: () => [...RECIPE_CSV_COLUMNS],
  async rows(tx, ctx, productIds) {
    if (productIds.length === 0) return []
    const products = await listProductsByIds(tx, ctx.tenantId, productIds)
    const productById = new Map(products.map((p) => [p.id, p]))

    const skus = await listSkusByProductIds(tx, ctx.tenantId, productIds)
    if (skus.length === 0) return []
    const skusByProductId = groupBy(skus, (s) => s.productId)

    const recipeRows = await listRecipeRowsForMenuSkus(
      tx,
      ctx.tenantId,
      skus.map((s) => s.id),
    )
    const recipeBySkuId = groupBy(recipeRows, (r) => r.menuSkuId)

    const out: Array<Array<string | number | null>> = []
    for (const pid of productIds) {
      const prod = productById.get(pid)
      if (!prod || prod.productType !== 'MENU_FNB') continue
      const sortedSkus = [...(skusByProductId.get(pid) ?? [])].sort(
        (a, b) =>
          a.sortOrder - b.sortOrder ||
          a.skuCode.localeCompare(b.skuCode) ||
          a.id.localeCompare(b.id),
      )
      for (const skuRow of sortedSkus) {
        const items = [...(recipeBySkuId.get(skuRow.id) ?? [])].sort(
          (a, b) =>
            a.ingredientSkuCode.localeCompare(b.ingredientSkuCode) || a.id.localeCompare(b.id),
        )
        for (const item of items) {
          out.push([
            skuRow.skuCode,
            item.ingredientSkuCode,
            normalizeQty(parseQty(item.qty)),
            prod.name,
            skuRow.variantLabel ?? '',
            item.ingredientVariantLabel
              ? `${item.ingredientProductName} — ${item.ingredientVariantLabel}`
              : item.ingredientProductName,
            item.uomCode,
          ])
        }
      }
    }
    return out
  },
}
