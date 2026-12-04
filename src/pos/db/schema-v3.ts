/**
 * Dexie schema v3 (docs/SCHEMA.md §6.3): only the stores that change from v2.
 * Barcodes move to their own store keyed by barcode_key (BR-CAT-025/026); neither
 * barcode index is unique because one pull page may move a barcode between rows (EC-138).
 * `barcode` is indexed for prefix search (FR-POS-017).
 * Never mutate this object once released; add a new version file instead.
 */
export const STORES_V3 = {
  sku_uom: 'id, [sku_id+uom_id], sku_id',
  sku_uom_barcode: 'id, barcode_key, barcode, sku_uom_id',
  unknown_barcode_local: 'barcode_key',
} as const
