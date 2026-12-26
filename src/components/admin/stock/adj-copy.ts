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
  const previews = await Promise.all(
    res.menuGroups.map(async (g) => ({
      group: g,
      preview: activeSkuIds.has(g.menuSkuId)
        ? await previewMenu({ data: { menuSkuId: g.menuSkuId, portions: g.portions } })
        : null,
    })),
  )
  // Added in document order, whichever preview answered first.
  for (const { group, preview } of previews) {
    if (!preview?.ok) {
      skipped += 1
      continue
    }
    state = addMenuLines(state, group.menuSkuId, group.portions, preview.data)
  }
  return { state, skipped }
}
