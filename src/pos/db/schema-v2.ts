/**
 * Dexie schema v2 (docs/SCHEMA.md §6.3): only the stores that change from v1.
 * The barcode index is no longer unique: one pull page may move or swap a barcode
 * between sku_uom rows, and upserts are applied before deletes (EC-138).
 * Never mutate this object once released; add a new version file instead.
 */
export const STORES_V2 = {
  sku_uom: 'id, barcode, [sku_id+uom_id], sku_id',
} as const
