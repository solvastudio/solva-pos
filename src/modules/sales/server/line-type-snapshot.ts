import type { ProductType } from '~/lib/contracts'

export interface LineTypeSnapshot {
  readonly productType: ProductType
  readonly trackStock: boolean
}

/**
 * Resolves the product type snapshot of each sale line (BR-CAT-044). SHARE lines are absent from the map.
 * Throws when a non-SHARE line has neither a snapshot nor a known SKU (structurally impossible after validation).
 */
export function resolveLineTypeSnapshots(
  lines: ReadonlyArray<{
    id: string
    line_kind: string
    sku_id: string | null
    product_type: ProductType | null
    track_stock: boolean | null
  }>,
  currentBySku: ReadonlyMap<string, { productType: ProductType; trackStock: boolean }>,
): Map<string, LineTypeSnapshot> {
  const out = new Map<string, LineTypeSnapshot>()
  for (const l of lines) {
    if (l.line_kind === 'SHARE') continue
    if (l.product_type !== null && l.track_stock !== null) {
      out.set(l.id, { productType: l.product_type, trackStock: l.track_stock })
      continue
    }
    const current = l.sku_id ? currentBySku.get(l.sku_id) : undefined
    if (!current) throw new Error(`Cannot resolve product type for sale line ${l.id}`)
    out.set(l.id, current)
  }
  return out
}
