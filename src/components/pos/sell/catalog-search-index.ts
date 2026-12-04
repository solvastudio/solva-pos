import type { SellCatalogItem } from './types'

export interface CatalogSearchEntry {
  readonly item: SellCatalogItem
  readonly name: string
  readonly code: string
  readonly skuCodes: readonly string[]
  readonly barcodes: readonly string[]
}

const DIGITS_MIN_4 = /^\d{4,}$/

/**
 * Lower-cases the searchable fields once per catalog load instead of once per keystroke.
 * `barcodesBySkuId` lists every active barcode of a SKU (all units).
 */
export function buildCatalogSearchIndex(
  items: readonly SellCatalogItem[],
  barcodesBySkuId: ReadonlyMap<string, readonly string[]> = new Map(),
): CatalogSearchEntry[] {
  return items.map((item) => ({
    item,
    name: item.product.name.toLowerCase(),
    code: item.product.code.toLowerCase(),
    skuCodes: item.skus.map((s) => s.sku_code.toLowerCase()),
    barcodes: item.skus.flatMap((s) => barcodesBySkuId.get(s.id) ?? []),
  }))
}

/** `query` must already be trimmed and lower-cased; an empty query matches everything. */
export function matchesCatalogQuery(entry: CatalogSearchEntry, query: string): boolean {
  if (!query) return true
  if (entry.name.includes(query) || entry.code.includes(query)) return true
  if (entry.item.product.search_tokens.some((token) => token.includes(query))) return true
  if (entry.skuCodes.some((code) => code.includes(query))) return true
  // Barcode prefix only for digit queries of 4+ characters (FR-POS-017).
  return DIGITS_MIN_4.test(query) && entry.barcodes.some((b) => b.startsWith(query))
}
