import { previewMenuWasteManyFn } from '~/functions/inventory/stock-write.fn'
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
  previewMenus: typeof previewMenuWasteManyFn = previewMenuWasteManyFn,
): Promise<AdjCopyResult> {
  const res = copyAdjToDraft(detail, activeSkuIds)
  let skipped = res.skippedLines
  let state = res.state
  const groups = res.menuGroups.filter((g) => activeSkuIds.has(g.menuSkuId))
  skipped += res.menuGroups.length - groups.length
  if (groups.length === 0) return { state, skipped }
  const previews = await previewMenus({
    data: { menus: groups.map((g) => ({ menuSkuId: g.menuSkuId, portions: g.portions })) },
  })
  // Added in document order, which is the order of the answers.
  groups.forEach((group, i) => {
    const lines = previews.ok ? previews.data[i] : null
    if (!lines) skipped += 1
    else state = addMenuLines(state, group.menuSkuId, group.portions, lines)
  })
  return { state, skipped }
}
