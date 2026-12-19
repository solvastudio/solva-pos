import '@tanstack/react-start/server-only'
import { groupBy } from '~/lib/group-by'
import { normalizeQty, parseQty } from '~/lib/kernel'
import type { ImportMode, RecipeCsvColumn } from '../../domain/csv-columns'
import { normalizePositiveFactor } from '../../domain/uom-factor'
import type { ParseCsvResult } from '../csv/parse-csv'
import type { ProductRow } from '../product.repo'
import type { RecipeItemDetailRow } from '../recipe.repo'
import type { SkuRow } from '../variant.repo'
import { isScientificNotation, pushScientificNotation, type ErrorCollector } from './catalog-csv'
import { createDuplicateRowChecker } from './import-report'
import type { EntityDiffCounts } from './types'

export interface ValidatedRecipeRow {
  rowNumber: number
  menuSkuCode: string
  ingredientSkuCode: string
  /** Canonical quantity (`'150'`, `'0.25'`). */
  qty: string
}

export interface RecipeImportSkuChange {
  menuSkuId: string
  /** Recipe as read at preview time; commit aborts when the stored recipe no longer matches. */
  before: Array<{ ingredientSkuId: string; qty: string }>
  /** Full recipe to store (existing rows kept, file rows applied). */
  after: Array<{ ingredientSkuId: string; qty: string }>
}

export interface RecipeImportPlan {
  kind: 'recipe'
  fileName: string
  changes: RecipeImportSkuChange[]
  summary: Record<string, EntityDiffCounts>
}

/** Database rows the planner needs. */
export interface RecipeImportData {
  /** Every SKU of the file (menu and ingredient codes), matched by lower-cased code. */
  skus: SkuRow[]
  products: ProductRow[]
  /** Existing recipe rows of the menu SKUs in the file. */
  existing: RecipeItemDetailRow[]
  /** Menu SKUs of the file that are an ingredient of some active recipe. */
  menuUsedAsIngredient: ReadonlySet<string>
  /** Ingredient SKUs of the file that have a recipe of their own. */
  ingredientHasRecipe: ReadonlySet<string>
}

/** Cell checks that need no database. Rows with an error are reported and dropped. */
export function parseRecipeRows(
  csvRows: ParseCsvResult<RecipeCsvColumn>['rows'],
  col: ErrorCollector,
): ValidatedRecipeRow[] {
  const rows: ValidatedRecipeRow[] = []
  const isDuplicateRow = createDuplicateRowChecker(col)

  for (const rawRow of csvRows) {
    const c = rawRow.cells
    const rn = rawRow.rowNumber
    let rowOk = true

    const menuSkuCode = c.sku_code?.trim() ?? ''
    if (!menuSkuCode) {
      col.push(rn, 'sku_code', 'REQUIRED', 'import.error.required')
      rowOk = false
    } else if (isScientificNotation(menuSkuCode)) {
      pushScientificNotation(rn, 'sku_code', col)
      rowOk = false
    }

    const ingredientSkuCode = c.ingredient_sku_code?.trim() ?? ''
    if (!ingredientSkuCode) {
      col.push(rn, 'ingredient_sku_code', 'REQUIRED', 'import.error.required')
      rowOk = false
    } else if (isScientificNotation(ingredientSkuCode)) {
      pushScientificNotation(rn, 'ingredient_sku_code', col)
      rowOk = false
    }

    const rawQty = c.qty?.trim() ?? ''
    let qty: string | null = null
    if (!rawQty) {
      col.push(rn, 'qty', 'REQUIRED', 'import.error.required')
      rowOk = false
    } else {
      qty = normalizePositiveFactor(rawQty)
      if (qty === null) {
        col.push(rn, 'qty', 'INVALID_FORMAT', 'import.error.invalidQty')
        rowOk = false
      }
    }

    if (
      menuSkuCode &&
      ingredientSkuCode &&
      isDuplicateRow(`${menuSkuCode.toLowerCase()}::${ingredientSkuCode.toLowerCase()}`, rn)
    ) {
      rowOk = false
    }

    if (rowOk && qty !== null) {
      rows.push({ rowNumber: rn, menuSkuCode, ingredientSkuCode, qty })
    }
  }
  return rows
}

type Pair = { ingredientSkuId: string; qty: string }

/** Matches every row against the database and returns the recipes commit has to write. */
export function planRecipeRows(
  rows: readonly ValidatedRecipeRow[],
  data: RecipeImportData,
  mode: ImportMode,
  col: ErrorCollector,
): { changes: RecipeImportSkuChange[]; summary: Record<string, EntityDiffCounts> } {
  const skuByCode = new Map(data.skus.map((s) => [s.skuCode.toLowerCase(), s]))
  const productById = new Map(data.products.map((p) => [p.id, p]))
  const existingByMenu = groupBy(data.existing, (r) => r.menuSkuId)

  // SKUs that act as a menu (have rows) or as an ingredient inside this file, for the single-level rule.
  const fileMenuIds = new Set<string>()
  const fileIngredientIds = new Set<string>()
  for (const row of rows) {
    const m = skuByCode.get(row.menuSkuCode.toLowerCase())
    const i = skuByCode.get(row.ingredientSkuCode.toLowerCase())
    if (m) fileMenuIds.add(m.id)
    if (i) fileIngredientIds.add(i.id)
  }

  const summary: Record<string, EntityDiffCounts> = { recipe_item: { create: 0, update: 0, unchanged: 0 } }
  const counts = summary.recipe_item!
  /** menuSkuId -> ingredientSkuId -> qty after the import. */
  const afterByMenu = new Map<string, Map<string, string>>()
  const touched = new Set<string>()

  for (const row of rows) {
    const menu = skuByCode.get(row.menuSkuCode.toLowerCase())
    if (!menu) {
      col.push(row.rowNumber, 'sku_code', 'UNKNOWN_SKU', 'import.error.unknownSku')
      continue
    }
    const ingredient = skuByCode.get(row.ingredientSkuCode.toLowerCase())
    if (!ingredient) {
      col.push(row.rowNumber, 'ingredient_sku_code', 'UNKNOWN_SKU', 'import.error.unknownIngredient')
      continue
    }
    if (productById.get(menu.productId)?.productType !== 'MENU_FNB') {
      col.push(row.rowNumber, 'sku_code', 'MENU_NOT_FNB', 'import.error.menuNotFnb')
      continue
    }
    if (menu.id === ingredient.id) {
      col.push(row.rowNumber, 'ingredient_sku_code', 'SELF_INGREDIENT', 'import.error.selfIngredient')
      continue
    }
    if (data.ingredientHasRecipe.has(ingredient.id) || fileMenuIds.has(ingredient.id)) {
      col.push(row.rowNumber, 'ingredient_sku_code', 'MULTI_LEVEL_RECIPE', 'import.error.multiLevelRecipe')
      continue
    }
    if (data.menuUsedAsIngredient.has(menu.id) || fileIngredientIds.has(menu.id)) {
      col.push(row.rowNumber, 'sku_code', 'MULTI_LEVEL_RECIPE', 'import.error.multiLevelRecipe')
      continue
    }

    const existingRows = existingByMenu.get(menu.id) ?? []
    const current = existingRows.find((r) => r.ingredientSkuId === ingredient.id)

    if (mode === 'add') {
      if (current) {
        col.push(row.rowNumber, 'ingredient_sku_code', 'RECIPE_ITEM_EXISTS', 'import.error.recipeItemExists')
        continue
      }
      if (!ingredient.isActive) {
        col.push(row.rowNumber, 'ingredient_sku_code', 'ITEM_INACTIVE', 'import.error.ingredientInactive')
        continue
      }
      counts.create += 1
    } else {
      if (!current) {
        col.push(row.rowNumber, 'ingredient_sku_code', 'RECIPE_ITEM_MISSING', 'import.error.recipeItemMissing')
        continue
      }
      if (normalizeQty(parseQty(current.qty)) === row.qty) {
        counts.unchanged += 1
        continue
      }
      counts.update += 1
    }

    let map = afterByMenu.get(menu.id)
    if (!map) {
      map = new Map(existingRows.map((r) => [r.ingredientSkuId, normalizeQty(parseQty(r.qty))]))
      afterByMenu.set(menu.id, map)
    }
    map.set(ingredient.id, row.qty)
    touched.add(menu.id)
  }

  const changes: RecipeImportSkuChange[] = []
  for (const menuSkuId of [...touched].sort()) {
    const toPairs = (m: ReadonlyMap<string, string>): Pair[] =>
      [...m]
        .map(([ingredientSkuId, qty]) => ({ ingredientSkuId, qty }))
        .sort((a, b) => a.ingredientSkuId.localeCompare(b.ingredientSkuId))
    const before = new Map(
      (existingByMenu.get(menuSkuId) ?? []).map((r) => [r.ingredientSkuId, normalizeQty(parseQty(r.qty))]),
    )
    changes.push({ menuSkuId, before: toPairs(before), after: toPairs(afterByMenu.get(menuSkuId)!) })
  }
  return { changes, summary }
}
