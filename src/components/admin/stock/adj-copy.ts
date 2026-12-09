import { previewMenuWasteFn } from '~/functions/inventory/stock-write.fn'
import { addMenuLines, copyAdjToDraft, type AdjFormState } from './adj-form-state'
import type { AdjDetailView } from './stock-doc-types'

export interface AdjCopyResult {
  readonly state: AdjFormState
  /** Lines (or menu groups) that could not be copied because their SKU is inactive or the menu preview failed. */
  readonly skipped: number
}

/**
 * Copy of a posted or canceled adjustment as a new unsaved draft. Plain lines are copied directly; each
 * menu-waste group is expanded again from the current recipe, so the copy follows today's menu.
 * `previewMenu` is injectable for tests.
 */
export async function buildAdjCopy(
  detail: AdjDetailView,
  activeSkuIds: ReadonlySet<string>,
  previewMenu: typeof previewMenuWasteFn = previewMenuWasteFn,
): Promise<AdjCopyResult> {
  const res = copyAdjToDraft(detail, activeSkuIds)
  let skipped = res.skippedLines
  let state = res.state
  for (const g of res.menuGroups) {
    if (!activeSkuIds.has(g.menuSkuId)) {
      skipped += 1
      continue
    }
    const preview = await previewMenu({ data: { menuSkuId: g.menuSkuId, portions: g.portions } })
    if (!preview.ok) {
      skipped += 1
      continue
    }
    state = addMenuLines(state, g.menuSkuId, g.portions, preview.data)
  }
  return { state, skipped }
}
