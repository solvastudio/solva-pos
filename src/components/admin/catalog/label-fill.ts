import type { PrintableLabelRows } from '~/modules/catalog/shared'

/** Total labels after filling every match with `perRow`; rows outside the filter keep theirs (BR-CAT-063). */
export function labelsNeededAfterFill(
  current: Readonly<Record<string, number>>,
  matched: PrintableLabelRows,
  perRow: number,
): number {
  const matchedIds = new Set(matched.rows.map((r) => r.skuUomId))
  // An over-limit match comes back without rows; its own size already exceeds the limit.
  const kept =
    matched.rows.length === 0
      ? 0
      : Object.entries(current).reduce((sum, [id, qty]) => (matchedIds.has(id) ? sum : sum + qty), 0)
  return kept + matched.total * perRow
}
