import { isPositiveQty } from '~/components/ui'
import type { FormIssue } from '~/hooks/use-form-issues'
import type { ModifierAdjustType } from '~/lib/contracts'
import type { ModifierIngredientView } from '~/modules/catalog/shared'

export interface IngredientDraft {
  ingredientSkuId: string
  adjustType: ModifierAdjustType
  qty: string
  /** Replacement ingredient of a REPLACE row; empty otherwise (BR-RCP-009). */
  replacementSkuId: string
}

export type IngredientIssueField = `qty-${number}` | `replacement-${number}`

export function toIngredientDrafts(rows: readonly ModifierIngredientView[]): IngredientDraft[] {
  return rows.map((i) => ({
    ingredientSkuId: i.ingredientSkuId,
    adjustType: i.adjustType,
    qty: i.qty ?? '',
    replacementSkuId: i.replacementSkuId ?? '',
  }))
}

export function toIngredientInputs(rows: readonly IngredientDraft[]) {
  return rows.map((r) => ({
    ingredientSkuId: r.ingredientSkuId,
    adjustType: r.adjustType,
    qty: r.adjustType === 'REMOVE' ? null : r.qty.trim(),
    replacementSkuId: r.adjustType === 'REPLACE' ? r.replacementSkuId : null,
  }))
}

/** Field issues of the ingredient rows; `focusId` matches the ids rendered by `ModifierIngredientsEditor`. */
export function ingredientIssues(
  rows: readonly IngredientDraft[],
  idPrefix: string,
): FormIssue<IngredientIssueField>[] {
  const issues: FormIssue<IngredientIssueField>[] = []
  rows.forEach((row, idx) => {
    if (row.adjustType !== 'REMOVE' && !isPositiveQty(row.qty)) {
      issues.push({ field: `qty-${idx}`, focusId: `${idPrefix}-qty-${idx}` })
    }
    if (row.adjustType === 'REPLACE' && (!row.replacementSkuId || row.replacementSkuId === row.ingredientSkuId)) {
      issues.push({ field: `replacement-${idx}`, focusId: `${idPrefix}-repl-${idx}` })
    }
  })
  return issues
}
