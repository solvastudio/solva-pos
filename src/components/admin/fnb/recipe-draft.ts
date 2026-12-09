export interface DraftRow {
  ingredientSkuId: string
  qty: string
}

/** True when the draft rows differ from the stored recipe items (same order, same ingredient, same quantity text). */
export function isRecipeDraftDirty(
  rows: readonly DraftRow[],
  stored: readonly DraftRow[] | undefined,
): boolean {
  if (!stored) return false
  if (rows.length !== stored.length) return true
  return rows.some((row, i) => {
    const saved = stored[i]!
    return row.ingredientSkuId !== saved.ingredientSkuId || row.qty.trim() !== saved.qty.trim()
  })
}
