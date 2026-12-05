import { effectiveAvailability, type AvailabilityStatus } from '../../shared'

export interface CellContext {
  productActive: boolean
  skuActive: boolean
  hasVariants: boolean
  /** Active product-level row at this outlet, if any. */
  productRow: { id: string; status: AvailabilityStatus } | null
  /** Active SKU override at this outlet, if any. */
  skuOverride: { id: string; status: AvailabilityStatus } | null
}

export type CellAction =
  | { type: 'unchanged' }
  | { type: 'error'; code: 'ITEM_INACTIVE' }
  | { type: 'upsertProductRow'; status: AvailabilityStatus; tombstoneOverrideId: string | null }
  | { type: 'upsertOverride'; status: AvailabilityStatus }
  | { type: 'tombstoneOverride'; id: string }

/** Computes the effective matrix status for one SKU at one outlet (BR-CAT-016). */
export function effectiveStatus(ctx: CellContext): AvailabilityStatus {
  const ok = effectiveAvailability({
    productActive: ctx.productActive,
    skuActive: ctx.skuActive,
    productRow: ctx.productRow
      ? { productId: '', skuId: null, status: ctx.productRow.status }
      : undefined,
    skuOverride: ctx.skuOverride
      ? { productId: '', skuId: '', status: ctx.skuOverride.status }
      : undefined,
  })
  return ok ? 'AVAILABLE' : 'UNAVAILABLE'
}

/** Decides the minimal write for one matrix cell (BR-CAT-040). */
export function planAvailabilityCell(ctx: CellContext, wanted: AvailabilityStatus): CellAction {
  if (wanted === effectiveStatus(ctx)) return { type: 'unchanged' }
  if (wanted === 'AVAILABLE' && (!ctx.productActive || !ctx.skuActive)) {
    return { type: 'error', code: 'ITEM_INACTIVE' }
  }
  if (!ctx.hasVariants) {
    return {
      type: 'upsertProductRow',
      status: wanted,
      tombstoneOverrideId: ctx.skuOverride?.id ?? null,
    }
  }
  const parent: AvailabilityStatus = ctx.productRow?.status ?? 'AVAILABLE'
  if (wanted === parent) {
    // Effective differs from wanted while parent already matches wanted, so an override must exist.
    return { type: 'tombstoneOverride', id: ctx.skuOverride!.id }
  }
  return { type: 'upsertOverride', status: wanted }
}
